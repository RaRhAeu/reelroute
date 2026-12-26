import * as THREE from 'three';

export function paint(color: THREE.ColorRepresentation, name = 'paint'): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.6,
    clearcoatRoughness: 0.25,
  });
  material.name = name;
  return material;
}

export function solid(
  name: string,
  color: THREE.ColorRepresentation,
  roughness = 0.7,
  metalness = 0,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  material.name = name;
  return material;
}

export function glass(name = 'glass', color: THREE.ColorRepresentation = '#121a24'): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.45,
    metalness: 0,
    specularIntensity: 0.5,
  });
  material.name = name;
  return material;
}

export function glow(name: string, color: THREE.ColorRepresentation, intensity = 0.7): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.3,
    metalness: 0,
  });
  material.name = name;
  return material;
}
