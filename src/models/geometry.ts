import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export type Ring = THREE.Vector3[];
export type Point2 = readonly [number, number];

export interface LoftOptions {
  bucket?: (station: number, segment: number) => number;
  startCap?: number;
  endCap?: number;
  crease?: number;
}

export interface WingStation {
  x: number;
  y: number;
  z: number;
  chord: number;
  thickness: number;
  cant: number;
}

interface Triangle {
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  bucket: number;
}

const AIRFOIL = [0.75, 0.5, 0.28, 0.12, 0.03];

function centroid(ring: Ring): THREE.Vector3 {
  const center = new THREE.Vector3();
  for (const point of ring) center.add(point);
  return center.divideScalar(ring.length);
}

function area(triangle: Triangle): number {
  const ab = new THREE.Vector3().subVectors(triangle.b, triangle.a);
  const ac = new THREE.Vector3().subVectors(triangle.c, triangle.a);
  return ab.cross(ac).length() / 2;
}

export function loft(rings: Ring[], options: LoftOptions = {}): Map<number, THREE.BufferGeometry> {
  const bucket = options.bucket ?? (() => 0);
  const crease = options.crease ?? Math.PI / 5;
  const count = rings[0].length;
  const last = rings.length - 1;
  const triangles: Triangle[] = [];
  for (let i = 0; i < last; i += 1) {
    for (let j = 0; j < count; j += 1) {
      const k = (j + 1) % count;
      const index = bucket(i, j);
      triangles.push({ a: rings[i][j], b: rings[i][k], c: rings[i + 1][k], bucket: index });
      triangles.push({ a: rings[i][j], b: rings[i + 1][k], c: rings[i + 1][j], bucket: index });
    }
  }
  const startCenter = centroid(rings[0]);
  const endCenter = centroid(rings[last]);
  const startBucket = options.startCap ?? bucket(0, 0);
  const endBucket = options.endCap ?? bucket(Math.max(last - 1, 0), 0);
  for (let j = 0; j < count; j += 1) {
    const k = (j + 1) % count;
    triangles.push({ a: startCenter, b: rings[0][k], c: rings[0][j], bucket: startBucket });
    triangles.push({ a: endCenter, b: rings[last][j], c: rings[last][k], bucket: endBucket });
  }
  const cross = new THREE.Vector3();
  let volume = 0;
  for (const triangle of triangles) volume += triangle.a.dot(cross.crossVectors(triangle.b, triangle.c));
  const flip = volume < 0;
  const positions = new Map<number, number[]>();
  for (const triangle of triangles) {
    if (area(triangle) < 1e-9) continue;
    const list = positions.get(triangle.bucket) ?? [];
    positions.set(triangle.bucket, list);
    const second = flip ? triangle.c : triangle.b;
    const third = flip ? triangle.b : triangle.c;
    list.push(triangle.a.x, triangle.a.y, triangle.a.z, second.x, second.y, second.z, third.x, third.y, third.z);
  }
  const geometries = new Map<number, THREE.BufferGeometry>();
  for (const [index, list] of positions) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    geometries.set(index, toCreasedNormals(geometry, crease));
  }
  return geometries;
}

export function addLoft(
  parent: THREE.Object3D,
  name: string,
  rings: Ring[],
  materials: THREE.Material[],
  options: LoftOptions = {},
): void {
  for (const [index, geometry] of loft(rings, options)) {
    const mesh = new THREE.Mesh(geometry, materials[index]);
    mesh.name = `${name}-${materials[index].name}`;
    parent.add(mesh);
  }
}

export function mirrorRing(half: Point2[], place: (x: number, y: number) => THREE.Vector3): Ring {
  const ring: Ring = half.map(([x, y]) => place(x, y));
  for (let i = half.length - 2; i >= 1; i -= 1) ring.push(place(-half[i][0], half[i][1]));
  return ring;
}

export function halfSegment(segment: number, halfCount: number): number {
  return segment < halfCount - 1 ? segment : 2 * halfCount - 3 - segment;
}

export function spline(keys: Point2[]): (t: number) => number {
  const count = keys.length;
  const secants: number[] = [];
  for (let i = 0; i < count - 1; i += 1) {
    secants.push((keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]));
  }
  const slopes = keys.map((_, i) => {
    if (i === 0) return secants[0];
    if (i === count - 1) return secants[count - 2];
    const before = secants[i - 1];
    const after = secants[i];
    if (before * after <= 0) return 0;
    const mean = (before + after) / 2;
    const limit = 3 * Math.min(Math.abs(before), Math.abs(after));
    return Math.sign(mean) * Math.min(Math.abs(mean), limit);
  });
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[count - 1][0]) return keys[count - 1][1];
    let i = 0;
    while (t > keys[i + 1][0]) i += 1;
    const span = keys[i + 1][0] - keys[i][0];
    const u = (t - keys[i][0]) / span;
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * keys[i][1] +
      (u3 - 2 * u2 + u) * span * slopes[i] +
      (-2 * u3 + 3 * u2) * keys[i + 1][1] +
      (u3 - u2) * span * slopes[i + 1]
    );
  };
}

function airfoilThickness(u: number, ratio: number): number {
  return 5 * ratio * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u ** 2 + 0.2843 * u ** 3 - 0.1036 * u ** 4);
}

export function wingRings(stations: WingStation[], side: 1 | -1): Ring[] {
  return stations.map((station) => {
    const normal = new THREE.Vector3(-side * Math.sin(station.cant), Math.cos(station.cant), 0);
    const place = (u: number, sign: number): THREE.Vector3 => {
      const offset = airfoilThickness(u, station.thickness) * station.chord * sign;
      return new THREE.Vector3(side * station.x, station.y, station.z - u * station.chord).addScaledVector(normal, offset);
    };
    const ring: Ring = [place(1, 0)];
    for (const u of AIRFOIL) ring.push(place(u, 1));
    ring.push(place(0, 0));
    for (let i = AIRFOIL.length - 1; i >= 0; i -= 1) ring.push(place(AIRFOIL[i], -1));
    return ring;
  });
}

export function lathe(profile: Point2[], segments: number): THREE.BufferGeometry {
  const points = profile.map(([radius, height]) => new THREE.Vector2(radius, height));
  const geometry = new THREE.LatheGeometry(points, segments);
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (index) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    let volume = 0;
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(position, index.getX(i));
      b.fromBufferAttribute(position, index.getX(i + 1));
      c.fromBufferAttribute(position, index.getX(i + 2));
      volume += a.dot(b.cross(c));
    }
    if (volume < 0) {
      for (let i = 0; i < index.count; i += 3) {
        const second = index.getX(i + 1);
        index.setX(i + 1, index.getX(i + 2));
        index.setX(i + 2, second);
      }
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function ellipsoid(radiusX: number, radiusY: number, radiusZ: number, detail = 12): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, detail, Math.max(6, Math.round(detail * 0.66)));
  geometry.scale(radiusX, radiusY, radiusZ);
  return geometry;
}

export function part<T extends THREE.Object3D>(parent: THREE.Object3D, name: string, object: T): T {
  object.name = name;
  parent.add(object);
  return object;
}
