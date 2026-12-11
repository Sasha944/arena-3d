import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DESK_SEGMENTS, PRESIDIUM, TIER_FRONTS, TIER_RISE, type MapData, type WorldBox } from '@arena/shared';

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const carpetTex = canvasTexture(256, 256, (g, s) => {
  g.fillStyle = '#26428a';
  g.fillRect(0, 0, s, s);
  // Дрібний ворс і ромбики, як на килимі в залі.
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,20,0.06)';
    g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
  g.fillStyle = 'rgba(217,180,74,0.55)';
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const x = i * 64 + 32;
      const y = j * 64 + 32 + (i % 2) * 32;
      g.beginPath();
      g.moveTo(x, y - 4);
      g.lineTo(x + 4, y);
      g.lineTo(x, y + 4);
      g.lineTo(x - 4, y);
      g.fill();
    }
});

const woodTex = canvasTexture(256, 256, (g, s) => {
  const grad = g.createLinearGradient(0, 0, s, s);
  grad.addColorStop(0, '#8c5430');
  grad.addColorStop(1, '#7a4526');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(${50 + Math.random() * 30},${22 + Math.random() * 16},8,${0.18 + Math.random() * 0.2})`;
    g.lineWidth = 1 + Math.random() * 2.5;
    const y = Math.random() * s;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(s / 3, y + Math.random() * 10 - 5, (2 * s) / 3, y + Math.random() * 10 - 5, s, y);
    g.stroke();
  }
  // Філенка: світла фаска зверху-зліва, темна знизу-справа.
  g.strokeStyle = 'rgba(255,210,160,0.25)';
  g.lineWidth = 4;
  g.strokeRect(14, 14, s - 28, s - 28);
  g.strokeStyle = 'rgba(40,18,6,0.55)';
  g.lineWidth = 3;
  g.strokeRect(19, 19, s - 38, s - 38);
  g.strokeStyle = '#4a2810';
  g.lineWidth = 4;
  g.strokeRect(2, 2, s - 4, s - 4);
});

/** Стіна на всю висоту: внизу дерев'яні філенки, вище кремова штукатурка, під стелею карниз. */
const wallTex = canvasTexture(512, 512, (g, s) => {
  const plaster = g.createLinearGradient(0, 0, 0, s);
  plaster.addColorStop(0, '#e6d6b4');
  plaster.addColorStop(0.7, '#f1e5c9');
  g.fillStyle = plaster;
  g.fillRect(0, 0, s, s);
  // Великі неглибокі панелі на штукатурці.
  g.strokeStyle = 'rgba(150,120,80,0.35)';
  g.lineWidth = 3;
  g.strokeRect(s * 0.08, s * 0.16, s * 0.34, s * 0.42);
  g.strokeRect(s * 0.58, s * 0.16, s * 0.34, s * 0.42);
  // Карниз під стелею.
  g.fillStyle = '#d6c29a';
  g.fillRect(0, 0, s, s * 0.06);
  g.fillStyle = '#bfa77a';
  g.fillRect(0, s * 0.06, s, 6);
  g.fillStyle = '#c9a23c';
  g.fillRect(0, s * 0.075, s, 3);
  // Дерев'яні панелі знизу (~третина висоти).
  const top = s * 0.68;
  const wood = g.createLinearGradient(0, top, 0, s);
  wood.addColorStop(0, '#7b4524');
  wood.addColorStop(1, '#5e321a');
  g.fillStyle = wood;
  g.fillRect(0, top, s, s - top);
  for (const x0 of [0, s / 2]) {
    g.fillStyle = 'rgba(255,200,150,0.08)';
    g.fillRect(x0 + 18, top + 22, s / 2 - 36, s - top - 52);
    g.strokeStyle = 'rgba(255,205,160,0.3)';
    g.lineWidth = 3;
    g.strokeRect(x0 + 18, top + 22, s / 2 - 36, s - top - 52);
    g.strokeStyle = 'rgba(30,12,4,0.6)';
    g.strokeRect(x0 + 24, top + 28, s / 2 - 48, s - top - 64);
  }
  g.fillStyle = '#4a2810';
  g.fillRect(0, s - 16, s, 16);
  g.fillStyle = '#c9a23c';
  g.fillRect(0, top - 5, s, 5);
  g.fillStyle = '#4a2810';
  g.fillRect(0, top, s, 6);
});

const marbleTex = canvasTexture(256, 256, (g, s) => {
  g.fillStyle = '#ece6da';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 22; i++) {
    g.strokeStyle = `rgba(${140 + Math.random() * 30},${125 + Math.random() * 20},${105 + Math.random() * 20},${0.2 + Math.random() * 0.25})`;
    g.lineWidth = 0.5 + Math.random() * 1.8;
    g.beginPath();
    let x = Math.random() * s;
    g.moveTo(x, 0);
    for (let y = 0; y <= s; y += 32) {
      x += Math.random() * 30 - 15;
      g.lineTo(x, y);
    }
    g.stroke();
  }
});

/** Скло купола: світле небо, радіальні ребра та кільця рами. */
const glassTex = canvasTexture(512, 256, (g, w, h) => {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#f4fbff');
  sky.addColorStop(1, '#a9d4f2');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#f7f1e2';
  g.lineWidth = 5;
  for (let i = 0; i <= 24; i++) {
    g.beginPath();
    g.moveTo((i / 24) * w, 0);
    g.lineTo((i / 24) * w, h);
    g.stroke();
  }
  for (const v of [0.3, 0.55, 0.78]) {
    g.beginPath();
    g.moveTo(0, v * h);
    g.lineTo(w, v * h);
    g.stroke();
  }
  g.fillStyle = '#efe4c8';
  g.fillRect(0, h - 14, w, 14);
}, false);
glassTex.wrapS = THREE.RepeatWrapping;

const featherTex = canvasTexture(64, 64, (g, s) => {
  g.translate(s / 2, s / 2);
  g.rotate(0.5);
  g.fillStyle = '#ff8fc4';
  g.beginPath();
  g.ellipse(0, 0, s * 0.42, s * 0.14, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#ffd6ea';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-s * 0.42, 0);
  g.lineTo(s * 0.42, 0);
  g.stroke();
}, false);

/** Геометрія боксу з UV у метрах: однаковий масштаб текстури на всіх боксах. */
export function boxGeometryWorldUV(sx: number, sy: number, sz: number, tile: number) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const dims: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ];
  for (let f = 0; f < 6; f++) {
    const [u, v] = dims[f]!;
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * u) / tile, (uv.getY(idx) * v) / tile);
    }
  }
  uv.needsUpdate = true;
  return g;
}

const lam = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial(o);

export interface WorldHandle {
  setVote(za: number, proty: number): void;
  /** Анімація світу (сніг тощо), щокадру. */
  update?(dt: number, camera: THREE.Camera): void;
}

export function buildWorld(scene: THREE.Scene, map: MapData): WorldHandle {
  const carpet = lam({ map: carpetTex });
  const wood = lam({ map: woodTex });
  const woodDark = lam({ map: woodTex, color: 0x8a6a55 });
  const wall = lam({ map: wallTex });
  const marble = lam({ map: marbleTex });
  const deskTop = lam({ map: woodTex, color: 0xb08060 });
  const gold = lam({ color: 0xd4ac48, emissive: 0x3a2a08 });
  const cream = new THREE.MeshBasicMaterial({ color: 0xe4d5b3 });
  // Порядок граней BoxGeometry: +x, -x, +y, -y, +z, -z.
  const topCarpet = [woodDark, woodDark, carpet, woodDark, woodDark, woodDark];
  const mats: Partial<Record<WorldBox['kind'], THREE.Material | THREE.Material[]>> = {
    floor: carpet,
    wall,
    pillar: marble,
    tier: topCarpet,
    stairs: topCarpet,
    presidium: topCarpet,
    desk: [wood, wood, deskTop, wood, wood, wood],
    tribune: [wood, wood, deskTop, wood, wood, wood],
    lodge: [wood, wood, deskTop, wood, wood, wood],
  };
  const tiles: Partial<Record<WorldBox['kind'], number>> = { floor: 2.5, wall: 7, pillar: 1.5, tier: 2.5, stairs: 2.5, presidium: 2.5, desk: 1.2, tribune: 1.2, lodge: 1.2 };

  const group = new THREE.Group();
  for (const b of map.boxes) {
    const sx = b.max.x - b.min.x;
    const sy = b.max.y - b.min.y;
    const sz = b.max.z - b.min.z;
    if (b.kind === 'pillar') {
      // Колізія — бокс, а малюємо круглу мармурову колону.
      group.add(column((b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2, Math.min(sx, sz) / 2, map.wallHeight, marble, cream));
      continue;
    }
    const geo = boxGeometryWorldUV(sx, sy, sz, tiles[b.kind] ?? 2);
    if (b.kind === 'wall') {
      // Текстура стіни по висоті — один раз на всю висоту.
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) > 0.01 ? 1 : 0);
    }
    const mesh = new THREE.Mesh(geo, mats[b.kind] ?? wall);
    mesh.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }

  const hx = map.size.x / 2;
  const hz = map.size.z / 2;
  const H = map.wallHeight;

  // --- Напівколони вздовж стін (декор, без колізій: втоплені в стіну) ---
  for (const x of [-17, -11.5, 1.5, 13, 18.5]) for (const side of [-1, 1]) group.add(column(x, side * (hz - 0.15), 0.42, H, marble, cream));
  for (const z of [-11, 11]) group.add(column(-hx + 0.15, z, 0.42, H, marble, cream));
  for (const z of [-4.8, 4.8, -12, 12]) group.add(column(hx - 0.15, z, 0.45, H, marble, cream));

  // --- Крісла депутатів: м'які сині, з високою спинкою (інстансами) ---
  const chairs: THREE.Matrix4[] = [];
  TIER_FRONTS.forEach((front, i) => {
    const top = TIER_RISE * (i + 1);
    for (const [z0, z1] of DESK_SEGMENTS) for (let z = z0 + 0.55; z < z1 - 0.2; z += 1.1) chairs.push(new THREE.Matrix4().makeTranslation(front - 1.8, top, z));
  });
  const backGeo = new THREE.BoxGeometry(0.2, 0.9, 0.66).translate(0, 0.45, 0);
  backGeo.rotateZ(0.12);
  backGeo.translate(-0.32, 0.42, 0);
  const upholstery = mergeGeometries([
    new THREE.BoxGeometry(0.66, 0.2, 0.66).translate(0, 0.46, 0),
    backGeo,
    new THREE.BoxGeometry(0.5, 0.12, 0.1).translate(0, 0.66, 0.33),
    new THREE.BoxGeometry(0.5, 0.12, 0.1).translate(0, 0.66, -0.33),
  ])!;
  const chairBase = mergeGeometries([
    new THREE.CylinderGeometry(0.05, 0.05, 0.36, 8).translate(0, 0.18, 0),
    new THREE.CylinderGeometry(0.28, 0.3, 0.05, 12).translate(0, 0.025, 0),
    new THREE.BoxGeometry(0.06, 0.22, 0.06).translate(0, 0.55, 0.33),
    new THREE.BoxGeometry(0.06, 0.22, 0.06).translate(0, 0.55, -0.33),
  ])!;
  for (const [geo, mat] of [
    [upholstery, lam({ color: 0x2f4fa8 })],
    [chairBase, lam({ color: 0x2a2a30 })],
  ] as const) {
    const inst = new THREE.InstancedMesh(geo, mat, chairs.length);
    chairs.forEach((m, k) => inst.setMatrixAt(k, m));
    group.add(inst);
  }
  // Монітори й мікрофони на столах.
  const monitors: THREE.Matrix4[] = [];
  TIER_FRONTS.forEach((front, i) => {
    const top = TIER_RISE * (i + 1) + 0.85;
    for (const [z0, z1] of DESK_SEGMENTS) for (let z = z0 + 0.55; z < z1 - 0.2; z += 2.2) monitors.push(new THREE.Matrix4().makeTranslation(front - 0.95, top + 0.04, z));
  });
  const monGeo = mergeGeometries([
    new THREE.BoxGeometry(0.22, 0.03, 0.34).translate(0, 0.015, 0),
    new THREE.BoxGeometry(0.02, 0.18, 0.02).translate(0.05, 0.1, 0.12),
  ])!;
  const mon = new THREE.InstancedMesh(monGeo, lam({ color: 0x1a1d22 }), monitors.length);
  monitors.forEach((m, k) => mon.setMatrixAt(k, m));
  group.add(mon);

  // --- Килим: золоті смуги вздовж центрального проходу й рамка ---
  const stripe = (x0: number, x1: number, z: number, w = 0.08) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, w), gold);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, 0.006, z);
    group.add(m);
  };
  stripe(2.3, 13, 1.25);
  stripe(2.3, 13, -1.25);
  stripe(2.3, 13, 9.2, 0.06);
  stripe(2.3, 13, -9.2, 0.06);

  // --- Розкидане рожеве пір'я (наслідки попередніх засідань) ---
  const feathers = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.28, 0.28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: featherTex, transparent: true, depthWrite: false, alphaTest: 0.1 }),
    90,
  );
  const fm = new THREE.Matrix4();
  const fq = new THREE.Quaternion();
  for (let k = 0; k < 90; k++) {
    const x = 2.6 + Math.random() * 10;
    const z = (Math.random() - 0.5) * 18;
    fq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2);
    fm.compose(new THREE.Vector3(x, 0.01 + k * 0.00002, z), fq, new THREE.Vector3().setScalar(0.7 + Math.random() * 0.6));
    feathers.setMatrixAt(k, fm);
  }
  group.add(feathers);

  // --- Президія: прапор між колонами, напис, крісло головуючого ---
  const wallX = hx - 0.02;
  const flag = new THREE.Group();
  const blue = new THREE.Mesh(new THREE.PlaneGeometry(7, 2), new THREE.MeshBasicMaterial({ color: 0x2a66c8 }));
  const yellow = new THREE.Mesh(new THREE.PlaneGeometry(7, 2), new THREE.MeshBasicMaterial({ color: 0xf6c625 }));
  blue.position.y = 1;
  yellow.position.y = -1;
  flag.add(blue, yellow);
  flag.position.set(wallX, 4.6, 0);
  flag.rotation.y = -Math.PI / 2;
  group.add(flag);

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(7.6, 1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      map: canvasTexture(1024, 136, (g, w, h) => {
        const grad = g.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#7a4a26');
        grad.addColorStop(1, '#4e2b13');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#c9a23c';
        g.lineWidth = 8;
        g.strokeRect(6, 6, w - 12, h - 12);
        g.fillStyle = '#f0d38a';
        g.font = 'bold 80px Georgia, serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('ПОТУЖНА РАДА', w / 2, h / 2 + 4);
      }, false),
    }),
  );
  sign.position.set(wallX - 0.01, 6.6, 0);
  sign.rotation.y = -Math.PI / 2;
  group.add(sign);

  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.7, 1), lam({ color: 0x1f3c8f }));
  chairBack.position.set(19.3, PRESIDIUM.top + 0.85, 0);
  group.add(chairBack);

  // Мікрофони на трибуні.
  for (const dz of [-0.25, 0.25]) {
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.5), lam({ color: 0x222222 }));
    mic.position.set(11.0, 1.5, dz);
    mic.rotation.z = 0.45;
    mic.rotation.x = -dz;
    group.add(mic);
  }

  // --- Табло голосування на бокових стінах (у дерев'яних рамах) ---
  const boardCanvas = document.createElement('canvas');
  boardCanvas.width = 512;
  boardCanvas.height = 256;
  const boardTex = new THREE.CanvasTexture(boardCanvas);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  const drawBoard = (za: number, proty: number) => {
    const g = boardCanvas.getContext('2d')!;
    const bg = g.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, '#0f1d3a');
    bg.addColorStop(1, '#08101f');
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#9fb3d9';
    g.font = 'bold 30px monospace';
    g.textAlign = 'center';
    g.fillText('ГОЛОСУВАННЯ', 256, 44);
    g.font = 'bold 54px monospace';
    g.fillStyle = '#ff6b6b';
    g.fillText(`ЗА: ${za}`, 140, 130);
    g.fillStyle = '#6ea0ff';
    g.fillText(`ПРОТИ: ${proty}`, 360, 130);
    const passed = za > proty;
    g.fillStyle = passed ? '#5dff8a' : za === proty ? '#ffd54a' : '#ff5d5d';
    g.font = 'bold 30px monospace';
    g.fillText(za === proty ? 'НЕМАЄ КВОРУМУ' : passed ? 'РІШЕННЯ ПРИЙНЯТО' : 'НЕ ПРИЙНЯТО', 256, 210);
    boardTex.needsUpdate = true;
  };
  drawBoard(0, 0);
  const boardMat = new THREE.MeshBasicMaterial({ map: boardTex });
  for (const x of [7.2, -14.2])
    for (const side of [-1, 1]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3, 0.2), wood);
      frame.position.set(x, 5, side * (hz - 0.1));
      group.add(frame);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.5), boardMat);
      board.position.set(x, 5, side * (hz - 0.21));
      board.rotation.y = side > 0 ? Math.PI : 0;
      group.add(board);
    }

  // --- Стеля з отвором і скляним куполом ---
  const domeX = -1;
  const domeR = 7;
  const shape = new THREE.Shape();
  shape.moveTo(-hx, -hz);
  shape.lineTo(hx, -hz);
  shape.lineTo(hx, hz);
  shape.lineTo(-hx, hz);
  shape.lineTo(-hx, -hz);
  const hole = new THREE.Path();
  hole.absarc(domeX, 0, domeR, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const ceiling = new THREE.Mesh(new THREE.ShapeGeometry(shape, 48), new THREE.MeshBasicMaterial({ color: 0xdccdaa, side: THREE.DoubleSide }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  group.add(ceiling);
  // Ступінчасті кільця ліпнини навколо купола.
  for (const [r0, r1, y, c] of [
    [domeR, domeR + 0.6, H - 0.25, 0xf1e6cc],
    [domeR + 0.6, domeR + 1.4, H - 0.12, 0xe4d5b3],
  ] as const) {
    const ringM = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 64), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
    ringM.rotation.x = Math.PI / 2;
    ringM.position.set(domeX, y, 0);
    group.add(ringM);
  }
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(domeR, domeR, 0.25, 64, 1, true), new THREE.MeshBasicMaterial({ color: 0xcdbb94, side: THREE.DoubleSide }));
  rim.position.set(domeX, H - 0.125, 0);
  group.add(rim);
  const goldRing = new THREE.Mesh(new THREE.TorusGeometry(domeR + 0.05, 0.08, 6, 64), gold);
  goldRing.rotation.x = Math.PI / 2;
  goldRing.position.set(domeX, H - 0.27, 0);
  group.add(goldRing);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(domeR, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: glassTex, side: THREE.BackSide }),
  );
  dome.scale.y = 0.42;
  dome.position.set(domeX, H, 0);
  group.add(dome);
  // Промінь світла з купола.
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(domeR * 0.85, domeR * 1.05, H, 40, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff4d6, transparent: true, opacity: 0.05, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
  );
  shaft.position.set(domeX, H / 2, 0);
  group.add(shaft);

  // Карниз по периметру під стелею.
  const corniceMat = new THREE.MeshBasicMaterial({ color: 0xd6c39b });
  for (const [x, z, sx, sz] of [
    [0, -hz + 0.2, map.size.x, 0.4],
    [0, hz - 0.2, map.size.x, 0.4],
    [-hx + 0.2, 0, 0.4, map.size.z],
    [hx - 0.2, 0, 0.4, map.size.z],
  ] as const) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.35, sz), corniceMat);
    c.position.set(x, H - 0.18, z);
    group.add(c);
  }

  scene.add(group);

  // Освітлення: тепле, яскраве, «денне з купола». Без тіней.
  scene.add(new THREE.HemisphereLight(0xfff3dc, 0x6a5440, 2.1));
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.5);
  sun.position.set(-2, 20, 6);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffe2b8, 0.5);
  fill.position.set(20, 6, -8);
  scene.add(fill);
  scene.background = new THREE.Color(0xd8c8a6);
  scene.fog = new THREE.Fog(0xd8c8a6, 55, 110);

  return { setVote: drawBoard };
}

/** Мармурова колона з базою та капітеллю (одна геометрія на колону). */
function column(x: number, z: number, r: number, h: number, marble: THREE.Material, trim: THREE.Material) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.9, r, h - 1.1, 20), marble);
  shaft.position.y = 0.5 + (h - 1.1) / 2;
  const base = new THREE.Mesh(
    mergeGeometries([
      new THREE.BoxGeometry(r * 2.6, 0.22, r * 2.6).translate(0, 0.11, 0),
      new THREE.CylinderGeometry(r * 1.15, r * 1.25, 0.28, 20).translate(0, 0.36, 0),
    ])!,
    trim,
  );
  const cap = new THREE.Mesh(
    mergeGeometries([
      new THREE.CylinderGeometry(r * 1.25, r * 0.9, 0.35, 20).translate(0, h - 0.6 + 0.175, 0),
      new THREE.BoxGeometry(r * 2.7, 0.25, r * 2.7).translate(0, h - 0.25 + 0.125, 0),
    ])!,
    trim,
  );
  g.add(shaft, base, cap);
  g.position.set(x, 0, z);
  return g;
}

/** Текстура м'якої тіні-плями під персонажем (замість реальних тіней). */
export const blobTexture = canvasTexture(64, 64, (g, s) => {
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
}, false);
