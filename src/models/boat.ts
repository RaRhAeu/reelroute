import * as THREE from 'three';
import type { VehicleOptions } from '../types';
import { addLoft, halfSegment, mirrorRing, part, spline, type Point2, type Ring } from './geometry';
import { glass, paint, solid } from './materials';

const HALF_LENGTH = 8;
const HALF_BEAM = 2.35;
const HULL_STATIONS = [-8, -7.7, -6, -4, -2, 0, 2, 3.6, 5, 6, 6.8, 7.4, 7.8, 8];

const beam = spline([
  [-8, 2.02],
  [-6, 2.2],
  [-1, HALF_BEAM],
  [2, 2.3],
  [4.5, 1.9],
  [6.5, 1.14],
  [7.6, 0.42],
  [8, 0.07],
]);

const sheer = spline([
  [-8, 1.35],
  [-2, 1.4],
  [3, 1.62],
  [8, 2.2],
]);

const waterline = spline([
  [-8, 0.9],
  [0, 0.88],
  [5, 0.7],
  [8, 0.3],
]);

interface Cabin {
  z: number;
  width: number;
  top: number;
}

function hullRing(z: number): Ring {
  const width = beam(z);
  const edge = sheer(z);
  const wet = width * waterline(z);
  const rail = Math.min(0.15, width * 0.5);
  const half: Point2[] = [
    [0, 0],
    [wet, 0],
    [wet + (width - wet) * 0.32, 0.34],
    [width, edge],
    [width - rail, edge],
    [width - rail, edge - 0.2],
    [0, edge - 0.15],
  ];
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, z));
}

function cabinRing(cabin: Cabin, base: number, sill: number): Ring {
  const lower = Math.min(base + sill, cabin.top - 0.22);
  const upper = cabin.top - 0.13;
  const inset = cabin.width - 0.14 * THREE.MathUtils.clamp((cabin.top - base) / 1.2, 0, 1);
  const half: Point2[] = [
    [0, base - 0.25],
    [cabin.width, base - 0.25],
    [cabin.width, lower],
    [inset, upper],
    [inset - 0.12, cabin.top],
    [0, cabin.top + 0.07],
  ];
  return mirrorRing(half, (x, y) => new THREE.Vector3(x, y, cabin.z));
}

function cabinBucket(station: number, segment: number): number {
  const half = halfSegment(segment, 6);
  if (half === 2) return 1;
  if (station === 0 && half >= 3) return 1;
  return 0;
}

export function createBoat(_options: VehicleOptions = {}): THREE.Object3D {
  const boat = new THREE.Group();
  boat.name = 'boat';
  const hull = part(boat, 'hull', new THREE.Group());
  const white = paint('#ffffff', 'hull');
  const navy = paint('#1c3a63', 'waterline');
  const teak = solid('deck', '#c8975a', 0.75);
  const tint = glass();
  const cushion = solid('cushion', '#8fb4d9', 0.8);
  const steel = solid('fitting', '#aab1bb', 0.4, 0.2);

  addLoft(hull, 'shell', HULL_STATIONS.map(hullRing), [white, navy, teak], {
    bucket: (_station, segment) => {
      const half = halfSegment(segment, 7);
      if (half <= 1) return 1;
      if (half === 5) return 2;
      return 0;
    },
    startCap: 0,
    endCap: 0,
    crease: Math.PI / 5,
  });

  const platform = part(hull, 'swim-platform', new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.1, 0.9), teak));
  platform.position.set(0, 0.36, -8.4);

  const saloon: Cabin[] = [
    { z: 4.7, width: 0.95, top: 1.72 },
    { z: 2.9, width: 1.5, top: 2.82 },
    { z: 0, width: 1.72, top: 2.86 },
    { z: -3.2, width: 1.72, top: 2.82 },
  ];
  addLoft(hull, 'saloon', saloon.map((cabin) => cabinRing(cabin, 1.4, 0.5)), [white, tint], {
    bucket: cabinBucket,
    startCap: 0,
    endCap: 1,
    crease: Math.PI / 5,
  });

  const bridge: Cabin[] = [
    { z: 1.7, width: 0.9, top: 3.0 },
    { z: 0.7, width: 1.15, top: 3.62 },
    { z: -2.6, width: 1.2, top: 3.6 },
  ];
  addLoft(hull, 'flybridge', bridge.map((cabin) => cabinRing(cabin, 2.86, 0.3)), [white, tint], {
    bucket: cabinBucket,
    startCap: 0,
    endCap: 1,
    crease: Math.PI / 5,
  });

  const canopy = part(hull, 'canopy', new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.09, 2.5), navy));
  canopy.position.set(0, 3.74, -1.2);

  const mast = part(hull, 'mast', new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.6, 8), steel));
  mast.position.set(0, 4.05, -1.9);
  const dome = part(hull, 'radar', new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), white));
  dome.scale.y = 0.6;
  dome.position.set(0, 4.4, -1.9);

  const pad = part(hull, 'sunpad', new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 1.5), cushion));
  pad.position.set(0, 1.86, 5.75);
  pad.rotation.x = -0.11;

  const sofa = part(hull, 'sofa', new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.5, 0.75), cushion));
  sofa.position.set(0, 1.42, -7.2);
  const table = part(hull, 'table', new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 14), white));
  table.position.set(0, 1.62, -5.6);

  boat.userData.animate = (time: number): void => {
    const pitch = Math.sin(time * 1.7) * 0.022;
    const roll = Math.sin(time * 1.15) * 0.035;
    hull.rotation.set(pitch, 0, roll);
    hull.position.y =
      (HALF_LENGTH + 0.9) * Math.abs(Math.sin(pitch)) + HALF_BEAM * Math.abs(Math.sin(roll)) + 0.05 * (1 - Math.cos(time * 1.7));
  };
  boat.userData.animate(0);

  return boat;
}
