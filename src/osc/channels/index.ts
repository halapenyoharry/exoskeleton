// Cross-panel bundle coordination channels, carried on OSC.
//
// The rule that decides what belongs here:
//
//   If it fits in an OSC arg and is cheap to send, send it as OSC.
//   If something needs to know the last value, retain the address.
//
// The canonical bundle hypergraph stays in src/bundle/bundle-bus.ts; selection
// and focus travel per bundle on /bundle/{bundleId}/select and /focus.

// Side-effect import: registers which addresses are retained, at module init,
// before any panel mounts. See ../retained.ts for why the timing matters.
import "../retained.ts";

export {
  broadcastBundleSelection,
  onBundleSelection,
  getSelectedNodeForBundle,
  broadcastBundleFocus,
  onBundleFocus,
  type BundleSelectionEvent,
  type BundleFocusEvent,
} from "./bundle.ts";

export { ADDR } from "./codecs.ts";
