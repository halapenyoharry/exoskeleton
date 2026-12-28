import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useRef, useState } from "react";
import {
  BRANE_CONTROLS,
  mount,
  type BraneControlValues,
  type BraneHandle,
} from "rmix-brane-audio-environment";
import { ensureHostAudioContext, getHostBraneInput, hostAudio } from "../../audio/host-audio.ts";
import { argsToValue, findNode, panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import { errorText } from "../../utils/file-io.ts";
import { describeBranePanel, indexBraneControls, sanitizeBraneParams } from "./brane-osc.ts";
import "./RmixBaePanel.css";

export interface RmixBaeParams extends BraneControlValues {
  /** Named shared host audio bus channel feeding this brane's stereo analysers (defaults to `"main"`). */
  audioChannel?: string;
}

export const rmixBaeDefaults: RmixBaeParams = {};

const mountedBranes = new Map<string, BraneHandle>();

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

export default function RmixBaePanel(props: IDockviewPanelProps<RmixBaeParams>) {
  const { api } = props;
  const panelId = api.id;
  const audioChannel =
    typeof props.params?.audioChannel === "string" && props.params.audioChannel.trim()
      ? props.params.audioChannel.trim()
      : "main";

  const hostRef = useRef<HTMLDivElement | null>(null);
  const initialParamsRef = useRef<RmixBaeParams | undefined>(props.params);
  const panelNodeRef = useRef<OscNode | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const base = panelBase(panelId);
    const initialValues = sanitizeBraneParams(initialParamsRef.current);
    const showControls = initialValues.controlsVisible !== false;
    const audioContext = ensureHostAudioContext();
    const input = getHostBraneInput(audioChannel);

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

    mountedBranes.set(panelId, handle);
    const releaseConsumer = hostAudio.retainBraneConsumer();
    const releasePianoBridge = retainPianoOscBridge();

    let lastActuatorsKey = JSON.stringify(handle.getValues().actuators ?? []);

    function syncFromHandle(persist: boolean) {
      const snap = sanitizeBraneParams(handle.getValues());
      lastActuatorsKey = JSON.stringify(snap.actuators ?? []);
      const node = describeBranePanel(base, BRANE_CONTROLS, snap);
      panelNodeRef.current = node;
      publishDescription(panelId, "panel", node);
      if (persist) {
        api.updateParameters({
          ...snap,
          ...(audioChannel !== "main" ? { audioChannel } : {}),
        });
      }
    }

    syncFromHandle(false);

    // Persist freehand ball clicks / shift-clicks directly on the 3D membrane canvas.
    const onHostClick = () => {
      const nextKey = JSON.stringify(handle.getValues().actuators ?? []);
      if (nextKey !== lastActuatorsKey) {
        syncFromHandle(true);
      }
    };
    el.addEventListener("click", onHostClick);

    // Pause frame loop whenever this Dockview tab or the browser tab is hidden.
    let tabVisible = api.isVisible;
    const applyRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      const shouldRun = tabVisible && docVisible;
      if (shouldRun) {
        handle.resize();
      }
      handle.setRunning(shouldRun);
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

    const unsubPanel1 = subscribeOsc(`${base}/*`, onControlOsc);
    const unsubPanel2 = subscribeOsc(`${base}/*/*`, onControlOsc);
    const unsubBrane1 = subscribeOsc("/brane/*", onControlOsc);
    const unsubBrane2 = subscribeOsc("/brane/*/*", onControlOsc);

    return () => {
      unsubPanel1();
      unsubPanel2();
      unsubBrane1();
      unsubBrane2();
      visSub.dispose();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVisibility);
      }
      el.removeEventListener("click", onHostClick);
      releasePianoBridge();
      releaseConsumer();
      withdrawDescription(panelId, "panel");
      mountedBranes.delete(panelId);
      handle.dispose();
      panelNodeRef.current = null;
    };
  }, [api, panelId, audioChannel]);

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
