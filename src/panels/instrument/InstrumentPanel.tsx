import type { IDockviewPanelProps } from "dockview-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { hostAudio } from "../../audio/host-audio.ts";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import {
  createInstrumentEngine,
  type InstrumentEngine,
  type InstrumentEngineStatus,
} from "./instrument-engine.ts";
import { describeInstrumentPanel, parseInstrumentOscMessage } from "./instrument-osc.ts";
import {
  buildInstrumentDescriptor,
  getInstrumentPresetMeta,
  INSTRUMENT_PRESETS,
  normalizeInstrumentParams,
  ROOT_NOTE_OPTIONS,
  type InstrumentMacroName,
  type InstrumentParams,
  type InstrumentPresetId,
} from "./soundfonts.ts";
import "./InstrumentPanel.css";

const AUDITION_NOTES = [60, 64, 67];
const SESSION_DISPOSE_DELAY_MS = 150;

interface InstrumentSession {
  panelId: string;
  engine: InstrumentEngine;
  releaseSynthConsumer: () => void;
  auditionHeld: boolean;
  sampleName: string;
  status: InstrumentEngineStatus;
  sampleError: string | null;
  disposeTimer: ReturnType<typeof setTimeout> | null;
  listeners: Set<() => void>;
}

const sessions = new Map<string, InstrumentSession>();

function notifySession(session: InstrumentSession) {
  for (const listener of [...session.listeners]) {
    listener();
  }
}

function acquireInstrumentSession(
  panelId: string,
  initialParams: InstrumentParams,
): InstrumentSession {
  const existing = sessions.get(panelId);
  if (existing) {
    if (existing.disposeTimer !== null) {
      clearTimeout(existing.disposeTimer);
      existing.disposeTimer = null;
    }
    existing.engine.updateParams(initialParams);
    return existing;
  }

  const releaseSynthConsumer = hostAudio.retainSynthConsumer();
  let session!: InstrumentSession;

  const engine = createInstrumentEngine(initialParams, {
    onStatusChange: (nextStatus) => {
      if (!session) return;
      session.status = nextStatus;
      notifySession(session);
    },
  });

  session = {
    panelId,
    engine,
    releaseSynthConsumer,
    auditionHeld: false,
    sampleName: initialParams.sampleName,
    status: engine.getStatus(),
    sampleError: null,
    disposeTimer: null,
    listeners: new Set(),
  };

  sessions.set(panelId, session);
  return session;
}

function releaseInstrumentSession(panelId: string) {
  const session = sessions.get(panelId);
  if (!session) return;
  if (session.disposeTimer !== null) {
    clearTimeout(session.disposeTimer);
  }
  session.disposeTimer = setTimeout(() => {
    const current = sessions.get(panelId);
    if (!current || current.listeners.size > 0) return;
    current.auditionHeld = false;
    current.engine.dispose();
    current.releaseSynthConsumer();
    sessions.delete(panelId);
  }, SESSION_DISPOSE_DELAY_MS);
}

function formatMacroReadout(id: InstrumentMacroName, value: number): string {
  if (id === "detune") {
    const cents = Math.round((value - 0.5) * 100);
    return cents > 0 ? `+${cents}c` : `${cents}c`;
  }
  return `${Math.round(value * 100)}%`;
}

export default function InstrumentPanel(props: IDockviewPanelProps<Partial<InstrumentParams>>) {
  const { api } = props;
  const panelId = api.id;
  const [, forceRender] = useReducer((c: number) => c + 1, 0);

  const params = useMemo(() => normalizeInstrumentParams(props.params), [props.params]);
  const paramsRef = useRef<InstrumentParams>(params);
  paramsRef.current = params;

  const sessionRef = useRef<InstrumentSession | null>(null);
  if (!sessionRef.current || sessionRef.current.panelId !== panelId) {
    sessionRef.current = acquireInstrumentSession(panelId, params);
  }
  const session = sessionRef.current;

  const panelNodeRef = useRef<OscNode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const seededParamsRef = useRef(false);

  const [meterLevel, setMeterLevel] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const descriptor = useMemo(
    () => buildInstrumentDescriptor(params, session.status.zoneCount),
    [params, session.status.zoneCount],
  );

  // Seed missing default keys on initial mount so nested Dockview control panes have exact values.
  useEffect(() => {
    if (seededParamsRef.current) return;
    seededParamsRef.current = true;
    if (props.params?.presetId === undefined || props.params?.brightness === undefined) {
      api.updateParameters(paramsRef.current);
    }
  }, [api, props.params?.presetId, props.params?.brightness]);

  // Attach to module-level InstrumentSession (survives 150ms PanelPanes fromJSON remounts).
  useEffect(() => {
    const activeSession = acquireInstrumentSession(panelId, paramsRef.current);
    sessionRef.current = activeSession;
    const onSessionUpdate = () => forceRender();
    activeSession.listeners.add(onSessionUpdate);
    activeSession.status = activeSession.engine.getStatus();
    forceRender();

    return () => {
      activeSession.listeners.delete(onSessionUpdate);
      if (activeSession.listeners.size === 0) {
        releaseInstrumentSession(panelId);
      }
    };
  }, [panelId]);

  // Push parameter changes (including nested panes and workspace restore) into the live engine.
  useEffect(() => {
    sessionRef.current?.engine.updateParams(params);
  }, [params]);

  // Register in shared signal-registry.ts so clip-sequencer and patchbay discover this panel.
  useEffect(() => {
    const base = panelBase(panelId);
    return registerSoundNode({
      panelId,
      kind: "instrument",
      title: "instrument",
      params: paramsRef.current as unknown as Record<string, unknown>,
      updateParams: (patch) => api.updateParameters(patch),
      modulatableParams: descriptor.macros.map((m) => ({
        address: `${base}/macro/${m.id}`,
        label: m.label,
        min: m.min,
        max: m.max,
      })),
    });
  }, [panelId, api, descriptor.macros]);

  useEffect(() => {
    updateSoundNode(panelId, {
      params: params as unknown as Record<string, unknown>,
    });
  }, [panelId, params]);

  // Publish `panel` OSCQuery description (macros, preset, all-notes-off).
  useEffect(() => {
    const node = describeInstrumentPanel(panelBase(panelId), params, descriptor);
    panelNodeRef.current = node;
    publishDescription(panelId, "panel", node);
  }, [panelId, params, descriptor]);

  useEffect(() => {
    return () => {
      withdrawDescription(panelId, "panel");
      panelNodeRef.current = null;
    };
  }, [panelId]);

  const applyPreset = useCallback(
    (presetId: string) => {
      const meta = getInstrumentPresetMeta(presetId);
      if (!meta) return;
      const activeSession = sessionRef.current;
      if (activeSession) {
        activeSession.sampleError = null;
        if (meta.id !== paramsRef.current.presetId && activeSession.auditionHeld) {
          activeSession.auditionHeld = false;
          activeSession.engine.allNotesOff(true);
        }
        notifySession(activeSession);
      }
      const next = normalizeInstrumentParams({ ...paramsRef.current, presetId: meta.id });
      paramsRef.current = next;
      activeSession?.engine.updateParams({ presetId: meta.id });
      api.updateParameters({ presetId: meta.id });
    },
    [api],
  );

  const setMacro = useCallback(
    (name: InstrumentMacroName, value: number) => {
      const clamped = Math.max(0, Math.min(1, value));
      const next = normalizeInstrumentParams({ ...paramsRef.current, [name]: clamped });
      paramsRef.current = next;
      sessionRef.current?.engine.updateParams({ [name]: clamped });
      api.updateParameters({ [name]: clamped });
    },
    [api],
  );

  const setRootMidi = useCallback(
    (rootMidi: number) => {
      const clamped = Math.max(36, Math.min(84, Math.round(rootMidi)));
      const next = normalizeInstrumentParams({ ...paramsRef.current, rootMidi: clamped });
      paramsRef.current = next;
      sessionRef.current?.engine.updateParams({ rootMidi: clamped });
      api.updateParameters({ rootMidi: clamped });
    },
    [api],
  );

  const setSampleLoop = useCallback(
    (sampleLoop: boolean) => {
      const next = normalizeInstrumentParams({ ...paramsRef.current, sampleLoop });
      paramsRef.current = next;
      sessionRef.current?.engine.updateParams({ sampleLoop });
      api.updateParameters({ sampleLoop });
    },
    [api],
  );

  const handleLoadSampleFile = useCallback(
    async (file: File) => {
      const activeSession = sessionRef.current;
      if (!activeSession) return;
      activeSession.sampleError = null;
      notifySession(activeSession);
      try {
        const bytes = await file.arrayBuffer();
        const ok = await activeSession.engine.loadSampleFileBytes(bytes, file.name);
        if (!ok) {
          activeSession.sampleError = `Could not decode ${file.name}`;
          notifySession(activeSession);
          return;
        }
        const safeName = file.name.slice(0, 120);
        activeSession.sampleName = safeName;
        activeSession.status = activeSession.engine.getStatus();
        notifySession(activeSession);
        const patch: Partial<InstrumentParams> = {
          presetId: "custom-sample" as InstrumentPresetId,
          sampleName: safeName,
        };
        paramsRef.current = normalizeInstrumentParams({ ...paramsRef.current, ...patch });
        // Persist only lightweight metadata — never raw sample bytes.
        api.updateParameters(patch);
      } catch {
        activeSession.sampleError = `Could not read ${file.name}`;
        notifySession(activeSession);
      }
    },
    [api],
  );

  const stopAllNotes = useCallback(() => {
    const activeSession = sessionRef.current;
    if (!activeSession) return;
    activeSession.auditionHeld = false;
    activeSession.engine.allNotesOff(true);
    notifySession(activeSession);
  }, []);

  const toggleAudition = useCallback(() => {
    const activeSession = sessionRef.current;
    if (!activeSession) return;
    if (activeSession.auditionHeld) {
      activeSession.auditionHeld = false;
      for (const midi of AUDITION_NOTES) {
        activeSession.engine.noteOff(midi);
      }
    } else {
      activeSession.auditionHeld = true;
      for (let i = 0; i < AUDITION_NOTES.length; i++) {
        activeSession.engine.noteOn(AUDITION_NOTES[i], i === 0 ? 112 : 90);
      }
    }
    notifySession(activeSession);
  }, []);

  // Subscribe to piano, continuous player voice, and per-panel OSC addresses.
  useEffect(() => {
    const base = panelBase(panelId);
    const onOsc = (address: string, args: OscArg[]) => {
      const cmd = parseInstrumentOscMessage(panelId, address, args, panelNodeRef.current);
      if (!cmd) return;
      const activeSession = sessionRef.current;
      const engine = activeSession?.engine;
      switch (cmd.type) {
        case "note-on":
          engine?.noteOn(cmd.midi, cmd.velocity);
          if (activeSession) notifySession(activeSession);
          break;
        case "note-off":
          engine?.noteOff(cmd.midi);
          if (activeSession) notifySession(activeSession);
          break;
        case "all-notes-off":
          stopAllNotes();
          break;
        case "voice":
          engine?.setVoice(
            cmd.voice.voiceId,
            cmd.voice.gate,
            cmd.voice.midiFloat,
            cmd.voice.amplitude,
            cmd.voice.timbre,
          );
          if (activeSession) notifySession(activeSession);
          break;
        case "macro":
          setMacro(cmd.name, cmd.value);
          break;
        case "preset":
          applyPreset(cmd.presetId);
          break;
      }
    };

    const unsubs = [
      subscribeOsc("/exoskeleton/piano/note-on", onOsc),
      subscribeOsc("/exoskeleton/piano/note-off", onOsc),
      subscribeOsc("/exoskeleton/player/voice", onOsc),
      subscribeOsc(`${base}/note-on`, onOsc),
      subscribeOsc(`${base}/note-off`, onOsc),
      subscribeOsc(`${base}/all-notes-off`, onOsc),
      subscribeOsc(`${base}/voice`, onOsc),
      subscribeOsc(`${base}/macro/*`, onOsc),
      subscribeOsc(`${base}/preset`, onOsc),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, [panelId, applyPreset, setMacro, stopAllNotes]);

  // Mini live activity meter (pauses when Dockview tab or browser document is hidden).
  useEffect(() => {
    let rafId = 0;
    let tabVisible = api.isVisible;
    let lastSampleAt = 0;
    let lastCount = sessionRef.current?.engine.getActiveVoiceCount() ?? 0;
    const sampleBuf = new Float32Array(256);

    const tick = (ts: number) => {
      rafId = 0;
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (!tabVisible || !docVisible) return;

      rafId = requestAnimationFrame(tick);
      if (ts - lastSampleAt < 75) return;
      lastSampleAt = ts;

      const count = sessionRef.current?.engine.getActiveVoiceCount() ?? 0;
      if (count !== lastCount) {
        lastCount = count;
        forceRender();
      }

      const analyser = hostAudio.getChannelAnalyser(paramsRef.current.audioChannel);
      if (analyser && typeof analyser.getFloatTimeDomainData === "function") {
        const buf =
          analyser.fftSize >= sampleBuf.length ? sampleBuf : new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > peak) peak = a;
        }
        const scaled = Math.min(1, peak * 2.5);
        setMeterLevel((prev) => (Math.abs(prev - scaled) < 0.02 ? prev : scaled));
      } else {
        const fallbackLevel = count > 0 ? 0.55 : 0;
        setMeterLevel((prev) => (prev === fallbackLevel ? prev : fallbackLevel));
      }
    };

    const syncRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (tabVisible && docVisible) {
        if (rafId === 0) rafId = requestAnimationFrame(tick);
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
  }, [api]);

  const onDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(true);
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragOver) setDragOver(true);
  };

  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOver(false);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      void handleLoadSampleFile(file);
    }
  };

  const activeVoices = session.engine.getActiveVoiceCount();
  const auditioning = session.auditionHeld;
  const engineStatus = session.status;
  const sampleError = session.sampleError;
  const meterPct = Math.round(meterLevel * 100);
  const isHot = activeVoices > 0 || meterLevel > 0.03;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: panel surface supports drag-and-drop audio sample loading alongside an explicit file picker button
    <div
      className={`instrument-root${dragOver ? " is-drag-over" : ""}`}
      data-panel-id={panelId}
      data-preset-id={params.presetId}
      data-mode={descriptor.mode}
      data-active-voices={activeVoices}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".wav,.mp3,.ogg,.flac,.m4a,audio/*"
        className="instrument-file-input"
        data-testid="instrument-sample-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleLoadSampleFile(file);
        }}
      />

      <div className="instrument-scroll">
        <div className="instrument-topbar">
          <label className="instrument-preset-wrap">
            <span className="instrument-preset-label">Instrument</span>
            <select
              className="instrument-preset-select"
              aria-label="Instrument preset"
              data-testid="instrument-preset-select"
              value={params.presetId}
              onChange={(e) => applyPreset(e.target.value)}
            >
              {INSTRUMENT_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.id === "custom-sample" && params.sampleName
                    ? `Sample: ${params.sampleName}`
                    : preset.name}
                </option>
              ))}
            </select>
          </label>

          <div className="instrument-actions">
            <button
              type="button"
              className="instrument-btn instrument-btn--sample"
              data-testid="instrument-sample-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Load a local audio sample (.wav, .mp3, .ogg, .flac, .m4a)"
            >
              + Sample
            </button>
            <button
              type="button"
              className={`instrument-btn${auditioning ? " is-active" : ""}`}
              data-testid="instrument-audition-btn"
              onClick={toggleAudition}
              title="Trigger or release a quick audition chord"
            >
              {auditioning ? "Stop" : "Trigger"}
            </button>
            <button
              type="button"
              className="instrument-btn instrument-btn--quiet"
              data-testid="instrument-panic-btn"
              onClick={stopAllNotes}
              title="Silence all active voices"
            >
              All off
            </button>
          </div>
        </div>

        <div className="instrument-activity" aria-live="off">
          <span className={`instrument-activity__dot${isHot ? " is-hot" : ""}`} />
          <span className="instrument-activity__voices">
            {activeVoices === 1 ? "1 voice" : `${activeVoices} voices`}
          </span>
          <div className="instrument-activity__meter" aria-hidden="true">
            <div className="instrument-activity__meter-fill" style={{ width: `${meterPct}%` }} />
          </div>
          <span
            className={`instrument-status${sampleError || engineStatus.state === "error" ? " is-error" : ""}`}
            data-testid="instrument-status"
          >
            {sampleError ?? engineStatus.message}
          </span>
        </div>

        {(descriptor.supportsRootNote || descriptor.supportsLoop) && (
          <div className="instrument-sample-bar" data-testid="instrument-sample-controls">
            {descriptor.supportsRootNote && (
              <label className="instrument-sample-field">
                <span className="instrument-sample-label">Root note</span>
                <select
                  className="instrument-sample-select"
                  aria-label="Sample root note"
                  data-testid="instrument-root-select"
                  value={params.rootMidi}
                  onChange={(e) => setRootMidi(Number(e.target.value))}
                >
                  {ROOT_NOTE_OPTIONS.map((opt) => (
                    <option key={opt.midi} value={opt.midi}>
                      {opt.label} ({opt.midi})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {descriptor.supportsLoop && (
              <label className="instrument-loop-toggle">
                <input
                  type="checkbox"
                  data-testid="instrument-loop-toggle"
                  checked={params.sampleLoop}
                  onChange={(e) => setSampleLoop(e.target.checked)}
                />
                <span>Sustain loop</span>
              </label>
            )}
          </div>
        )}

        <div className="instrument-macros" data-testid="instrument-macros">
          {descriptor.macros.map((m) => {
            const val = params[m.id];
            return (
              <label key={m.id} className="instrument-macro-card" title={m.tooltip}>
                <span className="instrument-macro-head">
                  <span className="instrument-macro-label">{m.label}</span>
                  <span className="instrument-macro-value">{formatMacroReadout(m.id, val)}</span>
                </span>
                <input
                  className="instrument-macro-slider"
                  type="range"
                  aria-label={m.label}
                  data-macro={m.id}
                  min={m.min}
                  max={m.max}
                  step={m.step}
                  value={val}
                  onChange={(e) => setMacro(m.id, Number(e.target.value))}
                />
              </label>
            );
          })}
        </div>

        <div className="instrument-summary">
          <span>{descriptor.mode === "sample" ? "sample" : "soundfont"}</span>
          <span>bus: {params.audioChannel}</span>
          <span>monitor: {params.monitor ? "on" : "off"}</span>
        </div>
      </div>
    </div>
  );
}
