import type { IDockviewPanelProps } from "dockview-react";
import SignalPatchbayView from "./SignalPatchbayView";
import "./SignalPatchbay.css";

// biome-ignore lint/suspicious/noEmptyInterface: empty panel params contract
export interface SignalPatchbayParams {}

export default function SignalPatchbayPanel(props: IDockviewPanelProps<SignalPatchbayParams>) {
  return (
    <div className="signal-patchbay-panel" data-panel-id={props.api.id}>
      <div className="signal-patchbay-panel__scroll">
        <SignalPatchbayView
          onFocusPanel={(targetId) => {
            props.containerApi.getPanel(targetId)?.api.setActive();
          }}
        />
      </div>
    </div>
  );
}
