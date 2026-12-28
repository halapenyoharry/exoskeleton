import { useEffect, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { sendOsc, subscribeOsc } from "../osc/index";
import { ExoskeletonShell, type LayoutPreset, type ShellPanelDefinition } from "./index";

function AlphaPanel(props: IDockviewPanelProps<{ label?: string }>) {
  const [sent, setSent] = useState(0);
  const label = props.params?.label ?? "ping";

  function sendPing() {
    const next = sent + 1;
    setSent(next);
    void sendOsc("/demo/ping", [{ type: "int", value: next }]);
  }

  return (
    <div style={{ padding: 16, display: "grid", gap: 10 }}>
      <strong>Alpha ({label})</strong>
      <p style={{ margin: 0, opacity: 0.8 }}>
        Sent pings over the in-process OSC bus: <span data-testid="alpha-sent">{sent}</span>
      </p>
      <button type="button" onClick={sendPing}>
        Send ping
      </button>
    </div>
  );
}

function BetaPanel() {
  const [received, setReceived] = useState(0);
  const [lastValue, setLastValue] = useState<number | null>(null);

  useEffect(() => {
    return subscribeOsc("/demo/ping", (_address, args) => {
      const first = args[0];
      setReceived((count) => count + 1);
      if (first && first.type === "int") setLastValue(first.value);
    });
  }, []);

  return (
    <div style={{ padding: 16, display: "grid", gap: 10 }}>
      <strong>Beta</strong>
      <p style={{ margin: 0, opacity: 0.8 }}>
        Received pings: <span data-testid="beta-received">{received}</span>
      </p>
      <p style={{ margin: 0, opacity: 0.8 }}>
        Last value: <span data-testid="beta-last">{lastValue ?? "none"}</span>
      </p>
    </div>
  );
}

const DEMO_PANELS: ShellPanelDefinition[] = [
  {
    id: "alpha",
    component: AlphaPanel,
    title: "alpha",
    description: "Minimal custom sender panel demonstrating OSC pings and nested controls.",
    accent: "#17ffff",
    glyph: "▲",
    params: { label: "sender" },
    panes: [
      {
        id: "label",
        kind: "pane",
        icon: "⚙",
        label: "Signal",
        body: {
          layout: "stack",
          cells: [
            {
              type: "segmented",
              param: "label",
              label: "Label",
              options: [
                { value: "sender", label: "Sender" },
                { value: "pulse", label: "Pulse" },
              ],
            },
          ],
        },
      },
    ],
  },
  {
    id: "beta",
    component: BetaPanel,
    title: "beta",
    description: "Minimal custom receiver panel listening on /demo/ping.",
    accent: "#ff9e64",
    glyph: "●",
  },
];

const DEMO_PRESETS: LayoutPreset[] = [
  {
    id: "blank",
    name: "Blank Canvas",
    description: "An empty grid.",
    panelIds: [],
  },
  {
    id: "pair",
    name: "Alpha + Beta",
    description: "Two custom panels communicating over OSC inside ExoskeletonShell.",
    panelIds: ["alpha", "beta"],
    layouts: {
      desktop: [
        { id: "alpha", direction: "right" },
        { id: "beta", reference: "alpha", direction: "right" },
      ],
      phone: [
        { id: "alpha", direction: "right" },
        { id: "beta", reference: "alpha", direction: "below" },
      ],
    },
  },
];

export default function MinimalShellDemo() {
  return (
    <ExoskeletonShell
      appInfo={{
        name: "shell-demo",
        version: "0.1.0",
        menuTabTitle: "Shell Demo",
      }}
      storageKey="exo_shell_demo_minimal_v8"
      documentTab={null}
      statusBarComponent={null}
      panels={DEMO_PANELS}
      presets={DEMO_PRESETS}
      defaultPresetId="blank"
      webDefaultPresetId="pair"
    />
  );
}
