// Per-panel visibility of the controls area (pre-M3 Splitview cell, M3+
// per-panel control panels). The group's header actions (HeaderActions.tsx)
// and tab context menu (src/chrome/tab-context-menu.ts) meet the panel's
// controls wrapper here across React subtrees.

type Entry = { visible: boolean; show: () => void; hide?: () => void };

export interface ControlSectionInfo {
  id: string;
  label: string;
  visible: boolean;
}

export interface PanelControlsInfo {
  visible: boolean;
  toggleAll: () => void;
  sections?: ControlSectionInfo[];
  toggleSection?: (sectionId: string) => void;
}

const entries = new Map<string, Entry>();
const controlsEntries = new Map<string, PanelControlsInfo>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => {
    l();
  });
}

export function registerPanesVisibility(panelId: string, entry: Entry): () => void {
  entries.set(panelId, entry);
  emit();
  return () => {
    entries.delete(panelId);
    emit();
  };
}

export function setPanesVisible(panelId: string, visible: boolean): void {
  const e = entries.get(panelId);
  if (!e || e.visible === visible) return;
  entries.set(panelId, { ...e, visible });
  emit();
}

export function getPanesVisibility(panelId: string): Entry | undefined {
  const legacy = entries.get(panelId);
  if (legacy) return legacy;
  const info = controlsEntries.get(panelId);
  if (!info) return undefined;
  return {
    visible: info.visible,
    show: () => {
      if (!info.visible) info.toggleAll();
    },
    hide: () => {
      if (info.visible) info.toggleAll();
    },
  };
}

export function registerPanelControls(panelId: string, info: PanelControlsInfo): () => void {
  controlsEntries.set(panelId, info);
  emit();
  return () => {
    if (controlsEntries.get(panelId) === info) {
      controlsEntries.delete(panelId);
      emit();
    }
  };
}

export function updatePanelControls(panelId: string, patch: Partial<PanelControlsInfo>): void {
  const prev = controlsEntries.get(panelId);
  if (!prev) return;
  controlsEntries.set(panelId, { ...prev, ...patch });
  emit();
}

export function getPanelControlsInfo(panelId: string): PanelControlsInfo | undefined {
  return controlsEntries.get(panelId);
}

export function getPanelControlsState(panelId: string): PanelControlsInfo | undefined {
  return controlsEntries.get(panelId);
}

export function togglePanelControls(panelId: string): void {
  const info = controlsEntries.get(panelId);
  if (info) {
    info.toggleAll();
    return;
  }
  const legacy = entries.get(panelId);
  if (!legacy) return;
  if (legacy.visible) legacy.hide?.();
  else legacy.show();
}

export function toggleControlSection(panelId: string, sectionId: string): void {
  const info = controlsEntries.get(panelId);
  info?.toggleSection?.(sectionId);
}

export function subscribePanesVisibility(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
