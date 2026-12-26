import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { t } from '../i18n';
import { normalizeModel } from './normalize';

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return t.errors.unknown;
}

function parse(buffer: ArrayBuffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const fail = (error: unknown): void => {
      reject(new Error(t.errors.modelParse(describe(error))));
    };
    try {
      loader.parse(
        buffer,
        '',
        (gltf) => {
          const scene = gltf.scene ?? gltf.scenes[0];
          if (scene) resolve(scene);
          else fail(t.errors.noScene);
        },
        fail,
      );
    } catch (error) {
      fail(error);
    }
  });
}

function hasGeometry(model: THREE.Object3D): boolean {
  let found = false;
  model.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry.getAttribute('position')) found = true;
  });
  return found;
}

export async function loadCustomModel(file: Blob, yawDegrees = 0): Promise<THREE.Object3D> {
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (error) {
    throw new Error(t.errors.modelRead(describe(error)));
  }
  if (buffer.byteLength === 0) throw new Error(t.errors.modelEmpty);
  const scene = await parse(buffer);
  if (!hasGeometry(scene)) throw new Error(t.errors.modelGeometry);
  return normalizeModel(scene, yawDegrees);
}
