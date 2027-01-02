import type { ComponentType } from "react";
import { createContext, useContext } from "react";
import type { AddPanelOptions, AddPanelPositionOptions, IDockviewPanelProps } from "dockview-react";
import type { CapabilityId, PanelMenuItem, PanelPane } from "../panel-manifest.ts";
import type { LayoutPreset } from "../persistence/presets.ts";
import type { Storage } from "../persistence/storage.ts";

/** A panel registry entry: addPanel options + the schema version that
 *  introduced this panel. `introducedAt` lets `migrateLayout` add new
 *  panels to old saved state without disrupting the user's customizations.
 *  `companions` names panel ids that should exist for this panel to be
 *  useful (e.g. topology-extract names json-dyadic, a viewer for the bundle it
 *  puts on the bundle bus);
 *  every add path creates missing companions alongside. Mirrors
 *  PanelManifest.companions and PanelManifest.capabilities. */
export type RegistryEntry = AddPanelOptions & {
  introducedAt: number;
  companions?: string[];
  capabilities?: CapabilityId[];
  autoAdd?: boolean;
  /** Retired in favour of another panel: still registered, so a saved
   *  workspace that holds it restores and works, but no picker, menu or
   *  preset offers it any more. */
  deprecated?: true;
  /** Reads a bundle from the canonical bundle bus via `useBundleView`, so
   *  the bundles drawer offers it in "New view…". Kept in sync with panel
   *  callers by `src/bundle/bundle-view-registry.test.ts`. */
  bundleView?: true;
};

/** Declarative panel entry for downstream apps mounting `<ExoskeletonShell panels={...} />`. */
export interface ShellPanelDefinition<P extends Record<string, any> = Record<string, any>> {
  id: string;
  component: ComponentType<IDockviewPanelProps<P>>;
  title?: string;
  description?: string;
  /** Any CSS color (e.g. `"#17ffff"` or `"var(--accent-editor)"`). */
  accent?: string;
  /** Single-character tab glyph (e.g. `"◆"`). */
  glyph?: string;
  params?: P;
  position?: AddPanelPositionOptions;
  renderer?: AddPanelOptions["renderer"];
  /** Wrap in `<Suspense>` for React.lazy() components. */
  lazy?: boolean;
  /** Register without `exoPanel` (no error boundary, accent stripe, or nested controls). */
  raw?: boolean;
  panes?: PanelPane[];
  menu?: PanelMenuItem[];
  introducedAt?: number;
  capabilities?: CapabilityId[];
  companions?: string[];
  autoAdd?: boolean;
  deprecated?: true;
  bundleView?: true;
}

export interface ShellDocumentTabConfig {
  id: string;
  component: string;
  title: string;
  menuLabel?: string;
}

export interface ShellAppInfo {
  name: string;
  version?: string;
  repoUrl?: string;
  license?: string;
  menuTabTitle?: string;
}

export interface ShellRuntimeConfig {
  registry: RegistryEntry[];
  presets: LayoutPreset[];
  defaultPresetId: string;
  webDefaultPresetId: string;
  documentTab: ShellDocumentTabConfig | null;
  statusBarComponent: string | null;
  appInfo: ShellAppInfo;
  storage?: Storage;
  onSeedPreset?: (presetId: string) => void;
}

const BLANK_PRESET: LayoutPreset = {
  id: "blank",
  name: "Blank Canvas",
  description: "A clean, empty grid. Start fresh or summon panels on demand.",
  panelIds: [],
};

let defaultShellConfig: ShellRuntimeConfig = {
  registry: [],
  presets: [BLANK_PRESET],
  defaultPresetId: "blank",
  webDefaultPresetId: "blank",
  documentTab: {
    id: "bundle-drawer",
    component: "bundle-drawer",
    title: "bundles",
    menuLabel: "Document",
  },
  statusBarComponent: "status-bar-panel",
  appInfo: {
    name: "exoskeleton",
    version: "2.0.0-beta",
    repoUrl: "https://github.com/halapenyoharry/exoskeleton",
    license: "AGPL-3.0-or-later",
    menuTabTitle: "Exo-skeleton",
  },
};

export function getDefaultShellConfig(): ShellRuntimeConfig {
  return defaultShellConfig;
}

export function setDefaultShellConfig(patch: Partial<ShellRuntimeConfig>): void {
  defaultShellConfig = {
    ...defaultShellConfig,
    ...patch,
    appInfo: patch.appInfo
      ? { ...defaultShellConfig.appInfo, ...patch.appInfo }
      : defaultShellConfig.appInfo,
  };
}

export const ShellConfigContext = createContext<ShellRuntimeConfig | null>(null);

export function useShellConfig(): ShellRuntimeConfig {
  return useContext(ShellConfigContext) ?? getDefaultShellConfig();
}
