import * as THREE from 'three';
import type { VehicleOptions } from '../types';
import { addLoft, halfSegment, lathe, mirrorRing, part, spline, wingRings, type Point2, type WingStation } from './geometry';
import { glass, paint, solid } from './materials';

const ANGLES = [-90, -62, -34, -8, 6, 16, 37, 58, 78, 90];
const WINDOW_BAND = 4;
const WINDOW_PITCH = 1.12;
const WINDOW_LENGTH = 0.66;

const radius = spline([
  [-18, 0.3],
  [-17, 0.62],
  [-14, 1.32],
  [-10, 1.94],
  [-6, 2.12],
  [13, 2.12],
  [14.5, 2.04],
  [15.7, 1.8],
  [16.9, 1.3],
  [17.6, 0.8],
  [17.9, 0.44],
  [18, 0.22],
]);

const axis = spline([
  [-18, 1.3],
  [-12, 0.45],
  [-6, 0],
  [13, 0],
  [16.5, -0.22],
  [18, -0.5],
]);

const MAIN_WING: WingStation[] = [
  { x: 0, y: -1.15, z: 5.4, chord: 8, thickness: 0.13, cant: 0 },
  { x: 5.6, y: -0.75, z: 1.9, chord: 4.8, thickness: 0.125, cant: 0.05 },
  { x: 16.4, y: 0.15, z: -5, chord: 2, thickness: 0.12, cant: 0.1 },
  { x: 17.2, y: 0.7, z: -6, chord: 1.6, thickness: 0.12, cant: 0.9 },
  { x: 17.55, y: 2.5, z: -7.3, chord: 0.85, thickness: 0.13, cant: 1.42 },
];

const STABILIZER: WingStation[] = [
  { x: 0, y: 0.75, z: -13, chord: 4, thickness: 0.11, cant: 0.08 },
  { x: 6.6, y: 1.3, z: -16.6, chord: 1.6, thickness: 0.11, cant: 0.08 },
];

const FIN: WingStation[] = [
  { x: 0, y: 1.1, z: -9.8, chord: 6.8, thickness: 0.1, cant: Math.PI / 2 },
  { x: 0, y: 5.2, z: -13.4, chord: 4, thickness: 0.1, cant: Math.PI / 2 },
  { x: 0, y: 8.1, z: -15.6, chord: 2.5, thickness: 0.1, cant: Math.PI / 2 },
];

interface FuselageStation {
  z: number;
  windows: boolean;
  cockpit: boolean;
}

function fuselageStations(): FuselageStation[] {
  const stations: FuselageStation[] = [];
  for (const z of [-18, -17.4, -16.2, -14.6, -13, -11.6]) stations.push({ z, windows: false, cockpit: false });
  for (let z = -10.6; z < 12.6; z += WINDOW_PITCH) {
    stations.push({ z, windows: true, cockpit: false });
    stations.push({ z: z + WINDOW_LENGTH, windows: false, cockpit: false });
  }
  for (const z of [13.4, 14.4, 15.1]) stations.push({ z, windows: false, cockpit: false });
  stations.push({ z: 15.75, windows: false, cockpit: true });
  stations.push({ z: 16.35, windows: false, cockpit: true });
  for (const z of [16.95, 17.45, 17.8, 18]) stations.push({ z, windows: false, cockpit: false });
  return stations;
}

function fuselageRing(z: number): THREE.Vector3[] {
  const size = radius(z);
  const height = axis(z);
  const half: Point2[] = ANGLES.map((degrees) => {
    const angle = THREE.MathUtils.degToRad(degrees);
    return [size * Math.cos(angle), height + size * Math.sin(angle)];
  });
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, z));
}

function createEngine(shell: THREE.Material, dark: THREE.Material, metal: THREE.Material): THREE.Group {
  const engine = new THREE.Group();
  const nacelle = lathe(
    [
      [0.66, -2.3],
      [0.98, -1.3],
      [1.2, 0.1],
      [1.22, 1.2],
      [1.12, 1.95],
      [1, 2.2],
      [0.9, 2.12],
      [0.86, 1.7],
    ],
    20,
  );
  nacelle.rotateX(Math.PI / 2);
  part(engine, 'nacelle', new THREE.Mesh(nacelle, shell));
  const fan = new THREE.CircleGeometry(0.87, 20);
  fan.translate(0, 0, 1.7);
  part(engine, 'fan', new THREE.Mesh(fan, dark));
  const spinner = new THREE.ConeGeometry(0.3, 0.5, 12);
  spinner.rotateX(Math.PI / 2);
  spinner.translate(0, 0, 1.95);
  part(engine, 'spinner', new THREE.Mesh(spinner, metal));
  const exhaust = lathe(
    [
      [0.02, -3.3],
      [0.5, -2.4],
      [0.66, -2.3],
    ],
    16,
  );
  exhaust.rotateX(Math.PI / 2);
  part(engine, 'exhaust', new THREE.Mesh(exhaust, metal));
  return engine;
}

export function createPlane(_options: VehicleOptions = {}): THREE.Object3D {
  const plane = new THREE.Group();
  plane.name = 'plane';
  const white = paint('#ffffff', 'fuselage');
  const accent = paint('#ff5a36', 'accent');
  const wingGrey = solid('wing', '#d3dae3', 0.5, 0.05);
  const tint = glass();
  const dark = solid('intake', '#1b1e24', 0.7);
  const metal = solid('metal', '#9aa1ab', 0.4, 0.2);

  const stations = fuselageStations();
  addLoft(
    plane,
    'fuselage',
    stations.map((station) => fuselageRing(station.z)),
    [white, tint],
    {
      bucket: (station, segment) => {
        const half = halfSegment(segment, ANGLES.length);
        if (stations[station].windows && half === WINDOW_BAND) return 1;
        if (stations[station].cockpit && half > WINDOW_BAND) return 1;
        return 0;
      },
      startCap: 0,
      endCap: 0,
      crease: Math.PI / 3,
    },
  );

  for (const side of [1, -1] as const) {
    const label = side === 1 ? 'left' : 'right';
    addLoft(plane, `wing-${label}`, wingRings(MAIN_WING, side), [wingGrey, accent], {
      bucket: (station) => (station >= 3 ? 1 : 0),
      crease: Math.PI / 3,
    });
    addLoft(plane, `stabilizer-${label}`, wingRings(STABILIZER, side), [wingGrey], { crease: Math.PI / 3 });
    const engine = part(plane, `engine-${label}`, createEngine(white, dark, metal));
    engine.position.set(side * 5.9, -2.42, 2.7);
    const pylon = part(plane, `pylon-${label}`, new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.9, 2.8), white));
    pylon.position.set(side * 5.9, -1.25, 1.7);
  }
  addLoft(plane, 'fin', wingRings(FIN, 1), [accent], { crease: Math.PI / 3 });

  return plane;
}
