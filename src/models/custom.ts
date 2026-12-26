import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { normalizeModel } from './normalize';

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return 'unknown error';
}

function parse(buffer: ArrayBuffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const fail = (error: unknown): void => {
      reject(new Error(`Could not read the 3D model. Use a single-file GLB or glTF. (${describe(error)})`));
    };
    try {
      loader.parse(
        buffer,
        '',
        (gltf) => {
          const scene = gltf.scene ?? gltf.scenes[0];
          if (scene) resolve(scene);
          else fail('the file has no scene');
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
    throw new Error(`Could not read the model file. (${describe(error)})`);
  }
  if (buffer.byteLength === 0) throw new Error('The model file is empty.');
  const scene = await parse(buffer);
  if (!hasGeometry(scene)) throw new Error('The 3D model contains no visible geometry.');
  return normalizeModel(scene, yawDegrees);
}
