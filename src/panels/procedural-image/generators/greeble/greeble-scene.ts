// Greeble scene — one three.js renderer for a greeble description.
// It draws whatever `flatten()` returns and knows nothing about how the
// description was made. Boxes and cylinders are instanced, so a few thousand
// primitives cost two draw calls.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { flatten, type GreebleDescription } from "./core.ts";

export interface GreebleSceneHandle {
  setDescription(desc: GreebleDescription): void;
  resetCamera(): void;
  resize(width: number, height: number): void;
  /** Copy another view's camera, so two scenes can be turned together. */
  matchCamera(position: THREE.Vector3, target: THREE.Vector3): void;
  onCameraChange(listener: (position: THREE.Vector3, target: THREE.Vector3) => void): void;
  /** Stop or restart the frame loop (a hidden tab draws nothing). */
  setRunning(running: boolean): void;
  /** Draw one frame and return it as a PNG data URL. */
  png(): string;
  dispose(): void;
}

const LOW = new THREE.Color(0x343b49);
const HIGH = new THREE.Color(0xcdd5e2);
const ACCENT = new THREE.Color(0xf5a623);

export function initGreebleScene(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): GreebleSceneHandle {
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
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.set(0, 0, 0.9);

  scene.add(new THREE.HemisphereLight(0xa9bfe6, 0x11131c, 0.55));
  // A low key light: greebles are read by the shadows they throw.
  const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
  key.position.set(-11, 7.5, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -10;
  sc.right = 10;
  sc.top = 10;
  sc.bottom = -10;
  sc.near = 1;
  sc.far = 40;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fa6d8, 0.35);
  rim.position.set(8, 4, -9);
  scene.add(rim);

  const material = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.18 });
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const cylGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);

  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x1b1f2a, roughness: 0.9, metalness: 0.1 }),
  );
  slab.receiveShadow = true;
  scene.add(slab);

  let boxes: THREE.InstancedMesh | null = null;
  let cyls: THREE.InstancedMesh | null = null;
  let dirty = true;
  let disposed = false;
  let running = true;
  let quiet = false;
  const listeners: Array<(position: THREE.Vector3, target: THREE.Vector3) => void> = [];

  controls.addEventListener("change", () => {
    dirty = true;
    if (!quiet) for (const l of listeners) l(camera.position, controls.target);
  });

  const turnX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const turnZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const noTurn = new THREE.Quaternion();

  function clear() {
    for (const mesh of [boxes, cyls]) {
      if (mesh) {
        scene.remove(mesh);
        mesh.dispose();
      }
    }
    boxes = cyls = null;
  }

  function setDescription(desc: GreebleDescription) {
    clear();
    const prims = flatten(desc);
    const nBox = prims.filter((p) => p.shape === "box").length;
    const nCyl = prims.length - nBox;
    boxes = new THREE.InstancedMesh(boxGeometry, material, Math.max(1, nBox));
    cyls = new THREE.InstancedMesh(cylGeometry, material, Math.max(1, nCyl));
    boxes.count = nBox;
    cyls.count = nCyl;

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    let ib = 0,
      ic = 0;
    for (const p of prims) {
      pos.set(p.x, p.y, p.z);
      scale.set(p.sx, p.sy, p.sz);
      const q = p.axis === "x" ? turnX : p.axis === "z" ? turnZ : noTurn;
      m.compose(pos, q, scale);
      if (p.tone >= 2) color.copy(ACCENT);
      else color.copy(LOW).lerp(HIGH, Math.max(0, Math.min(1, p.tone)));
      const mesh = p.shape === "box" ? boxes : cyls;
      const i = p.shape === "box" ? ib++ : ic++;
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color);
    }
    for (const mesh of [boxes, cyls]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    slab.scale.set(desc.surface.w + 0.5, 0.5, desc.surface.d + 0.5);
    slab.position.set(0, -0.25, 0);
    dirty = true;
  }

  function frame() {
    if (disposed || !running) return;
    controls.update();
    if (dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setDescription,
    resetCamera() {
      camera.position.copy(home);
      controls.target.set(0, 0, 0.9);
      controls.update();
      dirty = true;
    },
    resize(w: number, h: number) {
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // A narrow panel widens the lens so the whole surface stays in frame.
      camera.fov = 38 * Math.max(1, Math.min(1.9, 1.25 / camera.aspect));
      camera.updateProjectionMatrix();
      dirty = true;
    },
    matchCamera(position, target) {
      quiet = true;
      camera.position.copy(position);
      controls.target.copy(target);
      controls.update();
      quiet = false;
      dirty = true;
    },
    onCameraChange(listener) {
      listeners.push(listener);
    },
    setRunning(next) {
      if (next === running) return;
      running = next;
      if (running) {
        dirty = true;
        requestAnimationFrame(frame);
      }
    },
    png() {
      renderer.render(scene, camera);
      return canvas.toDataURL("image/png");
    },
    dispose() {
      disposed = true;
      clear();
      controls.dispose();
      boxGeometry.dispose();
      cylGeometry.dispose();
      material.dispose();
      slab.geometry.dispose();
      (slab.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
