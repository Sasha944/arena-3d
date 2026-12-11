import * as THREE from 'three';
import type { WeaponKind } from '@arena/shared';

const lam = (color: number) => new THREE.MeshLambertMaterial({ color });
const M = {
  pink: lam(0xff7eb6),
  pinkDark: lam(0xe0559a),
  black: lam(0x1d1f24),
  white: lam(0xf4f1ea),
  orange: lam(0xff9a2e),
  yellow: lam(0xffd54a),
  metal: lam(0x9aa3ad),
  wood: lam(0x8a5a32),
  red: new THREE.MeshBasicMaterial({ color: 0xff2a2a }),
};

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * Low-poly моделі снарядів. Дивляться вздовж -Z (напрям польоту).
 * Ті самі моделі персонаж тримає в руці.
 */
export function makeItem(kind: WeaponKind): THREE.Group {
  const g = new THREE.Group();
  switch (kind) {
    case 'flamingo': {
      // Тіло-ракета, шия, голова з дзьобом, ноги-стабілізатори.
      const body = mesh(new THREE.SphereGeometry(0.16, 10, 8), M.pink);
      body.scale.set(1, 0.9, 1.7);
      g.add(body);
      const neck = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 6), M.pink, 0, 0.12, -0.22);
      neck.rotation.x = -0.9;
      g.add(neck);
      g.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), M.pink, 0, 0.22, -0.36));
      const beak = mesh(new THREE.ConeGeometry(0.035, 0.12, 6), M.black, 0, 0.2, -0.45);
      beak.rotation.x = -Math.PI / 2 - 0.5;
      g.add(beak);
      for (const x of [-0.05, 0.05]) {
        const leg = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 4), M.pinkDark, x, -0.02, 0.38);
        leg.rotation.x = Math.PI / 2 - 0.3;
        g.add(leg);
      }
      const wing = mesh(new THREE.BoxGeometry(0.5, 0.02, 0.18), M.pinkDark, 0, 0.04, 0.02);
      g.add(wing);
      break;
    }
    case 'egg': {
      const egg = mesh(new THREE.SphereGeometry(0.085, 10, 8), M.white);
      egg.scale.set(1, 1, 1.3);
      g.add(egg);
      break;
    }
    case 'shovel': {
      const handle = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.85, 6), M.wood, 0, 0, 0.1);
      handle.rotation.x = Math.PI / 2;
      g.add(handle);
      g.add(mesh(new THREE.BoxGeometry(0.22, 0.03, 0.28), M.metal, 0, 0, -0.42));
      g.add(mesh(new THREE.BoxGeometry(0.16, 0.03, 0.03), M.black, 0, 0, 0.53));
      break;
    }
    case 'penguin': {
      const body = mesh(new THREE.SphereGeometry(0.17, 10, 8), M.black);
      body.scale.set(0.9, 1.25, 0.85);
      g.add(body);
      const belly = mesh(new THREE.SphereGeometry(0.13, 10, 8), M.white, 0, -0.02, -0.06);
      belly.scale.set(0.9, 1.25, 0.7);
      g.add(belly);
      const beak = mesh(new THREE.ConeGeometry(0.03, 0.08, 6), M.orange, 0, 0.12, -0.16);
      beak.rotation.x = -Math.PI / 2;
      g.add(beak);
      for (const x of [-0.06, 0.06]) g.add(mesh(new THREE.BoxGeometry(0.07, 0.02, 0.1), M.orange, x, -0.21, -0.04));
      for (const x of [-0.05, 0.05]) g.add(mesh(new THREE.SphereGeometry(0.02, 6, 4), M.white, x, 0.15, -0.12));
      // Лампочка таймера — блимає частіше перед вибухом.
      const lamp = mesh(new THREE.SphereGeometry(0.035, 6, 4), M.red, 0, 0.24, 0);
      lamp.name = 'lamp';
      g.add(lamp);
      break;
    }
  }
  return g;
}
