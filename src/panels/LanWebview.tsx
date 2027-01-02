import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { IDockviewPanelProps } from "dockview-react";
import { clearSharedWebviewPending, isSharedWebviewPending } from "../persistence/share-context";
import { registerSharePreparer } from "../persistence/share-flush";
import { normalizeWebviewUrl } from "./webview-url";
import "./LanWebview.css";

const FALLBACK_URL = "https://dockview.dev";
const INVALID_URL_MESSAGE = "Enter an http or https address.";

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface LanWebviewParams {
  url?: string;
}

export default function LanWebview(props: IDockviewPanelProps<LanWebviewParams>) {
  // The URL is held in panel params (Dockview's per-panel state), so it
  // persists across restarts as part of the serialized layout.
  const initialRawUrl = props.params?.url ?? FALLBACK_URL;
  const initialLoadedUrl = normalizeWebviewUrl(initialRawUrl) ?? FALLBACK_URL;
  const [url, setUrl] = useState(initialRawUrl);
  const [loadedUrl, setLoadedUrl] = useState(initialLoadedUrl);
  const [awaitingTap, setAwaitingTap] = useState(() => isSharedWebviewPending(props.api.id));
  const [urlError, setUrlError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Flush any valid typed URL before sharing so the link matches what is on screen.
  useEffect(() => {
    return registerSharePreparer(props.api.id, () => {
      const normalized = normalizeWebviewUrl(url);
      if (normalized) props.api.updateParameters({ url: normalized });
    });
  }, [props.api, url]);

  function loadNow() {
    clearSharedWebviewPending(props.api.id);
    setAwaitingTap(false);
    setReloadKey((k) => k + 1);
  }

  function go() {
    const normalized = normalizeWebviewUrl(url);
    if (!normalized) {
      setUrlError(INVALID_URL_MESSAGE);
      return;
    }
    setUrlError(null);
    setUrl(normalized);
    setLoadedUrl(normalized);
    clearSharedWebviewPending(props.api.id);
    setAwaitingTap(false);
    setReloadKey((k) => k + 1);
    // Write the new URL back into params so it'll be saved with the layout.
    props.api.updateParameters({ url: normalized });
  }

  function openBeside() {
    const target = normalizeWebviewUrl(url);
    if (!target) {
      setUrlError(INVALID_URL_MESSAGE);
      return;
    }
    setUrlError(null);
    if (inTauri()) {
      openUrl(target).catch((err) => console.error("[exoskeleton] openUrl failed:", err));
      return;
    }
    window.open(target, "_blank", "noopener,noreferrer");
  }

  // A parent page cannot reliably detect whether a cross-origin iframe was
  // refused via X-Frame-Options or CSP frame-ancestors — the load event and
  // contentDocument access give no signal across origins. Do not fake
  // refusal detection here; surface the "Open beside" route openly instead.
  // Pure content — the host wraps this in PanelRoot via exoPanel().
  return (
    <>
      <div className="panel-toolbar">
        <input
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (urlError) setUrlError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") go();
          }}
          placeholder="example.com or http://lan-host:port"
          spellCheck={false}
        />
        <button type="button" onClick={go}>
          go
        </button>
        <button type="button" onClick={() => setReloadKey((k) => k + 1)}>
          reload
        </button>
        <button type="button" className="webview-open-beside" onClick={openBeside}>
          Open beside
        </button>
      </div>
      <div
        className={urlError ? "webview-note webview-note--error" : "webview-note"}
        role={urlError ? "alert" : undefined}
      >
        {urlError ??
          "Many sites refuse to be shown inside another page — use Open beside to view them."}
      </div>
      <div className="panel-body">
        {awaitingTap ? (
          <section className="webview-consent" aria-label="Confirm shared web address">
            <p className="webview-consent__title">Shared link wants to load:</p>
            <p className="webview-consent__url">{loadedUrl}</p>
            <div className="webview-consent__actions">
              <button type="button" className="webview-consent__load" onClick={loadNow}>
                Load this address
              </button>
              <button type="button" className="webview-open-beside" onClick={openBeside}>
                Open beside
              </button>
            </div>
          </section>
        ) : (
          <iframe
            key={reloadKey}
            className="webview-frame"
            src={loadedUrl}
            title="webview"
            allow="clipboard-write; fullscreen"
          />
        )}
      </div>
    </>
  );
}
