// The stage: one three.js view of a recipe. It owns the surface mesh, starts
// and stops the patterns the layers name, and each frame turns what they
// offer into the three ways a pattern meets a surface:
//
//   colour  the layers' pictures composited, bottom first, onto one texture
//           (or, when the top colour layer is the manifold shaders, their
//           material in place of the texture)
//   height  the layers' pictures summed into relief along the surface normal
//   parts   greeble descriptions stood on the surface, each part placed by
//           its own u and v and turned to the normal there
//
// It knows nothing about React or Dockview.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { fragmentShader, vertexShader } from "../procedural-visuals-suite/manifold-scene.ts";
import { flatten } from "./generators/greeble/core.ts";
import { blendJoins } from "./joins-blend.ts";
import { findPattern, type PatternSource } from "./patterns.ts";
import type { Layer, Recipe } from "./recipe.ts";
import {
  averageSeamNormals,
  buildReliefPositions,
  buildReliefTopology,
  compressStandingHeight,
  DEFAULT_ONE_SIDED_RELIEF,
  hasFlipJoin,
  type OneSidedRelief,
  partHeightCap,
  partPlacements,
  reliefSign,
} from "./relief-geometry.ts";
import { findSurface, frameAt, proportion, type Surface } from "./surfaces.ts";

export interface Stage {
  /** Bring the view in line with the recipe. Cheap when little changed. */
  show(recipe: Recipe): void;
  trigger(layerKey: string, id: string): void;
  resetView(): void;
  resize(width: number, height: number): void;
  /** A hidden tab draws nothing. */
  setVisible(visible: boolean): void;
  /** One line per layer that has something to say (a count, a generation). */
  notes(): Record<string, string>;
  png(): string;
  dispose(): void;
}

const SEGMENTS = 160;
const SIDE = SEGMENTS + 1;
const TILE = 1024;
/** How tall full-white relief stands, in surface units, at amount 100. */
const RELIEF = 0.8;
const LOW = new THREE.Color(0x343b49);
const HIGH = new THREE.Color(0xcdd5e2);
const ACCENT = new THREE.Color(0xf5a623);
const BARE = 0x596070;

interface Live {
  layer: Layer;
  source: PatternSource;
  seen: number;
}

/** Draw a picture into a square, cropping its longer side, or edge to edge when it spans the surface. */
function cover(
  ctx: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  size: number,
  spans = false,
) {
  const s = Math.min(image.width, image.height);
  if (s < 1) return;
  if (spans) {
    ctx.drawImage(image, 0, 0, image.width, image.height, 0, 0, size, size);
    return;
  }
  ctx.drawImage(image, (image.width - s) / 2, (image.height - s) / 2, s, s, 0, 0, size, size);
}

export function createStage(canvas: HTMLCanvasElement, width: number, height: number): Stage {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0b12);
  const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 200);
  const home = new THREE.Vector3(8.4, 8.2, 11.4);
  camera.position.copy(home);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 2;
  controls.maxDistance = 45;
  controls.autoRotateSpeed = 0.9;

  scene.add(new THREE.HemisphereLight(0xa9bfe6, 0x11131c, 0.6));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
  key.position.set(-11, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -10;
  sc.right = 10;
  sc.top = 10;
  sc.bottom = -10;
  sc.near = 1;
  sc.far = 44;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fa6d8, 0.4);
  rim.position.set(8, 4, -9);
  scene.add(rim);

  // ── the surface mesh ──────────────────────────────────────────────────
  const geometry = new THREE.BufferGeometry();
  const singlePositions = new Float32Array(SIDE * SIDE * 3);
  let position = new THREE.BufferAttribute(singlePositions, 3);
  position.setUsage(THREE.DynamicDrawUsage);
  const baseTopology = buildReliefTopology(SEGMENTS, { u: "open", v: "open" }, false);
  geometry.setAttribute("position", position);
  geometry.setAttribute("uv", new THREE.BufferAttribute(baseTopology.uvs, 2));
  geometry.setIndex(baseTopology.indices);
  let geometryKey = "single";
  const basePoint = new Float32Array(SIDE * SIDE * 3);
  const baseNormal = new Float32Array(SIDE * SIDE * 3);
  const heights = new Float32Array(SIDE * SIDE);

  const layerCanvas = document.createElement("canvas");
  layerCanvas.width = layerCanvas.height = TILE;
  const picture = document.createElement("canvas");
  picture.width = picture.height = TILE;
  const texture = new THREE.CanvasTexture(picture);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const plain = new THREE.MeshStandardMaterial({
    color: BARE,
    roughness: 0.78,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const uniforms = {
    uTime: { value: 0 },
    uShaderMode: { value: 2 },
    uColorPalette: { value: 1 },
    uSpeed: { value: 1 },
    uFrequency: { value: 5.5 },
    uIntensity: { value: 1 },
    uRoughness: { value: 26 },
    uFresnelPower: { value: 2.3 },
    uCameraPos: { value: new THREE.Vector3() },
    uLightPos: { value: new THREE.Vector3(5, 7, 6) },
  };
  const shaded = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(geometry, plain);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const scratch = document.createElement("canvas");
  scratch.width = scratch.height = SIDE;

  // ── parts ─────────────────────────────────────────────────────────────
  const partMaterial = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.18 });
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const cylGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
  let boxes: THREE.InstancedMesh | null = null;
  let cyls: THREE.InstancedMesh | null = null;

  // ── state ─────────────────────────────────────────────────────────────
  let surface: Surface | null = null;
  const live = new Map<string, Live>();
  let order: string[] = [];
  let shape = "";
  let clock = 0;
  let last = 0;
  let running = true;
  let inside = false;
  let oneSidedRelief: OneSidedRelief = DEFAULT_ONE_SIDED_RELIEF;
  let speed = 1;
  let visible = true;
  let disposed = false;
  let frameHandle = 0;
  let colourDirty = true;
  let heightDirty = true;
  let partsDirty = true;

  function setSurface(next: Surface) {
    surface = next;
    for (let j = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++) {
        const f = frameAt(next, i / SEGMENTS, j / SEGMENTS);
        const o = (j * SIDE + i) * 3;
        basePoint.set(f.at, o);
        baseNormal.set(f.normal, o);
      }
    }
    controls.target.set(0, 0, next.id === "plane" ? 0.9 : 0);
    // Avoid bilinear sampling wrapping the wrong way across a flip or open join.
    texture.wrapS = next.joins.u === "wrap" ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.wrapT = next.joins.v === "wrap" ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    const shape = proportion(next);
    for (const item of live.values()) item.source.setJoins?.(next.joins, shape);
    colourDirty = heightDirty = partsDirty = true;
  }

  const layersAs = (as: Layer["as"]) =>
    order.map((k) => live.get(k)).filter((x): x is Live => !!x && x.layer.on && x.layer.as === as);

  function composite() {
    const ctx = picture.getContext("2d");
    if (!ctx || !surface) return;
    const lctx = layerCanvas.getContext("2d", { willReadFrequently: true });
    const pictures = layersAs("colour").filter((x) => x.source.canvas);
    const needsJoinBlend = surface.joins.u !== "open" || surface.joins.v !== "open";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#596070";
    ctx.fillRect(0, 0, TILE, TILE);
    for (const item of pictures) {
      if (!item.source.canvas) continue;
      ctx.globalAlpha = Math.min(1, item.layer.amount / 100);
      if (needsJoinBlend && !item.source.setJoins && lctx) {
        lctx.imageSmoothingEnabled = !item.source.crisp;
        lctx.clearRect(0, 0, TILE, TILE);
        cover(lctx, item.source.canvas, TILE, item.source.spans);
        const image = lctx.getImageData(0, 0, TILE, TILE);
        blendJoins(image, surface.joins);
        lctx.putImageData(image, 0, 0);
        ctx.imageSmoothingEnabled = !item.source.crisp;
        ctx.drawImage(layerCanvas, 0, 0);
      } else {
        ctx.imageSmoothingEnabled = !item.source.crisp;
        cover(ctx, item.source.canvas, TILE, item.source.spans);
      }
    }
    ctx.globalAlpha = 1;
    texture.needsUpdate = true;
    plain.map = pictures.length ? texture : null;
    plain.color.set(pictures.length ? 0xffffff : BARE);
    plain.needsUpdate = true;
  }

  function relief() {
    heights.fill(0);
    if (!surface) return;
    const ctx = scratch.getContext("2d", { willReadFrequently: true });
    const needsJoinBlend = surface.joins.u !== "open" || surface.joins.v !== "open";
    for (const item of layersAs("height")) {
      if (!ctx || !item.source.canvas) continue;
      ctx.imageSmoothingEnabled = !item.source.crisp;
      ctx.clearRect(0, 0, SIDE, SIDE);
      cover(ctx, item.source.canvas, SIDE, item.source.spans);
      const image = ctx.getImageData(0, 0, SIDE, SIDE);
      if (needsJoinBlend && !item.source.setJoins) blendJoins(image, surface.joins);
      const data = image.data;
      const k = (item.layer.amount / 100) * RELIEF;
      for (let i = 0; i < heights.length; i++) {
        const o = i * 4;
        heights[i] += ((data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114) / 255) * k;
      }
    }
    const { positions, doubleCover } = buildReliefPositions(
      basePoint,
      baseNormal,
      heights,
      SEGMENTS,
      surface.joins,
      inside,
      oneSidedRelief,
    );
    const nextKey = doubleCover ? `double:${surface.joins.u}:${surface.joins.v}` : "single";
    if (nextKey !== geometryKey) {
      geometryKey = nextKey;
      const topology = buildReliefTopology(SEGMENTS, surface.joins, doubleCover);
      position = new THREE.BufferAttribute(positions, 3);
      position.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("position", position);
      geometry.setAttribute("uv", new THREE.BufferAttribute(topology.uvs, 2));
      geometry.setIndex(topology.indices);
      geometry.deleteAttribute("normal");
    } else {
      (position.array as Float32Array).set(positions);
      position.needsUpdate = true;
    }
    geometry.computeVertexNormals();
    if (doubleCover || surface.joins.u === "wrap" || surface.joins.v === "wrap") {
      const normalAttr = geometry.getAttribute("normal") as THREE.BufferAttribute;
      averageSeamNormals(normalAttr.array as Float32Array, SEGMENTS, surface.joins, doubleCover);
      normalAttr.needsUpdate = true;
    }
  }

  const rawHeightAt = (u: number, v: number) => {
    const i = Math.max(0, Math.min(SEGMENTS, Math.round(u * SEGMENTS)));
    const j = Math.max(0, Math.min(SEGMENTS, Math.round(v * SEGMENTS)));
    return heights[j * SIDE + i];
  };

  function clearParts() {
    for (const m of [boxes, cyls]) {
      if (m) {
        scene.remove(m);
        m.dispose();
      }
    }
    boxes = cyls = null;
  }

  function standParts() {
    clearParts();
    if (!surface) return;
    const flat = surface.id === "plane";
    const all: Array<{
      prim: ReturnType<typeof flatten>[number];
      tall: number;
      surfW: number;
      surfD: number;
    }> = [];
    for (const item of layersAs("parts")) {
      const description = item.source.parts?.();
      if (!description) continue;
      const tall = item.layer.amount / 100;
      const surfW = description.surface.w;
      const surfD = description.surface.d;
      for (const prim of flatten(description)) {
        // The flat plating slabs only make sense on the flat surface; on a
        // curved one the surface itself is the plating.
        if (prim.level === 0 && !flat) continue;
        all.push({ prim, tall, surfW, surfD });
      }
    }
    const laps = hasFlipJoin(surface.joins) && oneSidedRelief === "both" ? 2 : 1;
    const nBox = all.filter((a) => a.prim.shape === "box").length * laps;
    const nCyl = all.length * laps - nBox;
    if (all.length === 0) return;
    boxes = new THREE.InstancedMesh(boxGeometry, partMaterial, Math.max(1, nBox));
    cyls = new THREE.InstancedMesh(cylGeometry, partMaterial, Math.max(1, nCyl));
    boxes.count = nBox;
    cyls.count = nCyl;
    const m = new THREE.Matrix4();
    const x = new THREE.Vector3();
    const y = new THREE.Vector3();
    const z = new THREE.Vector3();
    const color = new THREE.Color();
    let ib = 0;
    let ic = 0;
    for (const { prim, tall, surfW, surfD } of all) {
      const u = Math.max(0, Math.min(1, prim.x / surfW + 0.5));
      const v = Math.max(0, Math.min(1, prim.z / surfD + 0.5));
      if (prim.tone >= 2) color.copy(ACCENT);
      else color.copy(LOW).lerp(HIGH, Math.max(0, Math.min(1, prim.tone)));
      const target = prim.shape === "box" ? boxes : cyls;
      for (const pl of partPlacements(u, v, surface.joins, oneSidedRelief, inside)) {
        const f = frameAt(surface, pl.frameU, pl.frameV);
        if (pl.flip) {
          // the other side: turn the frame over, keeping its handedness
          f.normal = [-f.normal[0], -f.normal[1], -f.normal[2]];
          f.across = [-f.across[0], -f.across[1], -f.across[2]];
        }
        const su = f.stretchU / surfW;
        const sv = f.stretchV / surfD;
        const sh = Math.sqrt(su * sv) * tall;
        const cap = partHeightCap(f.stretchU, f.stretchV, surface.joins);
        const normalHalf = (prim.axis === "y" ? prim.sy : prim.sz) * sh * 0.5;
        const rawY = prim.y * sh;
        const compBot = compressStandingHeight(rawY - normalHalf, cap);
        const compTop = compressStandingHeight(rawY + normalHalf, cap);
        const compCenter = (compBot + compTop) * 0.5;
        const compSpan = compTop - compBot;
        const raw = rawHeightAt(pl.heightU, pl.heightV);
        const baseLift = pl.absSignedHeight ? Math.abs(raw * reliefSign(u, v, surface.joins)) : raw;
        const lift = baseLift + compCenter;
        const along = x.set(f.along[0], f.along[1], f.along[2]);
        const normal = y.set(f.normal[0], f.normal[1], f.normal[2]);
        const across = z.set(f.across[0], f.across[1], f.across[2]);
        // Each primitive's own axes are laid along the surface's directions here.
        if (prim.axis === "x") {
          m.makeBasis(
            across.clone().multiplyScalar(prim.sx * sv),
            along.clone().multiplyScalar(prim.sy * su),
            normal.clone().multiplyScalar(compSpan),
          );
        } else if (prim.axis === "z") {
          m.makeBasis(
            along.clone().multiplyScalar(prim.sx * su),
            across.clone().multiplyScalar(prim.sy * sv),
            normal.clone().multiplyScalar(-compSpan),
          );
        } else {
          m.makeBasis(
            along.clone().multiplyScalar(prim.sx * su),
            normal.clone().multiplyScalar(compSpan),
            across.clone().multiplyScalar(prim.sz * sv),
          );
        }
        m.setPosition(
          f.at[0] + f.normal[0] * lift,
          f.at[1] + f.normal[1] * lift,
          f.at[2] + f.normal[2] * lift,
        );
        const at = prim.shape === "box" ? ib++ : ic++;
        target.setMatrixAt(at, m);
        target.setColorAt(at, color);
      }
    }
    for (const part of [boxes, cyls]) {
      part.castShadow = true;
      part.receiveShadow = true;
      part.frustumCulled = false;
      part.instanceMatrix.needsUpdate = true;
      if (part.instanceColor) part.instanceColor.needsUpdate = true;
      scene.add(part);
    }
  }

  function frame(now: number) {
    if (disposed || !visible) return;
    frameHandle = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (running) {
      clock += dt * speed;
      for (const item of live.values()) if (item.layer.on) item.source.tick?.(clock);
    }
    for (const item of live.values()) {
      const version = item.source.version();
      if (version === item.seen) continue;
      item.seen = version;
      if (!item.layer.on) continue;
      if (item.layer.as === "colour") colourDirty = true;
      else if (item.layer.as === "height") heightDirty = true;
      else partsDirty = true;
    }
    if (colourDirty) composite();
    if (heightDirty) {
      relief();
      if (layersAs("parts").length) partsDirty = true;
    }
    if (partsDirty) standParts();
    colourDirty = heightDirty = partsDirty = false;

    const coloured = layersAs("colour");
    const top = coloured[coloured.length - 1];
    const look = top?.source.shader?.();
    if (look) {
      uniforms.uShaderMode.value = look.mode;
      uniforms.uColorPalette.value = look.palette;
      uniforms.uSpeed.value = look.speed;
      uniforms.uFrequency.value = look.frequency;
      uniforms.uIntensity.value = look.intensity;
      uniforms.uTime.value = clock;
      uniforms.uCameraPos.value.copy(camera.position);
    }
    const material = look ? shaded : plain;
    if (mesh.material !== material) mesh.material = material;
    controls.update();
    renderer.render(scene, camera);
  }

  // A click that is not a drag touches the surface where the pointer is.
  const ray = new THREE.Raycaster();
  let downAt: [number, number] | null = null;
  const onDown = (e: PointerEvent) => {
    downAt = [e.clientX, e.clientY];
  };
  const onUp = (e: PointerEvent) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - box.left) / box.width) * 2 - 1,
        -((e.clientY - box.top) / box.height) * 2 + 1,
      ),
      camera,
    );
    const hit = ray.intersectObject(mesh, false)[0];
    if (!hit?.uv) return;
    for (const k of [...order].reverse()) {
      const item = live.get(k);
      if (item?.layer.on && item.source.touch) {
        item.source.touch(hit.uv.x, hit.uv.y);
        break;
      }
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);

  frameHandle = requestAnimationFrame(frame);

  return {
    show(recipe) {
      const next = findSurface(recipe.surface);
      if (next !== surface) setSurface(next);
      const joins = next.joins;
      const keep = new Set(recipe.layers.map((l) => l.key));
      for (const [k, item] of live) {
        if (!keep.has(k)) {
          item.source.dispose();
          live.delete(k);
        }
      }
      for (const layer of recipe.layers) {
        const had = live.get(layer.key);
        if (had && had.layer.pattern === layer.pattern) {
          for (const [id, value] of Object.entries(layer.values)) {
            if (had.layer.values[id] !== value) had.source.set(id, value);
          }
          had.layer = layer;
        } else {
          had?.source.dispose();
          const source = findPattern(layer.pattern).open(layer.values, joins, proportion(next));
          live.set(layer.key, { layer, source, seen: -1 });
        }
      }
      order = recipe.layers.map((l) => l.key);
      const nextShape = JSON.stringify(
        recipe.layers.map((l) => [l.key, l.pattern, l.as, l.amount, l.on]),
      );
      if (nextShape !== shape) {
        shape = nextShape;
        colourDirty = heightDirty = partsDirty = true;
      }
      if (recipe.inside !== inside) {
        inside = recipe.inside;
        heightDirty = partsDirty = true;
      }
      if (recipe.oneSidedRelief !== oneSidedRelief) {
        oneSidedRelief = recipe.oneSidedRelief;
        heightDirty = partsDirty = true;
      }
      controls.autoRotate = recipe.turning;
      running = recipe.running;
      speed = recipe.speed;
      for (const item of live.values())
        item.source.setRunning?.(running && visible && item.layer.on);
    },
    trigger(layerKey, id) {
      live.get(layerKey)?.source.trigger?.(id);
    },
    resetView() {
      camera.position.copy(home);
      controls.update();
    },
    resize(w, h) {
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = 38 * Math.max(1, Math.min(1.9, 1.25 / camera.aspect));
      camera.updateProjectionMatrix();
    },
    setVisible(next) {
      if (next === visible) return;
      visible = next;
      for (const item of live.values())
        item.source.setRunning?.(running && visible && item.layer.on);
      cancelAnimationFrame(frameHandle);
      if (visible) {
        last = 0;
        frameHandle = requestAnimationFrame(frame);
      }
    },
    notes() {
      const out: Record<string, string> = {};
      for (const [k, item] of live) {
        const text = item.source.note?.();
        if (text) out[k] = text;
      }
      return out;
    },
    png() {
      renderer.render(scene, camera);
      return canvas.toDataURL("image/png");
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameHandle);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      for (const item of live.values()) item.source.dispose();
      live.clear();
      clearParts();
      controls.dispose();
      geometry.dispose();
      texture.dispose();
      plain.dispose();
      shaded.dispose();
      partMaterial.dispose();
      boxGeometry.dispose();
      cylGeometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
