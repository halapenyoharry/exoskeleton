import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hostAudio } from "../../audio/host-audio.ts";
import { subscribeOsc, sendOsc, type OscArg } from "../../osc/index.ts";
import {
  advanceClockTick,
  buildNoteOffOscMessages,
  buildNoteOnOscMessages,
  clearAllPlayback,
  computeWatchdogMs,
  createSequencerRuntimeState,
  createStarterClipSequencerParams,
  ensureRuntimeTracks,
  formatClockStatusLabel,
  getCellVisualState,
  handleClockBeat,
  hasQueuedCells,
  isClipEmpty,
  markClockStopped,
  midiToNoteLabel,
  normalizeClipSequencerParams,
  normalizeDestination,
  queueCellToggle,
  queueSceneLaunch,
  resizeClipSteps,
  type ClipDestination,
  type ClipSequencerParams,
  type ScheduledNoteDispatch,
  type SequencerRuntimeState,
} from "./sequencer-model.ts";
import "./ClipSequencerPanel.css";

interface ActiveVoiceEntry {
  destination: ClipDestination;
  channel: string;
  midi: number;
  timerId: ReturnType<typeof setTimeout>;
}

export default function ClipSequencerPanel(
  props: IDockviewPanelProps<Partial<ClipSequencerParams>>,
) {
  const { api } = props;
  const panelId = api.id;

  const params = useMemo(() => normalizeClipSequencerParams(props.params), [props.params]);
  const paramsRef = useRef<ClipSequencerParams>(params);
  paramsRef.current = params;

  const seededRef = useRef(false);
  const [runtime, setRuntime] = useState<SequencerRuntimeState>(() =>
    createSequencerRuntimeState(params.tracks.length),
  );
  const runtimeRef = useRef<SequencerRuntimeState>(runtime);

  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(0);
  const [activeVoiceCount, setActiveVoiceCount] = useState<number>(0);

  const activeVoicesRef = useRef<Map<string, ActiveVoiceEntry>>(new Map());
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commitRuntime = useCallback((next: SequencerRuntimeState) => {
    runtimeRef.current = next;
    setRuntime(next);
  }, []);

  // Seed default params once so R3 panels & grid patterns persist cleanly on reload.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (
      !Array.isArray(props.params?.tracks) ||
      props.params?.quantize === undefined ||
      props.params?.followClock === undefined
    ) {
      api.updateParameters(paramsRef.current);
    }
  }, [api, props.params?.tracks, props.params?.quantize, props.params?.followClock]);

  // Keep runtime track slots aligned if track list changes.
  useEffect(() => {
    const synced = ensureRuntimeTracks(runtimeRef.current, params.tracks.length);
    if (synced !== runtimeRef.current) {
      commitRuntime(synced);
    }
  }, [params.tracks.length, commitRuntime]);

  const sendNoteOffForEntry = useCallback(
    (entry: Pick<ActiveVoiceEntry, "destination" | "midi">) => {
      if (entry.destination === "rmix-bae") {
        hostAudio.noteOff(entry.midi);
        return;
      }
      const msgs = buildNoteOffOscMessages(entry.destination, entry.midi, hostAudio.synthCount());
      for (const m of msgs) {
        void sendOsc(m.address, m.args);
      }
    },
    [],
  );

  const releaseVoiceKey = useCallback(
    (key: string) => {
      const existing = activeVoicesRef.current.get(key);
      if (!existing) return;
      clearTimeout(existing.timerId);
      activeVoicesRef.current.delete(key);
      sendNoteOffForEntry(existing);
      setActiveVoiceCount(activeVoicesRef.current.size);
    },
    [sendNoteOffForEntry],
  );

  const releaseAllActiveVoices = useCallback(() => {
    if (activeVoicesRef.current.size === 0) return;
    for (const [key, entry] of [...activeVoicesRef.current.entries()]) {
      clearTimeout(entry.timerId);
      activeVoicesRef.current.delete(key);
      sendNoteOffForEntry(entry);
    }
    setActiveVoiceCount(0);
  }, [sendNoteOffForEntry]);

  const dispatchNote = useCallback(
    (note: ScheduledNoteDispatch) => {
      const key = `${note.trackId}:${note.midi}`;
      if (activeVoicesRef.current.has(key)) {
        releaseVoiceKey(key);
      }

      if (note.destination === "rmix-bae") {
        hostAudio.noteOn(note.midi, note.velocity, { channel: note.channel });
      } else {
        const msgs = buildNoteOnOscMessages(
          note.destination,
          note.midi,
          note.velocity,
          hostAudio.synthCount(),
        );
        for (const m of msgs) {
          void sendOsc(m.address, m.args);
        }
      }

      const timerId = setTimeout(() => {
        const live = activeVoicesRef.current.get(key);
        if (!live || live.timerId !== timerId) return;
        activeVoicesRef.current.delete(key);
        sendNoteOffForEntry(live);
        setActiveVoiceCount(activeVoicesRef.current.size);
      }, note.gateMs);

      activeVoicesRef.current.set(key, {
        destination: note.destination,
        channel: note.channel,
        midi: note.midi,
        timerId,
      });
      setActiveVoiceCount(activeVoicesRef.current.size);
    },
    [releaseVoiceKey, sendNoteOffForEntry],
  );

  const armWatchdog = useCallback(
    (intervalMs: number) => {
      if (watchdogRef.current !== null) {
        clearTimeout(watchdogRef.current);
      }
      const timeoutMs = computeWatchdogMs(intervalMs);
      watchdogRef.current = setTimeout(() => {
        watchdogRef.current = null;
        releaseAllActiveVoices();
        commitRuntime(markClockStopped(runtimeRef.current));
      }, timeoutMs);
    },
    [commitRuntime, releaseAllActiveVoices],
  );

  // Subscribe to TempoClock's 24 PPQ /tick and quarter-note /beat messages.
  useEffect(() => {
    const onTick = () => {
      const curParams = paramsRef.current;
      if (!curParams.followClock) return;
      const { nextState, notes } = advanceClockTick(
        runtimeRef.current,
        curParams,
        performance.now(),
      );
      commitRuntime(nextState);
      armWatchdog(nextState.lastTickIntervalMs);
      for (const n of notes) {
        dispatchNote(n);
      }
    };

    const onBeat = (_address: string, args: OscArg[]) => {
      const curParams = paramsRef.current;
      if (!curParams.followClock) return;
      const rawBeat = args[0]?.value;
      const beatNumber = typeof rawBeat === "number" && Number.isFinite(rawBeat) ? rawBeat : 1;
      const { nextState, notes } = handleClockBeat(
        runtimeRef.current,
        curParams,
        beatNumber,
        performance.now(),
      );
      commitRuntime(nextState);
      armWatchdog(nextState.lastTickIntervalMs);
      for (const n of notes) {
        dispatchNote(n);
      }
    };

    const unsubTick = subscribeOsc("/exoskeleton/clock/tick", onTick);
    const unsubBeat = subscribeOsc("/exoskeleton/clock/beat", onBeat);

    return () => {
      unsubTick();
      unsubBeat();
      if (watchdogRef.current !== null) {
        clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      releaseAllActiveVoices();
    };
  }, [armWatchdog, commitRuntime, dispatchNote, releaseAllActiveVoices]);

  const updateParams = useCallback(
    (patch: Partial<ClipSequencerParams>) => {
      api.updateParameters(patch);
    },
    [api],
  );

  const selectClip = useCallback(
    (trackIndex: number, sceneIndex: number) => {
      setSelectedStepIdx(0);
      updateParams({ selectedCell: { trackIndex, sceneIndex } });
    },
    [updateParams],
  );

  const onCellClick = useCallback(
    (trackIndex: number, sceneIndex: number) => {
      // Ensure shared Web Audio context can wake on user tap
      const ctx = hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      commitRuntime(queueCellToggle(runtimeRef.current, trackIndex, sceneIndex));
      selectClip(trackIndex, sceneIndex);
    },
    [commitRuntime, selectClip],
  );

  const onSceneLaunch = useCallback(
    (sceneIndex: number) => {
      const ctx = hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      commitRuntime(queueSceneLaunch(runtimeRef.current, paramsRef.current.tracks, sceneIndex));
      selectClip(paramsRef.current.selectedCell.trackIndex, sceneIndex);
    },
    [commitRuntime, selectClip],
  );

  const onStopAll = useCallback(() => {
    releaseAllActiveVoices();
    commitRuntime(clearAllPlayback(runtimeRef.current));
  }, [commitRuntime, releaseAllActiveVoices]);

  const onChangeDestination = useCallback(
    (trackIndex: number, dest: ClipDestination) => {
      const nextTracks = paramsRef.current.tracks.map((t, idx) =>
        idx === trackIndex ? { ...t, destination: dest } : t,
      );
      updateParams({ tracks: nextTracks });
    },
    [updateParams],
  );

  const selectedTrackIdx = Math.max(
    0,
    Math.min(params.tracks.length - 1, params.selectedCell.trackIndex),
  );
  const selectedSceneIdx = Math.max(
    0,
    Math.min(params.scenes.length - 1, params.selectedCell.sceneIndex),
  );
  const selectedTrack = params.tracks[selectedTrackIdx];
  const selectedClip = selectedTrack?.clips[selectedSceneIdx];
  const selectedRuntime = runtime.tracks[selectedTrackIdx];
  const clampedStepIdx = selectedClip
    ? Math.max(0, Math.min(selectedClip.steps.length - 1, selectedStepIdx))
    : 0;
  const activeStep = selectedClip?.steps[clampedStepIdx];

  const onToggleStep = useCallback(
    (stepIdx: number) => {
      setSelectedStepIdx(stepIdx);
      const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
        if (tIdx !== selectedTrackIdx) return t;
        return {
          ...t,
          clips: t.clips.map((c, sIdx) => {
            if (sIdx !== selectedSceneIdx) return c;
            return {
              ...c,
              steps: c.steps.map((st, i) => (i === stepIdx ? { ...st, on: !st.on } : st)),
            };
          }),
        };
      });
      updateParams({ tracks: nextTracks });
    },
    [selectedTrackIdx, selectedSceneIdx, updateParams],
  );

  const onShiftStepPitch = useCallback(
    (delta: number) => {
      const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
        if (tIdx !== selectedTrackIdx) return t;
        return {
          ...t,
          clips: t.clips.map((c, sIdx) => {
            if (sIdx !== selectedSceneIdx) return c;
            return {
              ...c,
              steps: c.steps.map((st, i) =>
                i === clampedStepIdx
                  ? { ...st, midi: Math.max(12, Math.min(120, st.midi + delta)) }
                  : st,
              ),
            };
          }),
        };
      });
      updateParams({ tracks: nextTracks });
    },
    [selectedTrackIdx, selectedSceneIdx, clampedStepIdx, updateParams],
  );

  const onToggleStepLength = useCallback(() => {
    if (!selectedTrack) return;
    const nextCount: 8 | 16 = selectedTrack.stepsCount === 16 ? 8 : 16;
    const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
      if (tIdx !== selectedTrackIdx) return t;
      return {
        ...t,
        stepsCount: nextCount,
        clips: t.clips.map((c) => ({
          ...c,
          steps: resizeClipSteps(c.steps, nextCount, c.steps[0]?.midi ?? 60),
        })),
      };
    });
    updateParams({ tracks: nextTracks });
  }, [selectedTrack, selectedTrackIdx, updateParams]);

  const onClearClip = useCallback(() => {
    const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
      if (tIdx !== selectedTrackIdx) return t;
      return {
        ...t,
        clips: t.clips.map((c, sIdx) =>
          sIdx === selectedSceneIdx
            ? { ...c, steps: c.steps.map((st) => ({ ...st, on: false })) }
            : c,
        ),
      };
    });
    updateParams({ tracks: nextTracks });
  }, [selectedTrackIdx, selectedSceneIdx, updateParams]);

  const onSeedClip = useCallback(() => {
    const starter = createStarterClipSequencerParams();
    const seedClip =
      starter.tracks[selectedTrackIdx % starter.tracks.length]?.clips[
        selectedSceneIdx % starter.scenes.length
      ];
    if (!seedClip) return;
    const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
      if (tIdx !== selectedTrackIdx) return t;
      return {
        ...t,
        clips: t.clips.map((c, sIdx) =>
          sIdx === selectedSceneIdx
            ? { ...c, steps: resizeClipSteps(seedClip.steps, t.stepsCount, 60) }
            : c,
        ),
      };
    });
    updateParams({ tracks: nextTracks });
  }, [selectedTrackIdx, selectedSceneIdx, updateParams]);

  const statusLabel = formatClockStatusLabel(runtime);
  const queuedAny = hasQueuedCells(runtime);

  return (
    <div
      className="clip-seq-root"
      data-panel-id={panelId}
      data-clock-running={runtime.clockRunning ? "true" : "false"}
      data-queued={queuedAny ? "true" : "false"}
      data-active-voices={activeVoiceCount}
      data-quantize={params.quantize}
    >
      <div className="clip-seq-scroll">
        <div className="clip-seq-header">
          <div className="clip-seq-status-group">
            <span
              className={`clip-seq-status${runtime.clockRunning ? " is-running" : ""}${queuedAny && !runtime.clockRunning ? " is-waiting" : ""}`}
              data-testid="clip-clock-status"
            >
              {statusLabel}
            </span>
            <span className="clip-seq-meta" data-testid="clip-quantize-pill">
              q:{params.quantize} · voices:{activeVoiceCount}
            </span>
          </div>

          <button
            type="button"
            className="clip-seq-stop-btn"
            data-testid="clip-stop-all"
            onClick={onStopAll}
            title="Stop all clips and release active notes"
          >
            Stop all
          </button>
        </div>

        <div className="clip-seq-grid" data-testid="clip-grid">
          <div className="clip-seq-grid-head">
            <div className="clip-seq-corner">Track</div>
            {params.scenes.map((sceneName, sIdx) => (
              <button
                key={sceneName}
                type="button"
                className="clip-seq-scene-btn"
                data-testid={`scene-launch-${sIdx}`}
                onClick={() => onSceneLaunch(sIdx)}
                title={`Queue all non-empty clips in ${sceneName}`}
              >
                <span className="clip-seq-scene-play">▶</span>
                <span className="clip-seq-scene-name">{sceneName}</span>
              </button>
            ))}
          </div>

          {params.tracks.map((track, tIdx) => {
            const tb = runtime.tracks[tIdx];
            return (
              <div key={track.id} className="clip-seq-row" data-testid={`track-row-${tIdx}`}>
                <div className="clip-seq-track-head">
                  <div className="clip-seq-track-title" title={track.name}>
                    {track.name}
                  </div>
                  <div className="clip-seq-track-controls">
                    <select
                      className="clip-seq-dest-select"
                      aria-label={`${track.name} destination`}
                      data-testid={`track-dest-${tIdx}`}
                      value={track.destination}
                      onChange={(e) =>
                        onChangeDestination(tIdx, normalizeDestination(e.target.value))
                      }
                    >
                      <option value="synth">synth</option>
                      <option value="rmix-bae">rmix</option>
                      <option value="osc">osc</option>
                    </select>
                    <span className="clip-seq-steps-badge">{track.stepsCount}</span>
                  </div>
                </div>

                {params.scenes.map((sceneName, sIdx) => {
                  const clip = track.clips[sIdx];
                  const empty = isClipEmpty(clip);
                  const state = getCellVisualState(tb, sIdx);
                  const isSelected = selectedTrackIdx === tIdx && selectedSceneIdx === sIdx;
                  const onCount = clip ? clip.steps.filter((s) => s.on).length : 0;
                  const stateTag =
                    state === "queued"
                      ? "queued"
                      : state === "playing"
                        ? "playing"
                        : state === "queued-stop"
                          ? "stopping"
                          : empty
                            ? "empty"
                            : `${onCount}/${track.stepsCount}`;

                  return (
                    <div
                      key={`${track.id}-${sceneName}`}
                      className={`clip-seq-cell is-${state}${empty ? " is-empty" : ""}${isSelected ? " is-selected" : ""}`}
                      data-testid={`clip-cell-${tIdx}-${sIdx}`}
                      data-state={state}
                      data-empty={empty ? "true" : "false"}
                      data-selected={isSelected ? "true" : "false"}
                    >
                      <button
                        type="button"
                        className="clip-seq-cell-main"
                        onClick={() => onCellClick(tIdx, sIdx)}
                        title={`${track.name} · ${clip?.name ?? sceneName} (${stateTag})`}
                      >
                        <span className="clip-seq-cell-name">{clip?.name ?? sceneName}</span>
                        <span className="clip-seq-cell-tag">{stateTag}</span>
                      </button>
                      <button
                        type="button"
                        className="clip-seq-cell-edit"
                        data-testid={`clip-edit-${tIdx}-${sIdx}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectClip(tIdx, sIdx);
                        }}
                        title={`Edit ${track.name} ${sceneName} pattern`}
                        aria-label={`Edit ${track.name} ${sceneName}`}
                      >
                        ✎
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {selectedTrack && selectedClip && (
          <section
            className="clip-seq-editor"
            data-testid="step-editor"
            aria-label="Step pattern editor"
          >
            <div className="clip-seq-editor-head">
              <div className="clip-seq-editor-title">
                <strong>{selectedTrack.name}</strong>
                <span>·</span>
                <span>{params.scenes[selectedSceneIdx]}</span>
                <span className="clip-seq-editor-clipname">({selectedClip.name})</span>
              </div>

              <div className="clip-seq-editor-actions">
                <div className="clip-seq-pitch-group" title="Pitch of selected step">
                  <button
                    type="button"
                    className="clip-seq-mini-btn"
                    data-testid="step-pitch-down"
                    onClick={() => onShiftStepPitch(-1)}
                  >
                    −
                  </button>
                  <span className="clip-seq-pitch-val" data-testid="step-pitch-label">
                    #{clampedStepIdx + 1}: {activeStep ? midiToNoteLabel(activeStep.midi) : "C4"}
                  </span>
                  <button
                    type="button"
                    className="clip-seq-mini-btn"
                    data-testid="step-pitch-up"
                    onClick={() => onShiftStepPitch(1)}
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  className="clip-seq-mini-btn"
                  data-testid="step-length-btn"
                  onClick={onToggleStepLength}
                  title="Switch track between 8 and 16 steps"
                >
                  {selectedTrack.stepsCount}st
                </button>
                <button
                  type="button"
                  className="clip-seq-mini-btn"
                  data-testid="step-seed-btn"
                  onClick={onSeedClip}
                  title="Restore starter pattern for this clip"
                >
                  Seed
                </button>
                <button
                  type="button"
                  className="clip-seq-mini-btn"
                  data-testid="step-clear-btn"
                  onClick={onClearClip}
                  title="Clear all steps in this clip"
                >
                  Clear
                </button>
              </div>
            </div>

            <div
              className={`clip-seq-steps${selectedTrack.stepsCount === 8 ? " is-8" : " is-16"}`}
              data-testid="step-strip"
            >
              {selectedClip.steps.map((step, idx) => {
                const isPlayingStep =
                  runtime.clockRunning &&
                  selectedRuntime?.playingScene === selectedSceneIdx &&
                  selectedRuntime.currentStep === idx;
                const isStepSelected = idx === clampedStepIdx;
                return (
                  <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length positional step grid (0..7 or 0..15)
                    key={idx}
                    type="button"
                    className={`clip-seq-step${step.on ? " is-on" : ""}${isPlayingStep ? " is-playhead" : ""}${isStepSelected ? " is-cursor" : ""}`}
                    data-testid={`step-btn-${idx}`}
                    data-on={step.on ? "true" : "false"}
                    data-playhead={isPlayingStep ? "true" : "false"}
                    onClick={() => onToggleStep(idx)}
                    title={`Step ${idx + 1} (${midiToNoteLabel(step.midi)})`}
                  >
                    <span className="clip-seq-step-num">{idx + 1}</span>
                    <span className="clip-seq-step-note">{midiToNoteLabel(step.midi)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
