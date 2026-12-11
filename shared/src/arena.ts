import type { BoxKind, MapData, Vec3, WorldBox } from './types';

/**
 * «Потужна Рада» — сесійна зала: ряди депутатських столів амфітеатром,
 * президія з трибуною, урядові ложі. Уся колізійна геометрія — осьові бокси.
 *
 * Вісь X: від галерки (−X, червоні) до президії (+X, сині).
 */
const W = 44; // довжина по X
const D = 30; // ширина по Z
const H = 9; // висота стін
const T = 1; // товщина стін

function box(kind: BoxKind, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): WorldBox {
  return { kind, min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } };
}

const boxes: WorldBox[] = [
  box('floor', -W / 2 - T, -1, -D / 2 - T, W / 2 + T, 0, D / 2 + T),
  box('wall', -W / 2 - T, 0, -D / 2 - T, W / 2 + T, H, -D / 2),
  box('wall', -W / 2 - T, 0, D / 2, W / 2 + T, H, D / 2 + T),
  box('wall', -W / 2 - T, 0, -D / 2, -W / 2, H, D / 2),
  box('wall', W / 2, 0, -D / 2, W / 2 + T, H, D / 2),
];

/** Ряди амфітеатру: кожен наступний на 0.3 м вище (можна заходити без стрибка). */
export const TIER_RISE = 0.3;
export const TIER_FRONTS = [2, -2.4, -6.8, -11.2, -15.6];
/** Проходи між секторами столів. */
export const DESK_SEGMENTS: [number, number][] = [
  [-14, -9.5],
  [-7.5, -1],
  [1, 7.5],
  [9.5, 14],
];
export const DESK_DEPTH = 0.7;
export const DESK_HEIGHT = 0.85;

TIER_FRONTS.forEach((front, i) => {
  const top = TIER_RISE * (i + 1);
  boxes.push(box('tier', -W / 2, 0, -D / 2, front, top, D / 2));
  const dx1 = front - 0.5;
  for (const [z0, z1] of DESK_SEGMENTS) boxes.push(box('desk', dx1 - DESK_DEPTH, top, z0, dx1, top + DESK_HEIGHT, z1));
});

// Президія: сходинки, подіум, стіл головуючого.
export const PRESIDIUM = { x0: 16, top: 1.2, z: 9 };
boxes.push(box('stairs', 13, 0, -PRESIDIUM.z, 14, 0.3, PRESIDIUM.z));
boxes.push(box('stairs', 14, 0, -PRESIDIUM.z, 15, 0.6, PRESIDIUM.z));
boxes.push(box('stairs', 15, 0, -PRESIDIUM.z, 16, 0.9, PRESIDIUM.z));
boxes.push(box('presidium', PRESIDIUM.x0, 0, -PRESIDIUM.z, W / 2, PRESIDIUM.top, PRESIDIUM.z));
boxes.push(box('desk', 17.2, PRESIDIUM.top, -6, 18, PRESIDIUM.top + 0.95, 6));

// Трибуна для виступів.
boxes.push(box('tribune', 10.6, 0, -0.8, 11.8, 1.3, 0.8));

// Урядові ложі по боках президії.
boxes.push(box('lodge', 12.5, 0, 10.4, 19, 1.0, 11.1));
boxes.push(box('lodge', 12.5, 0, -11.1, 19, 1.0, -10.4));

// Колони.
for (const [x, z] of [
  [7, 13.2],
  [7, -13.2],
  [-6, 13.6],
  [-6, -13.6],
] as const) {
  boxes.push(box('pillar', x - 0.6, 0, z - 0.6, x + 0.6, H, z + 0.6));
}

const galleryY = TIER_RISE * TIER_FRONTS.length;
const spawns: Record<'red' | 'blue', Vec3[]> = {
  red: [
    { x: -19.5, y: galleryY, z: -11 },
    { x: -19.5, y: galleryY, z: -4 },
    { x: -19.5, y: galleryY, z: 4 },
    { x: -19.5, y: galleryY, z: 11 },
  ],
  blue: [
    { x: 20, y: PRESIDIUM.top, z: -6 },
    { x: 20, y: PRESIDIUM.top, z: -2 },
    { x: 20, y: PRESIDIUM.top, z: 2 },
    { x: 20, y: PRESIDIUM.top, z: 6 },
  ],
};

const waypoints: Vec3[] = [];
for (const x of [-19, -13.5, -9, -4.5, 0]) for (const z of [-8.5, 0, 8.5]) waypoints.push({ x, y: 0, z });
waypoints.push(
  { x: 6, y: 0, z: -6 },
  { x: 6, y: 0, z: 6 },
  { x: 9, y: 0, z: 0 },
  { x: 11, y: 0, z: -8 },
  { x: 11, y: 0, z: 8 },
  { x: 15, y: 0, z: -12.5 },
  { x: 15, y: 0, z: 12.5 },
  { x: 19.5, y: 0, z: -3 },
  { x: 19.5, y: 0, z: 3 },
);

export const RADA: MapData = {
  id: 'rada',
  name: 'Потужна Рада',
  size: { x: W, z: D },
  wallHeight: H,
  boxes,
  spawns,
  waypoints,
};
