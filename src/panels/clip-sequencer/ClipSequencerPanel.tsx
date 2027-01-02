import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { hostAudio } from "../../audio/host-audio.ts";
import {
  listSoundNodes,
  registerSoundNode,
  subscribeSoundNodes,
  updateSoundNode,
  type SoundNodeDescriptor,
} from "../../audio/signal-registry.ts";
import { subscribeOsc, sendOsc, type OscArg } from "../../osc/index.ts";
import {
  advanceClockTick,
  buildDestinationOptions,
  buildTargetOscMessages,
  clampMidi,
  clearAllPlayback,
  clearClipSteps,
  cloneClipPattern,
  computeWatchdogMs,
  createSequencerRuntimeState,
  createStarterClipSequencerParams,
  ensureRuntimeTracks,
  formatClockStatusLabel,
  formatStepNotesLabel,
  formatStepPitchDetail,
  getCellVisualState,
  handleClockBeat,
  hasQueuedCells,
  isClipEmpty,
  markClockStopped,
  normalizeClipSequencerParams,
  normalizeDestination,
  overdubNoteIntoClip,
  quantizeStepIndex,
  queueCellToggle,
  queueSceneLaunch,
  qwertyKeyToMidi,
  resizeClipSteps,
  undoClipTake,
  type ClipDestination,
  type ClipSequencerParams,
  type ClipTakeSnapshot,
  type OscMessageSpec,
  type ScheduledNoteDispatch,
  type SequencerRuntimeState,
} from "./sequencer-model.ts";
import "./ClipSequencerPanel.css";

const SESSION_DISPOSE_DELAY_MS = 150;

interface ActiveVoiceEntry {
  midi: number;
  hostAudioChannel: string | null;
  oscNoteOff: OscMessageSpec[];
  timerId: ReturnType<typeof setTimeout>;
}

interface HeldKeyEntry {
  midi: number;
  hostAudioChannel: string | null;
  oscNoteOff: OscMessageSpec[];
}

interface ClipSequencerSession {
  panelId: string;
  runtime: SequencerRuntimeState;
  recordArmed: boolean;
  takeSnapshot: ClipTakeSnapshot | null;
  selectedStepIdx: number;
  activeVoices: Map<string, ActiveVoiceEntry>;
  heldKeys: Map<string, HeldKeyEntry>;
  lastGateByVoice: Map<number, boolean>;
  recentPianoNote: { midi: number; atMs: number } | null;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
  disposeTimer: ReturnType<typeof setTimeout> | null;
  listeners: Set<() => void>;
}

const sessions = new Map<string, ClipSequencerSession>();

function notifySession(session: ClipSequencerSession) {
  for (const listener of [...session.listeners]) {
    listener();
  }
}

function acquireSequencerSession(panelId: string, trackCount: number): ClipSequencerSession {
  const existing = sessions.get(panelId);
  if (existing) {
    if (existing.disposeTimer !== null) {
      clearTimeout(existing.disposeTimer);
      existing.disposeTimer = null;
    }
    existing.runtime = ensureRuntimeTracks(existing.runtime, trackCount);
    return existing;
  }

  const created: ClipSequencerSession = {
    panelId,
    runtime: createSequencerRuntimeState(trackCount),
    recordArmed: false,
    takeSnapshot: null,
    selectedStepIdx: 0,
    activeVoices: new Map(),
    heldKeys: new Map(),
    lastGateByVoice: new Map(),
    recentPianoNote: null,
    watchdogTimer: null,
    disposeTimer: null,
    listeners: new Set(),
  };
  sessions.set(panelId, created);
  return created;
}

function releaseSessionOutputs(session: ClipSequencerSession) {
  if (session.watchdogTimer !== null) {
    clearTimeout(session.watchdogTimer);
    session.watchdogTimer = null;
  }
  for (const [key, entry] of [...session.activeVoices.entries()]) {
    clearTimeout(entry.timerId);
    session.activeVoices.delete(key);
    if (entry.hostAudioChannel !== null) {
      hostAudio.noteOff(entry.midi);
    } else {
      for (const m of entry.oscNoteOff) {
        void sendOsc(m.address, m.args);
      }
    }
  }
  for (const [k, entry] of [...session.heldKeys.entries()]) {
    session.heldKeys.delete(k);
    if (entry.hostAudioChannel !== null) {
      hostAudio.noteOff(entry.midi);
    } else {
      for (const m of entry.oscNoteOff) {
        void sendOsc(m.address, m.args);
      }
    }
  }
}

function releaseSequencerSession(panelId: string) {
  const session = sessions.get(panelId);
  if (!session) return;
  if (session.disposeTimer !== null) {
    clearTimeout(session.disposeTimer);
  }
  session.disposeTimer = setTimeout(() => {
    const current = sessions.get(panelId);
    if (!current || current.listeners.size > 0) return;
    releaseSessionOutputs(current);
    sessions.delete(panelId);
  }, SESSION_DISPOSE_DELAY_MS);
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === "function") {
    const ce = el.getAttribute("contenteditable");
    if (ce !== null && ce !== "false") return true;
  }
  return false;
}

export default function ClipSequencerPanel(
  props: IDockviewPanelProps<Partial<ClipSequencerParams>>,
) {
  const { api } = props;
  const panelId = api.id;
  const [, forceRender] = useReducer((c: number) => c + 1, 0);

  const params = useMemo(() => normalizeClipSequencerParams(props.params), [props.params]);
  const paramsRef = useRef<ClipSequencerParams>(params);
  paramsRef.current = params;

  const sessionRef = useRef<ClipSequencerSession | null>(null);
  if (!sessionRef.current || sessionRef.current.panelId !== panelId) {
    sessionRef.current = acquireSequencerSession(panelId, params.tracks.length);
  }
  const session = sessionRef.current;

  const seededRef = useRef(false);
  const [soundNodes, setSoundNodes] = useState<SoundNodeDescriptor[]>(() => listSoundNodes());
  const soundNodesRef = useRef<SoundNodeDescriptor[]>(soundNodes);
  soundNodesRef.current = soundNodes;

  const selfDispatchDepthRef = useRef<number>(0);

  const selectedTrackIdx = Math.max(
    0,
    Math.min(params.tracks.length - 1, params.selectedCell.trackIndex),
  );
  const selectedSceneIdx = Math.max(
    0,
    Math.min(params.scenes.length - 1, params.selectedCell.sceneIndex),
  );
  const selectedTrackIdxRef = useRef<number>(selectedTrackIdx);
  selectedTrackIdxRef.current = selectedTrackIdx;
  const selectedSceneIdxRef = useRef<number>(selectedSceneIdx);
  selectedSceneIdxRef.current = selectedSceneIdx;

  // Attach to module-level ClipSequencerSession (survives 150ms PanelPanes fromJSON remounts).
  useEffect(() => {
    const activeSession = acquireSequencerSession(panelId, paramsRef.current.tracks.length);
    sessionRef.current = activeSession;
    const onSessionUpdate = () => forceRender();
    activeSession.listeners.add(onSessionUpdate);
    forceRender();

    return () => {
      activeSession.listeners.delete(onSessionUpdate);
      if (activeSession.listeners.size === 0) {
        releaseSequencerSession(panelId);
      }
    };
  }, [panelId]);

  const commitRuntime = useCallback(
    (next: SequencerRuntimeState) => {
      session.runtime = next;
      notifySession(session);
    },
    [session],
  );

  const updateParams = useCallback(
    (patch: Partial<ClipSequencerParams>) => {
      const next = normalizeClipSequencerParams({ ...paramsRef.current, ...patch });
      paramsRef.current = next;
      api.updateParameters(patch);
    },
    [api],
  );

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

  // Discover live sound-maker panels from shared signal-registry.ts.
  useEffect(() => {
    const initial = listSoundNodes();
    soundNodesRef.current = initial;
    setSoundNodes(initial);
    return subscribeSoundNodes((nodes) => {
      soundNodesRef.current = nodes;
      setSoundNodes(nodes);
    });
  }, []);

  // Register clip-sequencer in signal-registry.ts and keep its params up to date.
  useEffect(() => {
    return registerSoundNode({
      panelId,
      kind: "clip-sequencer",
      title: "clips",
      params: paramsRef.current as unknown as Record<string, unknown>,
      updateParams: (patch) => updateParams(patch as Partial<ClipSequencerParams>),
    });
  }, [panelId, updateParams]);

  useEffect(() => {
    updateSoundNode(panelId, {
      params: params as unknown as Record<string, unknown>,
    });
  }, [panelId, params]);

  // Keep runtime track slots aligned if track list changes.
  useEffect(() => {
    const synced = ensureRuntimeTracks(session.runtime, params.tracks.length);
    if (synced !== session.runtime) {
      commitRuntime(synced);
    }
  }, [params.tracks.length, session, commitRuntime]);

  const sendOscSelfGuarded = useCallback((messages: readonly OscMessageSpec[]) => {
    if (messages.length === 0) return;
    selfDispatchDepthRef.current += 1;
    try {
      for (const m of messages) {
        void sendOsc(m.address, m.args);
      }
    } finally {
      selfDispatchDepthRef.current -= 1;
    }
  }, []);

  const releaseEntryOutput = useCallback(
    (midi: number, hostAudioChannel: string | null, oscNoteOff: readonly OscMessageSpec[]) => {
      if (hostAudioChannel !== null) {
        hostAudio.noteOff(midi);
        return;
      }
      sendOscSelfGuarded(oscNoteOff);
    },
    [sendOscSelfGuarded],
  );

  const releaseVoiceKey = useCallback(
    (key: string) => {
      const existing = session.activeVoices.get(key);
      if (!existing) return;
      clearTimeout(existing.timerId);
      session.activeVoices.delete(key);
      releaseEntryOutput(existing.midi, existing.hostAudioChannel, existing.oscNoteOff);
      notifySession(session);
    },
    [session, releaseEntryOutput],
  );

  const releaseAllActiveVoices = useCallback(() => {
    if (session.activeVoices.size === 0) return;
    for (const [key, entry] of [...session.activeVoices.entries()]) {
      clearTimeout(entry.timerId);
      session.activeVoices.delete(key);
      releaseEntryOutput(entry.midi, entry.hostAudioChannel, entry.oscNoteOff);
    }
    notifySession(session);
  }, [session, releaseEntryOutput]);

  const releaseAllHeldKeys = useCallback(() => {
    if (session.heldKeys.size === 0) return;
    for (const [k, entry] of [...session.heldKeys.entries()]) {
      session.heldKeys.delete(k);
      releaseEntryOutput(entry.midi, entry.hostAudioChannel, entry.oscNoteOff);
    }
  }, [session, releaseEntryOutput]);

  const dispatchNote = useCallback(
    (note: ScheduledNoteDispatch) => {
      const key = `${note.trackId}:${note.midi}`;
      if (session.activeVoices.has(key)) {
        releaseVoiceKey(key);
      }

      const synthCount = hostAudio.synthCount();
      const nodes = soundNodesRef.current;
      const onPlan = buildTargetOscMessages(note.destination, "note-on", note.midi, note.velocity, {
        synthCount,
        soundNodes: nodes,
        fallbackChannel: note.channel,
      });
      const offPlan = buildTargetOscMessages(note.destination, "note-off", note.midi, 100, {
        synthCount,
        soundNodes: nodes,
        fallbackChannel: note.channel,
      });

      if (onPlan.hostAudioChannel !== null) {
        hostAudio.noteOn(note.midi, note.velocity, { channel: onPlan.hostAudioChannel });
      } else {
        sendOscSelfGuarded(onPlan.osc);
      }

      const timerId = setTimeout(() => {
        const live = session.activeVoices.get(key);
        if (!live || live.timerId !== timerId) return;
        session.activeVoices.delete(key);
        releaseEntryOutput(live.midi, live.hostAudioChannel, live.oscNoteOff);
        notifySession(session);
      }, note.gateMs);

      session.activeVoices.set(key, {
        midi: note.midi,
        hostAudioChannel: onPlan.hostAudioChannel,
        oscNoteOff: offPlan.osc,
        timerId,
      });
      notifySession(session);
    },
    [session, releaseEntryOutput, releaseVoiceKey, sendOscSelfGuarded],
  );

  const armWatchdog = useCallback(
    (intervalMs: number) => {
      if (session.watchdogTimer !== null) {
        clearTimeout(session.watchdogTimer);
      }
      const timeoutMs = computeWatchdogMs(intervalMs);
      session.watchdogTimer = setTimeout(() => {
        session.watchdogTimer = null;
        releaseAllActiveVoices();
        commitRuntime(markClockStopped(session.runtime));
      }, timeoutMs);
    },
    [session, commitRuntime, releaseAllActiveVoices],
  );

  const recordIncomingNote = useCallback(
    (midi: number, velocity: number) => {
      if (!session.recordArmed) return;
      const curParams = paramsRef.current;
      const tIdx = Math.max(0, Math.min(curParams.tracks.length - 1, selectedTrackIdxRef.current));
      const sIdx = Math.max(0, Math.min(curParams.scenes.length - 1, selectedSceneIdxRef.current));
      const track = curParams.tracks[tIdx];
      const clip = track?.clips[sIdx];
      if (!track || !clip) return;

      const rt = session.runtime;
      const tb = rt.tracks[tIdx];
      // If recording into a selected clip other than the currently playing scene,
      // quantize from global tickCount instead of the other scene's currentStep.
      const rtForQuantize: SequencerRuntimeState =
        rt.clockRunning && tb && tb.playingScene !== null && tb.playingScene !== sIdx
          ? {
              ...rt,
              tracks: rt.tracks.map((slot, idx) =>
                idx === tIdx ? { ...slot, playingScene: null } : slot,
              ),
            }
          : rt;

      const stepIdx = quantizeStepIndex(
        rtForQuantize,
        tIdx,
        track.stepsCount,
        session.selectedStepIdx,
      );
      const updatedClip = overdubNoteIntoClip(clip, stepIdx, midi, velocity);
      const nextTracks = curParams.tracks.map((t, ti) =>
        ti !== tIdx
          ? t
          : {
              ...t,
              clips: t.clips.map((c, si) => (si !== sIdx ? c : updatedClip)),
            },
      );
      updateParams({ tracks: nextTracks });

      if (!rt.clockRunning) {
        session.selectedStepIdx = (stepIdx + 1) % track.stepsCount;
      } else {
        session.selectedStepIdx = stepIdx;
      }
      notifySession(session);
    },
    [session, updateParams],
  );

  // Subscribe to TempoClock's 24 PPQ /tick and /beat, plus live note inputs when Record is armed.
  useEffect(() => {
    const onTick = () => {
      const curParams = paramsRef.current;
      if (!curParams.followClock) return;
      const { nextState, notes } = advanceClockTick(session.runtime, curParams, performance.now());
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
        session.runtime,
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

    const onPianoNoteOn = (_address: string, args: OscArg[]) => {
      if (selfDispatchDepthRef.current > 0) return;
      const rawMidi = args[0]?.value;
      if (typeof rawMidi !== "number" || !Number.isFinite(rawMidi)) return;
      if (!session.recordArmed) return;
      const midi = clampMidi(Math.round(rawMidi));
      const rawVel = args[1]?.value;
      const velocity =
        typeof rawVel === "number" && Number.isFinite(rawVel)
          ? Math.max(1, Math.min(127, Math.round(rawVel)))
          : 100;
      session.recentPianoNote = { midi, atMs: performance.now() };
      recordIncomingNote(midi, velocity);
    };

    const onPlayerVoice = (_address: string, args: OscArg[]) => {
      if (selfDispatchDepthRef.current > 0) return;
      if (args.length < 2) return;
      const rawVoice = args[0]?.value;
      const voiceId =
        typeof rawVoice === "number" && Number.isFinite(rawVoice) ? Math.round(rawVoice) : 0;
      const gateArg = args[1];
      const gate =
        gateArg?.type === "bool"
          ? gateArg.value
          : typeof gateArg?.value === "number"
            ? gateArg.value !== 0
            : false;

      const prevGate = session.lastGateByVoice.get(voiceId) ?? false;
      session.lastGateByVoice.set(voiceId, gate);

      // Edge-trigger strictly on gate rising (false -> true) so continuous drags do not spam steps.
      if (!session.recordArmed || prevGate || !gate) return;

      const rawMidi = args[2]?.value;
      const midiFloat = typeof rawMidi === "number" && Number.isFinite(rawMidi) ? rawMidi : 60;
      const midi = clampMidi(Math.round(midiFloat));

      // ExpressivePlayer in "osc" mode emits /exoskeleton/piano/note-on immediately before /player/voice.
      const recent = session.recentPianoNote;
      if (recent && recent.midi === midi && performance.now() - recent.atMs < 10) {
        return;
      }

      const rawAmp = args[3]?.value;
      const amp = typeof rawAmp === "number" && Number.isFinite(rawAmp) ? rawAmp : 0.8;
      const velocity = Math.max(
        1,
        Math.min(127, Math.round(Math.max(0.1, Math.min(1, amp)) * 127)),
      );
      recordIncomingNote(midi, velocity);
    };

    const unsubTick = subscribeOsc("/exoskeleton/clock/tick", onTick);
    const unsubBeat = subscribeOsc("/exoskeleton/clock/beat", onBeat);
    const unsubPiano = subscribeOsc("/exoskeleton/piano/note-on", onPianoNoteOn);
    const unsubVoice = subscribeOsc("/exoskeleton/player/voice", onPlayerVoice);

    return () => {
      unsubTick();
      unsubBeat();
      unsubPiano();
      unsubVoice();
    };
  }, [session, armWatchdog, commitRuntime, dispatchNote, recordIncomingNote]);

  const selectClip = useCallback(
    (trackIndex: number, sceneIndex: number) => {
      if (
        trackIndex !== selectedTrackIdxRef.current ||
        sceneIndex !== selectedSceneIdxRef.current
      ) {
        session.recordArmed = false;
        session.takeSnapshot = null;
        session.lastGateByVoice.clear();
      }
      session.selectedStepIdx = 0;
      notifySession(session);
      updateParams({ selectedCell: { trackIndex, sceneIndex } });
    },
    [session, updateParams],
  );

  const onCellClick = useCallback(
    (trackIndex: number, sceneIndex: number) => {
      const ctx = hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      commitRuntime(queueCellToggle(session.runtime, trackIndex, sceneIndex));
      selectClip(trackIndex, sceneIndex);
    },
    [session, commitRuntime, selectClip],
  );

  const onSceneLaunch = useCallback(
    (sceneIndex: number) => {
      const ctx = hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      commitRuntime(queueSceneLaunch(session.runtime, paramsRef.current.tracks, sceneIndex));
      selectClip(paramsRef.current.selectedCell.trackIndex, sceneIndex);
    },
    [session, commitRuntime, selectClip],
  );

  const onStopAll = useCallback(() => {
    releaseAllActiveVoices();
    releaseAllHeldKeys();
    commitRuntime(clearAllPlayback(session.runtime));
  }, [session, commitRuntime, releaseAllActiveVoices, releaseAllHeldKeys]);

  const onChangeDestination = useCallback(
    (trackIndex: number, dest: ClipDestination) => {
      const nextTracks = paramsRef.current.tracks.map((t, idx) =>
        idx === trackIndex ? { ...t, destination: dest } : t,
      );
      updateParams({ tracks: nextTracks });
    },
    [updateParams],
  );

  const runtime = session.runtime;
  const recordArmed = session.recordArmed;
  const takeSnapshot = session.takeSnapshot;
  const activeVoiceCount = session.activeVoices.size;

  const selectedTrack = params.tracks[selectedTrackIdx];
  const selectedClip = selectedTrack?.clips[selectedSceneIdx];
  const selectedRuntime = runtime.tracks[selectedTrackIdx];
  const clampedStepIdx = selectedClip
    ? Math.max(0, Math.min(selectedClip.steps.length - 1, session.selectedStepIdx))
    : 0;
  session.selectedStepIdx = clampedStepIdx;
  const activeStep = selectedClip?.steps[clampedStepIdx];

  const canUndoTake = Boolean(
    takeSnapshot &&
      selectedTrack &&
      takeSnapshot.trackId === selectedTrack.id &&
      takeSnapshot.sceneIndex === selectedSceneIdx,
  );

  const onToggleRecord = useCallback(() => {
    if (session.recordArmed) {
      session.recordArmed = false;
      notifySession(session);
      return;
    }
    const curParams = paramsRef.current;
    const tIdx = Math.max(0, Math.min(curParams.tracks.length - 1, selectedTrackIdxRef.current));
    const sIdx = Math.max(0, Math.min(curParams.scenes.length - 1, selectedSceneIdxRef.current));
    const track = curParams.tracks[tIdx];
    const clip = track?.clips[sIdx];
    if (!track || !clip) return;

    session.takeSnapshot = {
      trackId: track.id,
      sceneIndex: sIdx,
      clip: cloneClipPattern(clip),
    };
    session.recordArmed = true;
    notifySession(session);
  }, [session]);

  const onUndoTake = useCallback(() => {
    const curParams = paramsRef.current;
    const tIdx = Math.max(0, Math.min(curParams.tracks.length - 1, selectedTrackIdxRef.current));
    const sIdx = Math.max(0, Math.min(curParams.scenes.length - 1, selectedSceneIdxRef.current));
    const track = curParams.tracks[tIdx];
    if (!track) return;

    const restoredTracks = undoClipTake(curParams.tracks, session.takeSnapshot, track.id, sIdx);
    if (!restoredTracks) return;
    updateParams({ tracks: restoredTracks });
    session.recordArmed = false;
    session.takeSnapshot = null;
    notifySession(session);
  }, [session, updateParams]);

  const onToggleStep = useCallback(
    (stepIdx: number) => {
      session.selectedStepIdx = stepIdx;
      notifySession(session);
      const nextTracks = paramsRef.current.tracks.map((t, tIdx) => {
        if (tIdx !== selectedTrackIdx) return t;
        return {
          ...t,
          clips: t.clips.map((c, sIdx) => {
            if (sIdx !== selectedSceneIdx) return c;
            return {
              ...c,
              steps: c.steps.map((st, i) => {
                if (i !== stepIdx) return st;
                const nextOn = !st.on;
                return {
                  on: nextOn,
                  midi: st.midi,
                  velocity: st.velocity,
                  ...(nextOn && st.notes && st.notes.length > 1 ? { notes: st.notes } : {}),
                };
              }),
            };
          }),
        };
      });
      updateParams({ tracks: nextTracks });
    },
    [session, selectedTrackIdx, selectedSceneIdx, updateParams],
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
              steps: c.steps.map((st, i) => {
                if (i !== clampedStepIdx) return st;
                const nextMidi = clampMidi(st.midi + delta);
                return {
                  ...st,
                  midi: nextMidi,
                  ...(st.notes && st.notes.length > 1
                    ? {
                        notes: st.notes.map((n) => ({
                          midi: clampMidi(n.midi + delta),
                          velocity: n.velocity,
                        })),
                      }
                    : {}),
                };
              }),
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
        clips: t.clips.map((c, sIdx) => (sIdx === selectedSceneIdx ? clearClipSteps(c) : c)),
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

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isEditableKeyboardTarget(e.target)) return;
      const midi = qwertyKeyToMidi(e.key);
      if (midi === null) return;
      e.preventDefault();
      const normKey = e.key.toLowerCase();
      if (session.heldKeys.has(normKey)) return;

      const ctx = hostAudio.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }

      const curParams = paramsRef.current;
      const track = curParams.tracks[selectedTrackIdxRef.current];
      if (track) {
        const synthCount = hostAudio.synthCount();
        const nodes = soundNodesRef.current;
        const onPlan = buildTargetOscMessages(track.destination, "note-on", midi, 100, {
          synthCount,
          soundNodes: nodes,
          fallbackChannel: track.channel,
        });
        const offPlan = buildTargetOscMessages(track.destination, "note-off", midi, 100, {
          synthCount,
          soundNodes: nodes,
          fallbackChannel: track.channel,
        });
        if (onPlan.hostAudioChannel !== null) {
          hostAudio.noteOn(midi, 100, { channel: onPlan.hostAudioChannel });
        } else {
          sendOscSelfGuarded(onPlan.osc);
        }
        session.heldKeys.set(normKey, {
          midi,
          hostAudioChannel: onPlan.hostAudioChannel,
          oscNoteOff: offPlan.osc,
        });
      }

      if (session.recordArmed) {
        recordIncomingNote(midi, 100);
      }
    },
    [session, recordIncomingNote, sendOscSelfGuarded],
  );

  const onKeyUp = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const normKey = e.key.toLowerCase();
      const held = session.heldKeys.get(normKey);
      if (!held) return;
      session.heldKeys.delete(normKey);
      releaseEntryOutput(held.midi, held.hostAudioChannel, held.oscNoteOff);
    },
    [session, releaseEntryOutput],
  );

  const statusLabel = formatClockStatusLabel(runtime);
  const queuedAny = hasQueuedCells(runtime);

  return (
    <div
      className="clip-seq-root"
      role="application"
      aria-label="Clip sequencer"
      data-panel-id={panelId}
      data-clock-running={runtime.clockRunning ? "true" : "false"}
      data-queued={queuedAny ? "true" : "false"}
      data-active-voices={activeVoiceCount}
      data-quantize={params.quantize}
      data-record-armed={recordArmed ? "true" : "false"}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: panel container handles focused QWERTY note input for preview and live quantized recording
      tabIndex={0}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          releaseAllHeldKeys();
        }
      }}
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
            const destOptions = buildDestinationOptions(soundNodes, track.destination);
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
                      {destOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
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
                <button
                  type="button"
                  className={`clip-seq-mini-btn clip-seq-record-btn${recordArmed ? " is-armed" : ""}`}
                  data-testid="clip-record-toggle"
                  aria-pressed={recordArmed}
                  onClick={onToggleRecord}
                  title="Arm live quantized overdub recording (from expressive player, piano, or QWERTY keys)"
                >
                  {recordArmed ? "● Rec" : "○ Record"}
                </button>
                <button
                  type="button"
                  className="clip-seq-mini-btn"
                  data-testid="clip-undo-take"
                  disabled={!canUndoTake}
                  onClick={onUndoTake}
                  title="Restore clip to before the armed take"
                >
                  Undo take
                </button>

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
                    #{clampedStepIdx + 1}: {activeStep ? formatStepPitchDetail(activeStep) : "C4"}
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
                  data-testid="clip-clear-btn"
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
                const stepLabel = formatStepNotesLabel(step);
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
                    title={`Step ${idx + 1} (${formatStepPitchDetail(step)})`}
                  >
                    <span className="clip-seq-step-num">{idx + 1}</span>
                    <span className="clip-seq-step-note">{stepLabel}</span>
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
