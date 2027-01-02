import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { hostAudio } from "../../audio/host-audio.ts";
import { registerSoundNode, updateSoundNode } from "../../audio/signal-registry.ts";
import { panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import {
  createWheelzAudioRouter,
  prepareCorsMediaElement,
  type WheelzAudioRouter,
} from "./wheelz-audio.ts";
import {
  builtInPlayableItems,
  clampNumber,
  DEFAULT_WHEELZ_PARAMS,
  fetchBook,
  fetchLibrary,
  formatTime,
  normalizeAudioChannel,
  normalizeLoop,
  probeWheelzStatus,
  resolveActiveChapterIndex,
  resolveActiveSegmentAndOffset,
  savePosition,
  shouldAutoProbeWheelz,
  stepTrackIndex,
  type WheelzBookDetail,
  type WheelzParams,
  type WheelzPlayableItem,
  type WheelzScope,
} from "./wheelz-client.ts";
import { describeWheelzPanel, parseWheelzOscCommand, VALID_AUDIO_CHANNELS } from "./wheelz-osc.ts";
import "./WheelzPanel.css";

export type { WheelzParams };
export const wheelzDefaults: WheelzParams = { ...DEFAULT_WHEELZ_PARAMS };

const SESSION_DISPOSE_DELAY_MS = 150;

interface WheelzSession {
  panelId: string;
  audio: HTMLAudioElement;
  router: WheelzAudioRouter;
  localFiles: WheelzPlayableItem[];
  localObjectUrls: string[];
  activeTrackId: string;
  activeSynthTrackId: string | null;
  playing: boolean;
  positionSeconds: number;
  durationSeconds: number;
  playbackError: string | null;
  activeSegmentOffset: number;
  lastSavedPosAt: number;
  activeTrackKind: WheelzPlayableItem["kind"];
  activeTrackTitle: string;
  activeBookId: string | null;
  activeBookDetail: WheelzBookDetail | null;
  loop: boolean;
  serverOnline: boolean;
  disposeTimer: ReturnType<typeof setTimeout> | null;
  cleanupAudioListeners: () => void;
  listeners: Set<() => void>;
}

const sessions = new Map<string, WheelzSession>();

function notifySession(session: WheelzSession) {
  for (const listener of [...session.listeners]) {
    listener();
  }
}

function handleAudioPlayFailure(session: WheelzSession, err: unknown) {
  if (
    err &&
    typeof err === "object" &&
    "name" in err &&
    (err as { name: string }).name === "AbortError"
  ) {
    return;
  }
  session.playing = false;
  session.activeSynthTrackId = null;
  session.playbackError =
    err &&
    typeof err === "object" &&
    "name" in err &&
    (err as { name: string }).name === "NotAllowedError"
      ? "Playback paused by browser autoplay policy — click Play"
      : `Could not play ${session.activeTrackTitle || "audio"}: unsupported or corrupt audio`;
  notifySession(session);
}

function flushSessionRemotePosition(session: WheelzSession, posSec: number, force = false) {
  if (session.activeTrackKind !== "remote" || !session.serverOnline || !session.activeBookId) {
    return;
  }
  const now = Date.now();
  if (!force && now - session.lastSavedPosAt < 5000) return;
  session.lastSavedPosAt = now;
  void savePosition({
    bookId: session.activeBookId,
    positionSeconds: posSec,
    durationSeconds: session.durationSeconds,
    updatedAt: new Date().toISOString(),
  }).catch(() => {
    /* ignore position write errors if server stops */
  });
}

function acquireWheelzSession(
  panelId: string,
  init: {
    audioChannel: string;
    braneDrive: number;
    monitor: boolean;
    volume: number;
    initialTrackId: string;
    initialDuration: number;
  },
): WheelzSession {
  const existing = sessions.get(panelId);
  if (existing) {
    if (existing.disposeTimer !== null) {
      clearTimeout(existing.disposeTimer);
      existing.disposeTimer = null;
    }
    existing.router.updateSettings({
      audioChannel: init.audioChannel,
      braneDrive: init.braneDrive,
      monitor: init.monitor,
      volume: init.volume,
    });
    return existing;
  }

  const audio = new Audio();
  audio.crossOrigin = "anonymous";
  audio.preload = "metadata";

  const router = createWheelzAudioRouter({
    audioChannel: init.audioChannel,
    braneDrive: init.braneDrive,
    monitor: init.monitor,
    volume: init.volume,
  });

  const session: WheelzSession = {
    panelId,
    audio,
    router,
    localFiles: [],
    localObjectUrls: [],
    activeTrackId: init.initialTrackId,
    activeSynthTrackId: null,
    playing: false,
    positionSeconds: 0,
    durationSeconds: init.initialDuration,
    playbackError: null,
    activeSegmentOffset: 0,
    lastSavedPosAt: 0,
    activeTrackKind: "synth",
    activeTrackTitle: "",
    activeBookId: null,
    activeBookDetail: null,
    loop: false,
    serverOnline: false,
    disposeTimer: null,
    cleanupAudioListeners: () => {},
    listeners: new Set(),
  };

  const onLoadedMetadata = () => {
    if (
      session.activeTrackKind === "local-file" &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      session.durationSeconds = audio.duration;
      if (
        session.positionSeconds > 0 &&
        Math.abs(audio.currentTime - session.positionSeconds) > 0.2
      ) {
        try {
          audio.currentTime = Math.min(session.positionSeconds, audio.duration);
        } catch {
          /* ignore */
        }
      }
      notifySession(session);
    }
  };

  const onTimeUpdate = () => {
    const totalPos = session.activeSegmentOffset + audio.currentTime;
    session.positionSeconds = totalPos;
    flushSessionRemotePosition(session, totalPos, false);
    notifySession(session);
  };

  const onEnded = () => {
    if (session.activeTrackKind === "remote" && session.activeBookDetail) {
      const nextSegIdx = session.activeBookDetail.segments.findIndex(
        (s) => s.startSeconds > session.activeSegmentOffset + 0.1,
      );
      if (nextSegIdx >= 0) {
        const nextStart = session.activeBookDetail.segments[nextSegIdx].startSeconds;
        session.positionSeconds = nextStart;
        const resolved = resolveActiveSegmentAndOffset(
          session.activeBookDetail.segments,
          nextStart,
        );
        if (resolved) {
          session.activeSegmentOffset = resolved.segment.startSeconds;
          prepareCorsMediaElement(audio);
          audio.src = resolved.segment.url;
          try {
            audio.currentTime = resolved.offsetSeconds;
          } catch {
            /* ignore */
          }
          void audio.play().catch((err) => handleAudioPlayFailure(session, err));
        }
        notifySession(session);
        return;
      }
      if (session.loop) {
        session.positionSeconds = 0;
        const resolved = resolveActiveSegmentAndOffset(session.activeBookDetail.segments, 0);
        if (resolved) {
          session.activeSegmentOffset = resolved.segment.startSeconds;
          prepareCorsMediaElement(audio);
          audio.src = resolved.segment.url;
          try {
            audio.currentTime = resolved.offsetSeconds;
          } catch {
            /* ignore */
          }
          void audio.play().catch((err) => handleAudioPlayFailure(session, err));
        }
        notifySession(session);
        return;
      }
    } else if (session.activeTrackKind === "local-file" && session.loop) {
      session.positionSeconds = 0;
      try {
        audio.currentTime = 0;
      } catch {
        /* ignore */
      }
      void audio.play().catch((err) => handleAudioPlayFailure(session, err));
      notifySession(session);
      return;
    }
    session.playing = false;
    notifySession(session);
  };

  const onError = () => {
    if (!audio.getAttribute("src")) return;
    session.playing = false;
    session.activeSynthTrackId = null;
    session.router.stopBuiltInSynth();
    session.playbackError = `Could not play ${session.activeTrackTitle || "audio"}: unsupported or corrupt audio`;
    notifySession(session);
  };

  audio.addEventListener("loadedmetadata", onLoadedMetadata);
  audio.addEventListener("timeupdate", onTimeUpdate);
  audio.addEventListener("ended", onEnded);
  audio.addEventListener("error", onError);

  session.cleanupAudioListeners = () => {
    audio.removeEventListener("loadedmetadata", onLoadedMetadata);
    audio.removeEventListener("timeupdate", onTimeUpdate);
    audio.removeEventListener("ended", onEnded);
    audio.removeEventListener("error", onError);
  };

  sessions.set(panelId, session);
  return session;
}

function releaseWheelzSession(panelId: string) {
  const session = sessions.get(panelId);
  if (!session) return;
  if (session.disposeTimer !== null) {
    clearTimeout(session.disposeTimer);
  }
  session.disposeTimer = setTimeout(() => {
    if (session.listeners.size > 0) return;
    session.cleanupAudioListeners();
    try {
      session.audio.pause();
      session.audio.removeAttribute("src");
      session.audio.load();
    } catch {
      /* ignore */
    }
    session.router.dispose();
    for (const u of session.localObjectUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
    }
    session.localObjectUrls = [];
    sessions.delete(panelId);
  }, SESSION_DISPOSE_DELAY_MS);
}

export default function WheelzPanel(props: IDockviewPanelProps<WheelzParams>) {
  const { api } = props;
  const panelId = api.id;
  const [, forceRender] = useReducer((c: number) => c + 1, 0);

  const audioChannel = useMemo(
    () => normalizeAudioChannel(props.params?.audioChannel),
    [props.params?.audioChannel],
  );
  const braneDrive = useMemo(
    () => clampNumber(props.params?.braneDrive, 0, 2, 1),
    [props.params?.braneDrive],
  );
  const monitor = props.params?.monitor !== false;
  const volume = useMemo(
    () => clampNumber(props.params?.volume, 0, 1, 0.85),
    [props.params?.volume],
  );
  const loop = useMemo(() => normalizeLoop(props.params?.loop), [props.params?.loop]);
  const scope: WheelzScope = props.params?.scope === "all" ? "all" : "audiobooks";

  const audioChannelRef = useRef(audioChannel);
  audioChannelRef.current = audioChannel;
  const braneDriveRef = useRef(braneDrive);
  braneDriveRef.current = braneDrive;
  const monitorRef = useRef(monitor);
  monitorRef.current = monitor;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const builtInItems = useMemo(() => builtInPlayableItems(), []);
  const sessionRef = useRef<WheelzSession | null>(null);
  if (!sessionRef.current || sessionRef.current.panelId !== panelId) {
    sessionRef.current = acquireWheelzSession(panelId, {
      audioChannel,
      braneDrive,
      monitor,
      volume,
      initialTrackId: props.params?.activeTrackId || builtInItems[0].id,
      initialDuration: builtInItems[0].durationSeconds,
    });
  }
  const session = sessionRef.current;

  const [serverOnline, setServerOnline] = useState<boolean>(false);
  const [serverChecking, setServerChecking] = useState<boolean>(false);
  const [serverBookCount, setServerBookCount] = useState<number | undefined>(undefined);
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [remoteBooks, setRemoteBooks] = useState<WheelzPlayableItem[]>([]);
  const [activeBookDetail, setActiveBookDetail] = useState<WheelzBookDetail | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const oscNodeRef = useRef<OscNode | null>(null);
  const seededParamsRef = useRef<boolean>(false);
  const lastExternalTrackIdRef = useRef<string | undefined>(props.params?.activeTrackId);

  // Retain/release module-level session across PanelPanes remounts & real panel close.
  useEffect(() => {
    const s = acquireWheelzSession(panelId, {
      audioChannel: audioChannelRef.current,
      braneDrive: braneDriveRef.current,
      monitor: monitorRef.current,
      volume: volumeRef.current,
      initialTrackId: props.params?.activeTrackId || builtInItems[0].id,
      initialDuration: builtInItems[0].durationSeconds,
    });
    sessionRef.current = s;
    const onSessionUpdate = () => forceRender();
    s.listeners.add(onSessionUpdate);
    forceRender();

    return () => {
      s.listeners.delete(onSessionUpdate);
      releaseWheelzSession(panelId);
    };
  }, [panelId, builtInItems, props.params?.activeTrackId]);

  const tracks = useMemo<WheelzPlayableItem[]>(
    () => [...remoteBooks, ...session.localFiles, ...builtInItems],
    [remoteBooks, session.localFiles, builtInItems],
  );

  // Seed missing default params once on mount so nested PanelPanes Controls show defaults.
  useEffect(() => {
    if (seededParamsRef.current) return;
    seededParamsRef.current = true;
    const missing: Partial<WheelzParams> = {};
    if (props.params?.audioChannel === undefined) {
      missing.audioChannel = wheelzDefaults.audioChannel;
    }
    if (props.params?.braneDrive === undefined) missing.braneDrive = wheelzDefaults.braneDrive;
    if (props.params?.monitor === undefined) missing.monitor = wheelzDefaults.monitor;
    if (props.params?.volume === undefined) missing.volume = wheelzDefaults.volume;
    if (props.params?.loop === undefined) missing.loop = wheelzDefaults.loop;
    if (props.params?.scope === undefined) missing.scope = wheelzDefaults.scope;
    if (Object.keys(missing).length > 0) {
      api.updateParameters(missing);
    }
  }, [
    api,
    props.params?.audioChannel,
    props.params?.braneDrive,
    props.params?.monitor,
    props.params?.volume,
    props.params?.loop,
    props.params?.scope,
  ]);

  // Sync external activeTrackId updates (e.g. workspace restore or external parameter change).
  useEffect(() => {
    const incoming = props.params?.activeTrackId;
    if (incoming === lastExternalTrackIdRef.current) return;
    lastExternalTrackIdRef.current = incoming;
    if (!incoming || incoming === session.activeTrackId) return;
    const match = tracks.find((t) => t.id === incoming);
    if (!match) return;
    session.activeTrackId = match.id;
    session.positionSeconds = 0;
    session.durationSeconds = match.durationSeconds;
    session.playbackError = null;
    forceRender();
  }, [props.params?.activeTrackId, tracks, session]);

  const activeIndex = useMemo(() => {
    const idx = tracks.findIndex((t) => t.id === session.activeTrackId);
    return Math.max(idx, 0);
  }, [tracks, session.activeTrackId]);

  const activeTrack = tracks[activeIndex] ?? builtInItems[0];
  const playing = session.playing;
  const positionSeconds = session.positionSeconds;
  const durationSeconds = session.durationSeconds;
  const playbackError = session.playbackError;

  // Keep session's metadata mirror fresh for HTMLAudioElement event handlers.
  session.activeTrackKind = activeTrack.kind;
  session.activeTrackTitle = activeTrack.title;
  session.activeBookId = activeTrack.kind === "remote" ? activeTrack.book.id : null;
  session.activeBookDetail = activeBookDetail;
  session.loop = loop;
  session.serverOnline = serverOnline;

  // Push gain / channel changes straight into the live Web Audio router.
  useEffect(() => {
    session.router.updateSettings({
      audioChannel,
      braneDrive,
      monitor,
      volume,
    });
  }, [session, audioChannel, braneDrive, monitor, volume]);

  // Register in shared signal-registry.ts for Sound Suite routing discovery.
  useEffect(() => {
    return registerSoundNode({
      panelId,
      kind: "wheelz",
      title: "audio player",
      params: {
        audioChannel: audioChannelRef.current,
        braneDrive: braneDriveRef.current,
        monitor: monitorRef.current,
        volume: volumeRef.current,
        loop,
        scope,
        activeTrackId: session.activeTrackId,
      },
      updateParams: (patch) => api.updateParameters(patch),
    });
  }, [panelId, api]);

  useEffect(() => {
    updateSoundNode(panelId, {
      params: {
        audioChannel,
        braneDrive,
        monitor,
        volume,
        loop,
        scope,
        activeTrackId: session.activeTrackId,
      },
    });
  }, [panelId, audioChannel, braneDrive, monitor, volume, loop, scope, session.activeTrackId]);

  // Keep <audio> loop flag synced for local files.
  useEffect(() => {
    session.audio.loop = activeTrack.kind === "local-file" && loop;
  }, [session, activeTrack.kind, loop]);

  const persistParams = useCallback(
    (patch: Partial<WheelzParams>) => {
      api.updateParameters(patch);
    },
    [api],
  );

  const loadRemoteLibrary = useCallback(
    async (targetScope: WheelzScope, opts?: { selectFirstIfBuiltin?: boolean }) => {
      setServerChecking(true);
      try {
        const status = await probeWheelzStatus();
        setServerOnline(status.online);
        setServerBookCount(status.bookCount);
        if (!status.online) {
          setRemoteBooks([]);
          return;
        }
        const lib = await fetchLibrary(targetScope);
        const mapped: WheelzPlayableItem[] = lib.books.map((book) => ({
          kind: "remote",
          id: `remote:${book.id}`,
          title: book.title,
          subtitle:
            book.authors.length > 0
              ? book.authors.join(", ")
              : book.sourceTitle || book.sourceGroup,
          durationSeconds: book.durationSeconds || 60,
          coverUrl: book.coverUrl,
          book,
        }));
        setRemoteBooks(mapped);
        if (opts?.selectFirstIfBuiltin && mapped.length > 0) {
          if (!session.activeTrackId.startsWith("remote:")) {
            session.activeTrackId = mapped[0].id;
            session.positionSeconds = 0;
            session.durationSeconds = mapped[0].durationSeconds;
            forceRender();
          }
        }
      } catch {
        setServerOnline(false);
        setRemoteBooks([]);
      } finally {
        setServerChecking(false);
      }
    },
    [session],
  );

  // Automatic probe on mount is gated on import.meta.env.DEV so static
  // dist/ / vite preview builds never log 404 errors on startup.
  useEffect(() => {
    if (!shouldAutoProbeWheelz()) {
      return;
    }
    void loadRemoteLibrary(scope);
  }, [scope, loadRemoteLibrary]);

  // Load item chapters & segments when a remote item becomes active.
  useEffect(() => {
    if (activeTrack.kind !== "remote") {
      setActiveBookDetail(null);
      if (activeTrack.kind === "synth") {
        session.durationSeconds = activeTrack.durationSeconds;
      }
      return;
    }
    let cancelled = false;
    const bookId = activeTrack.book.id;
    session.durationSeconds = activeTrack.durationSeconds;
    forceRender();
    void fetchBook(bookId)
      .then((detail) => {
        if (cancelled) return;
        setActiveBookDetail(detail);
        if (detail.durationSeconds > 0) {
          session.durationSeconds = detail.durationSeconds;
          forceRender();
        }
      })
      .catch(() => {
        if (!cancelled) setActiveBookDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrack, session]);

  // Drive source loading (even when paused) and playback engine when `playing` or `activeTrack` changes.
  useEffect(() => {
    const router = session.router;
    const audio = session.audio;

    if (activeTrack.kind === "synth") {
      if (!audio.paused) audio.pause();
      if (audio.getAttribute("src")) {
        audio.removeAttribute("src");
        audio.load();
      }
      router.detachMediaElement();

      if (!playing) {
        router.stopBuiltInSynth();
        session.activeSynthTrackId = null;
        return;
      }

      void router.resume();
      if (!router.getState().synthActive || session.activeSynthTrackId !== activeTrack.id) {
        router.startBuiltInSynth(activeTrack.preset);
        session.activeSynthTrackId = activeTrack.id;
      }
      return;
    }

    router.stopBuiltInSynth();
    session.activeSynthTrackId = null;
    prepareCorsMediaElement(audio);
    router.attachMediaElement(audio);

    if (activeTrack.kind === "local-file") {
      session.activeSegmentOffset = 0;
      if (audio.src !== activeTrack.objectUrl) {
        audio.src = activeTrack.objectUrl;
        audio.load();
      }
      const pos = session.positionSeconds;
      if (audio.readyState >= 1 && Math.abs(audio.currentTime - pos) > 1.2) {
        try {
          audio.currentTime = Math.max(0, pos);
        } catch {
          /* ignore */
        }
      }
    } else if (activeTrack.kind === "remote") {
      const segments = activeBookDetail?.segments ?? [];
      const resolved = resolveActiveSegmentAndOffset(segments, session.positionSeconds);
      if (resolved) {
        session.activeSegmentOffset = resolved.segment.startSeconds;
        const targetUrl = new URL(resolved.segment.url, window.location.origin).href;
        if (audio.src !== targetUrl) {
          prepareCorsMediaElement(audio);
          audio.src = resolved.segment.url;
        }
        if (audio.readyState >= 1 && Math.abs(audio.currentTime - resolved.offsetSeconds) > 1.5) {
          try {
            audio.currentTime = resolved.offsetSeconds;
          } catch {
            /* ignore */
          }
        }
      } else if (!playing) {
        return;
      }
    }

    if (!playing) {
      if (!audio.paused) audio.pause();
      return;
    }

    void router.resume();
    void audio.play().catch((err) => handleAudioPlayFailure(session, err));
  }, [session, playing, activeTrack, activeBookDetail]);

  // Smooth clock ticker while playing built-in synth tracks (pure, no nested setState).
  useEffect(() => {
    if (!playing || activeTrack.kind !== "synth") return;
    const id = window.setInterval(() => {
      const next = session.positionSeconds + 0.25;
      if (next >= activeTrack.durationSeconds) {
        session.positionSeconds = 0;
        if (!session.loop) {
          session.playing = false;
        }
      } else {
        session.positionSeconds = next;
      }
      notifySession(session);
    }, 250);
    return () => window.clearInterval(id);
  }, [session, playing, activeTrack]);

  // Live level / waveform visualizer strip tapped from hostAudio.getChannelAnalyser(audioChannel).
  // Pauses cleanly whenever the Dockview tab or browser document is hidden.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    let rafId = 0;
    let tabVisible = api.isVisible;
    const buffer = new Float32Array(2048);

    const draw = () => {
      rafId = 0;
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (!tabVisible || !docVisible) return;

      rafId = requestAnimationFrame(draw);

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx2d.clearRect(0, 0, w, h);

      // Center baseline
      ctx2d.strokeStyle = "rgba(245, 158, 11, 0.16)";
      ctx2d.lineWidth = Math.max(1, dpr);
      ctx2d.beginPath();
      ctx2d.moveTo(0, h / 2);
      ctx2d.lineTo(w, h / 2);
      ctx2d.stroke();

      const analyser = hostAudio.getChannelAnalyser(audioChannelRef.current);
      if (!analyser || typeof analyser.getFloatTimeDomainData !== "function") return;

      const sampleBuf =
        analyser.fftSize === buffer.length ? buffer : new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(sampleBuf);

      let peak = 0;
      for (let i = 0; i < sampleBuf.length; i++) {
        const a = Math.abs(sampleBuf[i]);
        if (a > peak) peak = a;
      }

      const barWidth = Math.min(w, Math.round(Math.min(1, peak * 1.8) * w));
      if (barWidth > 0) {
        ctx2d.fillStyle = "rgba(245, 158, 11, 0.22)";
        ctx2d.fillRect(0, h - 3 * dpr, barWidth, 3 * dpr);
      }

      ctx2d.strokeStyle = peak > 0.005 ? "rgba(245, 158, 11, 0.95)" : "rgba(245, 158, 11, 0.32)";
      ctx2d.lineWidth = (peak > 0.005 ? 2 : 1.25) * dpr;
      ctx2d.beginPath();
      const slice = w / Math.max(1, sampleBuf.length - 1);
      for (let i = 0; i < sampleBuf.length; i++) {
        const x = i * slice;
        const y = (1 - Math.max(-1, Math.min(1, sampleBuf[i])) * 0.85) * h * 0.5;
        if (i === 0) ctx2d.moveTo(x, y);
        else ctx2d.lineTo(x, y);
      }
      ctx2d.stroke();
    };

    const syncRunning = () => {
      const docVisible = typeof document === "undefined" || !document.hidden;
      if (tabVisible && docVisible) {
        if (rafId === 0) rafId = requestAnimationFrame(draw);
      } else if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    syncRunning();
    const visSub = api.onDidVisibilityChange((ev) => {
      tabVisible = ev.isVisible;
      syncRunning();
    });
    const onDocVis = () => syncRunning();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onDocVis);
    }

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      visSub.dispose();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVis);
      }
    };
  }, [api]);

  const seekMax = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 1;
  const seekStep = seekMax < 5 ? 0.01 : 0.5;

  const selectTrackByIndex = useCallback(
    (index: number, opts?: { autoplay?: boolean }) => {
      const next = tracks[stepTrackIndex(index, 0, tracks.length)];
      if (!next) return;
      session.activeTrackId = next.id;
      session.positionSeconds = 0;
      session.durationSeconds = next.durationSeconds;
      session.playbackError = null;
      lastExternalTrackIdRef.current = next.id;
      persistParams({ activeTrackId: next.id });
      if (opts?.autoplay !== undefined) {
        session.playing = opts.autoplay;
        if (opts.autoplay) void session.router.resume();
      }
      notifySession(session);
    },
    [tracks, persistParams, session],
  );

  const seekTo = useCallback(
    (nextSeconds: number) => {
      if (!Number.isFinite(nextSeconds)) return;
      const clamped = Math.max(0, Math.min(seekMax, nextSeconds));
      session.positionSeconds = clamped;

      if (activeTrack.kind === "local-file") {
        try {
          session.audio.currentTime = clamped;
        } catch {
          /* ignore */
        }
      } else if (activeTrack.kind === "remote" && activeBookDetail) {
        const resolved = resolveActiveSegmentAndOffset(activeBookDetail.segments, clamped);
        if (resolved) {
          session.activeSegmentOffset = resolved.segment.startSeconds;
          const targetUrl = new URL(resolved.segment.url, window.location.origin).href;
          if (session.audio.src !== targetUrl) {
            prepareCorsMediaElement(session.audio);
            session.audio.src = resolved.segment.url;
          }
          try {
            session.audio.currentTime = resolved.offsetSeconds;
          } catch {
            /* ignore */
          }
          if (session.playing) {
            void session.audio.play().catch((err) => handleAudioPlayFailure(session, err));
          }
        }
        flushSessionRemotePosition(session, clamped, true);
      }
      notifySession(session);
    },
    [activeTrack, activeBookDetail, seekMax, session],
  );

  const handleTogglePlay = useCallback(() => {
    void session.router.resume();
    const next = !session.playing;
    if (next) {
      session.playbackError = null;
    } else {
      flushSessionRemotePosition(session, session.positionSeconds, true);
    }
    session.playing = next;
    notifySession(session);
  }, [session]);

  const handleNext = useCallback(() => {
    if (activeTrack.kind === "remote" && activeBookDetail && activeBookDetail.chapters.length > 1) {
      const curChap = resolveActiveChapterIndex(activeBookDetail.chapters, session.positionSeconds);
      if (curChap < activeBookDetail.chapters.length - 1) {
        seekTo(activeBookDetail.chapters[curChap + 1].startSeconds);
        return;
      }
    }
    selectTrackByIndex(activeIndex + 1, { autoplay: session.playing });
  }, [activeTrack, activeBookDetail, seekTo, selectTrackByIndex, activeIndex, session]);

  const handlePrev = useCallback(() => {
    if (activeTrack.kind === "remote" && activeBookDetail && activeBookDetail.chapters.length > 1) {
      const curChap = resolveActiveChapterIndex(activeBookDetail.chapters, session.positionSeconds);
      const chapStart = activeBookDetail.chapters[curChap]?.startSeconds ?? 0;
      if (session.positionSeconds - chapStart > 3) {
        seekTo(chapStart);
        return;
      }
      if (curChap > 0) {
        seekTo(activeBookDetail.chapters[curChap - 1].startSeconds);
        return;
      }
    }
    if (session.positionSeconds > 4) {
      seekTo(0);
      return;
    }
    selectTrackByIndex(activeIndex - 1, { autoplay: session.playing });
  }, [activeTrack, activeBookDetail, seekTo, selectTrackByIndex, activeIndex, session]);

  const handleToggleLoop = useCallback(() => {
    persistParams({ loop: !loop });
  }, [loop, persistParams]);

  const addLocalAudioFiles = useCallback(
    (files: FileList | File[]) => {
      const arr = Array.from(files).filter(
        (f) =>
          /\.(mp3|wav|m4a|ogg|aac|flac|opus|webm)$/i.test(f.name) || f.type.startsWith("audio/"),
      );
      if (arr.length === 0) return;
      const created: WheelzPlayableItem[] = arr.map((f, idx) => {
        const objectUrl = URL.createObjectURL(f);
        session.localObjectUrls.push(objectUrl);
        return {
          kind: "local-file",
          id: `local:${Date.now()}-${idx}-${f.name}`,
          title: f.name.replace(/\.[^.]+$/, ""),
          subtitle: "Local audio file",
          durationSeconds: 0,
          objectUrl,
        };
      });
      session.localFiles = [...created, ...session.localFiles];
      session.activeTrackId = created[0].id;
      session.positionSeconds = 0;
      session.durationSeconds = 0;
      session.playbackError = null;
      lastExternalTrackIdRef.current = created[0].id;
      persistParams({ activeTrackId: created[0].id });
      void session.router.resume();
      session.playing = true;
      notifySession(session);
    },
    [persistParams, session],
  );

  // Publish OSCQuery description on structural / control changes (not 250ms playhead ticks).
  useEffect(() => {
    const base = panelBase(panelId);
    const node = describeWheelzPanel(base, {
      playing,
      volume,
      braneDrive,
      monitor,
      loop,
      audioChannel,
      trackIndex: activeIndex,
      trackCount: tracks.length,
      positionSeconds: session.positionSeconds,
      durationSeconds,
    });
    oscNodeRef.current = node;
    publishDescription(panelId, "panel", node);
  }, [
    panelId,
    playing,
    volume,
    braneDrive,
    monitor,
    loop,
    audioChannel,
    activeIndex,
    tracks.length,
    durationSeconds,
    session,
  ]);

  // Keep position VALUE current in-place for /exo/describe reads without re-publishing 4x/sec.
  useEffect(() => {
    const posNode = oscNodeRef.current?.CONTENTS?.position;
    if (!posNode) return;
    const maxDur = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 1;
    posNode.VALUE = [Math.max(0, Math.min(maxDur, positionSeconds))];
  }, [positionSeconds, durationSeconds]);

  useEffect(() => {
    return () => {
      withdrawDescription(panelId, "panel");
      oscNodeRef.current = null;
    };
  }, [panelId]);

  useEffect(() => {
    const base = panelBase(panelId);
    const onOsc = (address: string, args: OscArg[]) => {
      const root = oscNodeRef.current;
      if (!root) return;
      const cmd = parseWheelzOscCommand(root, address, args);
      if (!cmd) return;
      switch (cmd.type) {
        case "playing":
          if (cmd.value) {
            session.playbackError = null;
            void session.router.resume();
          }
          session.playing = cmd.value;
          notifySession(session);
          break;
        case "volume":
          persistParams({ volume: clampNumber(cmd.value, 0, 1, 0.85) });
          break;
        case "braneDrive":
          persistParams({ braneDrive: clampNumber(cmd.value, 0, 2, 1) });
          break;
        case "monitor":
          persistParams({ monitor: cmd.value });
          break;
        case "loop":
          persistParams({ loop: cmd.value });
          break;
        case "audioChannel":
          if ((VALID_AUDIO_CHANNELS as readonly string[]).includes(cmd.value)) {
            persistParams({ audioChannel: cmd.value });
          }
          break;
        case "next":
          handleNext();
          break;
        case "prev":
          handlePrev();
          break;
        case "trackIndex":
          selectTrackByIndex(cmd.value);
          break;
        case "position":
          seekTo(cmd.value);
          break;
      }
    };
    return subscribeOsc(`${base}/*`, onOsc);
  }, [panelId, session, handleNext, handlePrev, selectTrackByIndex, seekTo, persistParams]);

  const chapters = activeBookDetail?.chapters ?? [];
  const activeChapterIdx = resolveActiveChapterIndex(chapters, positionSeconds);
  const activeChapter = chapters[activeChapterIdx];
  const coverUrl = activeTrack.kind === "remote" ? activeTrack.coverUrl : null;
  const remainingSeconds = Math.max(0, durationSeconds - positionSeconds);

  const serverLabel = serverOnline
    ? serverBookCount !== undefined
      ? `Local audio server :2002 online (${serverBookCount})`
      : `Local audio server :2002 online (${remoteBooks.length})`
    : "Local audio server :2002 offline";

  return (
    <section
      className={`audio-player${dragActive ? " is-dragover" : ""}`}
      aria-label="Audio player"
      data-panel-id={panelId}
      data-playing={playing ? "true" : "false"}
      data-loop={loop ? "true" : "false"}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer?.files?.length) {
          addLocalAudioFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac,.opus"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) addLocalAudioFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="audio-player__scroll">
        <header className="audio-player__header">
          <div className="audio-player__status-group">
            <span
              className={`audio-player__status-pill ${serverOnline ? "is-online" : "is-offline"}`}
              data-testid="audio-player-server-status"
              title={
                serverOnline
                  ? `Connected to local audio server :2002 (${remoteBooks.length} items)`
                  : "Using built-in harmonic tones and local audio files"
              }
            >
              <span className="audio-player__status-dot" />
              <span className="audio-player__status-text">{serverLabel}</span>
            </span>
            <button
              type="button"
              className="audio-player__btn audio-player__btn--quiet"
              onClick={() => void loadRemoteLibrary(scope, { selectFirstIfBuiltin: false })}
              disabled={serverChecking}
            >
              {serverChecking ? "Checking…" : "Reconnect"}
            </button>
          </div>

          <div className="audio-player__header-actions">
            {serverOnline && (
              <button
                type="button"
                className="audio-player__btn audio-player__btn--quiet"
                onClick={() => {
                  const nextScope: WheelzScope = scope === "audiobooks" ? "all" : "audiobooks";
                  persistParams({ scope: nextScope });
                  void loadRemoteLibrary(nextScope);
                }}
                title="Switch library scope between audiobooks and all items"
              >
                {scope === "audiobooks" ? "Books" : "All"}
              </button>
            )}
            <button
              type="button"
              className="audio-player__btn"
              onClick={() => fileInputRef.current?.click()}
              title="Open local audio file (.mp3, .wav, .m4a, .ogg, .flac)"
            >
              + Audio file
            </button>
          </div>
        </header>

        <div className="audio-player__now-playing">
          <div className="audio-player__track-head">
            <div className="audio-player__art">
              {coverUrl ? (
                <img className="audio-player__art-img" src={coverUrl} alt={activeTrack.title} />
              ) : (
                <span className="audio-player__art-glyph" aria-hidden="true">
                  ♪
                </span>
              )}
            </div>
            <div className="audio-player__meta">
              <div className="audio-player__title" data-testid="audio-player-title">
                {activeTrack.title}
              </div>
              <div className="audio-player__subtitle">{activeTrack.subtitle}</div>
              {activeChapter && (
                <div className="audio-player__chapter">
                  {activeChapter.title} ({activeChapterIdx + 1}/{chapters.length})
                </div>
              )}
            </div>
          </div>

          {playbackError && (
            <div className="audio-player__error" role="alert" data-testid="audio-player-error">
              {playbackError}
            </div>
          )}

          <canvas
            ref={canvasRef}
            className="audio-player__viz"
            data-testid="audio-player-visualizer"
            aria-label="Live audio waveform visualizer"
          />

          <div className="audio-player__transport">
            <button
              type="button"
              className="audio-player__transport-btn"
              aria-label="Prev"
              onClick={handlePrev}
            >
              ⏮ Prev
            </button>
            <button
              type="button"
              className="audio-player__transport-btn is-primary"
              aria-label={playing ? "Pause" : "Play"}
              onClick={handleTogglePlay}
            >
              {playing ? "❚❚ Pause" : "▶ Play"}
            </button>
            <button
              type="button"
              className="audio-player__transport-btn"
              aria-label="Next"
              onClick={handleNext}
            >
              Next ⏭
            </button>
            <button
              type="button"
              className={`audio-player__transport-btn audio-player__loop-btn${loop ? " is-active" : ""}`}
              aria-label="Loop"
              aria-pressed={loop}
              onClick={handleToggleLoop}
            >
              ↻ Loop
            </button>
          </div>

          <div className="audio-player__timeline">
            <input
              type="range"
              className="audio-player__seek"
              aria-label="Seek"
              min={0}
              max={seekMax}
              step={seekStep}
              value={Math.min(positionSeconds, seekMax)}
              onChange={(e) => seekTo(Number(e.target.value))}
            />
            <div className="audio-player__times">
              <span data-testid="audio-player-elapsed">{formatTime(positionSeconds)}</span>
              <span data-testid="audio-player-remaining">-{formatTime(remainingSeconds)}</span>
            </div>
          </div>

          <div className="audio-player__routing-summary">
            <span>bus: {audioChannel}</span>
            <span>brane: {Math.round(braneDrive * 100)}%</span>
            <span>vol: {Math.round(volume * 100)}%</span>
            <span>monitor: {monitor ? "on" : "off"}</span>
          </div>
        </div>

        <section className="audio-player__list-section" aria-label="Tracks">
          <div className="audio-player__section-head">
            <span className="audio-player__section-title">Tracks ({tracks.length})</span>
            <span className="audio-player__section-hint">Drop audio files anywhere</span>
          </div>
          <div className="audio-player__list" role="listbox" aria-label="Tracks">
            {tracks.map((item, idx) => {
              const isActive = item.id === activeTrack.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`audio-player__row${isActive ? " is-active" : ""}`}
                  onClick={() => selectTrackByIndex(idx, { autoplay: true })}
                >
                  <span className="audio-player__row-main">
                    <span className="audio-player__row-title">{item.title}</span>
                    <span className="audio-player__row-sub">{item.subtitle}</span>
                  </span>
                  <span className="audio-player__row-meta">
                    {isActive && playing
                      ? "▶"
                      : item.durationSeconds > 0
                        ? formatTime(item.durationSeconds)
                        : "Local"}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {chapters.length > 0 && (
          <section className="audio-player__list-section" aria-label="Chapters">
            <div className="audio-player__section-head">
              <span className="audio-player__section-title">Chapters ({chapters.length})</span>
            </div>
            <div className="audio-player__list" role="listbox" aria-label="Chapters">
              {chapters.map((chap, idx) => {
                const isActive = idx === activeChapterIdx;
                return (
                  <button
                    key={`${chap.index}-${chap.startSeconds}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`audio-player__row${isActive ? " is-active" : ""}`}
                    onClick={() => {
                      seekTo(chap.startSeconds);
                      if (!session.playing) {
                        void session.router.resume();
                        session.playing = true;
                        notifySession(session);
                      }
                    }}
                  >
                    <span className="audio-player__row-main">
                      <span className="audio-player__row-title">{chap.title}</span>
                    </span>
                    <span className="audio-player__row-meta">{formatTime(chap.startSeconds)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
