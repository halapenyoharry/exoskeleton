import { useEffect, useMemo, useState } from "react";
import { panelAccent, panelGlyph } from "../../ColoredTab";
import {
  BUS_CHANNELS,
  addBraneModRoute,
  buildPatchbayModel,
  buildTrackDestinationChoices,
  describeSoundKind,
  formatModTargetLabel,
  removeBraneModRoute,
  rewireClipTrackDestination,
  rewireExpressiveDestination,
  rewireNodeAudioChannel,
  toggleNodeMonitor,
  updateBraneModRoute,
} from "../../audio/patchbay-model.ts";
import {
  listSoundNodes,
  subscribeSoundNodes,
  type SoundNodeDescriptor,
} from "../../audio/signal-registry.ts";
import "./SignalPatchbay.css";

export interface SignalPatchbayViewProps {
  compact?: boolean;
  onFocusPanel?: (panelId: string) => void;
}

function channelChoicesFor(current: string): string[] {
  const list: string[] = [...BUS_CHANNELS];
  if (current && !list.includes(current)) {
    list.push(current);
  }
  return list;
}

function formatSigned(v: number): string {
  const pct = Math.round(v * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

export default function SignalPatchbayView({
  compact = false,
  onFocusPanel,
}: SignalPatchbayViewProps) {
  const [nodes, setNodes] = useState<SoundNodeDescriptor[]>(() => listSoundNodes());

  useEffect(() => {
    setNodes(listSoundNodes());
    return subscribeSoundNodes((next) => setNodes(next));
  }, []);

  const model = useMemo(() => buildPatchbayModel(nodes), [nodes]);

  return (
    <div
      className={`signal-patchbay${compact ? " signal-patchbay--compact" : ""}`}
      data-testid="signal-patchbay-view"
    >
      {/* 1. Players & Clocks */}
      <section
        className="signal-patchbay__section"
        data-testid="patchbay-section-players"
        aria-label="Players and Clocks"
      >
        <div className="signal-patchbay__section-head">
          <h3 className="signal-patchbay__heading">Players &amp; Clocks</h3>
          <span className="signal-patchbay__count">{model.playersAndClocks.length}</span>
        </div>

        {model.playersAndClocks.length === 0 ? (
          <p className="signal-patchbay__empty">
            No players or clocks open. Summon tempo, piano, player, or clips to wire outputs.
          </p>
        ) : (
          <div className="signal-patchbay__list">
            {model.playersAndClocks.map((item) => {
              const accent = panelAccent(item.panelId);
              const glyph = panelGlyph(item.panelId);
              return (
                <div
                  key={item.panelId}
                  className="signal-patchbay__card"
                  data-testid={`patchbay-player-${item.panelId}`}
                >
                  <div className="signal-patchbay__card-head">
                    <div className="signal-patchbay__title-wrap">
                      <span
                        className="signal-patchbay__glyph"
                        style={{ color: accent }}
                        aria-hidden="true"
                      >
                        {glyph}
                      </span>
                      <span className="signal-patchbay__title">{item.title}</span>
                      <span className="signal-patchbay__id">{item.panelId}</span>
                    </div>
                    {onFocusPanel && (
                      <button
                        type="button"
                        className="signal-patchbay__btn signal-patchbay__btn--compact"
                        onClick={() => onFocusPanel(item.panelId)}
                      >
                        Focus
                      </button>
                    )}
                  </div>

                  {item.kind === "tempo-clock" && (
                    <div className="signal-patchbay__row">
                      <span className="signal-patchbay__meta">
                        {Math.round(item.bpm ?? 120)} BPM · /exoskeleton/clock/*
                      </span>
                      <button
                        type="button"
                        className={`signal-patchbay__btn signal-patchbay__btn--compact${item.playing ? " is-active" : ""}`}
                        aria-pressed={Boolean(item.playing)}
                        data-testid={`patchbay-clock-toggle-${item.panelId}`}
                        onClick={() => item.node.updateParams({ playing: !item.playing })}
                      >
                        {item.playing ? "Playing" : "Stopped"}
                      </button>
                    </div>
                  )}

                  {item.kind === "piano" && (
                    <div className="signal-patchbay__meta">
                      Global OSC: /exoskeleton/piano/note-on &amp; note-off
                    </div>
                  )}

                  {item.kind === "expressive-player" && (
                    <div className="signal-patchbay__row">
                      <label className="signal-patchbay__field">
                        <span className="signal-patchbay__field-label">Destination</span>
                        <select
                          className="signal-patchbay__select"
                          aria-label={`${item.title} destination`}
                          data-testid={`patchbay-player-dest-${item.panelId}`}
                          value={item.destination ?? "synth"}
                          onChange={(e) => rewireExpressiveDestination(item.node, e.target.value)}
                        >
                          {model.expressiveDestinations.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="signal-patchbay__field">
                        <span className="signal-patchbay__field-label">Channel</span>
                        <select
                          className="signal-patchbay__select"
                          aria-label={`${item.title} audio channel`}
                          data-testid={`patchbay-player-channel-${item.panelId}`}
                          value={item.audioChannel ?? "main"}
                          onChange={(e) => rewireNodeAudioChannel(item.node, e.target.value)}
                        >
                          {channelChoicesFor(item.audioChannel ?? "main").map((ch) => (
                            <option key={ch} value={ch}>
                              {ch}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {item.kind === "clip-sequencer" && (
                    <div className="signal-patchbay__sublist">
                      {(item.tracks ?? []).length === 0 ? (
                        <span className="signal-patchbay__empty">No tracks initialized yet.</span>
                      ) : (
                        (item.tracks ?? []).map((track) => {
                          const choices = buildTrackDestinationChoices(nodes, track.destination);
                          return (
                            <div
                              key={track.trackId}
                              className="signal-patchbay__track-row"
                              data-testid={`patchbay-track-${item.panelId}-${track.trackIndex}`}
                            >
                              <span className="signal-patchbay__track-name">{track.name}</span>
                              <div className="signal-patchbay__track-select-wrap">
                                <select
                                  className="signal-patchbay__select"
                                  aria-label={`${track.name} destination`}
                                  data-testid={`patchbay-track-dest-${item.panelId}-${track.trackIndex}`}
                                  value={track.destination}
                                  onChange={(e) =>
                                    rewireClipTrackDestination(
                                      item.node,
                                      track.trackIndex,
                                      e.target.value,
                                    )
                                  }
                                >
                                  {choices.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Sound Makers */}
      <section
        className="signal-patchbay__section"
        data-testid="patchbay-section-makers"
        aria-label="Sound Makers"
      >
        <div className="signal-patchbay__section-head">
          <h3 className="signal-patchbay__heading">Sound Makers</h3>
          <span className="signal-patchbay__count">{model.soundMakers.length}</span>
        </div>

        {model.soundMakers.length === 0 ? (
          <p className="signal-patchbay__empty">
            No sound makers open. Add synth, instrument, or audio player.
          </p>
        ) : (
          <div className="signal-patchbay__list">
            {model.soundMakers.map((maker) => {
              const accent = panelAccent(maker.panelId);
              const glyph = panelGlyph(maker.panelId);
              return (
                <div
                  key={maker.panelId}
                  className="signal-patchbay__card"
                  data-testid={`patchbay-maker-${maker.panelId}`}
                >
                  <div className="signal-patchbay__card-head">
                    <div className="signal-patchbay__title-wrap">
                      <span
                        className="signal-patchbay__glyph"
                        style={{ color: accent }}
                        aria-hidden="true"
                      >
                        {glyph}
                      </span>
                      <span className="signal-patchbay__title">{maker.title}</span>
                      <span className="signal-patchbay__id">{maker.panelId}</span>
                      {maker.detail && (
                        <span className="signal-patchbay__badge">{maker.detail}</span>
                      )}
                    </div>
                    {onFocusPanel && (
                      <button
                        type="button"
                        className="signal-patchbay__btn signal-patchbay__btn--compact"
                        onClick={() => onFocusPanel(maker.panelId)}
                      >
                        Focus
                      </button>
                    )}
                  </div>

                  <div className="signal-patchbay__row">
                    <label className="signal-patchbay__field">
                      <span className="signal-patchbay__field-label">Audio Bus</span>
                      <select
                        className="signal-patchbay__select"
                        aria-label={`${maker.title} audio bus`}
                        data-testid={`patchbay-maker-channel-${maker.panelId}`}
                        value={maker.audioChannel}
                        onChange={(e) => rewireNodeAudioChannel(maker.node, e.target.value)}
                      >
                        {channelChoicesFor(maker.audioChannel).map((ch) => (
                          <option key={ch} value={ch}>
                            {ch}
                          </option>
                        ))}
                      </select>
                    </label>

                    <button
                      type="button"
                      className="signal-patchbay__btn"
                      aria-pressed={maker.monitor}
                      data-testid={`patchbay-maker-monitor-${maker.panelId}`}
                      onClick={() => toggleNodeMonitor(maker.node, !maker.monitor)}
                    >
                      Monitor: {maker.monitor ? "On" : "Off"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Audio Buses & Nodes */}
      <section
        className="signal-patchbay__section"
        data-testid="patchbay-section-buses"
        aria-label="Audio Buses and Nodes"
      >
        <div className="signal-patchbay__section-head">
          <h3 className="signal-patchbay__heading">Audio Buses &amp; Nodes</h3>
          <span className="signal-patchbay__count">{model.buses.length}</span>
        </div>

        <div className="signal-patchbay__list">
          {model.buses.map((bus) => (
            <div
              key={bus.channel}
              className="signal-patchbay__card"
              data-testid={`patchbay-bus-${bus.channel}`}
            >
              <div className="signal-patchbay__card-head">
                <span className="signal-patchbay__title">Bus: {bus.channel}</span>
                <span className="signal-patchbay__meta">
                  {bus.sources.length} in · {bus.listeners.length} out
                </span>
              </div>
              <div className="signal-patchbay__bus-pills">
                {bus.sources.map((src) => (
                  <span key={`src-${src.panelId}`} className="signal-patchbay__pill">
                    <span style={{ color: panelAccent(src.panelId) }} aria-hidden="true">
                      {panelGlyph(src.panelId)}
                    </span>
                    {src.panelId} →
                  </span>
                ))}
                {bus.listeners.map((listener) => (
                  <span key={`dst-${listener.panelId}`} className="signal-patchbay__pill">
                    →{" "}
                    <span style={{ color: panelAccent(listener.panelId) }} aria-hidden="true">
                      {panelGlyph(listener.panelId)}
                    </span>
                    {listener.panelId}
                  </span>
                ))}
                {bus.sources.length === 0 && bus.listeners.length === 0 && (
                  <span className="signal-patchbay__empty">Idle bus</span>
                )}
              </div>
            </div>
          ))}
        </div>

        {model.busListeners.length > 0 && (
          <div className="signal-patchbay__sublist">
            {model.busListeners.map((listener) => (
              <div
                key={listener.panelId}
                className="signal-patchbay__track-row"
                data-testid={`patchbay-bus-listener-${listener.panelId}`}
              >
                <span className="signal-patchbay__track-name">
                  <span style={{ color: panelAccent(listener.panelId) }} aria-hidden="true">
                    {panelGlyph(listener.panelId)}{" "}
                  </span>
                  {listener.title} ({describeSoundKind(listener.kind)} · {listener.panelId})
                </span>
                <div className="signal-patchbay__track-select-wrap">
                  <select
                    className="signal-patchbay__select"
                    aria-label={`${listener.panelId} listen bus`}
                    data-testid={`patchbay-listener-channel-${listener.panelId}`}
                    value={listener.audioChannel}
                    onChange={(e) => rewireNodeAudioChannel(listener.node, e.target.value)}
                  >
                    {channelChoicesFor(listener.audioChannel).map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Brane Modulations */}
      <section
        className="signal-patchbay__section"
        data-testid="patchbay-section-modulations"
        aria-label="Brane Modulations"
      >
        <div className="signal-patchbay__section-head">
          <h3 className="signal-patchbay__heading">Brane Modulations</h3>
          <span className="signal-patchbay__count">{model.braneModulations.length}</span>
        </div>

        {model.braneModulations.length === 0 ? (
          <p className="signal-patchbay__empty">
            No rmix-BAE panel open. Open rmix-BAE to map membrane energy or peak to synth and
            instrument parameters.
          </p>
        ) : (
          <div className="signal-patchbay__list">
            {model.braneModulations.map((brane) => (
              <div
                key={brane.panelId}
                className="signal-patchbay__card"
                data-testid={`patchbay-brane-${brane.panelId}`}
              >
                <div className="signal-patchbay__card-head">
                  <div className="signal-patchbay__title-wrap">
                    <span
                      className="signal-patchbay__glyph"
                      style={{ color: panelAccent(brane.panelId) }}
                      aria-hidden="true"
                    >
                      {panelGlyph(brane.panelId)}
                    </span>
                    <span className="signal-patchbay__title">{brane.title}</span>
                    <span className="signal-patchbay__id">{brane.panelId}</span>
                  </div>
                  <button
                    type="button"
                    className="signal-patchbay__btn signal-patchbay__btn--compact"
                    data-testid={`patchbay-add-mod-${brane.panelId}`}
                    disabled={model.modTargets.length === 0}
                    onClick={() => addBraneModRoute(brane.node, model.modTargets)}
                    title={
                      model.modTargets.length === 0
                        ? "Open a synth or instrument panel to add modulation targets"
                        : "Add modulation route"
                    }
                  >
                    + Add modulation route
                  </button>
                </div>

                {brane.routes.length === 0 ? (
                  <p className="signal-patchbay__empty">
                    {model.modTargets.length === 0
                      ? "Open a synth or instrument panel to modulate its parameters."
                      : "No active modulation routes."}
                  </p>
                ) : (
                  <div className="signal-patchbay__list">
                    {brane.routes.map((route) => {
                      const enabled = route.enabled !== false;
                      const hasKnownTarget = model.modTargets.some(
                        (t) => t.address === route.targetAddress,
                      );
                      return (
                        <div
                          key={route.id}
                          className="signal-patchbay__mod-route"
                          data-testid={`patchbay-mod-route-${brane.panelId}-${route.id}`}
                        >
                          <div className="signal-patchbay__row">
                            <label className="signal-patchbay__field">
                              <span className="signal-patchbay__field-label">Output</span>
                              <select
                                className="signal-patchbay__select"
                                aria-label="Membrane signal source"
                                data-testid={`patchbay-mod-source-${brane.panelId}-${route.id}`}
                                value={route.source}
                                onChange={(e) =>
                                  updateBraneModRoute(brane.node, route.id, {
                                    source: e.target.value === "peak" ? "peak" : "energy",
                                  })
                                }
                              >
                                {brane.outputs.map((out) => (
                                  <option key={out} value={out}>
                                    {out}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="signal-patchbay__field">
                              <span className="signal-patchbay__field-label">Target</span>
                              <select
                                className="signal-patchbay__select"
                                aria-label="Modulation target parameter"
                                data-testid={`patchbay-mod-target-${brane.panelId}-${route.id}`}
                                value={route.targetAddress}
                                onChange={(e) =>
                                  updateBraneModRoute(brane.node, route.id, {
                                    targetAddress: e.target.value,
                                  })
                                }
                              >
                                {!hasKnownTarget && (
                                  <option value={route.targetAddress}>{route.targetAddress}</option>
                                )}
                                {model.modTargets.map((opt) => (
                                  <option key={opt.address} value={opt.address}>
                                    {formatModTargetLabel(opt)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          <div className="signal-patchbay__slider-row">
                            <span className="signal-patchbay__slider-label">Depth</span>
                            <input
                              type="range"
                              className="signal-patchbay__slider"
                              aria-label="Modulation depth"
                              data-testid={`patchbay-mod-depth-${brane.panelId}-${route.id}`}
                              min={-1}
                              max={1}
                              step={0.05}
                              value={route.amount}
                              onChange={(e) =>
                                updateBraneModRoute(brane.node, route.id, {
                                  amount: Number(e.target.value),
                                })
                              }
                            />
                            <span className="signal-patchbay__slider-val">
                              {formatSigned(route.amount)}
                            </span>
                          </div>

                          <div className="signal-patchbay__slider-row">
                            <span className="signal-patchbay__slider-label">Base</span>
                            <input
                              type="range"
                              className="signal-patchbay__slider"
                              aria-label="Modulation base offset"
                              data-testid={`patchbay-mod-base-${brane.panelId}-${route.id}`}
                              min={0}
                              max={1}
                              step={0.05}
                              value={route.base}
                              onChange={(e) =>
                                updateBraneModRoute(brane.node, route.id, {
                                  base: Number(e.target.value),
                                })
                              }
                            />
                            <span className="signal-patchbay__slider-val">
                              {Math.round(route.base * 100)}%
                            </span>
                          </div>

                          <div className="signal-patchbay__row">
                            <button
                              type="button"
                              className="signal-patchbay__btn signal-patchbay__btn--compact"
                              aria-pressed={enabled}
                              data-testid={`patchbay-mod-enable-${brane.panelId}-${route.id}`}
                              onClick={() =>
                                updateBraneModRoute(brane.node, route.id, { enabled: !enabled })
                              }
                            >
                              {enabled ? "Active" : "Muted"}
                            </button>
                            <button
                              type="button"
                              className="signal-patchbay__btn signal-patchbay__btn--compact signal-patchbay__btn--danger"
                              data-testid={`patchbay-mod-unplug-${brane.panelId}-${route.id}`}
                              onClick={() => removeBraneModRoute(brane.node, route.id)}
                            >
                              Unplug
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
