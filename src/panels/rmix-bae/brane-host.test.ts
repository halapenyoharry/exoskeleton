import assert from "node:assert/strict";
import { test } from "node:test";
import { BRANE_CONTROLS, type BraneHandle, mount } from "rmix-brane-audio-environment";
import { argsToValue, findNode, panelBase } from "../../osc/describe.ts";
import { createDescriptionRegistry } from "../../osc/described.ts";
import { oscPatternToRegExp } from "../../osc/pattern.ts";
import type { OscArg } from "../../osc/types.ts";
import { describeBranePanel, indexBraneControls, sanitizeBraneParams } from "./brane-osc.ts";

interface FakeDoc {
  activeElement: FakeElement | null;
  fullscreenElement: FakeElement | null;
  createElement(tag: string): FakeElement;
  createElementNS(ns: string, tag: string): FakeElement;
  addEventListener(): void;
  removeEventListener(): void;
}

interface FakeElement {
  tagName: string;
  ownerDocument: FakeDoc;
  parentNode: FakeElement | null;
  readonly parentElement: FakeElement | null;
  children: FakeElement[];
  dataset: Record<string, string>;
  tabIndex: number;
  width: number;
  height: number;
  clientWidth: number;
  clientHeight: number;
  offsetLeft: number;
  offsetTop: number;
  offsetWidth: number;
  offsetHeight: number;
  textContent: string;
  value: string;
  title: string;
  className: string;
  innerHTML: string;
  style: Record<string, unknown> & {
    cssText: string;
    setProperty(k: string, v: string): void;
  };
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  };
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  removeAttribute(k: string): void;
  appendChild(child: FakeElement): FakeElement;
  removeChild(child: FakeElement): FakeElement;
  remove(): void;
  focus(): void;
  closest(sel: string): FakeElement | null;
  querySelector(sel: string): FakeElement | null;
  querySelectorAll(sel: string): FakeElement[];
  getBoundingClientRect(): {
    left: number;
    top: number;
    width: number;
    height: number;
    right: number;
    bottom: number;
  };
  addEventListener(type: string, fn: (e: unknown) => void, opts?: { signal?: AbortSignal }): void;
  removeEventListener(type: string, fn: (e: unknown) => void): void;
  getContext(kind: string): Record<string, unknown> | null;
}

interface FakeAudioNode {
  connections: FakeAudioNode[];
  _upstream: FakeAudioNode[];
  _signalFn?: () => number;
  channelCount: number;
  channelCountMode: string;
  channelInterpretation: string;
  gain?: {
    value: number;
    setValueAtTime(v: number): void;
    linearRampToValueAtTime(v: number): void;
    cancelScheduledValues(): void;
  };
  fftSize?: number;
  smoothingTimeConstant?: number;
  getFloatTimeDomainData?: (arr: Float32Array) => void;
  connect(target: FakeAudioNode): FakeAudioNode;
  disconnect(target?: FakeAudioNode): void;
}

function createDomAndAudioHarness(rect = { left: 0, top: 0, width: 960, height: 640 }) {
  let nextRaf = 1;
  const rafs = new Map<number, (t: number) => void>();
  let now = 1000;

  function stepFrames(n = 1, dt = 16.6667) {
    for (let i = 0; i < n; i++) {
      now += dt;
      const pending = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of pending) fn(now);
    }
  }

  function makeFakeEl(tag: string, ownerDocument: FakeDoc): FakeElement {
    const classSet = new Set<string>();
    const children: FakeElement[] = [];
    const attrs = new Map<string, string>();
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    let html = "";

    const styleObj: FakeElement["style"] = {
      cssText: "",
      setProperty(k: string, v: string) {
        styleObj[k] = v;
      },
    };

    const el: FakeElement = {
      tagName: tag.toUpperCase(),
      ownerDocument,
      parentNode: null,
      get parentElement() {
        return this.parentNode;
      },
      children,
      dataset: {},
      tabIndex: -1,
      width: rect.width,
      height: rect.height,
      clientWidth: rect.width,
      clientHeight: rect.height,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 240,
      offsetHeight: 180,
      textContent: "",
      value: "",
      title: "",
      get className() {
        return [...classSet].join(" ");
      },
      set className(v: string) {
        classSet.clear();
        for (const t of String(v || "")
          .split(/\s+/)
          .filter(Boolean)) {
          classSet.add(t);
        }
      },
      get innerHTML() {
        return html;
      },
      set innerHTML(v: string) {
        html = String(v || "");
        children.length = 0;
        const re = /<([a-z0-9]+)\s+[^>]*class="([^"]+)"[^>]*>/gi;
        for (let m = re.exec(html); m !== null; m = re.exec(html)) {
          const child = makeFakeEl(m[1], ownerDocument);
          child.className = m[2];
          el.appendChild(child);
        }
      },
      style: styleObj,
      classList: {
        add(...names: string[]) {
          for (const n of names) if (n) classSet.add(n);
        },
        remove(...names: string[]) {
          for (const n of names) classSet.delete(n);
        },
        toggle(name: string, force?: boolean) {
          const on = force !== undefined ? Boolean(force) : !classSet.has(name);
          if (on) classSet.add(name);
          else classSet.delete(name);
          return on;
        },
        contains(name: string) {
          return classSet.has(name);
        },
      },
      setAttribute(k: string, v: string) {
        attrs.set(k, String(v));
      },
      getAttribute(k: string) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k: string) {
        attrs.delete(k);
      },
      appendChild(child: FakeElement) {
        if (child.parentNode && child.parentNode !== el) {
          child.parentNode.removeChild(child);
        }
        child.parentNode = el;
        if (!children.includes(child)) children.push(child);
        return child;
      },
      removeChild(child: FakeElement) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      focus() {},
      closest(sel: string) {
        let cur: FakeElement | null = el;
        const cls = sel.startsWith(".") ? sel.slice(1) : "";
        while (cur) {
          if (cls && cur.classList.contains(cls)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel: string) {
        return el.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel: string) {
        const tokens = sel.trim().split(/\s+/).filter(Boolean);
        const matchesToken = (node: FakeElement, tok: string) => {
          const classes = tok.split(".").filter(Boolean);
          if (!tok.startsWith(".")) {
            const tagPart = classes.shift();
            if (tagPart && node.tagName !== tagPart.toUpperCase()) return false;
          }
          return classes.every((c) => node.classList.contains(c));
        };
        const matchesChain = (node: FakeElement, idx: number): boolean => {
          if (!matchesToken(node, tokens[idx])) return false;
          if (idx === 0) return true;
          let p = node.parentNode;
          while (p && p !== el.parentNode) {
            if (matchesChain(p, idx - 1)) return true;
            p = p.parentNode;
          }
          return false;
        };
        const found: FakeElement[] = [];
        const walk = (node: FakeElement) => {
          for (const child of node.children) {
            if (tokens.length > 0 && matchesChain(child, tokens.length - 1)) {
              found.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return found;
      },
      getBoundingClientRect() {
        return {
          left: rect.left,
          top: rect.top,
          width: el.clientWidth || rect.width,
          height: el.clientHeight || rect.height,
          right: rect.left + (el.clientWidth || rect.width),
          bottom: rect.top + (el.clientHeight || rect.height),
        };
      },
      addEventListener(type: string, fn: (e: unknown) => void, opts?: { signal?: AbortSignal }) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
        opts?.signal?.addEventListener("abort", () => set?.delete(fn), { once: true });
      },
      removeEventListener(type: string, fn: (e: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
      getContext(kind: string) {
        if (kind === "2d") {
          return {
            clearRect() {},
            fillRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            arc() {},
            stroke() {},
            fill() {},
            fillText() {},
            createImageData(w: number, h: number) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            putImageData() {},
          };
        }
        return null;
      },
    };
    return el;
  }

  const fakeDoc: FakeDoc = {
    activeElement: null,
    fullscreenElement: null,
    createElement(tag: string) {
      return makeFakeEl(tag, fakeDoc);
    },
    createElementNS(_ns: string, tag: string) {
      return makeFakeEl(tag, fakeDoc);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  function makeAudioNode(signalFn?: () => number): FakeAudioNode {
    const connections: FakeAudioNode[] = [];
    const node: FakeAudioNode = {
      connections,
      _upstream: [],
      _signalFn: signalFn,
      channelCount: 2,
      channelCountMode: "max",
      channelInterpretation: "speakers",
      connect(target: FakeAudioNode) {
        connections.push(target);
        target._upstream.push(node);
        return target;
      },
      disconnect(target?: FakeAudioNode) {
        if (!target) {
          for (const c of connections) {
            c._upstream = c._upstream.filter((u) => u !== node);
          }
          connections.length = 0;
          return;
        }
        const idx = connections.lastIndexOf(target);
        if (idx >= 0) {
          target._upstream = target._upstream.filter((u) => u !== node);
          connections.splice(idx, 1);
        }
      },
    };
    return node;
  }

  function readSignal(node: FakeAudioNode | undefined): number {
    if (!node) return 0;
    if (typeof node._signalFn === "function") return node._signalFn();
    for (const u of node._upstream) {
      const v = readSignal(u);
      if (v !== 0) return v;
    }
    return 0;
  }

  let contextClosed = false;
  const audioContext = {
    sampleRate: 48000,
    state: "running",
    get currentTime() {
      return now / 1000;
    },
    destination: makeAudioNode(),
    close() {
      contextClosed = true;
      return Promise.resolve();
    },
    resume() {
      return Promise.resolve();
    },
    createGain() {
      const n = makeAudioNode();
      n.gain = {
        value: 1,
        setValueAtTime(v: number) {
          this.value = v;
        },
        linearRampToValueAtTime(v: number) {
          this.value = v;
        },
        cancelScheduledValues() {},
      };
      return n;
    },
    createChannelSplitter() {
      return makeAudioNode();
    },
    createChannelMerger() {
      return makeAudioNode();
    },
    createAnalyser() {
      const n = makeAudioNode();
      n.fftSize = 256;
      n.smoothingTimeConstant = 0.3;
      n.getFloatTimeDomainData = (arr: Float32Array) => {
        arr.fill(readSignal(n));
      };
      return n;
    },
  };

  const renderers: { disposed: boolean; contextLost: boolean; renderCalls: number }[] = [];
  function createRenderer({ canvas }: { canvas: FakeElement }) {
    const state = { disposed: false, contextLost: false, renderCalls: 0 };
    renderers.push(state);
    return {
      domElement: canvas,
      outputColorSpace: "",
      setPixelRatio() {},
      setSize(w: number, h: number) {
        canvas.width = w;
        canvas.height = h;
      },
      render() {
        state.renderCalls += 1;
      },
      dispose() {
        state.disposed = true;
      },
      forceContextLoss() {
        state.contextLost = true;
      },
    };
  }

  return {
    createContainer: () => makeFakeEl("div", fakeDoc),
    makeAudioNode,
    audioContext,
    get contextClosed() {
      return contextClosed;
    },
    renderers,
    rafs,
    stepFrames,
    scheduler: {
      requestAnimationFrame(cb: (t: number) => void) {
        const id = nextRaf++;
        rafs.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id: number) {
        rafs.delete(id);
      },
      now: () => now,
    },
    createRenderer,
  };
}

test("rmix-BAE mounts against Exoskeleton's three@0.184.0 with per-panel OSCQuery control routing, hidden-tab pause, and clean WebGL/audio teardown", () => {
  const subs: { re: RegExp; fn: (addr: string, args: OscArg[]) => void }[] = [];
  const transport = {
    send(address: string, args: OscArg[]) {
      for (const s of [...subs]) {
        if (s.re.test(address)) s.fn(address, args);
      }
    },
    subscribe(pattern: string, fn: (addr: string, args: OscArg[]) => void) {
      const entry = { re: oscPatternToRegExp(pattern), fn };
      subs.push(entry);
      return () => {
        const i = subs.indexOf(entry);
        if (i >= 0) subs.splice(i, 1);
      };
    },
  };
  const registry = createDescriptionRegistry(transport);
  const h = createDomAndAudioHarness();

  let driveSample = 0.7;
  const sharedInput = h.makeAudioNode(() => driveSample);

  function mountPanelInstance(panelId: string, initial?: Record<string, unknown>) {
    const el = h.createContainer();
    const base = panelBase(panelId);
    const handle: BraneHandle = mount(el as unknown as HTMLElement, {
      audioContext: h.audioContext as unknown as AudioContext,
      input: sharedInput as unknown as AudioNode,
      oscPrefix: base,
      showControls: false,
      params: sanitizeBraneParams(initial),
      // Internal test hooks supported by rmix-brane-audio-environment for headless Node verification
      ...({
        _createRenderer: h.createRenderer,
        _scheduler: h.scheduler,
      } as Record<string, unknown>),
    });

    let currentNode = describeBranePanel(
      base,
      BRANE_CONTROLS,
      sanitizeBraneParams(handle.getValues()),
    );
    registry.publishDescription(panelId, "panel", currentNode);

    const idx = indexBraneControls(base, BRANE_CONTROLS);
    const onOsc = (addr: string, args: OscArg[]) => {
      const hit = idx.get(addr);
      if (!hit) return;
      const target = findNode(currentNode, hit.panelPath);
      if (!target) return;
      if (hit.descriptor.type === "trigger") {
        handle.trigger(hit.descriptor.id);
      } else {
        const v = argsToValue(target, args);
        if (v === undefined) return;
        handle.set(hit.descriptor.id, v);
      }
      currentNode = describeBranePanel(
        base,
        BRANE_CONTROLS,
        sanitizeBraneParams(handle.getValues()),
      );
      registry.publishDescription(panelId, "panel", currentNode);
    };

    const u1 = transport.subscribe(`${base}/*`, onOsc);
    const u2 = transport.subscribe(`${base}/*/*`, onOsc);
    const u3 = transport.subscribe("/brane/*", onOsc);

    return {
      handle,
      el,
      unmount() {
        u1();
        u2();
        u3();
        registry.withdrawDescription(panelId, "panel");
        handle.dispose();
      },
    };
  }

  const p1 = mountPanelInstance("rmix-bae", { gridResolution: 40, damping: 0.01 });
  const p2 = mountPanelInstance("rmix-bae-x9k2", { gridResolution: 40, damping: 0.04 });

  // Both panels appear in /exo/describe
  let lastDescription = "";
  transport.subscribe("/exo/description", (_a, args) => {
    if (args[0]?.type === "string") lastDescription = args[0].value;
  });
  transport.send("/exo/describe", []);
  const parsed = JSON.parse(lastDescription);
  assert.ok(parsed.CONTENTS["rmix-bae"]);
  assert.ok(parsed.CONTENTS["rmix-bae-x9k2"]);

  // Per-panel OSC control write updates only p1; broadcast /brane/placeCenterBall triggers both
  transport.send("/exo/panel/rmix-bae/palette", [{ type: "string", value: "viridis" }]);
  assert.equal(p1.handle.get("palette"), "viridis");
  assert.equal(p2.handle.get("palette"), "spectrum");

  transport.send("/brane/placeCenterBall", []);
  assert.equal(p1.handle.getValues().actuators.length, 1);
  assert.equal(p2.handle.getValues().actuators.length, 1);

  // Pause p2 (simulating hidden tab) while p1 runs on shared Web Audio input
  p2.handle.setRunning(false);
  const p2RendersAtPause = h.renderers[1].renderCalls;

  h.stepFrames(6);
  driveSample = -0.7;
  h.stepFrames(6);

  assert.equal(h.renderers[1].renderCalls, p2RendersAtPause, "hidden tab renders zero frames");
  const maxHeightP1 = Math.max(...p1.handle.debug.physics.getHeightMap().map(Math.abs));
  assert.ok(
    maxHeightP1 > 0.04,
    `expected shared audio input to excite p1 membrane, got ${maxHeightP1}`,
  );

  // Unmounting p1 releases WebGL and withdraws its OSC description while keeping shared AudioContext and p2 intact
  p1.unmount();
  assert.equal(h.renderers[0].disposed, true);
  assert.equal(h.renderers[0].contextLost, true);
  assert.equal(h.contextClosed, false);
  assert.equal(sharedInput.connections.length, 1, "targeted disconnect leaves p2 tap intact");

  transport.send("/exo/describe", []);
  const afterP1Unmount = JSON.parse(lastDescription);
  assert.equal(afterP1Unmount.CONTENTS["rmix-bae"], undefined);
  assert.ok(afterP1Unmount.CONTENTS["rmix-bae-x9k2"]);

  p2.unmount();
  assert.equal(h.renderers[1].disposed, true);
  assert.equal(h.renderers[1].contextLost, true);
  assert.equal(sharedInput.connections.length, 0);
});
