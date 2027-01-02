import type {
  BuiltInContextMenuItem,
  GetTabContextMenuItemsParams,
  IDockviewPanel,
  ReactContextMenuItemConfig,
} from "dockview-react";
import { panelBase } from "../osc/describe.ts";
import {
  getPanelControlsState,
  getPanesVisibility,
  type PanelControlsInfo,
} from "../panes-visibility.ts";
import type { BundleDrawerDriver } from "../panels/bundle-drawer/types.ts";
import { getRegistryEntry } from "../persistence/layout-engine.ts";
import { getDefaultShellConfig, type RegistryEntry } from "../shell/shell-config.ts";
import { DOCUMENT_EDGE_ID, isPhoneWidth } from "../persistence/document-edge.ts";

export type TabContextMenuItem = BuiltInContextMenuItem | ReactContextMenuItemConfig;

interface TouchWatcherWindow {
  addEventListener: (type: string, listener: (ev: Event) => void, capture?: boolean) => void;
  removeEventListener: (type: string, listener: (ev: Event) => void, capture?: boolean) => void;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

const TOUCH_RELEASE_GHOST_MS = 450;
let touchWatcherInstalled = false;
const activeTouchPointers = new Set<number>();
let activeTouchesCount = 0;
let activeGhostGuardCleanup: (() => void) | null = null;

function ensureActiveTouchWatcher(): void {
  if (touchWatcherInstalled || typeof window === "undefined") return;
  touchWatcherInstalled = true;
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch" || e.pointerType === "pen") {
        activeTouchPointers.add(e.pointerId);
      }
    },
    true,
  );
  const clearPointer = (e: PointerEvent) => {
    activeTouchPointers.delete(e.pointerId);
  };
  window.addEventListener("pointerup", clearPointer, true);
  window.addEventListener("pointercancel", clearPointer, true);
  window.addEventListener(
    "touchstart",
    (e) => {
      activeTouchesCount = e.touches.length;
    },
    true,
  );
  const syncTouches = (e: TouchEvent) => {
    activeTouchesCount = e.touches.length;
  };
  window.addEventListener("touchend", syncTouches, true);
  window.addEventListener("touchcancel", syncTouches, true);
}

export function isTouchOpeningEvent(event: unknown): boolean {
  if (activeTouchPointers.size > 0 || activeTouchesCount > 0) return true;
  if (!event || typeof event !== "object") return false;
  const ev = event as { type?: string; pointerType?: string };
  return ev.type === "pointerdown" && (ev.pointerType === "touch" || ev.pointerType === "pen");
}

/**
 * When a long-press opens `.dv-context-menu` while the finger is still down,
 * `shiftAbsoluteElementIntoView` can move a menu item directly beneath the
 * pressed finger. Swallows the synthetic `mouseup` / `click` emitted when that
 * opening touch lifts, while immediately disarming on any new `pointerdown` /
 * `touchstart` so the user's next tap on a menu item works without delay.
 */
export function armTouchReleaseGhostClickGuard(
  win: TouchWatcherWindow | undefined = typeof window !== "undefined"
    ? (window as unknown as TouchWatcherWindow)
    : undefined,
  now: () => number = Date.now,
): () => void {
  activeGhostGuardCleanup?.();
  if (!win) return () => {};

  let phase: "waiting-release" | "released" = "waiting-release";
  let releasedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const disarm = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) {
      win.clearTimeout(timer);
      timer = undefined;
    }
    win.removeEventListener("pointerdown", onNewPress, true);
    win.removeEventListener("touchstart", onNewPress, true);
    win.removeEventListener("pointerup", onRelease, true);
    win.removeEventListener("touchend", onRelease, true);
    win.removeEventListener("pointercancel", onRelease, true);
    win.removeEventListener("mouseup", onMenuReleaseClick, true);
    win.removeEventListener("click", onMenuReleaseClick, true);
    if (activeGhostGuardCleanup === disarm) {
      activeGhostGuardCleanup = null;
    }
  };

  const onNewPress = () => {
    disarm();
  };

  const onRelease = () => {
    if (phase === "waiting-release") {
      phase = "released";
      releasedAt = now();
      timer = win.setTimeout(disarm, TOUCH_RELEASE_GHOST_MS);
    }
  };

  const onMenuReleaseClick = (event: Event) => {
    const target = event.target as { closest?: (sel: string) => unknown } | null;
    if (!target?.closest?.(".dv-context-menu")) return;
    const withinWindow =
      phase === "waiting-release" ||
      (phase === "released" && now() - releasedAt <= TOUCH_RELEASE_GHOST_MS);
    if (!withinWindow) {
      disarm();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation?.();
    event.stopPropagation();
    if (event.type === "click") {
      disarm();
    }
  };

  win.addEventListener("pointerdown", onNewPress, true);
  win.addEventListener("touchstart", onNewPress, true);
  win.addEventListener("pointerup", onRelease, true);
  win.addEventListener("touchend", onRelease, true);
  win.addEventListener("pointercancel", onRelease, true);
  win.addEventListener("mouseup", onMenuReleaseClick, true);
  win.addEventListener("click", onMenuReleaseClick, true);

  activeGhostGuardCleanup = disarm;
  return disarm;
}

export interface TabContextMenuDeps {
  bundleDrawerDriver?: Pick<
    BundleDrawerDriver,
    "listBundles" | "listPaneBindings" | "rewirePane" | "disconnectPane"
  > | null;
  duplicatePanel: (panel: IDockviewPanel) => void;
  sharePanel?: (panel: IDockviewPanel) => void;
  copyText?: (text: string) => Promise<void> | void;
  isPhone?: boolean;
  getControlsInfo?: (panelId: string) => PanelControlsInfo | undefined;
  getLegacyPanesVisibility?: (
    panelId: string,
  ) => { visible: boolean; show: () => void; hide?: () => void } | undefined;
  isBundleViewComponent?: (componentKey: string) => boolean;
  resolveComponentKey?: (panelId: string) => string | undefined;
  getDefaultBundleId?: () => string | undefined;
  registry?: RegistryEntry[];
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback for non-HTTPS LAN origins.
    }
  }
  if (typeof document !== "undefined") {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } finally {
      ta.remove();
    }
  }
}

export function isPanelPinned(
  panel: Pick<IDockviewPanel, "params"> & { api?: { isPinned?: boolean } },
): boolean {
  return Boolean(panel.api?.isPinned) || panel.params?.pinned === true;
}

export function togglePanelPin(panel: IDockviewPanel, group: IDockviewPanel["group"]): void {
  const nextPinned = !isPanelPinned(panel);
  panel.api.updateParameters({ pinned: nextPinned ? true : undefined });
  const panels = group.panels;
  const curIndex = panels.indexOf(panel);
  const targetIndex = panels.filter((p) => p !== panel && isPanelPinned(p)).length;
  if (curIndex !== -1 && curIndex !== targetIndex) {
    panel.api.moveTo({
      group,
      position: "center",
      index: targetIndex,
      skipSetActive: group.activePanel !== panel,
    });
  }
}

function detectPhone(): boolean {
  if (isPhoneWidth()) return true;
  if (typeof document !== "undefined" && document.querySelector(".exo-phone, .exo-deck")) {
    return true;
  }
  return false;
}

function fallbackResolveComponentKey(
  panelId: string,
  registry: RegistryEntry[] = getDefaultShellConfig().registry,
): string | undefined {
  if (registry.some((e) => e.id === panelId)) return panelId;
  let best: string | undefined;
  for (const entry of registry) {
    if (panelId.startsWith(`${entry.id}-`) && (!best || entry.id.length > best.length)) {
      best = entry.id;
    }
  }
  return best;
}

function clonePanelParams(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw) return {};
  const { pinned: _pinned, ...rest } = raw;
  try {
    return structuredClone(rest);
  } catch {
    return { ...rest };
  }
}

export function extractDuplicateOptions(
  panel: Pick<IDockviewPanel, "id" | "params"> & { view?: { contentComponent?: string } },
  deps: Pick<TabContextMenuDeps, "bundleDrawerDriver" | "resolveComponentKey" | "registry">,
): {
  componentId: string;
  bundleId?: string;
  params: Record<string, unknown>;
} {
  const componentId =
    panel.view?.contentComponent ||
    deps.resolveComponentKey?.(panel.id) ||
    fallbackResolveComponentKey(panel.id, deps.registry) ||
    panel.id;
  const rawParams = (panel.params ?? {}) as Record<string, unknown>;
  const params = clonePanelParams(rawParams);
  const explicitBundleId = typeof rawParams.bundleId === "string" ? rawParams.bundleId : undefined;
  const binding = deps.bundleDrawerDriver?.listPaneBindings().find((b) => b.panelId === panel.id);
  const bundleId =
    explicitBundleId !== undefined
      ? explicitBundleId
      : binding?.bundleId
        ? binding.bundleId
        : undefined;
  return {
    componentId,
    ...(bundleId !== undefined ? { bundleId } : {}),
    params,
  };
}

export function buildTabContextMenuItems(
  params: GetTabContextMenuItemsParams,
  deps: TabContextMenuDeps,
): TabContextMenuItem[] {
  ensureActiveTouchWatcher();
  if (isTouchOpeningEvent(params.event)) {
    armTouchReleaseGhostClickGuard();
  }
  const { panel, group, api } = params;
  const copyText = deps.copyText ?? copyTextToClipboard;
  const oscAddress = panelBase(panel.id);
  const copyOscItem: ReactContextMenuItemConfig = {
    label: "Copy OSC address",
    action: () => {
      void Promise.resolve(copyText(oscAddress)).catch(() => {});
    },
  };

  // Structural edge tabs (document-edge, status-bar edge): non-destructive only.
  const isEdge = group.id === DOCUMENT_EDGE_ID || group.api.location.type === "edge";
  if (isEdge) {
    return [copyOscItem];
  }

  const items: TabContextMenuItem[] = [];
  const panels = group.panels;
  const anyPinned = panels.some((p) => isPanelPinned(p));
  const panelIndex = panels.indexOf(panel);

  items.push("close");
  if (anyPinned) {
    const othersTargets = panels.filter((p) => p !== panel && !isPanelPinned(p));
    const leftTargets =
      panelIndex > 0 ? panels.slice(0, panelIndex).filter((p) => !isPanelPinned(p)) : [];
    const rightTargets =
      panelIndex >= 0 ? panels.slice(panelIndex + 1).filter((p) => !isPanelPinned(p)) : [];

    items.push({
      label: "Close Others",
      disabled: othersTargets.length === 0,
      action: () => {
        for (const p of [...othersTargets]) p.api.close();
      },
    });
    items.push({
      label: "Close to the Left",
      disabled: leftTargets.length === 0,
      action: () => {
        for (const p of [...leftTargets]) p.api.close();
      },
    });
    items.push({
      label: "Close to the Right",
      disabled: rightTargets.length === 0,
      action: () => {
        for (const p of [...rightTargets]) p.api.close();
      },
    });
  } else {
    items.push("closeOthers", "closeLeft", "closeRight");
  }

  items.push("separator", "maximize");

  const isPhone = deps.isPhone ?? detectPhone();
  if (!isPhone) {
    items.push("float", "popout");
  }

  const hasPinnedTabsService = Boolean(
    (api as unknown as { pinnedTabsService?: unknown }).pinnedTabsService,
  );
  if (hasPinnedTabsService) {
    items.push("pin");
  } else {
    const pinned = isPanelPinned(panel);
    items.push({
      label: pinned ? "Unpin tab" : "Pin tab",
      action: () => togglePanelPin(panel, group),
    });
  }

  items.push("separator");

  // Controls section (M3 per-panel control toggles + legacy pre-M3 support).
  const controlsInfo = (deps.getControlsInfo ?? getPanelControlsState)(panel.id);
  if (controlsInfo) {
    items.push({
      label: controlsInfo.visible ? "Hide controls" : "Show controls",
      action: () => controlsInfo.toggleAll(),
    });
    if (controlsInfo.sections && controlsInfo.toggleSection) {
      const toggleSection = controlsInfo.toggleSection;
      for (const sec of controlsInfo.sections) {
        items.push({
          label: sec.visible ? `Hide ${sec.label}` : `Show ${sec.label}`,
          action: () => toggleSection(sec.id),
        });
      }
    }
    items.push("separator");
  } else {
    const legacyVis = (deps.getLegacyPanesVisibility ?? getPanesVisibility)(panel.id);
    if (legacyVis) {
      if (legacyVis.visible) {
        items.push({
          label: "Hide controls",
          disabled: !legacyVis.hide,
          action: () => legacyVis.hide?.(),
        });
      } else {
        items.push({
          label: "Show controls",
          action: () => legacyVis.show(),
        });
      }
      items.push("separator");
    }
  }

  // Bundle section (bundle viewers only, when a bundle driver is connected).
  const driver = deps.bundleDrawerDriver;
  if (driver) {
    const componentKey =
      panel.view?.contentComponent ||
      deps.resolveComponentKey?.(panel.id) ||
      fallbackResolveComponentKey(panel.id, deps.registry) ||
      panel.id;
    const bindings = driver.listPaneBindings();
    const binding = bindings.find((b) => b.panelId === panel.id);
    const isBundleView =
      (deps.isBundleViewComponent
        ? deps.isBundleViewComponent(componentKey)
        : (deps.registry
            ? deps.registry.find((e) => e.id === componentKey)
            : getRegistryEntry(componentKey)
          )?.bundleView === true) || binding !== undefined;

    if (isBundleView) {
      const rawParamBundleId =
        typeof (panel.params as Record<string, unknown> | undefined)?.bundleId === "string"
          ? ((panel.params as Record<string, unknown>).bundleId as string)
          : undefined;
      const activeBundleId =
        binding !== undefined
          ? binding.bundleId
          : rawParamBundleId !== undefined
            ? rawParamBundleId
            : (deps.getDefaultBundleId?.() ?? "");
      const bundles = driver.listBundles();
      if (bundles.length === 0) {
        items.push({ label: "Switch bundle: (none loaded)", disabled: true });
      } else {
        for (const b of bundles) {
          const isCurrent = b.id === activeBundleId;
          items.push({
            label: isCurrent ? `Bundle: ✓ ${b.title}` : `Switch bundle: ${b.title}`,
            disabled: isCurrent,
            action: () => driver.rewirePane(panel.id, b.id),
          });
        }
      }
      items.push({
        label: "Unplug bundle",
        disabled: !activeBundleId,
        action: () => driver.disconnectPane(panel.id),
      });
      items.push("separator");
    }
  }

  items.push({
    label: "Duplicate",
    action: () => deps.duplicatePanel(panel),
  });
  if (deps.sharePanel) {
    const sharePanel = deps.sharePanel;
    items.push({
      label: "Share This Panel",
      action: () => sharePanel(panel),
    });
  }
  items.push(copyOscItem);

  return items;
}
