import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, DRIFTS, KIOSKS, MONUMENT, POSTS, XMAS_TREE, type MapData } from '@arena/shared';
import { boxGeometryWorldUV, canvasTexture, type WorldHandle } from './World';
import { IS_TOUCH } from './TouchControls';

/**
 * «Майдан» — зимова нічна мультяшна площа як у заставці:
 * біла колона із золотим ангелом, велика ялинка з вогниками, гірлянди з червоними бантами,
 * будинки з теплими вікнами, ярмаркові ятки, замети, сніг (у світі й на «об'єктиві»).
 */

const rnd = mulberry(7);

const pavingTex = canvasTexture(512, 512, (g, s) => {
  g.fillStyle = '#8e9ab0';
  g.fillRect(0, 0, s, s);
  // Бруківка: ряди каменів зі зсувом.
  const rows = 8;
  const h = s / rows;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * h * 0.6;
    for (let x = -h; x < s + h; x += h * 1.2) {
      const l = 132 + rnd() * 26;
      g.fillStyle = `rgb(${l - 8},${l},${l + 18})`;
      g.fillRect(x + off + 2, r * h + 2, h * 1.2 - 4, h - 4);
    }
  }
  // Сніжні латки.
  for (let i = 0; i < 26; i++) {
    const x = rnd() * s;
    const y = rnd() * s;
    const r = 10 + rnd() * 46;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(240,246,255,0.95)');
    grad.addColorStop(0.6, 'rgba(232,240,255,0.6)');
    grad.addColorStop(1, 'rgba(232,240,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
});

/** Фасад: 4 «прольоти» × 4 поверхи на текстуру (16 × 14 м), вікна світяться випадково. */
function facadeTex(wall: string, trim: string, seed: number) {
  const r = mulberry(seed);
  return canvasTexture(512, 448, (g, w, h) => {
    g.fillStyle = wall;
    g.fillRect(0, 0, w, h);
    const fw = w / 4;
    const fh = h / 4;
    for (let fy = 0; fy < 4; fy++) {
      // Міжповерховий карниз.
      g.fillStyle = trim;
      g.fillRect(0, fy * fh, w, 6);
      for (let fx = 0; fx < 4; fx++) {
        const x = fx * fw + fw * 0.3;
        const y = fy * fh + fh * 0.22;
        const ww = fw * 0.4;
        const wh = fh * 0.58;
        // Пілястри між вікнами.
        g.fillStyle = trim;
        g.fillRect(fx * fw, fy * fh, 7, fh);
        // Наличник.
        g.fillRect(x - 6, y - 10, ww + 12, wh + 16);
        const lit = r() < 0.62;
        if (lit) {
          const grad = g.createLinearGradient(0, y, 0, y + wh);
          grad.addColorStop(0, '#ffe7a8');
          grad.addColorStop(1, '#ffb64e');
          g.fillStyle = grad;
        } else g.fillStyle = r() < 0.5 ? '#26324f' : '#33426a';
        g.fillRect(x, y, ww, wh);
        // Рами.
        g.fillStyle = 'rgba(60,40,30,0.85)';
        g.fillRect(x + ww / 2 - 2, y, 4, wh);
        g.fillRect(x, y + wh * 0.35, ww, 4);
        // Сніг на підвіконні.
        g.fillStyle = '#f4f8ff';
        g.fillRect(x - 8, y + wh + 2, ww + 16, 6);
      }
    }
  });
}

const woodTex = canvasTexture(256, 256, (g, s) => {
  g.fillStyle = '#8a5a34';
  g.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 32) {
    g.fillStyle = y % 64 ? '#7a4c2a' : '#946240';
    g.fillRect(0, y, s, 30);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, y + 30, s, 2);
  }
});

const skyTex = canvasTexture(1024, 512, (g, w, h) => {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#060c24');
  grad.addColorStop(0.45, '#13245a');
  grad.addColorStop(0.62, '#2f4a8a');
  grad.addColorStop(0.75, '#4b67a6');
  grad.addColorStop(1, '#2a3a66');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 600; i++) {
    const y = Math.pow(rnd(), 1.6) * h * 0.58;
    const a = 0.3 + rnd() * 0.7;
    g.fillStyle = `rgba(255,255,255,${a})`;
    g.fillRect(rnd() * w, y, rnd() < 0.1 ? 2 : 1, rnd() < 0.1 ? 2 : 1);
  }
}, false);

/** Детальна сніжинка (шість променів з гілочками) — для снігу і «на об'єктиві». */
function drawFlake(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, alpha = 1) {
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = `rgba(255,255,255,${alpha})`;
  g.lineCap = 'round';
  g.lineWidth = Math.max(1, r * 0.09);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -r);
    for (const k of [0.4, 0.68]) {
      g.moveTo(0, -r * k);
      g.lineTo(r * 0.22, -r * (k + 0.17));
      g.moveTo(0, -r * k);
      g.lineTo(-r * 0.22, -r * (k + 0.17));
    }
    g.stroke();
  }
  g.fillStyle = `rgba(255,255,255,${alpha})`;
  g.beginPath();
  g.arc(0, 0, r * 0.14, 0, Math.PI * 2);
  g.fill();
  g.restore();
}
const flakeTex = canvasTexture(64, 64, (g, s) => {
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  drawFlake(g, s / 2, s / 2, s * 0.42);
}, false);
const dotTex = canvasTexture(32, 32, (g, s) => {
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
}, false);

const lam = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial(o);

export function buildMaidan(scene: THREE.Scene, map: MapData, host: HTMLElement, opts: { noSnow?: boolean } = {}): WorldHandle {
  const group = new THREE.Group();
  const snowMat = lam({ color: 0xf2f6ff, emissive: 0x1c2440 });
  const marble = lam({ color: 0xf1ede4, emissive: 0x1a1d2a });
  const stone = lam({ color: 0xc9ccd6, emissive: 0x12151f });
  const gold = new THREE.MeshPhongMaterial({ color: 0xe0a92e, emissive: 0x6a3f00, specular: 0xfff0b0, shininess: 60 });
  const roofMat = lam({ color: 0x3b4660 });
  const trimMat = lam({ color: 0xece3cf, emissive: 0x151820 });

  // ── Земля ───────────────────────────────────────────
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.size.x + 24, map.size.z + 24), new THREE.MeshPhongMaterial({ map: pavingTex, specular: 0x8899cc, shininess: 30 }));
  ground.rotation.x = -Math.PI / 2;
  (pavingTex as THREE.Texture).repeat.set((map.size.x + 24) / 5, (map.size.z + 24) / 5);
  group.add(ground);
  // Сніговий бордюр уздовж будинків.
  const hx = map.size.x / 2;
  const hz = map.size.z / 2;
  for (const [x, z, sx, sz] of [
    [0, -hz + 0.9, map.size.x, 1.8],
    [0, hz - 0.9, map.size.x, 1.8],
    [-hx + 0.9, 0, 1.8, map.size.z],
    [hx - 0.9, 0, 1.8, map.size.z],
  ] as const) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.25, sz), snowMat);
    m.position.set(x, 0.12, z);
    group.add(m);
  }

  // ── Будинки ─────────────────────────────────────────
  const facades = [
    lam({ map: facadeTex('#c9b48f', '#e9dcc0', 11), emissive: 0xffffff, emissiveMap: null }),
    lam({ map: facadeTex('#b9c2cf', '#e3e8ef', 23) }),
    lam({ map: facadeTex('#d4b89a', '#efe1cc', 37) }),
  ];
  // Вікна мають світитися вночі: емісія = та сама текстура, але приглушена.
  for (const f of facades) {
    f.emissiveMap = f.map;
    f.emissive = new THREE.Color(0x8a7a66);
  }
  BUILDINGS.forEach(([x0, z0, x1, z1, h], bi) => {
    // Ділимо квартал на окремі будинки різної висоти.
    const alongX = x1 - x0 > z1 - z0;
    const len = alongX ? x1 - x0 : z1 - z0;
    let p = 0;
    let k = 0;
    while (p < len - 0.1) {
      const seg = Math.min(len - p, 9 + ((bi * 7 + k * 5) % 7));
      const hh = h + (((bi + k) % 3) - 1) * 1.6;
      const sx = alongX ? seg : x1 - x0;
      const sz = alongX ? z1 - z0 : seg;
      const cx = alongX ? x0 + p + seg / 2 : (x0 + x1) / 2;
      const cz = alongX ? (z0 + z1) / 2 : z0 + p + seg / 2;
      const geo = facadeGeometry(sx, hh, sz);
      const mesh = new THREE.Mesh(geo, facades[(bi + k) % facades.length]);
      mesh.position.set(cx, hh / 2, cz);
      group.add(mesh);
      // Дах і сніг на ньому, карниз.
      const roof = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.3, 0.9, sz + 0.3), roofMat);
      roof.position.set(cx, hh + 0.45, cz);
      const snowTop = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.4, 0.35, sz + 0.4), snowMat);
      snowTop.position.set(cx, hh + 1.05, cz);
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.7, 0.45, sz + 0.7), trimMat);
      cornice.position.set(cx, hh - 0.2, cz);
      group.add(roof, snowTop, cornice);
      p += seg;
      k++;
    }
  });
  // Головна будівля за колоною: портик із колонами і фронтоном.
  {
    const z = -hz + 0.35;
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 12, 14), trimMat);
      c.position.set(-7.5 + i * 3, 6, z);
      group.add(c);
    }
    const ent = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 1.6), trimMat);
    ent.position.set(0, 12.6, z);
    const tri = new THREE.Shape();
    tri.moveTo(-10.5, 0);
    tri.lineTo(10.5, 0);
    tri.lineTo(0, 4.2);
    tri.lineTo(-10.5, 0);
    const ped = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 1.4, bevelEnabled: false }), trimMat);
    ped.position.set(0, 13.2, z - 0.7);
    // Сніг на скатах фронтону.
    const pedSnow = new THREE.Group();
    for (const sgn of [-1, 1]) {
      const sl = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.28, 1.7), snowMat);
      sl.position.set(sgn * 5.25, 13.2 + 2.2, z);
      sl.rotation.z = -sgn * Math.atan2(4.2, 10.5);
      pedSnow.add(sl);
    }
    // Годинник на фронтоні.
    const clock = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32), new THREE.MeshBasicMaterial({ color: 0xfff2c8 }));
    clock.position.set(0, 14.6, z + 0.72);
    group.add(ent, ped, pedSnow, clock);
  }

  // ── Монумент ────────────────────────────────────────
  const M = MONUMENT;
  M.steps.forEach((s, i) => {
    const y = M.stepH * (i + 1);
    const st = new THREE.Mesh(new THREE.BoxGeometry(s, M.stepH, s), stone);
    st.position.set(M.x, y - M.stepH / 2, M.z);
    const sn = new THREE.Mesh(new THREE.BoxGeometry(s - 0.1, 0.06, s - 0.1), snowMat);
    sn.position.set(M.x, y + 0.03, M.z);
    group.add(st, sn);
  });
  const plinthTop = M.stepH * M.steps.length;
  const ped = new THREE.Mesh(new THREE.BoxGeometry(M.pedestal, M.pedestalH, M.pedestal), marble);
  ped.position.set(M.x, plinthTop + M.pedestalH / 2, M.z);
  group.add(ped);
  // Карнизи постаменту.
  for (const [y, s] of [
    [plinthTop + 0.2, M.pedestal + 0.4],
    [plinthTop + M.pedestalH - 0.15, M.pedestal + 0.5],
  ] as const) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(s, 0.35, s), marble);
    c.position.set(M.x, y, M.z);
    group.add(c);
  }
  // Золоті арки-ніші на чотирьох гранях.
  const archShape = new THREE.Shape();
  archShape.moveTo(-0.9, 0);
  archShape.lineTo(-0.9, 1.6);
  archShape.absarc(0, 1.6, 0.9, Math.PI, 0, true);
  archShape.lineTo(0.9, 0);
  archShape.lineTo(-0.9, 0);
  const archGeo = new THREE.ShapeGeometry(archShape, 16);
  for (let i = 0; i < 4; i++) {
    const a = new THREE.Mesh(archGeo, gold);
    const ang = (i * Math.PI) / 2;
    a.position.set(M.x + Math.sin(ang) * (M.pedestal / 2 + 0.02), plinthTop + 0.8, M.z + Math.cos(ang) * (M.pedestal / 2 + 0.02));
    a.rotation.y = ang;
    group.add(a);
  }
  // Колона з кільцями і капітеллю.
  const colBase = plinthTop + M.pedestalH;
  const col = new THREE.Mesh(new THREE.CylinderGeometry(M.columnR * 0.85, M.columnR, M.columnH, 24), marble);
  col.position.set(M.x, colBase + M.columnH / 2, M.z);
  group.add(col);
  for (const k of [0.02, 0.33, 0.66]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(M.columnR * (1 - k * 0.15) + 0.04, 0.12, 8, 24), marble);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(M.x, colBase + M.columnH * k + 0.2, M.z);
    group.add(ring);
  }
  const capTop = colBase + M.columnH;
  const cap = new THREE.Mesh(
    mergeGeometries([new THREE.CylinderGeometry(1.5, M.columnR * 0.85, 0.9, 24).translate(0, 0.45, 0), new THREE.BoxGeometry(3.2, 0.5, 3.2).translate(0, 1.15, 0), new THREE.CylinderGeometry(0.9, 1.1, 1.2, 20).translate(0, 2, 0)])!,
    marble,
  );
  cap.position.set(M.x, capTop, M.z);
  group.add(cap);
  const angel = makeAngel(gold);
  angel.position.set(M.x, capTop + 2.6, M.z);
  angel.rotation.y = Math.PI * 0.05;
  group.add(angel);

  // ── Ялинка ─────────────────────────────────────────
  const T = XMAS_TREE;
  const treeGroup = new THREE.Group();
  treeGroup.position.set(T.x, 0, T.z);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 2, 10), lam({ color: 0x5a3820 }));
  trunk.position.y = 1;
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 0.7, 8), lam({ color: 0xb3261e, emissive: 0x2a0503 }));
  stand.position.y = 0.35;
  treeGroup.add(trunk, stand);
  // Пухнасті яруси: конуси з «рваними» вершинами і сніжком на кінчиках (кольори вершин).
  const green = lam({ vertexColors: true, emissive: 0x041a0c, flatShading: true, side: THREE.DoubleSide });
  const layers = 8;
  const cones: { y: number; h: number; r: number }[] = [];
  const treeGeos: THREE.BufferGeometry[] = [];
  const cTmp = new THREE.Color();
  for (let i = 0; i < layers; i++) {
    const k = i / layers;
    const r = T.r * (1 - k * 0.86);
    const h = 3.2 - k * 1.3;
    const y = 1.3 + i * ((T.h - 2.6) / layers);
    cones.push({ y, h, r });
    const geo = new THREE.ConeGeometry(r, h, 22, 3, true).toNonIndexed();
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      const vy = pos.getY(v);
      const t = (vy + h / 2) / h; // 0 — низ ярусу, 1 — верх
      const ang = Math.atan2(pos.getZ(v), pos.getX(v));
      // Зубчастий край гілок + випадкове «пухнастіння».
      const jag = 1 + (t < 0.05 ? 0.16 * Math.abs(Math.sin(ang * 11 + i)) : 0) + Math.sin(ang * 7 + vy * 5 + i * 2) * 0.06;
      pos.setX(v, pos.getX(v) * jag);
      pos.setZ(v, pos.getZ(v) * jag);
      if (t < 0.05) pos.setY(v, vy - 0.18 * Math.abs(Math.sin(ang * 11 + i)));
      const snowy = t > 0.03 && t < 0.14 && Math.sin(ang * 5 + i) > 0.45;
      cTmp.setHex(snowy ? 0xe6efff : t > 0.6 ? 0x2a8a50 : 0x1b6a3c);
      cols[v * 3] = cTmp.r;
      cols[v * 3 + 1] = cTmp.g;
      cols[v * 3 + 2] = cTmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.translate(0, y + h / 2, 0);
    treeGeos.push(geo);
  }
  treeGroup.add(new THREE.Mesh(mergeGeometries(treeGeos)!, green));
  // Вогники і кульки.
  const pts: THREE.Vector3[] = [];
  for (const c of cones)
    for (let i = 0; i < Math.round(c.r * 22); i++) {
      const t = rnd();
      const ang = rnd() * Math.PI * 2;
      const rr = c.r * (1 - t) * 0.98;
      pts.push(new THREE.Vector3(Math.cos(ang) * rr, c.y + t * c.h * 0.9, Math.sin(ang) * rr));
    }
  const bulbColors = [0xfff1b0, 0xffc04a, 0xff5a4a, 0x6ab4ff, 0x8aff8a, 0xffffff];
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshBasicMaterial({ toneMapped: false }), pts.length);
  const m4 = new THREE.Matrix4();
  const col3 = new THREE.Color();
  pts.forEach((p, i) => {
    bulbs.setMatrixAt(i, m4.makeTranslation(p.x, p.y, p.z));
    bulbs.setColorAt(i, col3.setHex(bulbColors[(rnd() * bulbColors.length) | 0]!));
  });
  treeGroup.add(bulbs);
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(0.26, 10, 8), new THREE.MeshPhongMaterial({ shininess: 90, specular: 0xffffff }), 90);
  const ballColors = [0xd32626, 0xe8b33a, 0xc9d3e6, 0x2f6fd6];
  for (let i = 0; i < 90; i++) {
    const c = cones[i % cones.length]!;
    const t = 0.15 + rnd() * 0.6;
    const ang = rnd() * Math.PI * 2;
    const rr = c.r * (1 - t) + 0.12;
    balls.setMatrixAt(i, m4.makeTranslation(Math.cos(ang) * rr, c.y + t * c.h * 0.85 - 0.2, Math.sin(ang) * rr));
    balls.setColorAt(i, col3.setHex(ballColors[i % ballColors.length]!));
  }
  treeGroup.add(balls);
  // Зірка на верхівці.
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.45 : 1.1;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const star = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape, { depth: 0.3, bevelEnabled: false }).center(), new THREE.MeshBasicMaterial({ color: 0xffd94a, toneMapped: false }));
  star.position.y = T.h + 0.6;
  treeGroup.add(star);
  const starGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, color: 0xffd98a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
  starGlow.scale.setScalar(5);
  starGlow.position.y = T.h + 0.6;
  treeGroup.add(starGlow);
  group.add(treeGroup);
  // Подарунки біля ялинки.
  for (const [dx, dz, sx, sy, sz, c] of [
    [-4.4, 3.2, 1.2, 1.1, 1.2, 0xc62828],
    [-3.2, 4.2, 0.9, 0.8, 0.9, 0x1e63c8],
    [3.8, 3.8, 1.4, 0.9, 1.0, 0x2e9b4a],
  ] as const) {
    const gb = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), lam({ color: c, emissive: 0x111111 }));
    gb.position.set(T.x + dx, sy / 2, T.z + dz);
    const rib1 = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.02, sy + 0.02, 0.16), gold);
    const rib2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, sy + 0.02, sz + 0.02), gold);
    rib1.position.copy(gb.position);
    rib2.position.copy(gb.position);
    group.add(gb, rib1, rib2);
  }

  // ── Ліхтарі та гірлянди з бантами ──────────────────
  const postMat = lam({ color: 0x1d2230 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0, toneMapped: false });
  const garlandPts: THREE.Vector3[] = [];
  const garlandTubes: THREE.BufferGeometry[] = [];
  const sag = (a: THREE.Vector3, b: THREE.Vector3, depth: number) => {
    const curve = new THREE.QuadraticBezierCurve3(a, new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2 - depth * 2, (a.z + b.z) / 2), b);
    garlandTubes.push(new THREE.TubeGeometry(curve, 20, 0.05, 4, false));
    const n = Math.floor(a.distanceTo(b) / 0.55);
    for (let i = 1; i < n; i++) garlandPts.push(curve.getPoint(i / n));
  };
  const colTop = new THREE.Vector3(M.x, colBase + 4.5, M.z);
  POSTS.forEach(([x, z], i) => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 5.4, 8), postMat);
    post.position.set(x, 2.7, z);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 8), lampMat);
    lamp.position.set(x, 5.6, z);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, color: 0xffcf80, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(2.6);
    halo.position.copy(lamp.position);
    group.add(post, lamp, halo);
    const top = new THREE.Vector3(x, 5.1, z);
    sag(colTop, top, 1.2);
    const [nx, nz] = POSTS[(i + 1) % POSTS.length]!;
    sag(top, new THREE.Vector3(nx, 5.1, nz), 0.8);
    // Червоний бант на стовпі.
    const bow = makeBow();
    bow.position.set(x, 5.05, z);
    bow.lookAt(M.x, 5.05, M.z);
    group.add(bow);
  });
  group.add(new THREE.Mesh(mergeGeometries(garlandTubes)!, lam({ color: 0x1f5a34 })));
  const gBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.08, 6, 4), new THREE.MeshBasicMaterial({ toneMapped: false }), garlandPts.length);
  garlandPts.forEach((p, i) => {
    gBulbs.setMatrixAt(i, m4.makeTranslation(p.x, p.y - 0.08, p.z));
    gBulbs.setColorAt(i, col3.setHex(i % 3 === 0 ? 0xff6a50 : 0xffe6a0));
  });
  group.add(gBulbs);

  // ── Ярмаркові ятки ─────────────────────────────────
  const wood = lam({ map: woodTex });
  const roofRed = lam({ color: 0x8e2a22, emissive: 0x1a0503 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffc06a, toneMapped: false });
  for (const [x, z, rot] of KIOSKS) {
    const k = new THREE.Group();
    const body = new THREE.Mesh(boxGeometryWorldUV(3.4, 2.3, 2.4, 2), wood);
    body.position.y = 1.15;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1), glowMat);
    win.position.set(0, 1.45, 1.21);
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3, 0.12, 0.5), wood);
    counter.position.set(0, 0.95, 1.4);
    k.add(body, win, counter);
    for (const s of [-1, 1]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 1.75), roofRed);
      roof.position.set(0, 2.75, s * 0.7);
      roof.rotation.x = s * 0.55;
      const sn = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.1, 1.6), snowMat);
      sn.position.set(0, 2.85, s * 0.66);
      sn.rotation.x = s * 0.55;
      k.add(roof, sn);
    }
    // Вогники по краю даху.
    for (let i = 0; i < 9; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 5, 4), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffe08a : 0xff6a4a, toneMapped: false }));
      b.position.set(-1.8 + i * 0.45, 2.25, 1.65);
      k.add(b);
    }
    k.position.set(x, 0, z);
    k.rotation.y = rot;
    group.add(k);
  }

  // ── Замети ─────────────────────────────────────────
  const driftGeos: THREE.BufferGeometry[] = [];
  for (const [x, z, sx, sz] of DRIFTS) {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const along = sx > sz;
      const t = (i + 0.5) / n - 0.5;
      const g = new THREE.SphereGeometry(1, 12, 8);
      g.scale(along ? sx * 0.42 : sx * 0.6, 1.05 + (i % 2) * 0.15, along ? sz * 0.6 : sz * 0.42);
      g.translate(x + (along ? t * sx * 0.8 : 0), 0.05, z + (along ? 0 : t * sz * 0.8));
      driftGeos.push(g);
    }
  }
  group.add(new THREE.Mesh(mergeGeometries(driftGeos)!, snowMat));

  // ── Табло голосування на лівому будинку ────────────
  const boardCanvas = document.createElement('canvas');
  boardCanvas.width = 512;
  boardCanvas.height = 256;
  const boardTex = new THREE.CanvasTexture(boardCanvas);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.5), new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false }));
  board.position.set(-hx + 0.15, 7.5, 2);
  board.rotation.y = Math.PI / 2;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.1, 9.6), lam({ color: 0x20242e }));
  frame.position.set(-hx + 0.05, 7.5, 2);
  group.add(frame, board);
  const drawBoard = (za: number, proty: number) => {
    const g = boardCanvas.getContext('2d')!;
    g.fillStyle = '#0b1230';
    g.fillRect(0, 0, 512, 256);
    g.font = '900 34px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#ffd54a';
    g.fillText('ПОТУЖНИЙ МАЙДАН', 256, 50);
    g.font = '900 92px system-ui, sans-serif';
    g.fillStyle = '#ff6b5b';
    g.fillText(String(za), 140, 180);
    g.fillStyle = '#6fb2ff';
    g.fillText(String(proty), 372, 180);
    g.font = '800 30px system-ui, sans-serif';
    g.fillStyle = '#ff6b5b';
    g.fillText('ЗА', 140, 228);
    g.fillStyle = '#6fb2ff';
    g.fillText('ПРОТИ', 372, 228);
    boardTex.needsUpdate = true;
  };
  drawBoard(0, 0);

  // ── Небо, туман, світло ────────────────────────────
  const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  group.add(sky);
  scene.add(group);
  scene.background = new THREE.Color(0x13245a);
  scene.fog = new THREE.Fog(0x22345e, 70, 190);
  scene.add(new THREE.HemisphereLight(0xb9ccff, 0x3a4664, 1.7));
  const moon = new THREE.DirectionalLight(0xd6e2ff, 1.0);
  moon.position.set(-12, 30, 18);
  scene.add(moon);
  const treeLight = new THREE.PointLight(0xffb45a, 45, 30, 1.6);
  treeLight.position.set(T.x - 4, 5, T.z + 7);
  const monLight = new THREE.PointLight(0xffd9a0, 22, 24, 1.6);
  monLight.position.set(M.x, 6, M.z + 9);
  const centerLight = new THREE.PointLight(0xffe2b0, 30, 30, 1.6);
  centerLight.position.set(-14, 6, 6);
  scene.add(treeLight, monLight, centerLight);

  // ── Сніг ───────────────────────────────────────────
  // Безпечний режим графіки — без снігу зовсім.
  const snow = opts.noSnow ? null : new SnowField(scene, IS_TOUCH ? 1400 : 3500, 70, 34, 0.11, 1.1);
  const nearSnow = opts.noSnow ? null : new SnowField(scene, 260, 9, 7, 0.05, 0.75);
  const lens = opts.noSnow ? null : new LensSnow(host);

  let t = 0;
  return {
    setVote: drawBoard,
    update(dt, camera) {
      t += dt;
      snow?.update(dt, camera.position, t);
      nearSnow?.update(dt, camera.position, t);
      lens?.update(dt);
      // Вогники ялинки мерехтять, зірка «дихає».
      starGlow.material.opacity = 0.65 + Math.sin(t * 2.2) * 0.2;
      treeLight.intensity = 42 + Math.sin(t * 7) * 3 + Math.sin(t * 13.3) * 2;
    },
  };
}

/** Фасад-бокс: UV у метрах (16 × 14 м на текстуру), дах — без текстури вікон. */
function facadeGeometry(sx: number, sy: number, sz: number) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const dims: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [0.01, 0.01],
    [0.01, 0.01],
    [sx, sy],
    [sx, sy],
  ];
  for (let f = 0; f < 6; f++) {
    const [u, v] = dims[f]!;
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * u) / 16, (uv.getY(idx) * v) / 14);
    }
  }
  return g;
}

/** Мультяшний золотий ангел з розкритими крилами (≈5 м). */
function makeAngel(gold: THREE.Material) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.85, 2.6, 14), gold);
  body.position.y = 1.3;
  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), gold);
  torso.scale.set(1, 1.2, 0.8);
  torso.position.y = 2.75;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), gold);
  head.position.y = 3.45;
  g.add(body, torso, head);
  // Руки вгору: у правій — гілка калини.
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.3, 8), gold);
    arm.position.set(s * 0.55, 3.35, 0.1);
    arm.rotation.z = -s * 0.5;
    g.add(arm);
  }
  const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), gold);
  branch.position.set(0.95, 4.4, 0.1);
  branch.rotation.z = -0.3;
  g.add(branch);
  // Крила — пір'ям-ромбами.
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.quadraticCurveTo(1.2, 1.6, 3.0, 2.2);
  wingShape.quadraticCurveTo(2.2, 1.2, 2.6, 0.6);
  wingShape.quadraticCurveTo(1.6, 0.4, 1.9, -0.6);
  wingShape.quadraticCurveTo(0.8, -0.3, 0, 0);
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.12, bevelEnabled: false });
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(wingGeo, gold);
    w.position.set(s * 0.2, 2.6, -0.35);
    w.scale.set(s, 1, 1);
    w.rotation.y = s * -0.35;
    g.add(w);
  }
  return g;
}

/** Червоний бант (дві петлі + хвостики). */
function makeBow() {
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: 0xd11f2a, emissive: 0x3a0306 });
  for (const s of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.07, 6, 12), red);
    loop.scale.set(1, 0.7, 0.6);
    loop.position.x = s * 0.2;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.45, 0.04), red);
    tail.position.set(s * 0.1, -0.28, 0);
    tail.rotation.z = s * 0.3;
    g.add(loop, tail);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), red);
  g.add(knot);
  return g;
}

/** Сніг: сніжинки в коробці навколо камери, падають, хитаються і «загортаються» по краях. */
class SnowField {
  private pts: THREE.Points;
  private pos: Float32Array;
  private seed: Float32Array;

  constructor(scene: THREE.Scene, private n: number, private span: number, private height: number, size: number, private speed: number) {
    this.pos = new Float32Array(n * 3);
    this.seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * span;
      this.pos[i * 3 + 1] = Math.random() * height;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * span;
      this.seed[i] = Math.random() * 100;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.pts = new THREE.Points(
      g,
      new THREE.PointsMaterial({ map: flakeTex, size, transparent: true, depthWrite: false, opacity: 0.95, sizeAttenuation: true, fog: true }),
    );
    // Сніжинка впритул до камери інакше роздувається на пів екрана (на Windows — до 1024 px).
    // Ближчі за 0.35 м ховаємо, решту обмежуємо 48 px.
    (this.pts.material as THREE.PointsMaterial).onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <logdepthbuf_vertex>',
        `gl_PointSize = min(gl_PointSize, 48.0);
        if (-mvPosition.z < 0.35) { gl_PointSize = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
        #include <logdepthbuf_vertex>`,
      );
    };
    this.pts.frustumCulled = false;
    scene.add(this.pts);
  }

  update(dt: number, cam: THREE.Vector3, t: number) {
    const p = this.pos;
    const half = this.span / 2;
    const baseY = Math.max(0, cam.y - this.height * 0.5);
    for (let i = 0; i < this.n; i++) {
      const s = this.seed[i]!;
      const k = i * 3;
      p[k] = p[k]! + Math.sin(t * 0.7 + s) * 0.35 * dt + 0.25 * dt;
      p[k + 1] = p[k + 1]! - this.speed * (0.7 + (s % 1) * 0.6) * dt;
      p[k + 2] = p[k + 2]! + Math.cos(t * 0.5 + s * 1.3) * 0.3 * dt;
      // Загортаємо навколо камери, щоб сніг завжди був поруч.
      if (p[k]! - cam.x > half) p[k] = p[k]! - this.span;
      else if (p[k]! - cam.x < -half) p[k] = p[k]! + this.span;
      if (p[k + 2]! - cam.z > half) p[k + 2] = p[k + 2]! - this.span;
      else if (p[k + 2]! - cam.z < -half) p[k + 2] = p[k + 2]! + this.span;
      if (p[k + 1]! < baseY - 0.5 || p[k + 1]! < 0) p[k + 1] = baseY + this.height;
      else if (p[k + 1]! > baseY + this.height + 1) p[k + 1] = baseY;
    }
    (this.pts.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Сніжинки, що сідають на «об'єктив» камери і тануть. */
class LensSnow {
  private canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private flakes: { x: number; y: number; r: number; rot: number; life: number; max: number; vy: number }[] = [];
  private spawnT = 0.5;

  constructor(host: HTMLElement) {
    this.canvas.className = 'lens-snow';
    host.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
  }

  update(dt: number) {
    const c = this.canvas;
    const w = c.clientWidth;
    const h = c.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.flakes.length < 10) {
      this.spawnT = 0.35 + Math.random() * 0.9;
      const max = 1.6 + Math.random() * 2.2;
      this.flakes.push({ x: Math.random() * w, y: Math.random() * h * 0.85, r: 5 + Math.random() * 9, rot: Math.random() * Math.PI, life: max, max, vy: 2 + Math.random() * 6 });
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    for (let i = this.flakes.length - 1; i >= 0; i--) {
      const f = this.flakes[i]!;
      f.life -= dt;
      if (f.life <= 0) {
        this.flakes.splice(i, 1);
        continue;
      }
      const age = f.max - f.life;
      // Тане: зменшується й перетворюється на крапельку, що трохи сповзає.
      const melt = Math.max(0, 1 - f.life / (f.max * 0.55));
      f.y += f.vy * melt * dt;
      const a = Math.min(1, age * 6) * (1 - melt * 0.85);
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.rot);
      g.shadowColor = 'rgba(180,210,255,0.8)';
      g.shadowBlur = 4;
      drawFlake(g, 0, 0, f.r * (1 - melt * 0.6), a * 0.9);
      g.restore();
      if (melt > 0.2) {
        g.fillStyle = `rgba(210,230,255,${0.35 * melt * (f.life / f.max + 0.3)})`;
        g.beginPath();
        g.ellipse(f.x, f.y, f.r * 0.35, f.r * 0.45, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
}

/** Детермінований генератор випадкових чисел — однаковий вигляд міста щоразу. */
function mulberry(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
