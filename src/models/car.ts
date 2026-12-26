import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleOptions } from '../types';
import { addLoft, halfSegment, lathe, loft, mirrorRing, part, type Point2, type Ring } from './geometry';
import { glass, glow, paint, solid } from './materials';

const FRONT = 1.7;
const REAR = -1.7;
const AXLES = [1.12, -1.12];
const WHEEL_RADIUS = 0.375;
const WHEEL_WIDTH = 0.26;
const HALF_WIDTH = 0.78;
const FLOOR = 0.3;
const BELT = 1.04;
const ROOF = 1.72;
const ARCH_TOP = 0.83;
const ARCH_FLAT = 0.27;
const ARCH_REACH = 0.47;
const ARCH_FOOT = 0.52;
const SHOULDER = 0.075;
const RAIL = 0.085;
const LEAN = 0.085;
const INSET = 0.055;
const CREASE = 0.3;

const CABIN: Point2[] = [
  [0.92, BELT + 0.012],
  [0.65, ROOF - 0.05],
  [0.55, ROOF],
  [0.3, ROOF],
  [-0.3, ROOF],
  [-0.38, ROOF],
  [-1.36, ROOF],
  [-1.55, ROOF],
  [-1.64, ROOF - 0.045],
  [REAR, BELT + 0.012],
];

function linear(keys: Point2[]): (t: number) => number {
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i += 1) {
      if (t <= keys[i][0]) {
        const [start, from] = keys[i - 1];
        const [end, to] = keys[i];
        return from + ((to - from) * (t - start)) / (end - start);
      }
    }
    return keys[keys.length - 1][1];
  };
}

const deck = linear([
  [0.94, BELT],
  [FRONT - 0.13, BELT - 0.04],
  [FRONT - 0.05, BELT - 0.06],
  [FRONT, BELT - 0.115],
]);

const belly = linear([
  [REAR, 0.42],
  [REAR + 0.13, FLOOR],
  [FRONT - 0.13, FLOOR],
  [FRONT, 0.42],
]);

const flank = linear([
  [REAR, 0.7],
  [REAR + 0.06, 0.755],
  [REAR + 0.14, HALF_WIDTH],
  [FRONT - 0.14, HALF_WIDTH],
  [FRONT - 0.06, 0.755],
  [FRONT, 0.7],
]);

const cladding = linear([
  [AXLES[1], 0.6],
  [AXLES[1] + ARCH_REACH, 0.47],
  [AXLES[0] - ARCH_REACH, 0.47],
  [AXLES[0], 0.6],
]);

function archHeight(z: number): number {
  for (const axle of AXLES) {
    const offset = Math.abs(z - axle);
    if (offset <= ARCH_FLAT) return ARCH_TOP;
    if (offset <= ARCH_REACH + 1e-6) {
      return ARCH_TOP - ((ARCH_TOP - ARCH_FOOT) * (offset - ARCH_FLAT)) / (ARCH_REACH - ARCH_FLAT);
    }
  }
  return 0;
}

function bodyStations(): number[] {
  const stations = [REAR, REAR + 0.06, REAR + 0.13, 0.94, FRONT - 0.13, FRONT - 0.05, FRONT];
  for (const axle of AXLES) {
    for (const side of [1, -1]) {
      stations.push(axle + side * (ARCH_REACH + 0.004), axle + side * ARCH_REACH, axle + side * ARCH_FLAT);
    }
  }
  return stations.sort((a, b) => a - b);
}

function bodyRing(z: number): Ring {
  const width = flank(z);
  const top = deck(z);
  const low = belly(z);
  const clad = cladding(z);
  const cut = Math.max(low, archHeight(z));
  const outline: Point2[] = [
    [0, low],
    [width - 0.05, low],
    [width + 0.014, low + 0.05],
    [width + 0.014, clad],
    [width, clad + 0.014],
    [width, top - SHOULDER],
    [width - 0.022, top - 0.03],
    [width - SHOULDER, top],
    [0, top + 0.012],
  ];
  const half = outline.map(([x, y]): Point2 => (y >= cut ? [x, y] : [x > 0 && cut > clad ? width : x, cut]));
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, z));
}

function cabinRing(z: number, top: number): Ring {
  const base = flank(z) - INSET;
  const edge = Math.max(top - RAIL, BELT + 0.004);
  const upper = base - (LEAN * (edge - BELT)) / (ROOF - RAIL - BELT);
  const half: Point2[] = [
    [0, BELT - 0.12],
    [base, BELT - 0.12],
    [base, BELT],
    [upper, edge],
    [upper - 0.02, edge + (top - edge) * 0.6],
    [upper - 0.075, top],
    [(upper - 0.075) * 0.5, top + 0.01],
    [0, top + 0.014],
  ];
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, z));
}

function cabinBucket(station: number, segment: number): number {
  const half = halfSegment(segment, 8);
  if (half >= 5) return station === 0 || station === 8 ? 1 : 0;
  if (half === 2) return station <= 3 || station === 5 ? 1 : 0;
  return 0;
}

function block(width: number, height: number, depth: number, bevel = 0.015, corner = bevel): THREE.BufferGeometry {
  const inset = Math.min(bevel, width / 4, height / 4, depth / 4);
  const chamfer = Math.min(corner, width / 2 - inset, height / 2 - inset);
  const outline = (z: number, shrink: number): Ring => {
    const x = width / 2 - shrink;
    const y = height / 2 - shrink;
    return mirrorRing(
      [
        [0, -y],
        [x - chamfer, -y],
        [x, -y + chamfer],
        [x, y - chamfer],
        [x - chamfer, y],
        [0, y],
      ],
      (px, py) => new THREE.Vector3(px, py, z),
    );
  };
  const half = depth / 2;
  const rings = [outline(-half, inset), outline(-half + inset, 0), outline(half - inset, 0), outline(half, inset)];
  return loft(rings, { crease: CREASE }).get(0)!;
}

function mount(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = part(parent, name, new THREE.Mesh(geometry, material));
  mesh.position.set(x, y, z);
  return mesh;
}

function shade(geometry: THREE.BufferGeometry): void {
  const normal = geometry.getAttribute('normal');
  const tones = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i += 1) {
    const lift = normal.getY(i);
    const tone = lift >= 0 ? 0.64 + 0.36 * Math.min(lift / 0.85, 1) : 0.64 + 0.14 * lift;
    tones.fill(tone, i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(tones, 3));
}

function flare(axle: number, side: 1 | -1): THREE.BufferGeometry {
  const rearFoot = axle > 0 ? FLOOR + 0.01 : 0.4;
  const frontFoot = axle > 0 ? 0.4 : FLOOR + 0.01;
  const path: Point2[] = [
    [-ARCH_REACH, rearFoot],
    [-ARCH_REACH, ARCH_FOOT],
    [-ARCH_FLAT, ARCH_TOP],
    [ARCH_FLAT, ARCH_TOP],
    [ARCH_REACH, ARCH_FOOT],
    [ARCH_REACH, frontFoot],
  ];
  const normals: THREE.Vector2[] = [];
  for (let i = 0; i < path.length - 1; i += 1) {
    normals.push(new THREE.Vector2(-(path[i + 1][1] - path[i][1]), path[i + 1][0] - path[i][0]).normalize());
  }
  const inner = side * (HALF_WIDTH - 0.03);
  const outer = side * (HALF_WIDTH + 0.04);
  const band = 0.075;
  const rings = path.map(([z, y], i): Ring => {
    const before = normals[Math.max(i - 1, 0)];
    const after = normals[Math.min(i, normals.length - 1)];
    const miter = before.clone().add(after).normalize();
    miter.multiplyScalar(1 / miter.dot(before));
    const place = (x: number, offset: number): THREE.Vector3 =>
      new THREE.Vector3(x, y + miter.y * offset, axle + z + miter.x * offset);
    return [
      place(inner, -0.012),
      place(outer, -0.012),
      place(outer, band - 0.025),
      place(outer - side * 0.025, band),
      place(inner, band),
    ];
  });
  return loft(rings, { crease: CREASE }).get(0)!;
}

function wheelGeometries(): {
  tyre: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  holes: THREE.BufferGeometry;
  spare: THREE.BufferGeometry;
  cover: THREE.BufferGeometry;
} {
  const half = WHEEL_WIDTH / 2;
  const rimRadius = WHEEL_RADIUS * 0.62;
  const tyre = lathe(
    [
      [rimRadius, -half],
      [WHEEL_RADIUS - 0.05, -half],
      [WHEEL_RADIUS, -half + 0.045],
      [WHEEL_RADIUS, half - 0.045],
      [WHEEL_RADIUS - 0.05, half],
      [rimRadius, half],
    ],
    24,
  );
  const spare = tyre.clone();
  const cover = lathe(
    [
      [0, half + 0.03],
      [rimRadius - 0.03, half + 0.03],
      [rimRadius + 0.02, half],
      [rimRadius + 0.02, half - 0.08],
    ],
    24,
  );
  const face = half - 0.03;
  const rim = lathe(
    [
      [0, face + 0.014],
      [rimRadius * 0.3, face + 0.014],
      [rimRadius * 0.4, face - 0.006],
      [rimRadius * 0.78, face - 0.022],
      [rimRadius * 0.9, face + 0.014],
      [rimRadius + 0.012, face + 0.02],
      [rimRadius + 0.012, half - 0.08],
    ],
    24,
  );
  const slots: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i += 1) {
    const slot = new THREE.CylinderGeometry(rimRadius * 0.13, rimRadius * 0.13, 0.02, 10);
    slot.translate(0, face - 0.012, rimRadius * 0.6);
    slot.rotateY((Math.PI * 2 * i) / 6);
    slots.push(slot);
  }
  const holes = mergeGeometries(slots);
  for (const geometry of [tyre, rim, holes]) geometry.rotateZ(-Math.PI / 2);
  for (const geometry of [spare, cover]) geometry.rotateX(-Math.PI / 2);
  return { tyre, rim, holes, spare, cover };
}

export function createCar(options: VehicleOptions = {}): THREE.Object3D {
  const car = new THREE.Group();
  car.name = 'car';
  const body = paint(options.color ?? '#d62828');
  const trim = solid('trim', '#17191d', 0.8);
  const tint = glass();
  const rubber = solid('tyre', '#111214', 0.9);
  const alloy = solid('rim', '#cdd1d7', 0.35, 0.25);
  const hollow = solid('rim-hole', '#23262b', 0.8);
  const slat = solid('grille', '#4d525a', 0.5, 0.2);
  const headlight = glow('headlight', '#f6f8ff', 0.6);
  const indicator = glow('indicator', '#ff9a1f', 0.6);
  const taillight = glow('taillight', '#e0101c', 0.8);

  const stations = bodyStations();
  addLoft(car, 'body', stations.map(bodyRing), [body, trim], {
    bucket: (_station, segment) => (halfSegment(segment, 9) <= 3 ? 1 : 0),
    startCap: 0,
    endCap: 0,
    crease: CREASE,
  });

  addLoft(
    car,
    'cabin',
    CABIN.map(([z, top]) => cabinRing(z, top)),
    [body, tint],
    { bucket: cabinBucket, startCap: 0, endCap: 0, crease: CREASE },
  );

  const wheels = wheelGeometries();
  const names = ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'];
  AXLES.forEach((axle, axleIndex) => {
    for (const side of [1, -1] as const) {
      const label = side === 1 ? 'left' : 'right';
      const wheel = part(car, names[axleIndex * 2 + (side === 1 ? 0 : 1)], new THREE.Group());
      wheel.position.set(side * (HALF_WIDTH + 0.02 - WHEEL_WIDTH / 2), WHEEL_RADIUS, axle);
      wheel.rotation.y = side === 1 ? 0 : Math.PI;
      part(wheel, 'tyre', new THREE.Mesh(wheels.tyre, rubber));
      part(wheel, 'rim', new THREE.Mesh(wheels.rim, alloy));
      part(wheel, 'rim-holes', new THREE.Mesh(wheels.holes, hollow));
      part(car, `arch-${axleIndex === 0 ? 'front' : 'rear'}-${label}`, new THREE.Mesh(flare(axle, side), trim));
    }
  });

  const nose = BELT - 0.115;
  const face = (nose + 0.635) / 2;
  mount(car, 'bumper-front', block(1.46, 0.22, 0.16, 0.035), trim, 0, 0.5, FRONT - 0.03);
  mount(car, 'skid-front', block(0.5, 0.1, 0.05, 0.02), alloy, 0, 0.43, FRONT + 0.035);
  mount(car, 'grille', block(1.3, nose - 0.655, 0.05, 0.02), trim, 0, face, FRONT - 0.01);
  const bar = block(0.58, 0.022, 0.03, 0.008);
  for (const offset of [-0.055, 0, 0.055]) mount(car, 'grille-slat', bar, slat, 0, face + offset, FRONT + 0.007);
  mount(car, 'bumper-rear', block(1.46, 0.2, 0.16, 0.035), trim, 0, 0.5, REAR + 0.03);
  mount(car, 'cowl', block(1.2, 0.03, 0.07, 0.01), trim, 0, BELT + 0.005, 0.955);

  const bezel = block(0.25, 0.22, 0.04, 0.012, 0.06);
  const lamp = block(0.2, 0.17, 0.05, 0.012, 0.045);
  const blinker = block(0.08, 0.05, 0.03, 0.01);
  const tail = block(0.13, 0.3, 0.05, 0.015, 0.02);
  const housing = block(0.18, 0.35, 0.04, 0.012, 0.03);
  const mirror = block(0.1, 0.1, 0.07, 0.02, 0.025);
  const stalk = block(0.09, 0.03, 0.04, 0.008);
  const seam = block(0.016, 0.445, 0.016, 0.004);
  const sillSeam = block(0.016, 0.016, 0.92, 0.004);
  const handle = block(0.024, 0.035, 0.13, 0.008);
  const rail = block(0.05, 0.045, 1.5, 0.014);
  const bonnetSeam = block(0.016, 0.016, 0.5, 0.004);
  const slope = Math.atan2(0.04, FRONT - 0.13 - 0.94);
  for (const side of [1, -1] as const) {
    const label = side === 1 ? 'left' : 'right';
    mount(car, `headlight-bezel-${label}`, bezel, alloy, side * 0.5, face, FRONT - 0.002);
    mount(car, `headlight-${label}`, lamp, headlight, side * 0.5, face, FRONT + 0.005);
    mount(car, `indicator-${label}`, blinker, indicator, side * 0.62, 0.54, FRONT + 0.042);
    mount(car, `taillight-housing-${label}`, housing, trim, side * 0.57, 0.83, REAR + 0.012);
    mount(car, `taillight-${label}`, tail, taillight, side * 0.57, 0.83, REAR + 0.005);
    mount(car, `mirror-${label}`, mirror, trim, side * (HALF_WIDTH + 0.05), BELT + 0.06, 0.74);
    mount(car, `mirror-arm-${label}`, stalk, trim, side * (HALF_WIDTH - 0.02), BELT + 0.025, 0.74);
    mount(car, `door-front-${label}`, seam, trim, side * HALF_WIDTH, 0.7425, 0.56);
    mount(car, `door-rear-${label}`, seam, trim, side * HALF_WIDTH, 0.7425, -0.36);
    mount(car, `door-sill-${label}`, sillSeam, trim, side * HALF_WIDTH, 0.528, 0.1);
    mount(car, `door-handle-${label}`, handle, trim, side * HALF_WIDTH, 0.92, -0.22);
    mount(car, `roof-rail-${label}`, rail, trim, side * 0.5, ROOF + 0.024, -0.58);
    const crease = mount(car, `bonnet-seam-${label}`, bonnetSeam, trim, side * 0.52, deck(1.27) + 0.003, 1.27);
    crease.rotation.x = slope;
  }
  mount(car, 'bonnet-seam-front', block(1.056, 0.016, 0.016, 0.004), trim, 0, deck(1.52) + 0.003, 1.52);
  const crossbar = block(1.1, 0.03, 0.06, 0.01);
  for (const z of [-0.1, -1.05]) mount(car, 'roof-bar', crossbar, trim, 0, ROOF + 0.06, z);

  const spare = part(car, 'spare', new THREE.Group());
  spare.position.set(0, 0.89, REAR - 0.025 - (WHEEL_WIDTH / 2) * 0.9);
  spare.scale.setScalar(0.9);
  part(spare, 'spare-tyre', new THREE.Mesh(wheels.spare, rubber));
  part(spare, 'spare-cover', new THREE.Mesh(wheels.cover, body));
  mount(car, 'spare-mount', block(0.3, 0.3, 0.1, 0.02), trim, 0, 0.89, REAR - 0.02);

  body.vertexColors = true;
  car.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material === body) shade(child.geometry);
  });

  return car;
}
