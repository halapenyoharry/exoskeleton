import type { SerializedDockview } from "dockview-react";
import type { ControlSectionInfo } from "../panes-visibility.ts";

export const VIEW_PANEL_ID = "__view";
export const SETTINGS_PANEL_ID = "__panel";
export const SETTINGS_PANEL_TITLE = "Panel";

export const NARROW_WIDTH_PX = 560;
export const SHORT_HEIGHT_PX = 360;
export const WIDE_CONTROL_WIDTH = 260;

export interface ControlSectionDecl {
  id: string;
  label: string;
  tabGroup?: string;
}

export interface DockviewPanelLike {
  id: string;
  group?: { id: string } | null;
  api: {
    setActive: () => void;
  };
}

export interface DockviewLike {
  readonly panels: readonly DockviewPanelLike[];
  getPanel(id: string): DockviewPanelLike | undefined;
  addPanel(options: {
    id: string;
    component: string;
    title?: string;
    params?: Record<string, unknown>;
    position?: {
      referencePanel: string;
      direction: "left" | "right" | "above" | "below" | "within";
    };
    initialWidth?: number;
    initialHeight?: number;
  }): DockviewPanelLike;
  removePanel(panel: DockviewPanelLike): void;
  clear(): void;
  toJSON(): SerializedDockview;
  fromJSON(data: SerializedDockview): void;
  createTabGroup?(options: { groupId: string; label: string }): { id: string };
  addPanelToTabGroup?(options: { groupId: string; tabGroupId: string; panelId: string }): void;
}

export interface ArrangeControlsOptions {
  width: number;
  height: number;
  sections: ControlSectionDecl[];
  hasSettings: boolean;
  plain?: boolean;
  activeTab?: string;
  viewId?: string;
  settingsId?: string;
  settingsTitle?: string;
}

/**
 * Guard width === 0 and height === 0 so background / unmeasured tabs are not
 * misclassified as narrow.
 */
export function isNarrowControlsViewport(width: number, height: number): boolean {
  return (width > 0 && width < NARROW_WIDTH_PX) || (height > 0 && height < SHORT_HEIGHT_PX);
}

export function narrowControlInitialHeight(height: number): number {
  return Math.min(200, Math.round((height || 480) * 0.42));
}

export function titleCaseLabel(label: string): string {
  return label.replace(/(^|[\s-])([a-z])/g, (_m, pre: string, c: string) => pre + c.toUpperCase());
}

export function getDeclaredControlIds(
  sections: ControlSectionDecl[],
  hasSettings: boolean,
  settingsId = SETTINGS_PANEL_ID,
): string[] {
  const ids = sections.map((s) => s.id);
  if (hasSettings) ids.push(settingsId);
  return ids;
}

export function hasAnyVisibleControlPanel(
  innerApi: Pick<DockviewLike, "panels">,
  viewId = VIEW_PANEL_ID,
): boolean {
  return innerApi.panels.some((p) => p.id !== viewId);
}

/**
 * Snapshot Overwrite Guard: only persist `controlsLayout` when NOT inside a
 * programmatic toggle, controls are currently visible, and at least one
 * control panel is still present (never overwrite with a view-only layout).
 */
export function shouldPersistControlsLayout(opts: {
  isToggling: boolean;
  controlsVisible: boolean;
  innerApi: Pick<DockviewLike, "panels">;
  viewId?: string;
}): boolean {
  if (opts.isToggling || !opts.controlsVisible) return false;
  return hasAnyVisibleControlPanel(opts.innerApi, opts.viewId ?? VIEW_PANEL_ID);
}

function resolveControlPanelSpecs(opts: ArrangeControlsOptions): Array<{
  id: string;
  title: string;
  tabGroup?: string;
}> {
  const settingsId = opts.settingsId ?? SETTINGS_PANEL_ID;
  const settingsTitle = opts.settingsTitle ?? SETTINGS_PANEL_TITLE;
  const specs: Array<{ id: string; title: string; tabGroup?: string }> = opts.sections.map((s) => ({
    id: s.id,
    title: opts.plain ? titleCaseLabel(s.label) : s.label,
    tabGroup: s.tabGroup,
  }));
  if (opts.hasSettings) {
    specs.push({ id: settingsId, title: settingsTitle });
  }
  return specs;
}

export function arrangeDefaultControlsLayout(
  innerApi: DockviewLike,
  opts: ArrangeControlsOptions,
): void {
  const viewId = opts.viewId ?? VIEW_PANEL_ID;
  if (!innerApi.getPanel(viewId)) {
    innerApi.addPanel({ id: viewId, component: "view", title: "view" });
  }
  const specs = resolveControlPanelSpecs(opts);
  if (specs.length === 0) return;

  const narrow = isNarrowControlsViewport(opts.width, opts.height);
  const firstId = specs[0].id;

  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i];
    if (i === 0) {
      innerApi.addPanel({
        id: spec.id,
        component: "controls",
        title: spec.title,
        params: { paneId: spec.id },
        position: {
          referencePanel: viewId,
          direction: narrow ? "below" : "left",
        },
        ...(narrow
          ? { initialHeight: narrowControlInitialHeight(opts.height) }
          : { initialWidth: WIDE_CONTROL_WIDTH }),
      });
    } else {
      innerApi.addPanel({
        id: spec.id,
        component: "controls",
        title: spec.title,
        params: { paneId: spec.id },
        position: {
          referencePanel: firstId,
          direction: "within",
        },
      });
    }
  }

  // Apply optional Dockview tab-group chips inside the control group.
  if (innerApi.createTabGroup && innerApi.addPanelToTabGroup) {
    const byLabel = new Map<string, string[]>();
    for (const s of specs) {
      if (s.tabGroup) {
        byLabel.set(s.tabGroup, [...(byLabel.get(s.tabGroup) ?? []), s.id]);
      }
    }
    for (const [label, ids] of byLabel) {
      const firstGroupId = innerApi.getPanel(ids[0])?.group?.id;
      if (!firstGroupId) continue;
      const tg = innerApi.createTabGroup({ groupId: firstGroupId, label });
      for (const id of ids) {
        if (innerApi.getPanel(id)?.group?.id === firstGroupId) {
          innerApi.addPanelToTabGroup({ groupId: firstGroupId, tabGroupId: tg.id, panelId: id });
        }
      }
    }
  }

  const targetActive =
    opts.activeTab && innerApi.getPanel(opts.activeTab) && opts.activeTab !== viewId
      ? opts.activeTab
      : firstId;
  innerApi.getPanel(targetActive)?.api.setActive();
}

export function stripNonViewPanels(innerApi: DockviewLike, viewId = VIEW_PANEL_ID): void {
  for (const panel of [...innerApi.panels]) {
    if (panel.id !== viewId) {
      innerApi.removePanel(panel);
    }
  }
  if (!innerApi.getPanel(viewId)) {
    innerApi.addPanel({ id: viewId, component: "view", title: "view" });
  }
}

export function restoreControlsLayout(
  innerApi: DockviewLike,
  savedLayout: SerializedDockview | undefined,
  opts: ArrangeControlsOptions,
): boolean {
  const viewId = opts.viewId ?? VIEW_PANEL_ID;
  const expectedControlIds = new Set(
    getDeclaredControlIds(opts.sections, opts.hasSettings, opts.settingsId),
  );
  let restored = false;

  if (savedLayout && typeof savedLayout === "object") {
    try {
      innerApi.fromJSON(savedLayout);
      // Prune panels that no longer exist in the panel's declared controls.
      for (const p of [...innerApi.panels]) {
        if (p.id !== viewId && !expectedControlIds.has(p.id)) {
          innerApi.removePanel(p);
        }
      }
      restored = Boolean(innerApi.getPanel(viewId)) && hasAnyVisibleControlPanel(innerApi, viewId);
    } catch {
      restored = false;
    }
  }

  if (!restored) {
    innerApi.clear();
    arrangeDefaultControlsLayout(innerApi, opts);
  }
  return restored;
}

export function buildControlSectionsState(
  innerApi: Pick<DockviewLike, "getPanel"> | null,
  sections: ControlSectionDecl[],
  hasSettings: boolean,
  settingsId = SETTINGS_PANEL_ID,
  settingsTitle = SETTINGS_PANEL_TITLE,
): ControlSectionInfo[] {
  const out: ControlSectionInfo[] = sections.map((s) => ({
    id: s.id,
    label: s.label,
    visible: Boolean(innerApi?.getPanel(s.id)),
  }));
  if (hasSettings) {
    out.push({
      id: settingsId,
      label: settingsTitle,
      visible: Boolean(innerApi?.getPanel(settingsId)),
    });
  }
  return out;
}

export function showSingleControlPanel(
  innerApi: DockviewLike,
  sectionId: string,
  opts: ArrangeControlsOptions & { savedLayout?: SerializedDockview },
): void {
  const existing = innerApi.getPanel(sectionId);
  if (existing) {
    existing.api.setActive();
    return;
  }

  const viewId = opts.viewId ?? VIEW_PANEL_ID;
  const spec = resolveControlPanelSpecs(opts).find((s) => s.id === sectionId);
  if (!spec) return;

  const existingControls = innerApi.panels.filter((p) => p.id !== viewId);

  // If controls were completely hidden and a saved layout includes this panel,
  // restore from savedLayout and remove the other control panels so this
  // panel returns to its remembered dock/float position.
  if (
    existingControls.length === 0 &&
    opts.savedLayout &&
    typeof opts.savedLayout === "object" &&
    opts.savedLayout.panels &&
    sectionId in opts.savedLayout.panels
  ) {
    try {
      innerApi.fromJSON(opts.savedLayout);
      for (const p of [...innerApi.panels]) {
        if (p.id !== viewId && p.id !== sectionId) {
          innerApi.removePanel(p);
        }
      }
      if (innerApi.getPanel(viewId) && innerApi.getPanel(sectionId)) {
        innerApi.getPanel(sectionId)?.api.setActive();
        return;
      }
    } catch {
      innerApi.clear();
    }
  }

  if (!innerApi.getPanel(viewId)) {
    innerApi.addPanel({ id: viewId, component: "view", title: "view" });
  }

  if (existingControls.length > 0) {
    innerApi.addPanel({
      id: spec.id,
      component: "controls",
      title: spec.title,
      params: { paneId: spec.id },
      position: { referencePanel: existingControls[0].id, direction: "within" },
    });
  } else {
    const narrow = isNarrowControlsViewport(opts.width, opts.height);
    innerApi.addPanel({
      id: spec.id,
      component: "controls",
      title: spec.title,
      params: { paneId: spec.id },
      position: { referencePanel: viewId, direction: narrow ? "below" : "left" },
      ...(narrow
        ? { initialHeight: narrowControlInitialHeight(opts.height) }
        : { initialWidth: WIDE_CONTROL_WIDTH }),
    });
  }
  innerApi.getPanel(spec.id)?.api.setActive();
}

export function hideSingleControlPanel(
  innerApi: DockviewLike,
  sectionId: string,
  viewId = VIEW_PANEL_ID,
): { snapshotBeforeRemove?: SerializedDockview; becameEmpty: boolean } {
  const target = innerApi.getPanel(sectionId);
  if (!target) {
    return { becameEmpty: !hasAnyVisibleControlPanel(innerApi, viewId) };
  }
  const remaining = innerApi.panels.filter((p) => p.id !== viewId && p.id !== sectionId);
  const becameEmpty = remaining.length === 0;
  const snapshotBeforeRemove = becameEmpty ? innerApi.toJSON() : undefined;
  innerApi.removePanel(target);
  return { snapshotBeforeRemove, becameEmpty };
}
