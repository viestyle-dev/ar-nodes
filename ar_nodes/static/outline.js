// outline.js — the reference's outline in three.js, where its row says it is in the World: bars of real thickness.
// Shared by the headset's guide (origin-xr.js xrGuide) and the check drawing (gauge.js gaugeView). THREE is
// handed in (no import of three.js here).

import { refCorners } from './origin-space.js';

/** One bar from a to b (World units), `thick` metres thick (real), in `material`; box: a shared BoxGeometry(1, 1, 1). */
export function barMesh(THREE, a, b, thick, material, box, k = 1) {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), m = new THREE.Mesh(box, material);
  m.position.copy(p).add(q).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), q.clone().sub(p).normalize());
  m.scale.set(p.distanceTo(q), thick / k, thick / k);
  return m;
}

/**
 * The reference's outline where its row says it is in the World, into `group` (four bars: bottom, right, top, left; the
 * bottom thicker). Each bar has its own material (the caller disposes them). -> group, or null when the row is not usable.
 */
export function refOutline(THREE, ref, group, { box = new THREE.BoxGeometry(1, 1, 1), bottom = 0.008, side = 0.003, bottomColor = 0xff5a5a, sideColor = 0xd0d6f0 } = {}) {
  const c = refCorners(ref);
  if (!c) return null;
  const k = ref.world_scale, mat = (color) => new THREE.MeshBasicMaterial({ color });
  group.add(barMesh(THREE, c.bl, c.br, bottom, mat(bottomColor), box, k));
  for (const [a, b] of [[c.br, c.tr], [c.tr, c.tl], [c.tl, c.bl]]) group.add(barMesh(THREE, a, b, side, mat(sideColor), box, k));
  return group;
}
