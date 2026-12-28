import { useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { ensureHostAudioContext, getHostBraneInput, hostAudio } from "../../audio/host-audio.ts";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { subscribeOsc } from "../../osc";
import "./ScopePanel.css";

interface NoteEvent {
  id: number;
  midi: number;
  noteName: string;
  velocity: number;
  at: number; // performance.now()
}

interface Voice {
  osc: OscillatorNode;
  gain: GainNode;
}

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

function midiToName(midi: number) {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}

function midiToFreq(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export interface ScopeParams {
  /** Whether the note-log section is shown (default true). Persisted. */
  logVisible?: boolean;
  /** Shared host audio bus channel to visualize (defaults to `"main"`). */
  audioChannel?: string;
}

const MAX_LOG = 24;
const ATTACK = 0.01; // 10ms
const RELEASE = 0.15; // 150ms

export default function ScopePanel(props: IDockviewPanelProps<ScopeParams>) {
  const [log, setLog] = useState<NoteEvent[]>([]);
  const [logVisible, setLogVisible] = useState<boolean>(props.params?.logVisible ?? true);
  // tempo-clock's beat counter (null until the first beat arrives).
  // Scope is the in-app consumer of the clock — before this, the clock's
  // OSC only mattered over the UDP bridge (hypergraph observation #5).
  const [clockBeat, setClockBeat] = useState<number | null>(null);
  const [clockPulse, setClockPulse] = useState(false);

  const audioChannel =
    typeof props.params?.audioChannel === "string" && props.params.audioChannel.trim()
      ? props.params.audioChannel.trim()
      : "main";

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Active fallback sine voices keyed by midi note number (used only when no synth panel is mounted).
  const voicesRef = useRef<Map<number, Voice>>(new Map());
  const logIdRef = useRef(0);

  // Persist logVisible into the panel's params so the next launch restores it.
  useEffect(() => {
    props.api.updateParameters({ logVisible });
  }, [logVisible, props.api]);

  // Register in shared signal-registry.ts for live audio bus routing discovery.
  useEffect(() => {
    return registerSoundNode({
      panelId: props.api.id,
      kind: "scope",
      title: "scope",
      params: { audioChannel, logVisible },
      updateParams: (patch) => props.api.updateParameters(patch),
    });
  }, [props.api]);

  useEffect(() => {
    updateSoundNode(props.api.id, {
      params: { audioChannel, logVisible },
    });
  }, [props.api.id, audioChannel, logVisible]);

  // Wire ScopePanel to the shared host AudioContext + channel AnalyserNode.
  // Never close the shared AudioContext on unmount.
  useEffect(() => {
    const ctx = ensureHostAudioContext();
    const analyser = hostAudio.getChannelAnalyser(audioChannel);
    if (!ctx || !analyser) {
      console.warn("[scope] no host AudioContext/AnalyserNode available");
      return;
    }
    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    return () => {
      for (const v of voicesRef.current.values()) {
        try {
          v.osc.stop();
        } catch {
          // already stopped
        }
        try {
          v.gain.disconnect();
        } catch {
          // already disconnected
        }
      }
      voicesRef.current.clear();
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [audioChannel]);

  function releaseVoice(midi: number, releaseTime = RELEASE) {
    const ctx = audioCtxRef.current;
    const voice = voicesRef.current.get(midi);
    if (!ctx || !voice) return;
    const now = ctx.currentTime;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + releaseTime);
      voice.osc.stop(now + releaseTime + 0.02);
    } catch {
      // osc may already be stopped (race condition); fine
    }
    voicesRef.current.delete(midi);
  }

  // Subscribe to piano OSC events.
  useEffect(() => {
    const unsubOn = subscribeOsc("/exoskeleton/piano/note-on", (_addr, args) => {
      const midi = args[0]?.value as number;
      const velocity = (args[1]?.value as number) ?? 100;
      if (typeof midi !== "number") return;

      setLog((prev) => {
        const entry: NoteEvent = {
          id: ++logIdRef.current,
          midi,
          noteName: midiToName(midi),
          velocity,
          at: performance.now(),
        };
        return [entry, ...prev].slice(0, MAX_LOG);
      });

      // Yield fallback sine synthesis when a synth panel is mounted (it feeds hostAudio directly).
      if (hostAudio.synthCount() > 0) return;

      const ctx = audioCtxRef.current;
      if (!ctx) return;

      const schedule = async () => {
        if (ctx.state === "suspended") {
          try {
            await ctx.resume();
          } catch {
            return;
          }
        }
        // Re-check after await in case synth mounted while resuming.
        if (hostAudio.synthCount() > 0) return;

        if (voicesRef.current.has(midi)) {
          releaseVoice(midi, 0.02);
        }

        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = midiToFreq(midi);

        const peak = (velocity / 127) * 0.25;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(peak, now + ATTACK);

        osc.connect(gain);
        gain.connect(ctx.destination);
        // When rmix-BAE isn't mounted, also feed the host channel bus so the channel analyser sees it.
        if (hostAudio.consumerCount() === 0) {
          const busInput = getHostBraneInput(audioChannel);
          if (busInput) gain.connect(busInput);
        }
        osc.onended = () => {
          try {
            gain.disconnect();
          } catch {
            // already disconnected
          }
        };
        osc.start(now);

        voicesRef.current.set(midi, { osc, gain });
      };
      void schedule();
    });

    const unsubOff = subscribeOsc("/exoskeleton/piano/note-off", (_addr, args) => {
      const midi = args[0]?.value as number;
      if (typeof midi !== "number") return;
      releaseVoice(midi);
    });

    return () => {
      unsubOn();
      unsubOff();
    };
  }, [audioChannel]);

  // Subscribe to tempo-clock beats. Quarter notes only — the PPQ-rate
  // /clock/tick stream is deliberately ignored here (24/quarter would
  // just churn React state without adding visible information).
  useEffect(() => {
    let pulseTimer: number | undefined;
    const unsubBeat = subscribeOsc("/exoskeleton/clock/beat", (_addr, args) => {
      const beat = args[0]?.value as number;
      if (typeof beat !== "number") return;
      setClockBeat(beat);
      setClockPulse(true);
      if (pulseTimer) window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(() => setClockPulse(false), 120);
    });
    return () => {
      if (pulseTimer) window.clearTimeout(pulseTimer);
      unsubBeat();
    };
  }, []);

  // Oscilloscope draw loop. Single time-domain trace, paused when tab/document is hidden.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    let rafId = 0;
    let tabVisible = props.api.isVisible;
    const buffer = new Float32Array(2048);

    function draw() {
      rafId = 0;
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (!tabVisible || !docVisible) return;

      rafId = requestAnimationFrame(draw);
      const analyser = analyserRef.current;
      if (!analyser) {
        ctx2d!.clearRect(0, 0, canvas!.width, canvas!.height);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas!.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas!.width !== w || canvas!.height !== h) {
        canvas!.width = w;
        canvas!.height = h;
      }

      analyser.fftSize = 2048;
      analyser.getFloatTimeDomainData(buffer);

      ctx2d!.clearRect(0, 0, w, h);
      // Midline
      ctx2d!.strokeStyle = "rgba(255,255,255,0.05)";
      ctx2d!.lineWidth = 1;
      ctx2d!.beginPath();
      ctx2d!.moveTo(0, h / 2);
      ctx2d!.lineTo(w, h / 2);
      ctx2d!.stroke();

      const accent =
        getComputedStyle(canvas!).getPropertyValue("--panel-accent").trim() || "#00ff7f";
      ctx2d!.strokeStyle = accent;
      ctx2d!.lineWidth = 2 * dpr;
      ctx2d!.beginPath();
      const slice = w / buffer.length;
      let x = 0;
      for (let i = 0; i < buffer.length; i++) {
        const y = (1 - buffer[i]) * h * 0.5;
        if (i === 0) ctx2d!.moveTo(x, y);
        else ctx2d!.lineTo(x, y);
        x += slice;
      }
      ctx2d!.stroke();
    }

    const syncRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (tabVisible && docVisible) {
        if (rafId === 0) draw();
      } else if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    syncRunning();
    const visSub = props.api.onDidVisibilityChange((ev) => {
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
  }, [props.api]);

  return (
    <div className="scope-body">
      <div className="scope-toolbar">
        <button
          type="button"
          className="scope-toolbar__toggle"
          onClick={() => setLogVisible((v) => !v)}
          title={logVisible ? "hide log" : "show log"}
        >
          {logVisible ? "▾" : "▸"} log
        </button>
        <span className="scope-toolbar__hint">
          {logVisible
            ? "last 24 notes — name, midi #, velocity bar"
            : "log hidden — click ▸ to show"}
        </span>
        <span
          className={`scope-toolbar__clock${clockPulse ? " scope-toolbar__clock--pulse" : ""}`}
          title="tempo-clock beats (/exoskeleton/clock/beat)"
        >
          ♩ {clockBeat ?? "–"}
        </span>
      </div>
      {logVisible && (
        <div className="scope-log">
          {log.length === 0 ? (
            <div className="scope-log__empty">
              waiting for OSC notes on <code>/exoskeleton/piano/note-on</code> …
            </div>
          ) : (
            log.map((entry) => (
              <div key={entry.id} className="scope-log__row">
                <span className="scope-log__note">{entry.noteName}</span>
                <span className="scope-log__midi">midi {entry.midi}</span>
                <div className="scope-log__vel" title={`velocity ${entry.velocity} / 127`}>
                  <div
                    className="scope-log__vel-bar"
                    style={{ width: `${(entry.velocity / 127) * 100}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      )}
      <canvas ref={canvasRef} className="scope-canvas" />
    </div>
  );
}
