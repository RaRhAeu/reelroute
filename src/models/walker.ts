import * as THREE from 'three';
import type { VehicleOptions } from '../types';
import { ellipsoid, part } from './geometry';
import { solid } from './materials';

const HIP = 0.74;
const STRIDE = 0.56;
const STRIDE_RATE = Math.PI * 2 * 1.5;
const SHOULDER = 1.33;

function limb(radius: number, length: number, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.CapsuleGeometry(radius, length - radius * 2, 4, 10);
  geometry.translate(0, -length / 2, 0);
  return new THREE.Mesh(geometry, material);
}

export function createWalker(_options: VehicleOptions = {}): THREE.Object3D {
  const hiker = new THREE.Group();
  hiker.name = 'hiker';
  const figure = part(hiker, 'figure', new THREE.Group());
  const jacket = solid('jacket', '#f2622e', 0.75);
  const trousers = solid('trousers', '#2c3a55', 0.8);
  const skin = solid('skin', '#eab78f', 0.7);
  const pack = solid('backpack', '#168a8f', 0.75);
  const packDark = solid('backpack-pocket', '#0f6468', 0.75);
  const roll = solid('bedroll', '#f4c542', 0.8);
  const hat = solid('hat', '#d4ac63', 0.85);
  const band = solid('hat-band', '#4a3524', 0.85);
  const boot = solid('boot', '#3b2a1e', 0.85);

  const torso = part(figure, 'torso', new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.3, 5, 14), jacket));
  torso.scale.set(1.08, 1, 0.82);
  torso.position.set(0, 1.08, 0.01);
  torso.rotation.x = 0.07;

  const hips = part(figure, 'hips', new THREE.Mesh(ellipsoid(0.2, 0.13, 0.16, 12), trousers));
  hips.position.set(0, 0.8, 0);

  const head = part(figure, 'head', new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), skin));
  head.position.set(0, 1.6, 0.05);

  const brim = part(figure, 'hat-brim', new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.35, 0.03, 20), hat));
  brim.position.set(0, 1.71, 0.05);
  const crown = part(figure, 'hat-crown', new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.19, 0.15, 16), hat));
  crown.position.set(0, 1.8, 0.05);
  const ribbon = part(figure, 'hat-band', new THREE.Mesh(new THREE.CylinderGeometry(0.192, 0.196, 0.045, 16), band));
  ribbon.position.set(0, 1.75, 0.05);

  const bag = part(figure, 'backpack', new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.24, 5, 12), pack));
  bag.scale.set(1.12, 1, 0.85);
  bag.position.set(0, 1.1, -0.27);
  const pocket = part(figure, 'backpack-pocket', new THREE.Mesh(ellipsoid(0.13, 0.12, 0.07, 10), packDark));
  pocket.position.set(0, 0.98, -0.41);
  const bedroll = part(figure, 'bedroll', new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.36, 4, 12), roll));
  bedroll.rotation.z = Math.PI / 2;
  bedroll.position.set(0, 1.44, -0.26);

  const legs: THREE.Group[] = [];
  const arms: THREE.Group[] = [];
  for (const side of [1, -1] as const) {
    const label = side === 1 ? 'left' : 'right';
    const leg = part(figure, `leg-${label}`, new THREE.Group());
    leg.position.set(side * 0.105, HIP + 0.04, 0);
    part(leg, 'leg', limb(0.088, 0.66, trousers));
    const shoe = part(leg, 'boot', new THREE.Mesh(ellipsoid(0.095, 0.075, 0.17, 10), boot));
    shoe.position.set(0, -HIP + 0.035, 0.06);
    legs.push(leg);

    const arm = part(figure, `arm-${label}`, new THREE.Group());
    arm.position.set(side * 0.275, SHOULDER, 0.01);
    arm.rotation.z = side * 0.1;
    part(arm, 'arm', limb(0.068, 0.5, jacket));
    const hand = part(arm, 'hand', new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), skin));
    hand.position.set(0, -0.53, 0);
    arms.push(arm);
  }

  hiker.userData.animate = (time: number): void => {
    const swing = Math.cos(time * STRIDE_RATE) * STRIDE;
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
    arms[0].rotation.x = -swing * 0.85;
    arms[1].rotation.x = swing * 0.85;
    figure.position.y = HIP * (Math.cos(swing) - Math.cos(STRIDE));
    figure.rotation.z = Math.sin(time * STRIDE_RATE) * 0.03;
  };
  hiker.userData.animate(0);

  return hiker;
}
