export {
  ExoskeletonShell,
  type ExoskeletonShellProps,
  type ShellLifecycleHelpers,
} from "./ExoskeletonShell.tsx";
export {
  ShellConfigContext,
  getDefaultShellConfig,
  setDefaultShellConfig,
  useShellConfig,
  type RegistryEntry,
  type ShellAppInfo,
  type ShellDocumentTabConfig,
  type ShellPanelDefinition,
  type ShellRuntimeConfig,
} from "./shell-config.ts";
export { PanelErrorBoundary, PanelRoot, exoPanel } from "../PanelRoot.tsx";
export { registerPanelChrome } from "../ColoredTab.tsx";
export { registerPanelMeta } from "../panel-meta.ts";
export { getPanes, registerPanes } from "../chrome/panes-registry.ts";
export { emitPanelMenu, onPanelMenu, registerPanelMenu } from "../panel-menu.ts";
export { publishOptions, publishText } from "../chrome/runtime-options.ts";
export { createWebStorage } from "../persistence/web-storage.ts";
export type {
  AppStateV8,
  Preferences,
  Storage,
  Workspace,
} from "../persistence/storage.ts";
export type {
  LayoutPreset,
  Placement,
  PlacementDirection,
  PlatformLayout,
  PresetPlatform,
} from "../persistence/presets.ts";
export type {
  CapabilityId,
  PaneCell,
  PanelManifest,
  PanelMenuItem,
  PanelPane,
} from "../panel-manifest.ts";
