import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hostAudio, midiToFrequency } from "../../audio/host-audio.ts";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { sendOsc } from "../../osc/index.ts";
import { createDirectBusAudio, type DirectBusAudio } from "./player-audio.ts";
import {
  PLAYER_DESTINATIONS,
  PLAYER_SCALES,
  clamp01,
  createOscVoiceTracker,
  getScaleGridLines,
  isEditableTarget,
  keyboardEventToMidi,
  midiToNoteName,
  normalizePlayerDestination,
  normalizePlayerParams,
  normalizePlayerScale,
  stepGlideMidi,
  stepOctaveOffset,
  xToMidi,
  yToExpression,
  type ExpressivePlayerParams,
  type PlayerDestination,
} from "./player-surface.ts";
import "./ExpressivePlayerPanel.css";

interface ActivePointerVoice {
  pointerId: number;
  voiceId: number;
  targetMidi: number;
  currentMidi: number;
  amplitude: number;
  timbre: number;
  normX: number;
  normY: number;
}

interface ActiveKeyVoice {
  key: string;
  voiceId: number;
  midi: number;
}

interface CursorVisual {
  voiceId: number;
  normX: number;
  normY: number;
  midi: number;
  label: string;
}

export default function ExpressivePlayerPanel(
  props: IDockviewPanelProps<Partial<ExpressivePlayerParams>>,
) {
  const { api } = props;
  const panelId = api.id;

  const params = useMemo(() => normalizePlayerParams(props.params), [props.params]);
  const paramsRef = useRef<ExpressivePlayerParams>(params);
  paramsRef.current = params;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const directAudioRef = useRef<DirectBusAudio | null>(null);
  const oscTrackerRef = useRef(createOscVoiceTracker());
  const seededParamsRef = useRef(false);

  const activePointersRef = useRef<Map<number, ActivePointerVoice>>(new Map());
  const heldKeysRef = useRef<Map<string, ActiveKeyVoice>>(new Map());
  const prevDestinationRef = useRef<PlayerDestination>(params.destination);

  const [octaveOffset, setOctaveOffset] = useState(params.octaveOffset);
  const octaveRef = useRef(params.octaveOffset);
  octaveRef.current = octaveOffset;

  useEffect(() => {
    setOctaveOffset((prev) => (prev === params.octaveOffset ? prev : params.octaveOffset));
    octaveRef.current = params.octaveOffset;
  }, [params.octaveOffset]);

  const [cursors, setCursors] = useState<CursorVisual[]>([]);
  const [heldKeyCount, setHeldKeyCount] = useState(0);
  const [readout, setReadout] = useState<string>("Slide or press A–;");

  // Seed default params once so R3 panels show exact values immediately.
  useEffect(() => {
    if (seededParamsRef.current) return;
    seededParamsRef.current = true;
    if (props.params?.destination === undefined || props.params?.scale === undefined) {
      api.updateParameters(paramsRef.current);
    }
  }, [api, props.params?.destination, props.params?.scale]);

  // Mount direct hostAudio voice engine (used when destination === "rmix-bae").
  useEffect(() => {
    const engine = createDirectBusAudio({
      audioChannel: paramsRef.current.audioChannel,
      monitor: paramsRef.current.monitor,
    });
    directAudioRef.current = engine;
    return () => {
      engine.dispose();
      directAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    directAudioRef.current?.updateSettings({
      audioChannel: params.audioChannel,
      monitor: params.monitor,
    });
  }, [params.audioChannel, params.monitor]);

  // Register in shared signal-registry.ts for Sound Suite routing discovery.
  useEffect(() => {
    return registerSoundNode({
      panelId,
      kind: "expressive-player",
      title: "player",
      params: paramsRef.current as unknown as Record<string, unknown>,
      updateParams: (patch) => api.updateParameters(patch),
    });
  }, [panelId, api]);

  useEffect(() => {
    updateSoundNode(panelId, {
      params: params as unknown as Record<string, unknown>,
    });
  }, [panelId, params]);

  const wakeAudioContext = useCallback(() => {
    const ctx = hostAudio.ensureContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        /* awaiting browser gesture */
      });
    }
  }, []);

  const syncVisuals = useCallback(() => {
    const nextCursors: CursorVisual[] = [];
    for (const v of activePointersRef.current.values()) {
      nextCursors.push({
        voiceId: v.voiceId,
        normX: v.normX,
        normY: v.normY,
        midi: v.currentMidi,
        label: midiToNoteName(v.currentMidi),
      });
    }
    setCursors(nextCursors);
    setHeldKeyCount(heldKeysRef.current.size);

    if (nextCursors.length > 0) {
      const lead = nextCursors[nextCursors.length - 1];
      const hz = Math.round(midiToFrequency(lead.midi));
      setReadout(`${midiToNoteName(lead.midi)} · ${hz} Hz`);
    } else if (heldKeysRef.current.size > 0) {
      const entries = [...heldKeysRef.current.values()];
      const lead = entries[entries.length - 1];
      const hz = Math.round(midiToFrequency(lead.midi));
      setReadout(`${midiToNoteName(lead.midi)} · ${hz} Hz`);
    } else {
      setReadout("Slide or press A–;");
    }
  }, []);

  const dispatchToDestination = useCallback(
    (
      dest: PlayerDestination,
      voiceId: number,
      gate: boolean,
      midiFloat: number,
      amplitude: number,
      timbre: number,
    ) => {
      if (dest === "synth") {
        void sendOsc("/exoskeleton/player/voice", [
          { type: "int", value: voiceId },
          { type: "bool", value: gate },
          { type: "float", value: midiFloat },
          { type: "float", value: gate ? amplitude : 0 },
          { type: "float", value: timbre },
        ]);
        return;
      }
      if (dest === "rmix-bae") {
        directAudioRef.current?.setVoice(voiceId, gate, midiFloat, amplitude, timbre);
        return;
      }
      // "osc": emits /exoskeleton/piano/note-on + note-off (with integer-MIDI dedup) + /exoskeleton/player/voice
      const messages = oscTrackerRef.current.updateVoice(
        voiceId,
        gate,
        midiFloat,
        amplitude,
        timbre,
      );
      for (const msg of messages) {
        void sendOsc(msg.address, msg.args);
      }
    },
    [],
  );

  const releaseAllPointers = useCallback(
    (targetDest: PlayerDestination = paramsRef.current.destination) => {
      if (activePointersRef.current.size === 0) return;
      for (const v of [...activePointersRef.current.values()]) {
        dispatchToDestination(targetDest, v.voiceId, false, v.currentMidi, 0, v.timbre);
      }
      activePointersRef.current.clear();
      syncVisuals();
    },
    [dispatchToDestination, syncVisuals],
  );

  const releaseAllKeys = useCallback(
    (targetDest: PlayerDestination = paramsRef.current.destination) => {
      if (heldKeysRef.current.size === 0) return;
      for (const k of [...heldKeysRef.current.values()]) {
        dispatchToDestination(targetDest, k.voiceId, false, k.midi, 0, 0.5);
      }
      heldKeysRef.current.clear();
      syncVisuals();
    },
    [dispatchToDestination, syncVisuals],
  );

  const releaseAll = useCallback(
    (targetDest: PlayerDestination = paramsRef.current.destination) => {
      releaseAllPointers(targetDest);
      releaseAllKeys(targetDest);
      const leftover = oscTrackerRef.current.releaseAll();
      for (const msg of leftover) {
        void sendOsc(msg.address, msg.args);
      }
      directAudioRef.current?.allNotesOff(false);
    },
    [releaseAllPointers, releaseAllKeys],
  );

  // Release voices cleanly when destination switches so nothing hangs on the previous destination.
  useEffect(() => {
    const prev = prevDestinationRef.current;
    if (prev !== params.destination) {
      releaseAll(prev);
      prevDestinationRef.current = params.destination;
    }
  }, [params.destination, releaseAll]);

  // Release all voices on visibility loss, window blur, and component unmount.
  useEffect(() => {
    const onWindowBlur = () => releaseAll();
    const visSub = api.onDidVisibilityChange((ev) => {
      if (!ev.isVisible) releaseAll();
    });
    const onDocVis = () => {
      if (typeof document !== "undefined" && document.hidden) {
        releaseAll();
      }
    };
    window.addEventListener("blur", onWindowBlur);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onDocVis);
    }
    return () => {
      visSub.dispose();
      window.removeEventListener("blur", onWindowBlur);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVis);
      }
      releaseAll();
    };
  }, [api, releaseAll]);

  const allocatePointerVoiceId = useCallback((): number => {
    const used = new Set<number>();
    for (const v of activePointersRef.current.values()) used.add(v.voiceId);
    for (let id = 0; id < 8; id++) {
      if (!used.has(id)) return id;
    }
    return activePointersRef.current.size % 8;
  }, []);

  const allocateKeyVoiceId = useCallback((): number => {
    const used = new Set<number>();
    for (const k of heldKeysRef.current.values()) used.add(k.voiceId);
    for (let id = 8; id < 16; id++) {
      if (!used.has(id)) return id;
    }
    return 8 + (heldKeysRef.current.size % 8);
  }, []);

  const pointToSurfaceCoords = useCallback((clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { normX: 0.5, normY: 0.5 };
    const rect = el.getBoundingClientRect();
    const normX = clamp01((clientX - rect.left) / Math.max(1, rect.width));
    const normY = clamp01(1 - (clientY - rect.top) / Math.max(1, rect.height));
    return { normX, normY };
  }, []);

  const onStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      wakeAudioContext();
      stageRef.current?.focus({ preventScroll: true });

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* capture unavailable */
      }

      const { normX, normY } = pointToSurfaceCoords(e.clientX, e.clientY);
      const cur = paramsRef.current;
      const targetMidi = xToMidi(normX, cur.minMidi, cur.maxMidi, cur.scale, cur.snapStrength);
      const { amplitude, timbre } = yToExpression(normY);

      const existing = activePointersRef.current.get(e.pointerId);
      const voiceId = existing ? existing.voiceId : allocatePointerVoiceId();

      const voice: ActivePointerVoice = {
        pointerId: e.pointerId,
        voiceId,
        targetMidi,
        currentMidi: targetMidi,
        amplitude,
        timbre,
        normX,
        normY,
      };
      activePointersRef.current.set(e.pointerId, voice);
      dispatchToDestination(
        cur.destination,
        voice.voiceId,
        true,
        voice.currentMidi,
        voice.amplitude,
        voice.timbre,
      );
      syncVisuals();
    },
    [
      wakeAudioContext,
      pointToSurfaceCoords,
      allocatePointerVoiceId,
      dispatchToDestination,
      syncVisuals,
    ],
  );

  const onStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const voice = activePointersRef.current.get(e.pointerId);
      if (!voice) return;
      const { normX, normY } = pointToSurfaceCoords(e.clientX, e.clientY);
      const cur = paramsRef.current;
      const targetMidi = xToMidi(normX, cur.minMidi, cur.maxMidi, cur.scale, cur.snapStrength);
      const { amplitude, timbre } = yToExpression(normY);

      voice.normX = normX;
      voice.normY = normY;
      voice.targetMidi = targetMidi;
      voice.amplitude = amplitude;
      voice.timbre = timbre;

      if (cur.glide <= 0.001) {
        voice.currentMidi = targetMidi;
      } else {
        voice.currentMidi = stepGlideMidi(voice.currentMidi, targetMidi, cur.glide, 1 / 60);
      }

      dispatchToDestination(
        cur.destination,
        voice.voiceId,
        true,
        voice.currentMidi,
        voice.amplitude,
        voice.timbre,
      );
      syncVisuals();
    },
    [pointToSurfaceCoords, dispatchToDestination, syncVisuals],
  );

  const onStagePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const voice = activePointersRef.current.get(e.pointerId);
      if (!voice) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* ignore */
      }
      activePointersRef.current.delete(e.pointerId);
      dispatchToDestination(
        paramsRef.current.destination,
        voice.voiceId,
        false,
        voice.currentMidi,
        0,
        voice.timbre,
      );
      syncVisuals();
    },
    [dispatchToDestination, syncVisuals],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isEditableTarget(e.target as HTMLElement)) return;

      const k = e.key.toLowerCase();
      if (k === "z" || k === "x") {
        e.preventDefault();
        releaseAllKeys();
        const nextOct = stepOctaveOffset(octaveRef.current, k === "z" ? -1 : 1);
        octaveRef.current = nextOct;
        setOctaveOffset(nextOct);
        api.updateParameters({ octaveOffset: nextOct });
        return;
      }

      const midi = keyboardEventToMidi(k, octaveRef.current);
      if (midi === null) return;
      e.preventDefault();
      if (heldKeysRef.current.has(k)) return;

      wakeAudioContext();
      const voiceId = allocateKeyVoiceId();
      heldKeysRef.current.set(k, { key: k, voiceId, midi });
      dispatchToDestination(paramsRef.current.destination, voiceId, true, midi, 0.82, 0.58);
      syncVisuals();
    },
    [releaseAllKeys, wakeAudioContext, allocateKeyVoiceId, dispatchToDestination, syncVisuals],
  );

  const handleKeyUp = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const k = e.key.toLowerCase();
      const active = heldKeysRef.current.get(k);
      if (!active) return;
      heldKeysRef.current.delete(k);
      dispatchToDestination(
        paramsRef.current.destination,
        active.voiceId,
        false,
        active.midi,
        0,
        0.58,
      );
      syncVisuals();
    },
    [dispatchToDestination, syncVisuals],
  );

  // Combined RAF loop:
  // 1) Cross-destination pitch glide interpolation while pointer voices are held
  // 2) Live oscilloscope waveform read from hostAudio.getChannelAnalyser(audioChannel)
  // Pauses completely when !api.isVisible || document.hidden.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    let rafId = 0;
    let tabVisible = api.isVisible;
    let lastTs = performance.now();
    const buffer = new Float32Array(2048);

    const frame = (ts: number) => {
      rafId = 0;
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (!tabVisible || !docVisible) return;

      rafId = requestAnimationFrame(frame);
      const dt = Math.min(0.1, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      // Step cross-destination glide for any held pointers converging to targetMidi
      const curParams = paramsRef.current;
      let glidedAny = false;
      for (const v of activePointersRef.current.values()) {
        if (Math.abs(v.targetMidi - v.currentMidi) > 1e-4) {
          v.currentMidi = stepGlideMidi(v.currentMidi, v.targetMidi, curParams.glide, dt);
          dispatchToDestination(
            curParams.destination,
            v.voiceId,
            true,
            v.currentMidi,
            v.amplitude,
            v.timbre,
          );
          glidedAny = true;
        }
      }
      if (glidedAny) {
        syncVisuals();
      }

      // Draw live oscilloscope from hostAudio channel analyser
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx2d.clearRect(0, 0, w, h);

      // Center midline
      ctx2d.strokeStyle = "rgba(251, 113, 133, 0.14)";
      ctx2d.lineWidth = Math.max(1, dpr);
      ctx2d.beginPath();
      ctx2d.moveTo(0, h / 2);
      ctx2d.lineTo(w, h / 2);
      ctx2d.stroke();

      const analyser = hostAudio.getChannelAnalyser(curParams.audioChannel);
      if (!analyser || typeof analyser.getFloatTimeDomainData !== "function") return;

      const sampleBuf =
        analyser.fftSize === buffer.length ? buffer : new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(sampleBuf);

      // Check signal energy for subtle glow boost when live audio is flowing
      let peak = 0;
      for (let i = 0; i < sampleBuf.length; i++) {
        const a = Math.abs(sampleBuf[i]);
        if (a > peak) peak = a;
      }

      ctx2d.strokeStyle = peak > 0.005 ? "rgba(251, 113, 133, 0.92)" : "rgba(251, 113, 133, 0.35)";
      ctx2d.lineWidth = (peak > 0.005 ? 2.2 : 1.3) * dpr;
      ctx2d.beginPath();
      const slice = w / Math.max(1, sampleBuf.length - 1);
      for (let i = 0; i < sampleBuf.length; i++) {
        const x = i * slice;
        const y = (1 - Math.max(-1, Math.min(1, sampleBuf[i])) * 0.85) * h * 0.5;
        if (i === 0) ctx2d.moveTo(x, y);
        else ctx2d.lineTo(x, y);
      }
      ctx2d.stroke();
    };

    const syncRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (tabVisible && docVisible) {
        if (rafId === 0) {
          lastTs = performance.now();
          rafId = requestAnimationFrame(frame);
        }
      } else if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    syncRunning();
    const visSub = api.onDidVisibilityChange((ev) => {
      tabVisible = ev.isVisible;
      syncRunning();
    });
    const onDocVis = () => syncRunning();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onDocVis);
    }

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      visSub.dispose();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVis);
      }
    };
  }, [api, dispatchToDestination, syncVisuals]);

  const gridLines = useMemo(
    () => getScaleGridLines(params.minMidi, params.maxMidi, params.scale),
    [params.minMidi, params.maxMidi, params.scale],
  );

  const updateParam = useCallback(
    <K extends keyof ExpressivePlayerParams>(key: K, value: ExpressivePlayerParams[K]) => {
      api.updateParameters({ [key]: value });
    },
    [api],
  );

  const shiftOctave = useCallback(
    (delta: number) => {
      releaseAllKeys();
      const next = stepOctaveOffset(octaveRef.current, delta);
      octaveRef.current = next;
      setOctaveOffset(next);
      api.updateParameters({ octaveOffset: next });
      stageRef.current?.focus({ preventScroll: true });
    },
    [api, releaseAllKeys],
  );

  return (
    <div
      ref={rootRef}
      className="exo-player-root"
      data-panel-id={panelId}
      data-destination={params.destination}
      data-scale={params.scale}
      data-active-voices={cursors.length + heldKeyCount}
    >
      <div className="exo-player-scroll">
        <div className="exo-player-bar">
          <label className="exo-player-field">
            <span className="exo-player-field__label">To</span>
            <select
              className="exo-player-select"
              aria-label="Destination"
              data-testid="player-dest-select"
              value={params.destination}
              onChange={(e) =>
                updateParam("destination", normalizePlayerDestination(e.target.value))
              }
            >
              {PLAYER_DESTINATIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>

          <label className="exo-player-field">
            <span className="exo-player-field__label">Scale</span>
            <select
              className="exo-player-select"
              aria-label="Scale"
              data-testid="player-scale-select"
              value={params.scale}
              onChange={(e) => updateParam("scale", normalizePlayerScale(e.target.value))}
            >
              {PLAYER_SCALES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          {/* biome-ignore lint/a11y/useSemanticElements: div with role="group" avoids fieldset layout quirks */}
          <div className="exo-player-oct" role="group" aria-label="Keyboard octave">
            <button
              type="button"
              className="exo-player-btn exo-player-btn--compact"
              data-testid="player-oct-down"
              onClick={() => shiftOctave(-1)}
              title="Octave down (Z)"
            >
              −
            </button>
            <span className="exo-player-oct__val" data-testid="player-oct-val">
              Oct {octaveOffset >= 0 ? `+${octaveOffset}` : octaveOffset}
            </span>
            <button
              type="button"
              className="exo-player-btn exo-player-btn--compact"
              data-testid="player-oct-up"
              onClick={() => shiftOctave(1)}
              title="Octave up (X)"
            >
              +
            </button>
          </div>

          <span className="exo-player-readout" data-testid="player-readout">
            {readout}
          </span>

          <button
            type="button"
            className="exo-player-btn exo-player-btn--quiet"
            data-testid="player-panic-btn"
            onClick={() => releaseAll()}
            title="Release all active touches and keys"
          >
            All off
          </button>
        </div>

        <div
          ref={stageRef}
          className="exo-player-stage"
          data-testid="player-stage"
          role="application"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: continuous instrument stage accepts QWERTY performance keys
          tabIndex={0}
          aria-label="Continuous pitch and expression surface"
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
          onLostPointerCapture={onStagePointerUp}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              releaseAllKeys();
            }
          }}
        >
          <canvas
            ref={canvasRef}
            className="exo-player-scope-canvas"
            data-testid="player-scope-canvas"
          />

          <div className="exo-player-grid" aria-hidden="true">
            {gridLines.map((line) => (
              <div
                key={line.midi}
                className={`exo-player-grid__line${line.isRoot ? " is-root" : ""}`}
                style={{ left: `${line.normX * 100}%` }}
              >
                <span className="exo-player-grid__label">{line.label}</span>
              </div>
            ))}
          </div>

          <div className="exo-player-axes" aria-hidden="true">
            <span>↑ volume &amp; timbre</span>
            <span>
              {midiToNoteName(params.minMidi)} → {midiToNoteName(params.maxMidi)}
            </span>
          </div>

          {cursors.map((c) => (
            <div
              key={c.voiceId}
              className="exo-player-cursor"
              style={{
                left: `${c.normX * 100}%`,
                top: `${(1 - c.normY) * 100}%`,
              }}
            >
              <span className="exo-player-cursor__ring" />
              <span className="exo-player-cursor__tag">{c.label}</span>
            </div>
          ))}
        </div>

        <div className="exo-player-footer">
          <span>
            keys: <code>A W S E D F T G Y H U J K O L P ;</code> · oct <code>Z</code>/<code>X</code>
          </span>
          <span>
            bus: {params.audioChannel} · glide: {Math.round(params.glide * 1000)}ms
          </span>
        </div>
      </div>
    </div>
  );
}
