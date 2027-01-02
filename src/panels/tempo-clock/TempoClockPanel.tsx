import { useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { sendOsc } from "../../osc";
import "./TempoClockPanel.css";

// 24 pulses per quarter note — MIDI standard.
const PPQ = 24;

export interface TempoClockParams {
  bpm: number;
  playing: boolean;
}

export default function TempoClockPanel(props: IDockviewPanelProps<TempoClockParams>) {
  const { api } = props;
  const panelId = api.id;
  const [bpm, setBpm] = useState<number>(props.params?.bpm ?? 120);
  const [playing, setPlaying] = useState<boolean>(props.params?.playing ?? false);
  const [beat, setBeat] = useState<number>(0);
  const stateRef = useRef({ bpm, playing });
  stateRef.current = { bpm, playing };

  // Sync external parameter updates (for example from Signal Patch Bay).
  useEffect(() => {
    const extBpm = props.params?.bpm;
    if (typeof extBpm === "number" && Number.isFinite(extBpm) && extBpm >= 20 && extBpm <= 300) {
      setBpm((prev) => (prev === extBpm ? prev : extBpm));
    }
    const extPlaying = props.params?.playing;
    if (typeof extPlaying === "boolean") {
      setPlaying((prev) => (prev === extPlaying ? prev : extPlaying));
    }
  }, [props.params?.bpm, props.params?.playing]);

  // Persist BPM + playing to panel params so they survive a reload.
  useEffect(() => {
    api.updateParameters({ bpm, playing });
  }, [bpm, playing, api]);

  // Register in shared signal-registry.ts for live patchbay discovery.
  useEffect(() => {
    return registerSoundNode({
      panelId,
      kind: "tempo-clock",
      title: "tempo",
      params: stateRef.current,
      updateParams: (patch) => api.updateParameters(patch),
    });
  }, [panelId, api]);

  useEffect(() => {
    updateSoundNode(panelId, { params: { bpm, playing } });
  }, [panelId, bpm, playing]);

  // Tick timer: runs at PPQ * BPM / 60 Hz while playing.
  // setInterval drift is acceptable for OSC — receivers tolerate jitter,
  // and any drift affects all subscribers uniformly since this panel is
  // the master clock.
  useEffect(() => {
    if (!playing) {
      setBeat(0);
      return;
    }

    const tickMs = 60000 / (bpm * PPQ);
    let tickCount = 0;
    let beatCount = 0;

    const id = setInterval(() => {
      void sendOsc("/exoskeleton/clock/tick", []);
      tickCount++;
      if (tickCount % PPQ === 0) {
        beatCount++;
        setBeat(beatCount);
        void sendOsc("/exoskeleton/clock/beat", [{ type: "int", value: beatCount }]);
      }
    }, tickMs);

    return () => clearInterval(id);
  }, [playing, bpm]);

  function toggle() {
    setPlaying((p) => !p);
  }

  function onBpmChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = Number(e.target.value);
    if (!Number.isFinite(next) || next < 20 || next > 300) return;
    setBpm(next);
  }

  return (
    <div className="tempo-clock-body">
      <div className="tempo-clock-controls">
        <button type="button" onClick={toggle} className="tempo-clock-play">
          {playing ? "■ stop" : "▶ play"}
        </button>
        <input
          type="number"
          min={20}
          max={300}
          step={1}
          value={bpm}
          onChange={onBpmChange}
          className="tempo-clock-bpm"
          aria-label="BPM"
        />
        <span className="tempo-clock-bpm-label">bpm</span>
      </div>
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: beat indicator div carries aria-label for state readout */}
      <div
        key={beat}
        className={`tempo-clock-beat${playing ? " is-active" : ""}`}
        aria-label={playing ? `beat ${beat}` : "idle"}
      >
        {playing ? beat : "♩"}
      </div>
    </div>
  );
}
