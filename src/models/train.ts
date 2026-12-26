import * as THREE from 'three';
import type { VehicleOptions } from '../types';
import { addLoft, ellipsoid, halfSegment, mirrorRing, part, spline, type Point2, type Ring } from './geometry';
import { glass, glow, paint, solid } from './materials';

const HALF_WIDTH = 1.75;
const FLOOR = 0.58;
const ROOF = 3.95;
const END_LENGTH = 9.4;
const NOSE_LENGTH = 5;
const MID_LENGTH = 6.2;
const GAP = 0.4;
const POWER = 4;
const HALF_COUNT = 13;

const noseTop = spline([
  [0, ROOF],
  [0.22, 3.82],
  [0.48, 3.3],
  [0.74, 2.42],
  [0.92, 1.72],
  [1, 1.3],
]);

const noseWidth = spline([
  [0, HALF_WIDTH],
  [0.4, 1.7],
  [0.7, 1.48],
  [0.9, 1.08],
  [1, 0.6],
]);

const noseFloor = spline([
  [0, FLOOR],
  [0.8, FLOOR],
  [1, 0.78],
]);

function level(value: number): number {
  return Math.sign(value) * Math.asin(Math.abs(value) ** (POWER / 2));
}

const THETAS = [
  -Math.PI / 2,
  THREE.MathUtils.degToRad(-72),
  THREE.MathUtils.degToRad(-52),
  level(-0.72),
  level(-0.34),
  level(-0.14),
  level(0.08),
  level(0.5),
  level(0.76),
  THREE.MathUtils.degToRad(50),
  THREE.MathUtils.degToRad(66),
  THREE.MathUtils.degToRad(80),
  Math.PI / 2,
];

function sectionRing(z: number, width: number, top: number, bottom: number): Ring {
  const mid = (top + bottom) / 2;
  const height = (top - bottom) / 2;
  const half: Point2[] = THETAS.map((theta, index) => {
    if (index === 0) return [0, bottom];
    if (index === THETAS.length - 1) return [0, top];
    const sine = Math.sin(theta);
    return [width * Math.cos(theta) ** (2 / POWER), mid + height * Math.sign(sine) * Math.abs(sine) ** (2 / POWER)];
  });
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, z));
}

interface Section {
  z: number;
  windows: boolean;
  shield: boolean;
  tip: boolean;
}

function bandBucket(sections: Section[]): (station: number, segment: number) => number {
  return (station, segment) => {
    const half = halfSegment(segment, HALF_COUNT);
    const section = sections[station];
    if (half <= 2) return 3;
    if (section.shield && half >= 6) return 1;
    if (section.tip && half >= 3 && half <= 6) return 2;
    if (half === 4) return 2;
    if (half === 6 && section.windows) return 1;
    if (half >= 10) return 4;
    return 0;
  };
}

function endSections(): Section[] {
  const sections: Section[] = [
    { z: 0, windows: false, shield: false, tip: false },
    { z: 0.9, windows: true, shield: false, tip: false },
    { z: 3.6, windows: false, shield: false, tip: false },
    { z: END_LENGTH - NOSE_LENGTH, windows: false, shield: false, tip: false },
  ];
  for (let i = 1; i <= 12; i += 1) {
    const s = i / 12;
    sections.push({
      z: END_LENGTH - NOSE_LENGTH + NOSE_LENGTH * s,
      windows: false,
      shield: s >= 0.24 && s < 0.6,
      tip: s >= 0.82,
    });
  }
  return sections;
}

function endRing(z: number): Ring {
  const s = Math.max(0, (z - (END_LENGTH - NOSE_LENGTH)) / NOSE_LENGTH);
  return sectionRing(z, noseWidth(s), noseTop(s), noseFloor(s));
}

function addBogie(parent: THREE.Object3D, z: number, frame: THREE.Material, steel: THREE.Material, wheel: THREE.BufferGeometry): void {
  const bogie = part(parent, 'bogie', new THREE.Group());
  bogie.position.z = z;
  const block = part(bogie, 'bogie-frame', new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.42, 2.7), frame));
  block.position.y = 0.52;
  for (const x of [-0.82, 0.82]) {
    for (const offset of [-0.85, 0.85]) {
      const mesh = part(bogie, 'bogie-wheel', new THREE.Mesh(wheel, steel));
      mesh.position.set(x, 0.46, offset);
    }
  }
}

export function createTrain(_options: VehicleOptions = {}): THREE.Object3D {
  const train = new THREE.Group();
  train.name = 'train';
  const white = paint('#fbfcfd', 'body');
  const tint = glass();
  const accent = paint('#1f6fe0', 'accent');
  const skirt = solid('skirt', '#3a3f48', 0.75);
  const roof = solid('roof', '#c4cad3', 0.6);
  const frame = solid('underframe', '#23262c', 0.8);
  const steel = solid('wheel', '#5a606a', 0.45, 0.3);
  const equipment = solid('equipment', '#7d8591', 0.6);
  const lamp = glow('headlight', '#fff6d8', 0.7);
  const materials = [white, tint, accent, skirt, roof];

  const wheel = new THREE.CylinderGeometry(0.46, 0.46, 0.16, 14);
  wheel.rotateZ(Math.PI / 2);
  const ends = endSections();
  const offset = MID_LENGTH / 2 + GAP;

  for (const direction of [1, -1] as const) {
    const car = part(train, direction === 1 ? 'car-front' : 'car-rear', new THREE.Group());
    car.position.z = direction * offset;
    car.rotation.y = direction === 1 ? 0 : Math.PI;
    addLoft(car, 'shell', ends.map((section) => endRing(section.z)), materials, {
      bucket: bandBucket(ends),
      startCap: 3,
      endCap: 2,
      crease: Math.PI / 4,
    });
    addBogie(car, 1.9, frame, steel, wheel);
    addBogie(car, 6, frame, steel, wheel);
    const unit = part(car, 'roof-unit', new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.22, 2.4), equipment));
    unit.position.set(0, ROOF + 0.06, 2);
    for (const side of [1, -1]) {
      const light = part(car, 'headlight', new THREE.Mesh(ellipsoid(0.16, 0.09, 0.2, 8), lamp));
      light.position.set(side * 0.42, 1.12, END_LENGTH - 0.12);
    }
  }

  const mid = part(train, 'car-middle', new THREE.Group());
  const half = MID_LENGTH / 2;
  const middle: Section[] = [
    { z: -half, windows: false, shield: false, tip: false },
    { z: -half + 0.8, windows: true, shield: false, tip: false },
    { z: half - 0.8, windows: false, shield: false, tip: false },
    { z: half, windows: false, shield: false, tip: false },
  ];
  addLoft(mid, 'shell', middle.map((section) => sectionRing(section.z, HALF_WIDTH, ROOF, FLOOR)), materials, {
    bucket: bandBucket(middle),
    startCap: 3,
    endCap: 3,
    crease: Math.PI / 4,
  });
  addBogie(mid, -1.7, frame, steel, wheel);
  addBogie(mid, 1.7, frame, steel, wheel);

  const pantograph = part(mid, 'pantograph', new THREE.Group());
  pantograph.position.set(0, ROOF, 0.4);
  const base = part(pantograph, 'pantograph-base', new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 1.9), equipment));
  base.position.y = 0.05;
  const lower = part(pantograph, 'pantograph-arm', new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 1.5), frame));
  lower.position.set(0, 0.42, -0.25);
  lower.rotation.x = 0.42;
  const upper = part(pantograph, 'pantograph-arm', new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 1.5), frame));
  upper.position.set(0, 0.95, -0.25);
  upper.rotation.x = -0.42;
  const head = part(pantograph, 'pantograph-head', new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.28), frame));
  head.position.set(0, 1.26, 0.42);

  for (const direction of [1, -1]) {
    const bellows = part(train, 'gangway', new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.8, GAP + 0.3), frame));
    bellows.position.set(0, 2.15, direction * (half + GAP / 2));
  }

  return train;
}
