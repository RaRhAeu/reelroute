import * as THREE from 'three';

export function normalizeModel(model: THREE.Object3D, yawDegrees = 0): THREE.Object3D {
  const wrapper = new THREE.Group();
  const holder = new THREE.Group();
  holder.name = 'normalized';
  holder.rotation.y = THREE.MathUtils.degToRad(yawDegrees);
  holder.add(model);
  wrapper.add(holder);
  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder, true);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const horizontal = Math.max(size.x, size.z);
    const extent = horizontal > 0 ? horizontal : size.y;
    const scale = extent > 0 ? 1 / extent : 1;
    holder.scale.setScalar(scale);
    holder.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  }
  const animate: unknown = model.userData.animate;
  if (typeof animate === 'function') wrapper.userData.animate = animate;
  wrapper.updateMatrixWorld(true);
  return wrapper;
}
