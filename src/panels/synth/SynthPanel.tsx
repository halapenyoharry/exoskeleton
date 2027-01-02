import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hostAudio } from "../../audio/host-audio.ts";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import { createSynthEngine, type SynthEngine } from "./synth-engine.ts";
import { describeSynthPanel, parseSynthOscMessage } from "./synth-osc.ts";
import {
  SYNTH_MACRO_DEFS,
  SYNTH_PRESETS,
  applyPresetToPatch,
  normalizeSynthPatch,
  type SynthMacroName,
  type SynthPatch,
} from "./synth-presets.ts";
import "./SynthPanel.css";

const AUDITION_NOTES = [60, 64, 67];

export default function SynthPanel(props: IDockviewPanelProps<Partial<SynthPatch>>) {
  const { api } = props;
  const panelId = api.id;

  const patch = useMemo(() => normalizeSynthPatch(props.params), [props.params]);
  const patchRef = useRef<SynthPatch>(patch);
  patchRef.current = patch;

  const engineRef = useRef<SynthEngine | null>(null);
  const panelNodeRef = useRef<OscNode | null>(null);
  const seededParamsRef = useRef(false);

  const [auditioning, setAuditioning] = useState(false);
  const auditioningRef = useRef(false);
  const [activeVoices, setActiveVoices] = useState(0);
  const [meterLevel, setMeterLevel] = useState(0);

  // Seed missing patch keys on initial mount so R3 deeper panels show exact defaults immediately.
  useEffect(() => {
    if (seededParamsRef.current) return;
    seededParamsRef.current = true;
    if (props.params?.morph === undefined || props.params?.presetId === undefined) {
      api.updateParameters(patchRef.current);
    }
  }, [api, props.params?.morph, props.params?.presetId]);

  // Mount audio engine + retain synth consumer count on shared hostAudio bus.
  useEffect(() => {
    const releaseConsumer = hostAudio.retainSynthConsumer();
    const engine = createSynthEngine(patchRef.current);
    engineRef.current = engine;

    return () => {
      auditioningRef.current = false;
      engine.dispose();
      engineRef.current = null;
      releaseConsumer();
    };
  }, []);

  // Push parameter changes (including R3 deeper panels and workspace restore) into the live DSP engine.
  useEffect(() => {
    engineRef.current?.updatePatch(patch);
  }, [patch]);

  // Register in shared signal-registry.ts with all 6 macro modulatable params (0..1).
  useEffect(() => {
    const base = panelBase(panelId);
    return registerSoundNode({
      panelId,
      kind: "synth",
      title: "synth",
      params: patchRef.current as unknown as Record<string, unknown>,
      updateParams: (nextPatch) => api.updateParameters(nextPatch),
      modulatableParams: SYNTH_MACRO_DEFS.map((m) => ({
        address: `${base}/macro/${m.id}`,
        label: m.label,
        min: m.min,
        max: m.max,
      })),
    });
  }, [panelId, api]);

  useEffect(() => {
    updateSoundNode(panelId, {
      params: patch as unknown as Record<string, unknown>,
    });
  }, [panelId, patch]);

  // Publish `panel` OSCQuery description (macros, preset, all-notes-off).
  // PanelPanes publishes the `host` part (`osc`, `filter`, `mod` parameters) automatically.
  useEffect(() => {
    const node = describeSynthPanel(panelBase(panelId), patch);
    panelNodeRef.current = node;
    publishDescription(panelId, "panel", node);
  }, [panelId, patch]);

  useEffect(() => {
    return () => {
      withdrawDescription(panelId, "panel");
      panelNodeRef.current = null;
    };
  }, [panelId]);

  const applyPreset = useCallback(
    (presetId: string) => {
      const next = applyPresetToPatch(patchRef.current, presetId);
      if (!next) return;
      patchRef.current = next;
      engineRef.current?.updatePatch(next);
      api.updateParameters(next);
    },
    [api],
  );

  const setMacro = useCallback(
    (name: SynthMacroName, value: number) => {
      const clamped = Math.max(0, Math.min(1, value));
      const next = normalizeSynthPatch({ ...patchRef.current, [name]: clamped });
      patchRef.current = next;
      engineRef.current?.updatePatch({ [name]: clamped });
      api.updateParameters({ [name]: clamped });
    },
    [api],
  );

  const stopAllNotes = useCallback(() => {
    auditioningRef.current = false;
    setAuditioning(false);
    engineRef.current?.allNotesOff(false);
    setActiveVoices(engineRef.current?.getActiveVoiceCount() ?? 0);
  }, []);

  const toggleAudition = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (auditioningRef.current) {
      auditioningRef.current = false;
      setAuditioning(false);
      for (const midi of AUDITION_NOTES) {
        engine.noteOff(midi);
      }
    } else {
      auditioningRef.current = true;
      setAuditioning(true);
      for (let i = 0; i < AUDITION_NOTES.length; i++) {
        engine.noteOn(AUDITION_NOTES[i], i === 0 ? 110 : 88);
      }
    }
    setActiveVoices(engine.getActiveVoiceCount());
  }, []);

  // Subscribe to piano, continuous player voice, per-panel note, macro, and preset OSC addresses.
  useEffect(() => {
    const base = panelBase(panelId);
    const onOsc = (address: string, args: OscArg[]) => {
      const cmd = parseSynthOscMessage(panelId, address, args, panelNodeRef.current);
      if (!cmd) return;
      const engine = engineRef.current;
      switch (cmd.type) {
        case "note-on":
          engine?.noteOn(cmd.midi, cmd.velocity);
          setActiveVoices(engine?.getActiveVoiceCount() ?? 0);
          break;
        case "note-off":
          engine?.noteOff(cmd.midi);
          setActiveVoices(engine?.getActiveVoiceCount() ?? 0);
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
          setActiveVoices(engine?.getActiveVoiceCount() ?? 0);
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
    const sampleBuf = new Float32Array(256);

    const tick = (ts: number) => {
      rafId = 0;
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (!tabVisible || !docVisible) return;

      rafId = requestAnimationFrame(tick);
      if (ts - lastSampleAt < 75) return;
      lastSampleAt = ts;

      const count = engineRef.current?.getActiveVoiceCount() ?? 0;
      setActiveVoices((prev) => (prev === count ? prev : count));

      const analyser = hostAudio.getChannelAnalyser(patchRef.current.audioChannel);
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

  const meterPct = Math.round(meterLevel * 100);
  const isHot = activeVoices > 0 || meterLevel > 0.03;

  return (
    <div
      className="synth-root"
      data-panel-id={panelId}
      data-preset-id={patch.presetId}
      data-active-voices={activeVoices}
    >
      <div className="synth-scroll">
        <div className="synth-topbar">
          <label className="synth-preset-wrap">
            <span className="synth-preset-label">Preset</span>
            <select
              className="synth-preset-select"
              aria-label="Synth preset"
              data-testid="synth-preset-select"
              value={patch.presetId}
              onChange={(e) => applyPreset(e.target.value)}
            >
              {SYNTH_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          </label>
          <div className="synth-actions">
            <button
              type="button"
              className={`synth-btn${auditioning ? " is-active" : ""}`}
              data-testid="synth-audition-btn"
              onClick={toggleAudition}
              title="Trigger or release a quick audition chord"
            >
              {auditioning ? "Stop" : "Trigger"}
            </button>
            <button
              type="button"
              className="synth-btn synth-btn--quiet"
              data-testid="synth-panic-btn"
              onClick={stopAllNotes}
              title="Silence all active voices"
            >
              All off
            </button>
          </div>
        </div>

        <div className="synth-activity" aria-live="off">
          <span className={`synth-activity__dot${isHot ? " is-hot" : ""}`} />
          <span className="synth-activity__voices">
            {activeVoices === 1 ? "1 voice" : `${activeVoices} voices`}
          </span>
          <div className="synth-activity__meter" aria-hidden="true">
            <div className="synth-activity__meter-fill" style={{ width: `${meterPct}%` }} />
          </div>
        </div>

        <div className="synth-macros">
          {SYNTH_MACRO_DEFS.map((m) => {
            const val = patch[m.id];
            return (
              <label key={m.id} className="synth-macro-card" title={m.tooltip}>
                <span className="synth-macro-head">
                  <span className="synth-macro-label">{m.label}</span>
                  <span className="synth-macro-value">{Math.round(val * 100)}%</span>
                </span>
                <input
                  className="synth-macro-slider"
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

        <div className="synth-summary">
          <span>{patch.filterType}</span>
          <span>{Math.round(patch.cutoff)} Hz</span>
          <span>LFO → {patch.lfoTarget}</span>
          <span>bus: {patch.audioChannel}</span>
        </div>
      </div>
    </div>
  );
}
