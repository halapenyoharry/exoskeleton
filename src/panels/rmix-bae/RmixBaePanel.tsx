import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BRANE_CONTROLS,
  mount,
  type BraneControlValues,
  type BraneHandle,
} from "rmix-brane-audio-environment";
import { ensureHostAudioContext, getHostBraneInput, hostAudio } from "../../audio/host-audio.ts";
import {
  getSoundNode,
  listSoundNodes,
  registerSoundNode,
  updateSoundNode,
} from "../../audio/signal-registry.ts";
import { argsToValue, findNode, panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { sendOsc, subscribeOsc, type OscArg } from "../../osc/index.ts";
import { registerPanelControls, updatePanelControls } from "../../panes-visibility.ts";
import { registerSharePreparer } from "../../persistence/share-flush.ts";
import { errorText } from "../../utils/file-io.ts";
import {
  computeMembraneEnergyAndPeak,
  computeModulatedValue,
  describeBranePanel,
  indexBraneControls,
  isAllowedModTarget,
  normalizeModRoutes,
  parseBraneModSetArgs,
  sanitizeBraneParams,
  type BraneModRoute,
} from "./brane-osc.ts";
import "./RmixBaePanel.css";

const MOD_SAMPLE_INTERVAL_MS = 40;
const OUT_DELTA_THRESHOLD = 0.005;

export interface RmixBaeParams extends BraneControlValues {
  /** Named shared host audio bus channel feeding this brane's stereo analysers (defaults to `"main"`). */
  audioChannel?: string;
  /** Configurable modulation sends driven by membrane `energy` or `peak` outputs at ~25 Hz. */
  modRoutes?: BraneModRoute[];
}

export const rmixBaeDefaults: RmixBaeParams = {};

const mountedBranes = new Map<string, BraneHandle>();
let dispatchingModDepth = 0;

/** Inspect a mounted brane instance by Dockview panel id (used by verification harnesses). */
export function getMountedBrane(panelId: string): BraneHandle | undefined {
  return mountedBranes.get(panelId);
}

/** Active mounted brane panel ids. */
export function listMountedBraneIds(): string[] {
  return [...mountedBranes.keys()];
}

// Reference-counted singleton bridge from /exoskeleton/piano/note-{on,off} into
// the shared hostAudio bus so N mounted brane panels share one oscillator per note.
let pianoBridgeRefs = 0;
let pianoUnsubOn: (() => void) | null = null;
let pianoUnsubOff: (() => void) | null = null;

function retainPianoOscBridge(): () => void {
  pianoBridgeRefs += 1;
  if (pianoBridgeRefs === 1) {
    pianoUnsubOn = subscribeOsc("/exoskeleton/piano/note-on", (_addr, args) => {
      // Yield to mounted synth panel(s) so rmix-BAE does not double-trigger sine waves over synth.
      if (hostAudio.synthCount() > 0) return;
      const midi = args[0]?.value;
      const velocity = args[1]?.value;
      if (typeof midi !== "number") return;
      const scopeMounted =
        typeof document !== "undefined" && Boolean(document.querySelector(".scope-canvas"));
      hostAudio.noteOn(midi, typeof velocity === "number" ? velocity : 100, {
        toDestination: !scopeMounted,
      });
    });
    pianoUnsubOff = subscribeOsc("/exoskeleton/piano/note-off", (_addr, args) => {
      const midi = args[0]?.value;
      if (typeof midi !== "number") return;
      hostAudio.noteOff(midi);
    });
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    pianoBridgeRefs = Math.max(0, pianoBridgeRefs - 1);
    if (pianoBridgeRefs === 0) {
      pianoUnsubOn?.();
      pianoUnsubOff?.();
      pianoUnsubOn = null;
      pianoUnsubOff = null;
    }
  };
}

function resolveTargetRange(targetAddress: string): { min?: number; max?: number } | undefined {
  if (targetAddress.startsWith("/exo/panel/")) {
    const rest = targetAddress.slice("/exo/panel/".length);
    const slash = rest.indexOf("/");
    if (slash > 0) {
      const segId = rest.slice(0, slash);
      const direct = getSoundNode(segId);
      const hit = direct?.modulatableParams?.find((m) => m.address === targetAddress);
      if (hit) return { min: hit.min, max: hit.max };
    }
  }
  for (const node of listSoundNodes()) {
    const hit = node.modulatableParams?.find((m) => m.address === targetAddress);
    if (hit) return { min: hit.min, max: hit.max };
  }
  return undefined;
}

function modRouteKey(route: BraneModRoute): string {
  return `${route.id}|${route.source}|${route.targetAddress}|${route.amount}|${route.base}|${route.enabled !== false}`;
}

export default function RmixBaePanel(props: IDockviewPanelProps<RmixBaeParams>) {
  const { api } = props;
  const panelId = api.id;
  const audioChannel =
    typeof props.params?.audioChannel === "string" && props.params.audioChannel.trim()
      ? props.params.audioChannel.trim()
      : "main";
  const modRoutes = useMemo(
    () => normalizeModRoutes(props.params?.modRoutes, panelId),
    [props.params?.modRoutes, panelId],
  );

  const hostRef = useRef<HTMLDivElement | null>(null);
  const initialParamsRef = useRef<RmixBaeParams | undefined>(props.params);
  const audioChannelRef = useRef<string>(audioChannel);
  audioChannelRef.current = audioChannel;
  const modRoutesRef = useRef<BraneModRoute[]>(modRoutes);
  modRoutesRef.current = modRoutes;

  const handleRef = useRef<BraneHandle | null>(null);
  const appliedAudioChannelRef = useRef<string | null>(null);
  const appliedModRoutesRef = useRef<BraneModRoute[] | null>(null);
  const syncFromHandleRef = useRef<((persist: boolean) => void) | null>(null);
  const panelNodeRef = useRef<OscNode | null>(null);
  const lastRouteSendValuesRef = useRef<Map<string, number>>(new Map());
  const [mountError, setMountError] = useState<string | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const base = panelBase(panelId);
    const initialValues = sanitizeBraneParams(initialParamsRef.current);
    const showControls = initialValues.controlsVisible !== false;
    const audioContext = ensureHostAudioContext();
    const input = getHostBraneInput(audioChannelRef.current);

    let handle: BraneHandle;
    try {
      handle = mount(el, {
        audioContext,
        input,
        oscPrefix: base,
        showControls,
        params: initialValues,
        onControlChange: () => {
          syncFromHandle(true);
        },
      });
      setMountError(null);
    } catch (err) {
      setMountError(`rmix-BAE could not start: ${errorText(err)}`);
      return;
    }

    handleRef.current = handle;
    appliedAudioChannelRef.current = audioChannelRef.current;
    appliedModRoutesRef.current = modRoutesRef.current;
    mountedBranes.set(panelId, handle);
    const releaseConsumer = hostAudio.retainBraneConsumer();
    const releasePianoBridge = retainPianoOscBridge();

    let lastActuatorsKey = JSON.stringify(handle.getValues().actuators ?? []);
    let prevEnergy = 0;
    let prevPeak = 0;
    let modTimer: ReturnType<typeof setInterval> | null = null;

    function buildFullParams(snap: BraneControlValues): RmixBaeParams {
      return {
        ...snap,
        audioChannel: audioChannelRef.current,
        modRoutes: modRoutesRef.current,
      };
    }

    function syncFromHandle(persist: boolean) {
      const snap = sanitizeBraneParams(handle.getValues());
      lastActuatorsKey = JSON.stringify(snap.actuators ?? []);
      const visible = snap.controlsVisible !== false;
      updatePanelControls(panelId, { visible });

      const routes = modRoutesRef.current;
      const node = describeBranePanel(base, BRANE_CONTROLS, snap, routes);
      panelNodeRef.current = node;
      publishDescription(panelId, "panel", node);

      const fullParams = buildFullParams(snap);
      updateSoundNode(panelId, { params: fullParams as unknown as Record<string, unknown> });

      if (persist) {
        api.updateParameters(fullParams);
      }
    }

    syncFromHandleRef.current = syncFromHandle;

    const unregisterSoundNode = registerSoundNode({
      panelId,
      kind: "rmix-bae",
      title: "rmix-BAE",
      outputs: ["energy", "peak"],
      params: buildFullParams(sanitizeBraneParams(handle.getValues())) as unknown as Record<
        string,
        unknown
      >,
      updateParams: (patch) => api.updateParameters(patch),
    });

    const unregisterControls = registerPanelControls(panelId, {
      visible: handle.get("controlsVisible") !== false,
      toggleAll: () => {
        const next = !(handle.get("controlsVisible") !== false);
        if (handle.get("controlsVisible") !== next) {
          handle.set("controlsVisible", next);
        }
        updatePanelControls(panelId, { visible: next });
        syncFromHandle(true);
      },
    });

    const unregisterShare = registerSharePreparer(panelId, () => {
      syncFromHandle(true);
    });

    syncFromHandle(false);

    // Sample membrane height map at ~25 Hz only while active/running.
    const sampleMembraneOutputs = () => {
      if (!handle.isRunning()) return;
      const heights = handle.debug?.physics?.getHeightMap?.();
      if (!heights) return;
      const { energy, peak } = computeMembraneEnergyAndPeak(heights);

      const energyChanged =
        Math.abs(energy - prevEnergy) >= OUT_DELTA_THRESHOLD || (energy === 0 && prevEnergy !== 0);
      if (energyChanged) {
        prevEnergy = energy;
        const arg: OscArg = { type: "float", value: energy };
        void sendOsc(`${base}/out/energy`, [arg]);
        void sendOsc("/brane/out/energy", [arg]);
      }

      const peakChanged =
        Math.abs(peak - prevPeak) >= OUT_DELTA_THRESHOLD || (peak === 0 && prevPeak !== 0);
      if (peakChanged) {
        prevPeak = peak;
        const arg: OscArg = { type: "float", value: peak };
        void sendOsc(`${base}/out/peak`, [arg]);
        void sendOsc("/brane/out/peak", [arg]);
      }

      const routes = modRoutesRef.current;
      if (routes.length === 0) return;
      const sentMap = lastRouteSendValuesRef.current;
      for (const route of routes) {
        if (route.enabled === false) continue;
        if (!isAllowedModTarget(panelId, route.targetAddress)) continue;
        const sig = route.source === "peak" ? peak : energy;
        const range = resolveTargetRange(route.targetAddress);
        const value = computeModulatedValue(sig, route, range);
        const key = modRouteKey(route);
        const prev = sentMap.get(key);
        const changed =
          prev === undefined ||
          Math.abs(value - prev) >= OUT_DELTA_THRESHOLD ||
          (sig === 0 && value !== prev);
        if (!changed) continue;
        sentMap.set(key, value);
        dispatchingModDepth += 1;
        try {
          void sendOsc(route.targetAddress, [{ type: "float", value }]);
        } finally {
          dispatchingModDepth -= 1;
        }
      }
    };

    const startModSampler = () => {
      if (modTimer !== null) return;
      modTimer = setInterval(sampleMembraneOutputs, MOD_SAMPLE_INTERVAL_MS);
    };

    const stopModSampler = () => {
      if (modTimer === null) return;
      clearInterval(modTimer);
      modTimer = null;
    };

    // Persist freehand ball clicks / shift-clicks directly on the 3D membrane canvas.
    const onHostClick = () => {
      const nextKey = JSON.stringify(handle.getValues().actuators ?? []);
      if (nextKey !== lastActuatorsKey) {
        syncFromHandle(true);
      }
    };
    el.addEventListener("click", onHostClick);

    // Pause frame loop and 25 Hz modulation sampler whenever this Dockview tab or browser tab is hidden.
    let tabVisible = api.isVisible;
    const applyRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      const shouldRun = tabVisible && docVisible;
      if (shouldRun) {
        handle.resize();
      }
      handle.setRunning(shouldRun);
      if (shouldRun) {
        startModSampler();
      } else {
        stopModSampler();
      }
    };
    applyRunning();

    const visSub = api.onDidVisibilityChange((ev) => {
      tabVisible = ev.isVisible;
      applyRunning();
    });
    const onDocVisibility = () => applyRunning();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onDocVisibility);
    }

    // Wire both panel-scoped (/exo/panel/<id>/...) and broadcast (/brane/...) OSC controls.
    const controlIndex = indexBraneControls(base, BRANE_CONTROLS);
    const onControlOsc = (address: string, args: OscArg[]) => {
      if (dispatchingModDepth > 0) return;
      const hit = controlIndex.get(address);
      const root = panelNodeRef.current;
      if (!hit || !root) return;
      const target = findNode(root, hit.panelPath);
      if (!target) return;

      if (hit.descriptor.type === "trigger") {
        handle.trigger(hit.descriptor.id);
        syncFromHandle(true);
        return;
      }

      const decoded = argsToValue(target, args);
      if (decoded === undefined) return;
      if (handle.get(hit.descriptor.id) === decoded) return;
      handle.set(hit.descriptor.id, decoded);
      syncFromHandle(true);
    };

    const onModSetOsc = (_address: string, args: OscArg[]) => {
      const nextRoutes = parseBraneModSetArgs(args, modRoutesRef.current, panelId);
      if (!nextRoutes) return;
      modRoutesRef.current = nextRoutes;
      const activeKeys = new Set(nextRoutes.map(modRouteKey));
      for (const k of lastRouteSendValuesRef.current.keys()) {
        if (!activeKeys.has(k)) lastRouteSendValuesRef.current.delete(k);
      }
      syncFromHandle(true);
    };

    const onModClearOsc = () => {
      modRoutesRef.current = [];
      lastRouteSendValuesRef.current.clear();
      syncFromHandle(true);
    };

    const unsubPanel1 = subscribeOsc(`${base}/*`, onControlOsc);
    const unsubPanel2 = subscribeOsc(`${base}/*/*`, onControlOsc);
    const unsubBrane1 = subscribeOsc("/brane/*", onControlOsc);
    const unsubBrane2 = subscribeOsc("/brane/*/*", onControlOsc);
    const unsubModSet = subscribeOsc(`${base}/mod/set`, onModSetOsc);
    const unsubModClear = subscribeOsc(`${base}/mod/clear`, onModClearOsc);

    return () => {
      stopModSampler();
      unsubPanel1();
      unsubPanel2();
      unsubBrane1();
      unsubBrane2();
      unsubModSet();
      unsubModClear();
      visSub.dispose();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVisibility);
      }
      el.removeEventListener("click", onHostClick);
      unregisterShare();
      unregisterControls();
      unregisterSoundNode();
      releasePianoBridge();
      releaseConsumer();
      withdrawDescription(panelId, "panel");
      mountedBranes.delete(panelId);
      handleRef.current = null;
      appliedAudioChannelRef.current = null;
      appliedModRoutesRef.current = null;
      syncFromHandleRef.current = null;
      handle.dispose();
      panelNodeRef.current = null;
    };
  }, [api, panelId]);

  // Live-switch audio input bus without tearing down WebGL.
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle || appliedAudioChannelRef.current === audioChannel) return;
    appliedAudioChannelRef.current = audioChannel;
    handle.setInput(getHostBraneInput(audioChannel));
    syncFromHandleRef.current?.(false);
  }, [audioChannel]);

  // Keep OSCQuery description and sent-value cache synchronized with modRoutes param updates.
  useEffect(() => {
    if (appliedModRoutesRef.current === modRoutes) return;
    appliedModRoutesRef.current = modRoutes;
    const activeKeys = new Set(modRoutes.map(modRouteKey));
    for (const k of lastRouteSendValuesRef.current.keys()) {
      if (!activeKeys.has(k)) lastRouteSendValuesRef.current.delete(k);
    }
    syncFromHandleRef.current?.(false);
  }, [modRoutes]);

  // Apply external controlsVisible param updates (without creating a loop).
  useEffect(() => {
    const handle = handleRef.current;
    const nextVisible = props.params?.controlsVisible;
    if (!handle || typeof nextVisible !== "boolean") return;
    if (handle.get("controlsVisible") !== nextVisible) {
      handle.set("controlsVisible", nextVisible);
      updatePanelControls(panelId, { visible: nextVisible });
      syncFromHandleRef.current?.(false);
    }
  }, [props.params?.controlsVisible, panelId]);

  return (
    <div className="rmix-bae-panel">
      {mountError ? (
        <div className="rmix-bae-error" role="alert">
          {mountError}
        </div>
      ) : (
        <div ref={hostRef} className="rmix-bae-host" data-panel-id={panelId} />
      )}
    </div>
  );
}
