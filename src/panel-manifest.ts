import type { ComponentType } from "react";
import type { IDockviewPanelProps } from "dockview-react";

/**
 * OSC argument type names. A panel declaring its OSC integration lists
 * its args using these. The vocabulary mirrors the runtime `OscArg` union
 * in [src/osc/types.ts](./osc/types.ts) so manifests and the wire format
 * use the same words.
 *
 * Most panels will only need `int`, `float`, `string`, and `bool`.
 *
 * - `int`     32-bit signed integer
 * - `float`   32-bit float
 * - `string`  UTF-8 string
 * - `blob`    binary data (`number[]` on the wire)
 * - `time`    OSC timetag (seconds + fractional)
 * - `long`    64-bit signed integer
 * - `double`  64-bit float
 * - `char`    single character
 * - `color`   RGBA color (red/green/blue/alpha, 0–255)
 * - `midi`    MIDI message (port + status + data1 + data2)
 * - `bool`    boolean
 * - `array`   nested array of OSC args
 * - `nil`     no value (type-tag only)
 * - `inf`     positive infinity (type-tag only)
 */
export type OscArgType =
  | "int"
  | "float"
  | "string"
  | "blob"
  | "time"
  | "long"
  | "double"
  | "char"
  | "color"
  | "midi"
  | "bool"
  | "array"
  | "nil"
  | "inf";

/** One OSC address the panel either emits or listens for. */
export interface OscAddressDecl {
  /** OSC path, e.g. `/exoskeleton/clock/beat`. Wildcards (`*`, `?`) are
   *  allowed in `listens` declarations only. */
  address: string;
  /** Argument types in positional order. Empty array means no payload. */
  args: OscArgType[];
  /** One-line description for generated docs. Optional. */
  description?: string;
}

/** A panel's OSC integration. Omit `osc` entirely from a manifest if the
 *  panel doesn't speak OSC — most panels won't. */
export interface PanelOscDecl {
  /** Addresses this panel sends out. */
  emits?: OscAddressDecl[];
  /** Addresses this panel listens for. Wildcards permitted. */
  listens?: OscAddressDecl[];
}

/**
 * The declarable host-capability vocabulary — the full list a panel might
 * need from whatever host it's installed into. See
 * [docs/panel-capability-map.md](../docs/panel-capability-map.md) for the
 * tier map (which capabilities exist where, and which panels use them).
 *
 * - `pty`               spawn a real shell — Tauri only
 * - `osc.udp`           network OSC in/out — Tauri only
 * - `iframe.permissive` iframe without web-platform embedding limits — Tauri only
 * - `fs`                file read/write + open/save dialogs — native on
 *                       Tauri, adapter on web/vscode hosts
 * - `persistence`       layout/params storage — every host has one
 * - `tts.engine`        text-to-speech behind a request/response seam
 */
export type CapabilityId =
  | "pty"
  | "osc.udp"
  | "iframe.permissive"
  | "fs"
  | "persistence"
  | "tts.engine";

/** Capabilities that only the Tauri desktop shell can provide. */
export const TAURI_ONLY_CAPABILITIES: ReadonlySet<CapabilityId> = new Set<CapabilityId>([
  "pty",
  "osc.udp",
  "iframe.permissive",
]);

/** True when the host runtime (web browser vs Tauri shell) provides every
 *  required capability in `capabilities`. */
export function hostHasCapabilities(
  capabilities: readonly CapabilityId[] | undefined,
  web: boolean,
): boolean {
  if (!capabilities || capabilities.length === 0 || !web) return true;
  return capabilities.every((c) => !TAURI_ONLY_CAPABILITIES.has(c));
}

/** Where to position the panel in the default first-launch layout.
 *  Mirrors Dockview's `addPanel` position option. */
export interface PanelLayoutPosition {
  /** Direction relative to `reference`. `"within"` makes a tab inside the
   *  reference panel's group rather than splitting space. */
  direction: "right" | "below" | "left" | "above" | "within";
  /** id of the existing panel to position relative to. The first panel
   *  registered with no `defaultLayout` fills the empty grid; subsequent
   *  panels reference it (or each other) explicitly. */
  reference: string;
}

/** Rust / Tauri-side requirements. Omit `tauri` from a manifest if the
 *  panel needs nothing beyond what's already wired in `lib.rs`. */
export interface PanelTauriRequirements {
  /** Capability strings the panel needs granted in
   *  `src-tauri/capabilities/default.json`. Example:
   *  `["fs:allow-read-text-file", "dialog:allow-open"]`. */
  permissions?: string[];
  /** Names of `#[tauri::command]` functions the panel invokes. The
   *  installing agent verifies each is registered in `lib.rs` and
   *  warns (or scaffolds a stub) if not. */
  commands?: string[];
  /** Cargo crates the panel's Tauri side needs. Format matches
   *  `Cargo.toml` dependency syntax: `{ "git2": "0.20" }`. */
  cargoDependencies?: Record<string, string>;
}

/**
 * A library panel's complete integration contract. An agent installing
 * the panel into an exoskeleton fork reads a single `PanelManifest` and
 * has enough information to perform all wiring edits with no further
 * input. See the library README for the install protocol.
 *
 * Generic parameter `P` is the panel's persisted-params type — used both
 * as `IDockviewPanelProps<P>` for the component and as the type of
 * `paramsDefault`. Panels with no persisted state can omit it (defaults
 * to `unknown`).
 */
/** One entry in a panel's ☰ menu. Items are *declared* here in the manifest;
 *  the pane chrome (PillTab) renders them; a click calls
 *  emitPanelMenu(panelId, item.id) (src/panel-menu.ts). The panel *handles*
 *  items by subscribing: onPanelMenu(props.api.id, (itemId) => ...).
 *  `children` render as an inline group headed by `label`. */
export interface PanelMenuItem {
  id: string;
  label: string;
  /** Display-only hint, e.g. "⌘S". The panel owns the actual keybinding. */
  shortcut?: string;
  disabled?: boolean;
  children?: PanelMenuItem[];
}

/**
 * Declared controls. A panel *declares* its panes (PanelPane[], registered
 * in src/chrome/panes); the host (src/PanelPanes.tsx) renders them as a
 * Dockview Paneview inside a vertical Splitview above the panel's content.
 * Each cell binds to a panel param of the same name.
 */
export interface PaneCell {
  type:
    | "segmented"
    | "toggle"
    | "swatch"
    | "stepper"
    | "dial"
    | "select"
    | "action"
    | "text"
    | "menu";
  /** Panel param this cell reads and writes (value cells). */
  param?: string;
  /** action / text: the id sent to emitPanelMenu(panelId, action) on click. */
  action?: string;
  /** action: the glyph on the button. */
  icon?: string;
  /** text: key of text the panel publishes via publishText(panelId, key, …). */
  textFrom?: string;
  label: string;
  tooltip?: string;
  /** Kept for declarations that still carry it; the Paneview ignores it. */
  span?: [number, number];
  /** segmented / swatch choices. Option values are strings; numeric params
   *  are matched by String(value) and written back as numbers when the
   *  option value is numeric-looking and the current value is a number. */
  options?: { value: string; label?: string; icon?: string; color?: string }[];
  /** select: key of options published at runtime via publishOptions(panelId,
   *  key, ...) (src/chrome/runtime-options.ts). Static `options` still work. */
  optionsFrom?: string;
  min?: number;
  max?: number;
  step?: number;
}

export interface PanelPane {
  id: string;
  /** "pane": a foldable Paneview pane of cells. "action": a button in the
   *  group's header actions (emits emitPanelMenu(panelId, id)). */
  kind: "pane" | "action";
  icon: string;
  label: string;
  tooltip?: string;
  /** Panes only. */
  body?: { layout: "grid" | "stack"; cells: PaneCell[] };
  /** Panes only: tabs with the same label are bundled under a Dockview tab
   *  group (a chip in the tab bar that collapses/expands them together). */
  tabGroup?: string;
}

export interface PanelManifest<P extends Record<string, any> = Record<string, any>> {
  // ─── identity ────────────────────────────────────────────────

  /** Stable id used as the Dockview component key. Convention:
   *  lowercase, hyphenated, matches the panel's folder name.
   *  Example: `"tempo-clock"`. */
  id: string;

  /** Title shown in the tab. Defaults to `id` if omitted. */
  title?: string;

  /** `true`: the panel renders its own inline toolbar row inside its content
   *  (hidden by CSS when the panel also declares panes). */
  toolbar?: boolean;

  /** Declared panes (and header-action buttons). See PanelPane. Up to 4. */
  panes?: PanelPane[];

  /** Panel-specific items for the ≡ menu in the header actions. See PanelMenuItem. */
  menu?: PanelMenuItem[];

  /** The React component itself. */
  component: ComponentType<IDockviewPanelProps<P>>;

  /** One-line summary for the library top-level README's components
   *  table. Should fit in a markdown table cell. */
  description: string;

  // ─── chrome ──────────────────────────────────────────────────

  /** Tab accent color (any CSS color). The installing agent registers
   *  this as `--accent-<id>` in App.css and adds an entry to the
   *  accents map in ColoredTab.tsx. */
  accent: string;

  /** Single-character glyph shown via the `::before` pseudo on the tab.
   *  Examples: `"◆"`, `"♩"`, `"⌬"`. The installing agent adds this to
   *  the glyphs map in ColoredTab.tsx. */
  glyph: string;

  // ─── layout ──────────────────────────────────────────────────

  /** Position in the default first-launch layout. Omit to keep this
   *  panel user-addable only (not shown on first launch). */
  defaultLayout?: PanelLayoutPosition;

  /** Initial params the agent passes to `addPanel` when this panel is
   *  created via the default layout or the `+` header action. */
  paramsDefault?: P;

  // ─── runtime contracts ───────────────────────────────────────

  /** Host capabilities this panel REQUIRES. A host that can't provide
   *  one refuses the install up front — better than a panel that mounts
   *  and dies. `[]` (or omitted) = universal tier: runs in any host.
   *  Kept separate from `optionalCapabilities` because the capability
   *  map distinguishes hard welds (solid arrows) from graceful
   *  degradation (dotted) — one flat list would lose that. */
  capabilities?: CapabilityId[];

  /** Capabilities this panel USES when the host provides them but
   *  degrades gracefully without — e.g. piano still plays in-app with
   *  no `osc.udp`; bundle-drawer still lists loaded bundles with no `fs`. */
  optionalCapabilities?: CapabilityId[];

  /** Panel ids that should exist alongside this one for it to be useful
   *  (e.g. topology-extract names `json-dyadic`, a viewer for the bundle it puts on the bundle bus).
   *  Hosts add missing companions on install/add. Mirrors
   *  `RegistryEntry.companions` in persistence/default-layout.ts. */
  companions?: string[];

  /** OSC integration declaration. Omit if this panel doesn't speak OSC. */
  osc?: PanelOscDecl;

  /** Tauri-side requirements (permissions, commands, Cargo deps). */
  tauri?: PanelTauriRequirements;

  /** npm packages this panel needs added to the fork's `package.json`. */
  npmDependencies?: Record<string, string>;

  // ─── docs ────────────────────────────────────────────────────

  /** Path to the panel's README, relative to the manifest file.
   *  Default: `"./README.md"`. */
  docs?: string;
}
