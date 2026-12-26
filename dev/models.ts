import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createVehicle, loadCustomModel, normalizeModel } from '../src/models';
import { TRANSPORT_MODES, type TransportMode } from '../src/types';

type ViewId = 'iso' | 'rear' | 'side' | 'front' | 'top' | 'map';

interface ModelStats {
  min: number[];
  max: number[];
  size: number[];
  center: number[];
  triangles: number;
  meshes: number;
  materials: string[];
  names: string[];
  animated: boolean;
}

interface ModelBench {
  ready: boolean;
  modes: TransportMode[];
  stats(mode: TransportMode, color?: string): ModelStats;
  statsAt(mode: TransportMode, time: number): ModelStats;
  displayed(): ModelStats | null;
  animationCheck(mode: TransportMode): { deterministic: boolean; moves: boolean; restores: boolean };
  exportGlb(mode: TransportMode): Promise<string>;
  roundTrip(mode: TransportMode, yawDegrees: number): Promise<{ source: ModelStats; loaded: ModelStats }>;
  rejects(text: string): Promise<string>;
  paintColor(color: string): string[];
  normalizeBox(yawDegrees: number): ModelStats;
  setTime(time: number): void;
  render(): void;
}

declare global {
  interface Window {
    __models: ModelBench;
  }
}

const VIEWS: ViewId[] = ['iso', 'rear', 'side', 'front', 'top', 'map'];
const params = new URLSearchParams(window.location.search);
const requested = params.get('model') ?? 'all';
const selected: TransportMode[] = TRANSPORT_MODES.includes(requested as TransportMode)
  ? [requested as TransportMode]
  : TRANSPORT_MODES;
const view: ViewId = VIEWS.includes(params.get('view') as ViewId) ? (params.get('view') as ViewId) : 'iso';
const pixels = Number(params.get('size') ?? 100);
const pitch = Number(params.get('pitch') ?? 50);
const carColor = params.get('color');
const fixedTime = params.has('t') ? Number(params.get('t')) : null;
if (params.get('ui') === '0') document.body.classList.add('bare');

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const status = document.querySelector<HTMLDivElement>('#status')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(window.devicePixelRatio);
const scene = new THREE.Scene();
scene.background = new THREE.Color(params.get('bg') ?? '#6d7885');
scene.add(new THREE.AmbientLight('#ffffff', 1.35));
const sun = new THREE.DirectionalLight('#ffffff', 2.6);
sun.position.set(-3, 6, 4);
scene.add(sun);

const stage = new THREE.Group();
scene.add(stage);
let camera: THREE.Camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
let displayed: THREE.Object3D[] = [];
let custom: THREE.Object3D | null = null;

function build(mode: TransportMode, color: string | null = carColor): THREE.Object3D {
  return createVehicle(mode, mode === 'car' && color ? { color } : {});
}

function measure(object: THREE.Object3D): ModelStats {
  object.updateMatrixWorld(true);
  const parent = object.parent;
  const inverse = parent ? parent.matrixWorld.clone().invert() : new THREE.Matrix4();
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  let triangles = 0;
  let meshes = 0;
  const materials = new Set<string>();
  const names = new Set<string>();
  object.traverse((child) => {
    if (child.name) names.add(child.name);
    if (!(child instanceof THREE.Mesh)) return;
    meshes += 1;
    const geometry: THREE.BufferGeometry = child.geometry;
    const position = geometry.getAttribute('position');
    triangles += (geometry.getIndex()?.count ?? position.count) / 3;
    const list: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of list) materials.add(material.name || material.type);
    for (let i = 0; i < position.count; i += 1) {
      point.fromBufferAttribute(position, i).applyMatrix4(child.matrixWorld).applyMatrix4(inverse);
      box.expandByPoint(point);
    }
  });
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  return {
    min: box.min.toArray(),
    max: box.max.toArray(),
    size: size.toArray(),
    center: center.toArray(),
    triangles,
    meshes,
    materials: [...materials].sort(),
    names: [...names].sort(),
    animated: typeof object.userData.animate === 'function',
  };
}

function pose(object: THREE.Object3D, time: number): void {
  const animate: unknown = object.userData.animate;
  if (typeof animate === 'function') animate(time);
}

function snapshot(object: THREE.Object3D): number[] {
  object.updateMatrixWorld(true);
  const values: number[] = [];
  object.traverse((child) => values.push(...child.matrixWorld.elements));
  return values;
}

function difference(a: number[], b: number[]): number {
  let largest = 0;
  for (let i = 0; i < a.length; i += 1) largest = Math.max(largest, Math.abs(a[i] - b[i]));
  return largest;
}

function groundTexture(): THREE.CanvasTexture {
  const size = 512;
  const sheet = document.createElement('canvas');
  sheet.width = size;
  sheet.height = size;
  const context = sheet.getContext('2d')!;
  context.fillStyle = '#3f5a3a';
  context.fillRect(0, 0, size, size);
  let seed = 7;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const tones = ['#34502f', '#4d6a3f', '#5c6b42', '#6f6a4c', '#2d4a34', '#55713f', '#7a7458'];
  for (let i = 0; i < 420; i += 1) {
    context.fillStyle = tones[Math.floor(random() * tones.length)];
    context.globalAlpha = 0.35 + random() * 0.4;
    context.beginPath();
    context.ellipse(random() * size, random() * size, 8 + random() * 46, 6 + random() * 30, random() * Math.PI, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function addGround(columns: number, spacing: number, depth: number): void {
  const width = (columns * spacing) / 3;
  const surfaces: [THREE.Material, number][] = [
    [new THREE.MeshBasicMaterial({ color: '#1d4f73' }), -1],
    [new THREE.MeshBasicMaterial({ map: groundTexture() }), 0],
    [new THREE.MeshBasicMaterial({ color: '#e8e8e3' }), 1],
  ];
  for (const [material, slot] of surfaces) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(slot * width, -0.002, 0);
    stage.add(plane);
  }
}

function fitOrthographic(direction: THREE.Vector3, up: THREE.Vector3, box: THREE.Box3, aspect: number): THREE.OrthographicCamera {
  const center = box.getCenter(new THREE.Vector3());
  const forward = direction.clone().normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  const top = new THREE.Vector3().crossVectors(forward, right).normalize();
  let halfWidth = 0;
  let halfHeight = 0;
  const corner = new THREE.Vector3();
  for (let i = 0; i < 8; i += 1) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    halfWidth = Math.max(halfWidth, Math.abs(corner.dot(right)));
    halfHeight = Math.max(halfHeight, Math.abs(corner.dot(top)));
  }
  const margin = 1.12;
  const half = Math.max(halfHeight, halfWidth / aspect) * margin;
  const result = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.1, 200);
  result.position.copy(center).addScaledVector(forward, 50);
  result.up.copy(top);
  result.lookAt(center);
  return result;
}

function layout(): void {
  stage.clear();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const aspect = width / height;
  renderer.setSize(width, height, false);
  const sources: { make: () => THREE.Object3D; weight: number }[] = custom
    ? [{ make: () => custom!.clone(), weight: 1 }]
    : selected.map((mode) => ({ make: () => build(mode), weight: mode === 'walk' ? 2.1 : 1 }));
  displayed = [];

  if (view === 'map') {
    const columns = 6;
    const rows = sources.length > 1 ? sources : [sources[0], sources[0], sources[0]];
    const total = rows.reduce((sum, row) => sum + row.weight, 0);
    const spacing = width / pixels / (columns + 0.4);
    const tilt = THREE.MathUtils.degToRad(pitch);
    const rowSpacing = Math.min(2.6, height / pixels / (total + 0.4) / Math.cos(tilt));
    addGround(columns + 1, spacing, total * rowSpacing + 8);
    let cursor = (-total * rowSpacing) / 2;
    rows.forEach((row, rowIndex) => {
      cursor += row.weight * rowSpacing;
      for (let column = 0; column < columns; column += 1) {
        const vehicle = row.make();
        vehicle.position.set((column - (columns - 1) / 2) * spacing, 0, cursor - rowSpacing * 0.45);
        vehicle.rotation.y = THREE.MathUtils.degToRad(35 + column * 75 + rowIndex * 50);
        stage.add(vehicle);
        displayed.push(vehicle);
      }
    });
    const halfHeight = height / pixels / 2;
    const ortho = new THREE.OrthographicCamera(-halfHeight * aspect, halfHeight * aspect, halfHeight, -halfHeight, 0.1, 400);
    ortho.position.set(0, 100 * Math.cos(tilt), 100 * Math.sin(tilt));
    ortho.lookAt(0, 0.25, 0);
    camera = ortho;
    return;
  }

  const along = view === 'side' ? 'z' : 'x';
  sources.forEach((source, index) => {
    const vehicle = source.make();
    vehicle.position[along] = (index - (sources.length - 1) / 2) * 1.35;
    stage.add(vehicle);
    displayed.push(vehicle);
  });
  stage.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(stage, true);
  if (view === 'side') camera = fitOrthographic(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), box, aspect);
  else if (view === 'front') camera = fitOrthographic(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), box, aspect);
  else if (view === 'top') camera = fitOrthographic(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, sources.length > 1 ? 1 : -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), sources.length > 1 ? 0 : Math.PI / 2), box, aspect);
  else if (view === 'rear') camera = fitOrthographic(new THREE.Vector3(-0.75, 0.62, -1), new THREE.Vector3(0, 1, 0), box, aspect);
  else camera = fitOrthographic(new THREE.Vector3(0.8, 0.6, 1), new THREE.Vector3(0, 1, 0), box, aspect);
}

function render(): void {
  renderer.render(scene, camera);
}

function setTime(time: number): void {
  for (const vehicle of displayed) pose(vehicle, time);
}

function describe(stats: ModelStats): string {
  const [x, y, z] = stats.size.map((value) => value.toFixed(3));
  return `${stats.triangles} triangles, ${stats.meshes} meshes, size ${x} x ${y} x ${z}`;
}

function links(): void {
  const add = (container: Element, label: string, key: string, value: string, active: boolean): void => {
    const link = document.createElement('a');
    const next = new URLSearchParams(params);
    next.set(key, value);
    link.href = `?${next.toString()}`;
    link.textContent = label;
    if (active) link.classList.add('active');
    container.append(link);
  };
  const models = document.querySelector('#models')!;
  add(models, 'all', 'model', 'all', selected.length > 1);
  for (const mode of TRANSPORT_MODES) add(models, mode, 'model', mode, selected.length === 1 && selected[0] === mode);
  const views = document.querySelector('#views')!;
  for (const id of VIEWS) add(views, id, 'view', id, id === view);
}

async function loadFile(file: File): Promise<void> {
  const yaw = Number(document.querySelector<HTMLInputElement>('#yaw')!.value) || 0;
  status.classList.remove('error');
  status.textContent = `Loading ${file.name}`;
  status.dataset.state = 'loading';
  try {
    custom = await loadCustomModel(file, yaw);
    layout();
    render();
    status.textContent = `Loaded ${file.name}: ${describe(measure(custom))}`;
    status.dataset.state = 'loaded';
  } catch (error) {
    status.classList.add('error');
    status.textContent = error instanceof Error ? error.message : String(error);
    status.dataset.state = 'error';
  }
}

function exportBinary(object: THREE.Object3D): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    new GLTFExporter().parse(
      object,
      (result) => {
        if (result instanceof ArrayBuffer) resolve(result);
        else reject(new Error('expected a binary export'));
      },
      (error) => reject(error),
      { binary: true },
    );
  });
}

function encode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

document.querySelector<HTMLInputElement>('#file')!.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void loadFile(file);
});

window.addEventListener('resize', () => {
  layout();
  if (fixedTime !== null) setTime(fixedTime);
  render();
});

links();
layout();
if (fixedTime !== null) {
  setTime(fixedTime);
  render();
} else {
  const started = performance.now();
  const loop = (): void => {
    setTime((performance.now() - started) / 1000);
    render();
    requestAnimationFrame(loop);
  };
  loop();
}
if (!custom && selected.length === 1) status.textContent = `${selected[0]}: ${describe(measure(build(selected[0])))}`;

window.__models = {
  ready: true,
  modes: TRANSPORT_MODES,
  stats: (mode, color) => measure(build(mode, color)),
  statsAt: (mode, time) => {
    const vehicle = build(mode);
    pose(vehicle, time);
    return measure(vehicle);
  },
  displayed: () => (custom ? measure(custom) : null),
  animationCheck: (mode) => {
    const vehicle = build(mode);
    const rest = snapshot(vehicle);
    pose(vehicle, 1.234);
    const first = snapshot(vehicle);
    pose(vehicle, 7.5);
    pose(vehicle, 0.31);
    pose(vehicle, 1.234);
    const second = snapshot(vehicle);
    pose(vehicle, 0);
    const back = snapshot(vehicle);
    return {
      deterministic: difference(first, second) < 1e-12,
      moves: difference(rest, first) > 1e-4,
      restores: difference(rest, back) < 1e-12,
    };
  },
  exportGlb: async (mode) => encode(await exportBinary(build(mode))),
  roundTrip: async (mode, yawDegrees) => {
    const source = build(mode);
    const buffer = await exportBinary(source);
    const loaded = await loadCustomModel(new Blob([buffer], { type: 'model/gltf-binary' }), yawDegrees);
    return { source: measure(source), loaded: measure(loaded) };
  },
  rejects: async (text) => {
    try {
      await loadCustomModel(new Blob([text]));
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : `non-error rejection: ${String(error)}`;
    }
  },
  paintColor: (color) => {
    const colors = new Set<string>();
    build('car', color).traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial && child.material.name === 'paint') {
        colors.add(`#${child.material.color.getHexString()}`);
      }
    });
    return [...colors];
  },
  normalizeBox: (yawDegrees) => {
    const raw = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 8), new THREE.MeshStandardMaterial());
    raw.position.set(5, -4, 9);
    return measure(normalizeModel(raw, yawDegrees));
  },
  setTime,
  render,
};
