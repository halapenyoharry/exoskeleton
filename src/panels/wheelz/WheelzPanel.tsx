import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { panelBase, type OscNode } from "../../osc/describe.ts";
import { publishDescription, withdrawDescription } from "../../osc/described.ts";
import { subscribeOsc, type OscArg } from "../../osc/index.ts";
import {
  createWheelzAudioRouter,
  prepareCorsMediaElement,
  type WheelzAudioRouter,
} from "./wheelz-audio.ts";
import {
  bookMonogram,
  builtInPlayableItems,
  clampNumber,
  fetchBook,
  fetchLibrary,
  formatTime,
  normalizeAudioChannel,
  normalizeWheelzView,
  probeWheelzStatus,
  resolveActiveChapterIndex,
  resolveActiveSegmentAndOffset,
  savePosition,
  shouldAutoProbeWheelz,
  stepTrackIndex,
  toggleWheelzView,
  type WheelzBookDetail,
  type WheelzPlayableItem,
  type WheelzScope,
  type WheelzScreenMode,
  type WheelzView,
} from "./wheelz-client.ts";
import { describeWheelzPanel, parseWheelzOscCommand } from "./wheelz-osc.ts";
import "./WheelzPanel.css";

export interface WheelzParams {
  view?: WheelzView;
  audioChannel?: string;
  braneDrive?: number;
  monitor?: boolean;
  volume?: number;
  scope?: WheelzScope;
  activeTrackId?: string;
}

export const wheelzDefaults: WheelzParams = {
  view: "full",
  audioChannel: "main",
  braneDrive: 1,
  monitor: true,
  volume: 0.85,
  scope: "audiobooks",
};

type WheelDialMode = "scrub" | "volume" | "brane";

export default function WheelzPanel(props: IDockviewPanelProps<WheelzParams>) {
  const { api } = props;
  const panelId = api.id;

  const [view, setView] = useState<WheelzView>(() => normalizeWheelzView(props.params?.view));
  const [audioChannel, setAudioChannel] = useState<string>(() =>
    normalizeAudioChannel(props.params?.audioChannel),
  );
  const [braneDrive, setBraneDrive] = useState<number>(() =>
    clampNumber(props.params?.braneDrive, 0, 2, 1),
  );
  const [monitor, setMonitor] = useState<boolean>(() => props.params?.monitor !== false);
  const [volume, setVolume] = useState<number>(() => clampNumber(props.params?.volume, 0, 1, 0.85));
  const [scope, setScope] = useState<WheelzScope>(() =>
    props.params?.scope === "all" ? "all" : "audiobooks",
  );

  const [serverOnline, setServerOnline] = useState<boolean>(false);
  const [serverChecking, setServerChecking] = useState<boolean>(false);
  const [serverBookCount, setServerBookCount] = useState<number | undefined>(undefined);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [remoteBooks, setRemoteBooks] = useState<WheelzPlayableItem[]>([]);
  const [localFiles, setLocalFiles] = useState<WheelzPlayableItem[]>([]);
  const builtInItems = useMemo(() => builtInPlayableItems(), []);

  const tracks = useMemo<WheelzPlayableItem[]>(
    () => [...remoteBooks, ...localFiles, ...builtInItems],
    [remoteBooks, localFiles, builtInItems],
  );

  const [activeTrackId, setActiveTrackId] = useState<string>(
    () => props.params?.activeTrackId || builtInItems[0].id,
  );
  const [activeBookDetail, setActiveBookDetail] = useState<WheelzBookDetail | null>(null);
  const [screenMode, setScreenMode] = useState<WheelzScreenMode>("now-playing");
  const [cursorIndex, setCursorIndex] = useState<number>(0);
  const [wheelMode, setWheelMode] = useState<WheelDialMode>("scrub");

  const [playing, setPlaying] = useState<boolean>(false);
  const [positionSeconds, setPositionSeconds] = useState<number>(0);
  const [durationSeconds, setDurationSeconds] = useState<number>(builtInItems[0].durationSeconds);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const routerRef = useRef<WheelzAudioRouter | null>(null);
  const oscNodeRef = useRef<OscNode | null>(null);
  const localObjectUrlsRef = useRef<string[]>([]);
  const wheelDragAngleRef = useRef<number | null>(null);
  const wheelAccumAngleRef = useRef<number>(0);
  const wheelContainerRef = useRef<HTMLDivElement | null>(null);
  const lastSavedPosAtRef = useRef<number>(0);
  const activeSegmentOffsetRef = useRef<number>(0);

  // Sync external parameter updates (e.g. from PanelPanes Controls or workspace restore).
  useEffect(() => {
    if (props.params?.view !== undefined) {
      setView(normalizeWheelzView(props.params.view));
    }
    if (props.params?.audioChannel !== undefined) {
      setAudioChannel(normalizeAudioChannel(props.params.audioChannel));
    }
    if (props.params?.braneDrive !== undefined) {
      setBraneDrive(clampNumber(props.params.braneDrive, 0, 2, 1));
    }
    if (props.params?.monitor !== undefined) {
      setMonitor(Boolean(props.params.monitor));
    }
    if (props.params?.volume !== undefined) {
      setVolume(clampNumber(props.params.volume, 0, 1, 0.85));
    }
    if (props.params?.scope === "all" || props.params?.scope === "audiobooks") {
      setScope(props.params.scope);
    }
  }, [
    props.params?.view,
    props.params?.audioChannel,
    props.params?.braneDrive,
    props.params?.monitor,
    props.params?.volume,
    props.params?.scope,
  ]);

  const activeIndex = useMemo(() => {
    const idx = tracks.findIndex((t) => t.id === activeTrackId);
    return idx >= 0 ? idx : 0;
  }, [tracks, activeTrackId]);

  const activeTrack = tracks[activeIndex] ?? builtInItems[0];

  // Create and tear down the panel's Web Audio router once per mount.
  useEffect(() => {
    const router = createWheelzAudioRouter({
      audioChannel,
      braneDrive,
      monitor,
      volume,
    });
    routerRef.current = router;
    return () => {
      router.dispose();
      routerRef.current = null;
    };
  }, []);

  // Push gain / channel changes straight into the live Web Audio router.
  useEffect(() => {
    routerRef.current?.updateSettings({
      audioChannel,
      braneDrive,
      monitor,
      volume,
    });
  }, [audioChannel, braneDrive, monitor, volume]);

  // Revoke any local blob URLs on unmount.
  useEffect(() => {
    return () => {
      for (const u of localObjectUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          /* ignore */
        }
      }
      localObjectUrlsRef.current = [];
    };
  }, []);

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
          setStatusMessage("Built-in audio · :2002 offline");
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
        setStatusMessage(`Connected :2002 (${mapped.length})`);
        if (opts?.selectFirstIfBuiltin && mapped.length > 0) {
          setActiveTrackId((prev) => (prev.startsWith("remote:") ? prev : mapped[0].id));
        }
      } catch (err) {
        setServerOnline(false);
        setRemoteBooks([]);
        setStatusMessage(
          `Built-in audio (${err instanceof Error ? err.message : "library unavailable"})`,
        );
      } finally {
        setServerChecking(false);
      }
    },
    [],
  );

  // Automatic probe on mount is gated on import.meta.env.DEV so static
  // dist/ / vite preview builds never log 404 errors on startup.
  useEffect(() => {
    if (!shouldAutoProbeWheelz()) {
      setStatusMessage("Built-in audio · click Reconnect for :2002");
      return;
    }
    void loadRemoteLibrary(scope);
  }, [scope, loadRemoteLibrary]);

  // Load book chapters & segments when a remote book becomes active.
  useEffect(() => {
    if (activeTrack.kind !== "remote") {
      setActiveBookDetail(null);
      setDurationSeconds(activeTrack.durationSeconds);
      return;
    }
    let cancelled = false;
    const bookId = activeTrack.book.id;
    setDurationSeconds(activeTrack.durationSeconds);
    void fetchBook(bookId)
      .then((detail) => {
        if (cancelled) return;
        setActiveBookDetail(detail);
        if (detail.durationSeconds > 0) {
          setDurationSeconds(detail.durationSeconds);
        }
      })
      .catch(() => {
        if (!cancelled) setActiveBookDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrack]);

  // Persist position to :2002 when playing remote books.
  const flushRemotePosition = useCallback(
    (posSec: number, force = false) => {
      if (activeTrack.kind !== "remote" || !serverOnline) return;
      const now = Date.now();
      if (!force && now - lastSavedPosAtRef.current < 5000) return;
      lastSavedPosAtRef.current = now;
      void savePosition({
        bookId: activeTrack.book.id,
        positionSeconds: posSec,
        durationSeconds,
        updatedAt: new Date().toISOString(),
      }).catch(() => {
        /* ignore position write errors if server stops */
      });
    },
    [activeTrack, serverOnline, durationSeconds],
  );

  // Drive playback engine (built-in synth OR <audio> element) when `playing` or `activeTrack` changes.
  useEffect(() => {
    const router = routerRef.current;
    const audio = audioRef.current;
    if (!router) return;

    if (!playing) {
      router.stopBuiltInSynth();
      if (audio && !audio.paused) {
        audio.pause();
      }
      return;
    }

    void router.resume();

    if (activeTrack.kind === "synth") {
      if (audio && !audio.paused) audio.pause();
      router.detachMediaElement();
      router.startBuiltInSynth(activeTrack.preset);
      return () => {
        router.stopBuiltInSynth();
      };
    }

    if (!audio) return;
    router.stopBuiltInSynth();
    prepareCorsMediaElement(audio);
    router.attachMediaElement(audio);

    if (activeTrack.kind === "local-file") {
      activeSegmentOffsetRef.current = 0;
      if (audio.src !== activeTrack.objectUrl) {
        audio.src = activeTrack.objectUrl;
      }
      if (Math.abs(audio.currentTime - positionSeconds) > 1.2) {
        try {
          audio.currentTime = Math.max(0, positionSeconds);
        } catch {
          /* ignore before metadata */
        }
      }
      void audio.play().catch(() => {
        /* gesture or load pending */
      });
      return;
    }

    if (activeTrack.kind === "remote") {
      const segments = activeBookDetail?.segments ?? [];
      const resolved = resolveActiveSegmentAndOffset(segments, positionSeconds);
      if (!resolved) return;
      activeSegmentOffsetRef.current = resolved.segment.startSeconds;
      const targetUrl = new URL(resolved.segment.url, window.location.origin).href;
      if (audio.src !== targetUrl) {
        prepareCorsMediaElement(audio);
        audio.src = resolved.segment.url;
      }
      if (Math.abs(audio.currentTime - resolved.offsetSeconds) > 1.5) {
        try {
          audio.currentTime = resolved.offsetSeconds;
        } catch {
          /* wait for loadedmetadata */
        }
      }
      void audio.play().catch(() => {
        /* autoplay gate */
      });
    }
  }, [playing, activeTrack, activeBookDetail]);

  // Smooth clock ticker while playing built-in synth tracks.
  useEffect(() => {
    if (!playing || activeTrack.kind !== "synth") return;
    const id = window.setInterval(() => {
      setPositionSeconds((prev) => {
        const next = prev + 0.25;
        return next >= activeTrack.durationSeconds ? 0 : next;
      });
    }, 250);
    return () => window.clearInterval(id);
  }, [playing, activeTrack]);

  const selectTrackByIndex = useCallback(
    (index: number, opts?: { autoplay?: boolean }) => {
      const next = tracks[stepTrackIndex(index, 0, tracks.length)];
      if (!next) return;
      setActiveTrackId(next.id);
      setPositionSeconds(0);
      setDurationSeconds(next.durationSeconds);
      persistParams({ activeTrackId: next.id });
      if (opts?.autoplay !== undefined) {
        setPlaying(opts.autoplay);
        if (opts.autoplay) void routerRef.current?.resume();
      }
    },
    [tracks, persistParams],
  );

  const seekTo = useCallback(
    (nextSeconds: number) => {
      const maxDur = Math.max(1, durationSeconds);
      const clamped = Math.max(0, Math.min(maxDur, nextSeconds));
      setPositionSeconds(clamped);

      if (activeTrack.kind === "local-file" && audioRef.current) {
        try {
          audioRef.current.currentTime = clamped;
        } catch {
          /* ignore */
        }
      } else if (activeTrack.kind === "remote" && audioRef.current && activeBookDetail) {
        const resolved = resolveActiveSegmentAndOffset(activeBookDetail.segments, clamped);
        if (resolved) {
          activeSegmentOffsetRef.current = resolved.segment.startSeconds;
          const targetUrl = new URL(resolved.segment.url, window.location.origin).href;
          if (audioRef.current.src !== targetUrl) {
            prepareCorsMediaElement(audioRef.current);
            audioRef.current.src = resolved.segment.url;
          }
          try {
            audioRef.current.currentTime = resolved.offsetSeconds;
          } catch {
            /* ignore */
          }
          if (playing) {
            void audioRef.current.play().catch(() => {});
          }
        }
        flushRemotePosition(clamped, true);
      }
    },
    [activeTrack, activeBookDetail, durationSeconds, playing, flushRemotePosition],
  );

  const handleTogglePlay = useCallback(() => {
    void routerRef.current?.resume();
    const next = !playing;
    if (!next) flushRemotePosition(positionSeconds, true);
    setPlaying(next);
  }, [playing, flushRemotePosition, positionSeconds]);

  const handleNext = useCallback(() => {
    if (activeTrack.kind === "remote" && activeBookDetail && activeBookDetail.chapters.length > 1) {
      const curChap = resolveActiveChapterIndex(activeBookDetail.chapters, positionSeconds);
      if (curChap < activeBookDetail.chapters.length - 1) {
        seekTo(activeBookDetail.chapters[curChap + 1].startSeconds);
        return;
      }
    }
    selectTrackByIndex(activeIndex + 1, { autoplay: playing });
  }, [
    activeTrack,
    activeBookDetail,
    positionSeconds,
    seekTo,
    selectTrackByIndex,
    activeIndex,
    playing,
  ]);

  const handlePrev = useCallback(() => {
    if (activeTrack.kind === "remote" && activeBookDetail && activeBookDetail.chapters.length > 1) {
      const curChap = resolveActiveChapterIndex(activeBookDetail.chapters, positionSeconds);
      const chapStart = activeBookDetail.chapters[curChap]?.startSeconds ?? 0;
      if (positionSeconds - chapStart > 3) {
        seekTo(chapStart);
        return;
      }
      if (curChap > 0) {
        seekTo(activeBookDetail.chapters[curChap - 1].startSeconds);
        return;
      }
    }
    if (positionSeconds > 4) {
      seekTo(0);
      return;
    }
    selectTrackByIndex(activeIndex - 1, { autoplay: playing });
  }, [
    activeTrack,
    activeBookDetail,
    positionSeconds,
    seekTo,
    selectTrackByIndex,
    activeIndex,
    playing,
  ]);

  const handleToggleView = useCallback(() => {
    const next = toggleWheelzView(view);
    setView(next);
    persistParams({ view: next });
  }, [view, persistParams]);

  const handleVolumeChange = useCallback(
    (nextVol: number) => {
      const clamped = clampNumber(nextVol, 0, 1, 0.85);
      setVolume(clamped);
      persistParams({ volume: clamped });
    },
    [persistParams],
  );

  const handleBraneDriveChange = useCallback(
    (nextDrive: number) => {
      const clamped = clampNumber(nextDrive, 0, 2, 1);
      setBraneDrive(clamped);
      persistParams({ braneDrive: clamped });
    },
    [persistParams],
  );

  const handleToggleMonitor = useCallback(() => {
    const next = !monitor;
    setMonitor(next);
    persistParams({ monitor: next });
  }, [monitor, persistParams]);

  const addLocalAudioFiles = useCallback((files: FileList | File[]) => {
    const arr = Array.from(files).filter(
      (f) => /\.(mp3|wav|m4a|ogg|aac|flac|opus|webm)$/i.test(f.name) || f.type.startsWith("audio/"),
    );
    if (arr.length === 0) return;
    const created: WheelzPlayableItem[] = arr.map((f, idx) => {
      const objectUrl = URL.createObjectURL(f);
      localObjectUrlsRef.current.push(objectUrl);
      return {
        kind: "local-file",
        id: `local:${Date.now()}-${idx}-${f.name}`,
        title: f.name.replace(/\.[^.]+$/, ""),
        subtitle: "Local audio file",
        durationSeconds: 0,
        objectUrl,
      };
    });
    setLocalFiles((prev) => [...created, ...prev]);
    setActiveTrackId(created[0].id);
    setPositionSeconds(0);
    setDurationSeconds(0);
    setScreenMode("now-playing");
    void routerRef.current?.resume();
    setPlaying(true);
  }, []);

  // Publish OSCQuery description & subscribe to /exo/panel/<id>/* commands.
  useEffect(() => {
    const base = panelBase(panelId);
    const node = describeWheelzPanel(base, {
      playing,
      volume,
      braneDrive,
      monitor,
      view,
      audioChannel,
      trackIndex: activeIndex,
      trackCount: tracks.length,
      positionSeconds,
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
    view,
    audioChannel,
    activeIndex,
    tracks.length,
    positionSeconds,
    durationSeconds,
  ]);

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
          if (cmd.value) void routerRef.current?.resume();
          setPlaying(cmd.value);
          break;
        case "volume":
          handleVolumeChange(cmd.value);
          break;
        case "braneDrive":
          handleBraneDriveChange(cmd.value);
          break;
        case "monitor":
          setMonitor(cmd.value);
          persistParams({ monitor: cmd.value });
          break;
        case "view":
          setView(cmd.value);
          persistParams({ view: cmd.value });
          break;
        case "audioChannel":
          setAudioChannel(cmd.value);
          persistParams({ audioChannel: cmd.value });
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
  }, [
    panelId,
    handleVolumeChange,
    handleBraneDriveChange,
    handleNext,
    handlePrev,
    selectTrackByIndex,
    seekTo,
    persistParams,
  ]);

  // Scroll wheel steps for rotary drag or mouse wheel on the iPod wheel.
  const applyWheelSteps = useCallback(
    (steps: number) => {
      if (steps === 0) return;
      if (screenMode === "library") {
        setCursorIndex((prev) => stepTrackIndex(prev, steps, tracks.length));
        return;
      }
      if (screenMode === "chapters" && activeBookDetail && activeBookDetail.chapters.length > 0) {
        setCursorIndex((prev) => stepTrackIndex(prev, steps, activeBookDetail.chapters.length));
        return;
      }
      if (wheelMode === "volume") {
        handleVolumeChange(volume + steps * 0.04);
      } else if (wheelMode === "brane") {
        handleBraneDriveChange(braneDrive + steps * 0.05);
      } else {
        seekTo(positionSeconds + steps * 5);
      }
    },
    [
      screenMode,
      tracks.length,
      activeBookDetail,
      wheelMode,
      volume,
      braneDrive,
      positionSeconds,
      handleVolumeChange,
      handleBraneDriveChange,
      seekTo,
    ],
  );

  // Wheel mouse-scroll handler (non-passive so scrolling on the dial doesn't scroll outer page).
  useEffect(() => {
    const el = wheelContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      e.preventDefault();
      applyWheelSteps(delta > 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyWheelSteps]);

  const handleWheelSelect = useCallback(() => {
    if (screenMode === "library") {
      selectTrackByIndex(cursorIndex, { autoplay: true });
      setScreenMode("now-playing");
      return;
    }
    if (screenMode === "chapters" && activeBookDetail && activeBookDetail.chapters.length > 0) {
      const chap =
        activeBookDetail.chapters[stepTrackIndex(cursorIndex, 0, activeBookDetail.chapters.length)];
      if (chap) seekTo(chap.startSeconds);
      setScreenMode("now-playing");
      return;
    }
    setWheelMode((prev) => (prev === "scrub" ? "volume" : prev === "volume" ? "brane" : "scrub"));
  }, [screenMode, cursorIndex, activeBookDetail, selectTrackByIndex, seekTo]);

  const handleWheelMenu = useCallback(() => {
    if (screenMode === "chapters") {
      setScreenMode("library");
      setCursorIndex(activeIndex);
      return;
    }
    if (screenMode === "library") {
      setScreenMode("now-playing");
      return;
    }
    setCursorIndex(activeIndex);
    setScreenMode("library");
  }, [screenMode, activeIndex]);

  const chapters = activeBookDetail?.chapters ?? [];
  const activeChapterIdx = resolveActiveChapterIndex(chapters, positionSeconds);
  const activeChapter = chapters[activeChapterIdx];

  const coverUrl = activeTrack.kind === "remote" ? activeTrack.coverUrl : null;

  return (
    <section
      className="wheelz-panel"
      aria-label="wheelz audio player"
      data-view={view}
      data-panel-id={panelId}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer?.files?.length) {
          addLocalAudioFiles(e.dataTransfer.files);
        }
      }}
    >
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (
            activeTrack.kind === "local-file" &&
            Number.isFinite(el.duration) &&
            el.duration > 0
          ) {
            setDurationSeconds(el.duration);
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const totalPos = activeSegmentOffsetRef.current + el.currentTime;
          setPositionSeconds(totalPos);
          flushRemotePosition(totalPos, false);
        }}
        onEnded={() => {
          if (activeTrack.kind === "remote" && activeBookDetail) {
            const nextSegIdx = activeBookDetail.segments.findIndex(
              (s) => s.startSeconds > activeSegmentOffsetRef.current + 0.1,
            );
            if (nextSegIdx >= 0) {
              seekTo(activeBookDetail.segments[nextSegIdx].startSeconds);
              return;
            }
          }
          setPlaying(false);
        }}
      >
        <track kind="captions" />
      </audio>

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

      <div className="wheelz-panel__scroll">
        {/* Top bar shared across full and compact views */}
        <div className="wheelz-top-rail">
          <div className="wheelz-status-group">
            <span
              className={`wheelz-status-pill ${serverOnline ? "is-online" : "is-offline"}`}
              title={
                serverOnline
                  ? `Connected to wheelz server (${serverBookCount ?? remoteBooks.length} books)`
                  : "Using built-in Web Audio & local files"
              }
            >
              <span className="wheelz-status-dot" />
              {statusMessage ?? (serverOnline ? "Connected :2002" : "Built-in audio")}
            </span>
            <button
              type="button"
              className="wheelz-pill-btn"
              onClick={() => void loadRemoteLibrary(scope, { selectFirstIfBuiltin: false })}
              disabled={serverChecking}
            >
              {serverChecking ? "Checking…" : "Reconnect"}
            </button>
          </div>

          <div className="wheelz-rail-actions">
            <button
              type="button"
              className="wheelz-pill-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Open local audio file (.mp3, .wav, .m4a, .ogg)"
            >
              + Audio file
            </button>
            <button
              type="button"
              className="wheelz-pill-btn wheelz-view-toggle"
              data-testid="wheelz-view-toggle"
              aria-pressed={view === "compact"}
              onClick={handleToggleView}
            >
              {view === "full" ? "Compact view" : "Full wheel"}
            </button>
          </div>
        </div>

        {view === "full" ? (
          <div className="wheelz-chassis">
            <div className="wheelz-screen">
              <div className="wheelz-screen-header">
                <span className="wheelz-screen-left">{playing ? "▶" : "❚❚"}</span>
                <span className="wheelz-screen-title">
                  {screenMode === "now-playing"
                    ? "Now Playing"
                    : screenMode === "chapters"
                      ? "Chapters"
                      : "Library"}
                </span>
                <span className="wheelz-screen-right">{audioChannel}</span>
              </div>

              <div className="wheelz-screen-tabs" role="tablist" aria-label="wheelz screen">
                <button
                  type="button"
                  role="tab"
                  aria-selected={screenMode === "now-playing"}
                  className={`wheelz-tab-btn ${screenMode === "now-playing" ? "is-active" : ""}`}
                  onClick={() => setScreenMode("now-playing")}
                >
                  Now
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={screenMode === "library"}
                  className={`wheelz-tab-btn ${screenMode === "library" ? "is-active" : ""}`}
                  onClick={() => {
                    setCursorIndex(activeIndex);
                    setScreenMode("library");
                  }}
                >
                  Library ({tracks.length})
                </button>
                {chapters.length > 1 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={screenMode === "chapters"}
                    className={`wheelz-tab-btn ${screenMode === "chapters" ? "is-active" : ""}`}
                    onClick={() => {
                      setCursorIndex(activeChapterIdx);
                      setScreenMode("chapters");
                    }}
                  >
                    Chapters ({chapters.length})
                  </button>
                )}
                {serverOnline && (
                  <button
                    type="button"
                    className="wheelz-tab-btn"
                    onClick={() => {
                      const nextScope: WheelzScope = scope === "audiobooks" ? "all" : "audiobooks";
                      setScope(nextScope);
                      persistParams({ scope: nextScope });
                      void loadRemoteLibrary(nextScope);
                    }}
                    title="Switch library scope between audiobooks and all spoken items"
                  >
                    {scope === "audiobooks" ? "Books" : "All"}
                  </button>
                )}
              </div>

              {screenMode === "library" && (
                <div className="wheelz-screen-list" role="listbox" aria-label="Tracks and books">
                  {tracks.map((item, idx) => {
                    const isSelected = idx === cursorIndex;
                    const isActive = item.id === activeTrack.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`wheelz-list-row ${isSelected ? "is-selected" : ""} ${isActive ? "is-playing" : ""}`}
                        onClick={() => {
                          setCursorIndex(idx);
                          selectTrackByIndex(idx, { autoplay: true });
                          setScreenMode("now-playing");
                        }}
                      >
                        <span className="wheelz-row-title">{item.title}</span>
                        <span className="wheelz-row-meta">
                          {isActive && playing ? "▶" : item.kind === "synth" ? "♪" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {screenMode === "chapters" && (
                <div className="wheelz-screen-list" role="listbox" aria-label="Chapters">
                  {chapters.map((chap, idx) => {
                    const isSelected = idx === cursorIndex;
                    const isActive = idx === activeChapterIdx;
                    return (
                      <button
                        key={`${chap.index}-${chap.startSeconds}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`wheelz-list-row ${isSelected ? "is-selected" : ""} ${isActive ? "is-playing" : ""}`}
                        onClick={() => {
                          setCursorIndex(idx);
                          seekTo(chap.startSeconds);
                          setScreenMode("now-playing");
                        }}
                      >
                        <span className="wheelz-row-title">{chap.title}</span>
                        <span className="wheelz-row-meta">{formatTime(chap.startSeconds)}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {screenMode === "now-playing" && (
                <div className="wheelz-now-playing">
                  <div className="wheelz-np-upper">
                    <div className="wheelz-cover-frame">
                      {coverUrl ? (
                        <img className="wheelz-cover-img" src={coverUrl} alt={activeTrack.title} />
                      ) : (
                        <span className="wheelz-monogram">{bookMonogram(activeTrack.title)}</span>
                      )}
                    </div>
                    <div className="wheelz-np-meta">
                      <div className="wheelz-np-title">{activeTrack.title}</div>
                      <div className="wheelz-np-subtitle">{activeTrack.subtitle}</div>
                      {activeChapter && (
                        <div className="wheelz-np-chapter">
                          {activeChapter.title} ({activeChapterIdx + 1}/{chapters.length})
                        </div>
                      )}
                      <div className="wheelz-np-badge-row">
                        <span className="wheelz-np-badge">Wheel: {wheelMode}</span>
                        <span className="wheelz-np-badge">
                          Brane {Math.round(braneDrive * 100)}%
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="wheelz-np-lower">
                    <input
                      type="range"
                      className="wheelz-scrub-slider"
                      aria-label="Seek position"
                      min={0}
                      max={Math.max(1, durationSeconds)}
                      step={0.5}
                      value={Math.min(positionSeconds, Math.max(1, durationSeconds))}
                      onChange={(e) => seekTo(Number(e.target.value))}
                    />
                    <div className="wheelz-np-times">
                      <span>{formatTime(positionSeconds)}</span>
                      <span>-{formatTime(Math.max(0, durationSeconds - positionSeconds))}</span>
                    </div>
                  </div>

                  <div className="wheelz-sliders-grid">
                    <label className="wheelz-slider-field">
                      <span>Brane {braneDrive.toFixed(2)}</span>
                      <input
                        type="range"
                        aria-label="Brane send"
                        min={0}
                        max={2}
                        step={0.05}
                        value={braneDrive}
                        onChange={(e) => handleBraneDriveChange(Number(e.target.value))}
                      />
                    </label>
                    <label className="wheelz-slider-field">
                      <span>Vol {Math.round(volume * 100)}%</span>
                      <input
                        type="range"
                        aria-label="Monitor volume"
                        min={0}
                        max={1}
                        step={0.02}
                        value={volume}
                        onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      />
                    </label>
                    <button
                      type="button"
                      className={`wheelz-pill-btn ${monitor ? "is-active" : ""}`}
                      aria-pressed={monitor}
                      onClick={handleToggleMonitor}
                    >
                      Monitor {monitor ? "On" : "Off"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 1st-gen wireframe scroll wheel */}
            <div className="wheelz-wheel-zone">
              <div
                ref={wheelContainerRef}
                className="wheelz-wheel"
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest("button")) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = rect.left + rect.width / 2;
                  const cy = rect.top + rect.height / 2;
                  wheelDragAngleRef.current = Math.atan2(e.clientY - cy, e.clientX - cx);
                  wheelAccumAngleRef.current = 0;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (wheelDragAngleRef.current === null) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = rect.left + rect.width / 2;
                  const cy = rect.top + rect.height / 2;
                  const angle = Math.atan2(e.clientY - cy, e.clientX - cx);
                  let delta = angle - wheelDragAngleRef.current;
                  if (delta > Math.PI) delta -= Math.PI * 2;
                  if (delta < -Math.PI) delta += Math.PI * 2;
                  wheelDragAngleRef.current = angle;
                  wheelAccumAngleRef.current += delta;
                  const stepRad = Math.PI / 9;
                  const steps = Math.trunc(wheelAccumAngleRef.current / stepRad);
                  if (steps !== 0) {
                    wheelAccumAngleRef.current -= steps * stepRad;
                    applyWheelSteps(steps);
                  }
                }}
                onPointerUp={() => {
                  wheelDragAngleRef.current = null;
                  wheelAccumAngleRef.current = 0;
                }}
                onPointerCancel={() => {
                  wheelDragAngleRef.current = null;
                  wheelAccumAngleRef.current = 0;
                }}
              >
                <div className="wheelz-wheel-divider diag-a" />
                <div className="wheelz-wheel-divider diag-b" />

                <button
                  type="button"
                  className="wheelz-outer-btn btn-menu"
                  aria-label="Menu"
                  onClick={handleWheelMenu}
                >
                  MENU
                </button>
                <button
                  type="button"
                  className="wheelz-outer-btn btn-prev"
                  aria-label="Previous"
                  onClick={handlePrev}
                >
                  ⏮
                </button>
                <button
                  type="button"
                  className="wheelz-outer-btn btn-next"
                  aria-label="Next"
                  onClick={handleNext}
                >
                  ⏭
                </button>
                <button
                  type="button"
                  className="wheelz-outer-btn btn-play"
                  aria-label={playing ? "Pause" : "Play"}
                  onClick={handleTogglePlay}
                >
                  {playing ? "❚❚" : "▶"}
                </button>

                <div className="wheelz-rotary-ring">
                  <div className="wheelz-rotary-ticks" />
                  <button
                    type="button"
                    className="wheelz-select-btn"
                    aria-label="Select"
                    onClick={handleWheelSelect}
                  >
                    SELECT
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="wheelz-compact">
            <div className="wheelz-compact-top">
              <div className="wheelz-cover-frame wheelz-cover-frame--compact">
                {coverUrl ? (
                  <img className="wheelz-cover-img" src={coverUrl} alt={activeTrack.title} />
                ) : (
                  <span className="wheelz-monogram">{bookMonogram(activeTrack.title)}</span>
                )}
              </div>
              <div className="wheelz-compact-meta">
                <div className="wheelz-np-title">{activeTrack.title}</div>
                <div className="wheelz-np-subtitle">{activeTrack.subtitle}</div>
              </div>
            </div>

            <div className="wheelz-compact-selectors">
              <select
                className="wheelz-select"
                aria-label="Track or book"
                value={activeTrack.id}
                onChange={(e) => {
                  const idx = tracks.findIndex((t) => t.id === e.target.value);
                  if (idx >= 0) selectTrackByIndex(idx, { autoplay: playing });
                }}
              >
                {tracks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
              {chapters.length > 1 && (
                <select
                  className="wheelz-select"
                  aria-label="Chapter"
                  value={activeChapterIdx}
                  onChange={(e) => {
                    const ch = chapters[Number(e.target.value)];
                    if (ch) seekTo(ch.startSeconds);
                  }}
                >
                  {chapters.map((ch, idx) => (
                    <option key={`${ch.index}-${ch.startSeconds}`} value={idx}>
                      {ch.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="wheelz-compact-transport">
              <button
                type="button"
                className="wheelz-transport-btn"
                aria-label="Previous"
                onClick={handlePrev}
              >
                ⏮
              </button>
              <button
                type="button"
                className="wheelz-transport-btn is-primary"
                aria-label={playing ? "Pause" : "Play"}
                onClick={handleTogglePlay}
              >
                {playing ? "❚❚ Pause" : "▶ Play"}
              </button>
              <button
                type="button"
                className="wheelz-transport-btn"
                aria-label="Next"
                onClick={handleNext}
              >
                ⏭
              </button>
              <span className="wheelz-compact-time">
                {formatTime(positionSeconds)} / {formatTime(durationSeconds)}
              </span>
            </div>

            <input
              type="range"
              className="wheelz-scrub-slider"
              aria-label="Seek position"
              min={0}
              max={Math.max(1, durationSeconds)}
              step={0.5}
              value={Math.min(positionSeconds, Math.max(1, durationSeconds))}
              onChange={(e) => seekTo(Number(e.target.value))}
            />

            <div className="wheelz-sliders-grid">
              <label className="wheelz-slider-field">
                <span>Brane {braneDrive.toFixed(2)}</span>
                <input
                  type="range"
                  aria-label="Brane send"
                  min={0}
                  max={2}
                  step={0.05}
                  value={braneDrive}
                  onChange={(e) => handleBraneDriveChange(Number(e.target.value))}
                />
              </label>
              <label className="wheelz-slider-field">
                <span>Vol {Math.round(volume * 100)}%</span>
                <input
                  type="range"
                  aria-label="Monitor volume"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                />
              </label>
              <button
                type="button"
                className={`wheelz-pill-btn ${monitor ? "is-active" : ""}`}
                aria-pressed={monitor}
                onClick={handleToggleMonitor}
              >
                Monitor {monitor ? "On" : "Off"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
