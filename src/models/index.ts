import type * as THREE from 'three';
import type { TransportMode, VehicleOptions } from '../types';
import { createBoat } from './boat';
import { createCar } from './car';
import { normalizeModel } from './normalize';
import { createPlane } from './plane';
import { createTrain } from './train';
import { createWalker } from './walker';

const builders: Record<TransportMode, (options: VehicleOptions) => THREE.Object3D> = {
  plane: createPlane,
  car: createCar,
  train: createTrain,
  boat: createBoat,
  walk: createWalker,
};

export function createVehicle(mode: TransportMode, options: VehicleOptions = {}): THREE.Object3D {
  const vehicle = normalizeModel(builders[mode](options));
  vehicle.name = mode;
  return vehicle;
}

export { normalizeModel } from './normalize';
export { loadCustomModel } from './custom';
