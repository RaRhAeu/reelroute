import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { DEG, EARTH_CIRCUMFERENCE_M, EARTH_RADIUS_M, mercatorX, mercatorY, nearLng } from './geo';

export const VEHICLE_LAYER_ID = 'rr-vehicle';

export interface VehicleFrame {
  visible: boolean;
  key: string;
  lng: number;
  lat: number;
  heading: number;
  bank: number;
  climb: number;
  altitude: number;
  pop: number;
  lengthPx: number;
  time: number;
  airborne: boolean;
}

type Matrix = ArrayLike<number>;

function multiply(out: Float64Array, a: Matrix, b: Matrix): Float64Array {
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

function determinant3(m: number[]): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function createShadowTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const fill = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  fill.addColorStop(0, 'rgba(0,0,0,1)');
  fill.addColorStop(0.45, 'rgba(0,0,0,0.55)');
  fill.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = fill;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class VehicleLayer implements CustomLayerInterface {
  readonly id = VEHICLE_LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private map: MapLibreMap | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly holder = new THREE.Group();
  private readonly keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadow: THREE.Mesh;
  private readonly models = new Map<string, THREE.Object3D>();
  private environment: THREE.Texture | null = null;
  private frame: VehicleFrame | null = null;
  private readonly globeModel = new Float64Array(16);
  private readonly mercatorModel = new Float64Array(16);
  private readonly local = new Float64Array(16);
  private readonly localAlt = new Float64Array(16);
  private readonly projection = new Float64Array(16);

  constructor() {
    this.holder.rotation.order = 'YXZ';
    this.scene.add(this.holder);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.35));
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.4,
      depthTest: false,
      depthWrite: false,
    });
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    this.shadow = new THREE.Mesh(geometry, this.shadowMaterial);
    this.shadow.renderOrder = -1;
    this.shadow.frustumCulled = false;
    this.scene.add(this.shadow);
    this.camera.matrixAutoUpdate = false;
  }

  setModels(models: Map<string, THREE.Object3D>): void {
    for (const [key, object] of this.models) {
      if (models.get(key) !== object) this.holder.remove(object);
    }
    this.models.clear();
    for (const [key, object] of models) {
      this.models.set(key, object);
      if (object.parent !== this.holder) this.holder.add(object);
      object.visible = false;
      object.traverse((child) => {
        child.frustumCulled = false;
      });
    }
  }

  setFrame(frame: VehicleFrame | null): void {
    this.frame = frame;
  }

  onAdd(map: MapLibreMap): void {
    this.map = map;
  }

  onRemove(): void {
    this.map = null;
  }

  dispose(): void {
    this.environment?.dispose();
    this.shadowMaterial.map?.dispose();
    this.shadowMaterial.dispose();
    this.shadow.geometry.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }

  prerender(gl: WebGL2RenderingContext): void {
    if (this.renderer || !this.map) return;
    const renderer = new THREE.WebGLRenderer({ canvas: this.map.getCanvas(), context: gl, antialias: true });
    renderer.autoClear = false;
    renderer.setPixelRatio(1);
    const generator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.environment = generator.fromScene(room, 0.04).texture;
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.3;
    generator.dispose();
    room.dispose();
    this.shadowMaterial.map = createShadowTexture();
    this.shadowMaterial.needsUpdate = true;
    renderer.setRenderTarget(null);
    renderer.resetState();
    this.renderer = renderer;
  }

  private buildProjection(args: CustomRenderMethodInput, lng: number, lat: number, altitude: number, out: Float64Array): Float64Array {
    const map = this.map as MapLibreMap;
    const data = args.defaultProjectionData;
    const transition = data.projectionTransition;
    const sinLng = Math.sin(lng * DEG);
    const cosLng = Math.cos(lng * DEG);
    const sinLat = Math.sin(lat * DEG);
    const cosLat = Math.cos(lat * DEG);
    const mercatorScale = 1 / (EARTH_CIRCUMFERENCE_M * cosLat);
    const m = this.mercatorModel;
    m.fill(0);
    m[0] = mercatorScale;
    m[6] = mercatorScale;
    m[9] = mercatorScale;
    m[12] = mercatorX(nearLng(lng, map.getCenter().lng));
    m[13] = mercatorY(lat);
    m[14] = altitude * mercatorScale;
    m[15] = 1;
    if (transition <= 0) return multiply(out, data.mainMatrix, m);
    const k = 1 / EARTH_RADIUS_M;
    const up = [sinLng * cosLat, sinLat, cosLng * cosLat];
    const east = [cosLng, 0, -sinLng];
    const south = [sinLat * sinLng, -cosLat, sinLat * cosLng];
    const radius = 1 + altitude * k;
    const g = this.globeModel;
    g[0] = east[0] * k;
    g[1] = east[1] * k;
    g[2] = east[2] * k;
    g[3] = 0;
    g[4] = up[0] * k;
    g[5] = up[1] * k;
    g[6] = up[2] * k;
    g[7] = 0;
    g[8] = south[0] * k;
    g[9] = south[1] * k;
    g[10] = south[2] * k;
    g[11] = 0;
    g[12] = up[0] * radius;
    g[13] = up[1] * radius;
    g[14] = up[2] * radius;
    g[15] = 1;
    multiply(out, data.mainMatrix, g);
    if (transition >= 1) return out;
    const flat = multiply(this.localAlt, data.fallbackMatrix, m);
    for (let i = 0; i < 16; i++) out[i] = flat[i] + (out[i] - flat[i]) * transition;
    return out;
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const frame = this.frame;
    const renderer = this.renderer;
    const map = this.map;
    if (!frame || !renderer || !map || !frame.visible || frame.pop <= 0.001) return;
    const model = this.models.get(frame.key);
    if (!model) return;
    const local = this.buildProjection(args, frame.lng, frame.lat, 0, this.local);
    const canvas = map.getCanvas();
    const halfWidth = canvas.clientWidth / 2;
    const halfHeight = canvas.clientHeight / 2;
    const w0 = local[15];
    if (!(w0 > 0)) return;
    const x0 = local[12] / w0;
    const y0 = local[13] / w0;
    let sum = 0;
    for (let axis = 0; axis < 3; axis++) {
      const w = local[axis * 4 + 3] + local[15];
      const dx = ((local[axis * 4] + local[12]) / w - x0) * halfWidth;
      const dy = ((local[axis * 4 + 1] + local[13]) / w - y0) * halfHeight;
      sum += dx * dx + dy * dy;
    }
    const pixelsPerMeter = Math.sqrt(sum / 2);
    if (!(pixelsPerMeter > 0) || !Number.isFinite(pixelsPerMeter)) return;
    const fullLength = frame.lengthPx / pixelsPerMeter;
    const length = fullLength * frame.pop;
    const altitude = frame.altitude * fullLength;
    const gain = Math.hypot(local[3], local[7], local[11]);
    const reach = gain * (fullLength * 3 + altitude);
    const nearW = Math.max(w0 - reach, w0 * 0.02);
    const farW = w0 + reach;
    const depthOffset = (2 * nearW * farW) / (nearW - farW);
    const depthScale = 1 - depthOffset / farW;
    local[2] = depthScale * local[3];
    local[6] = depthScale * local[7];
    local[10] = depthScale * local[11];
    local[14] = depthScale * local[15] + depthOffset;

    const a = [local[0], local[4], local[8], local[1], local[5], local[9], local[3], local[7], local[11]];
    const det = determinant3(a);
    const b = [-local[12], -local[13], -local[15]];
    let eye: [number, number, number] = [0, fullLength * 20, fullLength * 20];
    if (Math.abs(det) > 0) {
      eye = [
        determinant3([b[0], a[1], a[2], b[1], a[4], a[5], b[2], a[7], a[8]]) / det,
        determinant3([a[0], b[0], a[2], a[3], b[1], a[5], a[6], b[2], a[8]]) / det,
        determinant3([a[0], a[1], b[0], a[3], a[4], b[1], a[6], a[7], b[2]]) / det,
      ];
    }
    const camera = this.camera;
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.up.set(0, 1, 0);
    if (Math.hypot(eye[0], eye[2]) < Math.abs(eye[1]) * 1e-4) camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    camera.updateMatrix();
    camera.matrixWorld.copy(camera.matrix);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    multiply(this.projection, local, camera.matrixWorld.elements);
    camera.projectionMatrix.fromArray(this.projection);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    for (const [key, object] of this.models) object.visible = key === frame.key;
    const animate = model.userData.animate as ((time: number) => void) | undefined;
    if (typeof animate === 'function') animate(frame.time);
    const holder = this.holder;
    holder.position.set(0, altitude, 0);
    holder.scale.setScalar(length);
    holder.rotation.set(-frame.climb * DEG, Math.PI - frame.heading * DEG, frame.bank * DEG);

    const bearing = map.getBearing() * DEG;
    const upX = Math.sin(bearing);
    const upZ = -Math.cos(bearing);
    const rightX = Math.cos(bearing);
    const rightZ = Math.sin(bearing);
    const unit = Math.max(fullLength, 1e-6);
    this.keyLight.position.set((-rightX * 0.5 - upX * 0.67) * unit, unit, (-rightZ * 0.5 - upZ * 0.67) * unit);
    this.keyLight.target.position.set(0, 0, 0);

    const drop = altitude * 0.75;
    const shadowLength = length * (frame.airborne ? 1.05 : 1.25);
    const shadowWidth = length * (frame.airborne ? 1.0 : 0.7);
    this.shadow.position.set((rightX * 0.5 + upX * 0.67) * drop, 0, (rightZ * 0.5 + upZ * 0.67) * drop);
    this.shadow.rotation.set(0, Math.PI - frame.heading * DEG, 0);
    this.shadow.scale.set(shadowWidth, 1, shadowLength);
    this.shadowMaterial.opacity = (frame.airborne ? 0.36 - 0.14 * Math.min(1, frame.altitude / 0.4) : 0.42) * frame.pop;

    renderer.resetState();
    renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.depthRange(0, 0.02);
    renderer.render(this.scene, camera);
    gl.depthRange(0, 1);
    renderer.resetState();
  }
}
