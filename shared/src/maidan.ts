import type { BoxKind, MapData, Vec3, WorldBox } from './types';

/**
 * «Майдан» — зимова мультяшна площа: колона з ангелом у центрі, велика ялинка,
 * ятарки ярмарку, замети, будинки по периметру (вони ж — стіни арени).
 *
 * Вісь X: від червоних (−X) до синіх (+X). −Z — «задній» бік із головною будівлею за колоною.
 */
const W = 64; // по X
const D = 44; // по Z
const H = 40; // «стеля» (для камери) — відкрите небо

function box(kind: BoxKind, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): WorldBox {
  return { kind, min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } };
}
function at(kind: BoxKind, x: number, z: number, sx: number, sz: number, h: number, y0 = 0): WorldBox {
  return box(kind, x - sx / 2, y0, z - sz / 2, x + sx / 2, y0 + h, z + sz / 2);
}

/** Монумент: центр, сходинки, постамент, колона. */
export const MONUMENT = { x: 0, z: -9, steps: [12, 9.6, 7.4] as const, stepH: 0.3, pedestal: 4.4, pedestalH: 4.2, columnR: 1.1, columnH: 25 };
/** Ялинка. */
export const XMAS_TREE = { x: 19, z: -5, r: 5.2, h: 15 };
/** Будинки по периметру: [x0, z0, x1, z1, висота]. */
export const BUILDINGS: [number, number, number, number, number][] = [];
/** Ярмарочні ятки (укриття): [x, z, поворот (0 — фасадом до +Z)]. */
export const KIOSKS: [number, number, number][] = [
  [-20, -13, 0],
  [-24, 9, Math.PI],
  [-9, 14, Math.PI],
  [9, 15, Math.PI],
  [24, 12, Math.PI],
  [-12, 2, Math.PI / 2],
  [11, 4, -Math.PI / 2],
];
/** Замети (низьке укриття): [x, z, довжина, ширина]. */
export const DRIFTS: [number, number, number, number][] = [
  [-27, -4, 2.6, 4],
  [-15, -6, 3.2, 1.6],
  [0, 8, 4, 1.6],
  [-4, 17, 3, 1.6],
  [16, 8, 3, 1.6],
  [27, 0, 2.6, 4],
  [6, -18, 3.2, 1.6],
  [-30, 15, 3, 2],
];
/** Ліхтарні стовпи, між якими і колоною висять гірлянди. */
export const POSTS: [number, number][] = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  POSTS.push([MONUMENT.x + Math.cos(a) * 13, MONUMENT.z + Math.sin(a) * 9.5]);
}

const boxes: WorldBox[] = [box('floor', -W / 2 - 12, -1, -D / 2 - 12, W / 2 + 12, 0, D / 2 + 12)];

// Будинки-стіни. Задній бік — головна будівля з фронтоном за колоною.
const B = 8; // глибина кварталу
BUILDINGS.push(
  [-W / 2 - B, -D / 2 - B, -14, -D / 2, 17],
  [-14, -D / 2 - B, 14, -D / 2, 21], // центральна, з портиком
  [14, -D / 2 - B, W / 2 + B, -D / 2, 16],
  [-W / 2 - B, D / 2, -10, D / 2 + B, 14],
  [-10, D / 2, 12, D / 2 + B, 12],
  [12, D / 2, W / 2 + B, D / 2 + B, 15],
  [-W / 2 - B, -D / 2, -W / 2, D / 2, 15],
  [W / 2, -D / 2, W / 2 + B, D / 2, 16],
);
for (const [x0, z0, x1, z1, h] of BUILDINGS) boxes.push(box('building', x0, 0, z0, x1, h, z1));
// Невидимі стіни до неба — щоб Санич не перелетів через дахи.
boxes.push(box('wall', -W / 2 - 1, 0, -D / 2 - 1, W / 2 + 1, H, -D / 2));
boxes.push(box('wall', -W / 2 - 1, 0, D / 2, W / 2 + 1, H, D / 2 + 1));
boxes.push(box('wall', -W / 2 - 1, 0, -D / 2, -W / 2, H, D / 2));
boxes.push(box('wall', W / 2, 0, -D / 2, W / 2 + 1, H, D / 2));

// Монумент.
MONUMENT.steps.forEach((s, i) => boxes.push(at('stairs', MONUMENT.x, MONUMENT.z, s, s, MONUMENT.stepH * (i + 1))));
const plinthTop = MONUMENT.stepH * MONUMENT.steps.length;
boxes.push(at('monument', MONUMENT.x, MONUMENT.z, MONUMENT.pedestal, MONUMENT.pedestal, MONUMENT.pedestalH, plinthTop));
boxes.push(at('pillar', MONUMENT.x, MONUMENT.z, MONUMENT.columnR * 2, MONUMENT.columnR * 2, MONUMENT.columnH, plinthTop + MONUMENT.pedestalH));

// Ялинка: нижній ярус ширший, далі стовбур-конус приблизно двома боксами.
boxes.push(at('tree', XMAS_TREE.x, XMAS_TREE.z, XMAS_TREE.r * 1.3, XMAS_TREE.r * 1.3, 4));
boxes.push(at('tree', XMAS_TREE.x, XMAS_TREE.z, XMAS_TREE.r * 0.7, XMAS_TREE.r * 0.7, 6, 4));
boxes.push(at('tree', XMAS_TREE.x, XMAS_TREE.z, 1.2, 1.2, XMAS_TREE.h - 10, 10));
// Подарунки біля ялинки.
boxes.push(at('gift', XMAS_TREE.x - 4.4, XMAS_TREE.z + 3.2, 1.2, 1.2, 1.1));
boxes.push(at('gift', XMAS_TREE.x - 3.2, XMAS_TREE.z + 4.2, 0.9, 0.9, 0.8));
boxes.push(at('gift', XMAS_TREE.x + 3.8, XMAS_TREE.z + 3.8, 1.4, 1.0, 0.9));

for (const [x, z, rot] of KIOSKS) {
  const along = Math.abs(Math.sin(rot)) > 0.5;
  boxes.push(at('kiosk', x, z, along ? 2.4 : 3.4, along ? 3.4 : 2.4, 2.7));
}
for (const [x, z, sx, sz] of DRIFTS) boxes.push(at('snow', x, z, sx, sz, 1.05));
for (const [x, z] of POSTS) boxes.push(at('post', x, z, 0.4, 0.4, 5.4));

const spawns: Record<'red' | 'blue', Vec3[]> = {
  red: [
    { x: -29, y: 0, z: -14 },
    { x: -29, y: 0, z: -5 },
    { x: -29, y: 0, z: 5 },
    { x: -29, y: 0, z: 17 },
  ],
  blue: [
    { x: 29, y: 0, z: -15 },
    { x: 30, y: 0, z: -7 },
    { x: 30, y: 0, z: 6 },
    { x: 29, y: 0, z: 17 },
  ],
};

// Точки патрулювання: сітка по площі, без тих, що всередині перешкод.
const waypoints: Vec3[] = [];
for (let x = -28; x <= 28; x += 5)
  for (let z = -18; z <= 18; z += 4.5) {
    const blocked = boxes.some((b) => b.kind !== 'floor' && x > b.min.x - 1.3 && x < b.max.x + 1.3 && z > b.min.z - 1.3 && z < b.max.z + 1.3);
    if (!blocked) waypoints.push({ x, y: 0, z });
  }

export const MAIDAN: MapData = {
  id: 'maidan',
  name: 'Майдан',
  size: { x: W, z: D },
  wallHeight: H,
  boxes,
  spawns,
  waypoints,
  flyCeiling: 14,
};
