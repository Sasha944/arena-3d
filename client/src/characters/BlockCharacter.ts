import * as THREE from 'three';
import { PLAYER, getChar, type CharId, type Team } from '@arena/shared';
import { damp, type AnimInput, type CharacterView } from './CharacterView';
import { makeItem } from './items';

const TEAM_COLORS: Record<Team, number> = { red: 0xe04848, blue: 0x4a7ff0 };

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const faceTextures = new Map<CharId, THREE.Texture>();
function faceTexture(id: CharId) {
  let t = faceTextures.get(id);
  if (!t) {
    t = new THREE.TextureLoader().load(`faces/${id}.png`);
    t.colorSpace = THREE.SRGBColorSpace;
    faceTextures.set(id, t);
  }
  return t;
}

interface Look {
  shirt: number;
  vest?: number;
  pants: number;
  boots: number;
  skin: number;
  hair: number;
  /** Ширина тулуба (Копач кремезний, Лисий худий). */
  torsoW: number;
  legLen: number;
  /** Обличчя-маска: розмір і зміщення. */
  face: { size: number; y: number; z: number };
}

const LOOKS: Record<CharId, Look> = {
  sanych: { shirt: 0x24262b, vest: 0x6b6a45, pants: 0x24262b, boots: 0x222222, skin: 0xe2b48c, hair: 0x3b2a1e, torsoW: 0.54, legLen: 1, face: { size: 0.78, y: 0.27, z: -0.2 } },
  lysyi: { shirt: 0x4f5a3a, vest: 0x2f3626, pants: 0x34383f, boots: 0x222222, skin: 0xf0c4a0, hair: 0xf0c4a0, torsoW: 0.46, legLen: 1.12, face: { size: 0.74, y: 0.3, z: -0.2 } },
  kopach: { shirt: 0x5c6440, pants: 0x3c4230, boots: 0x2a2a2a, skin: 0xe8b896, hair: 0x4d5a35, torsoW: 0.66, legLen: 0.92, face: { size: 0.76, y: 0.27, z: -0.21 } },
  dykyi: { shirt: 0x26345c, pants: 0x1f2a48, boots: 0x15171c, skin: 0xf0c09a, hair: 0x6e4a30, torsoW: 0.6, legLen: 0.96, face: { size: 0.84, y: 0.3, z: -0.22 } },
};

/**
 * Блокова модель персонажа з «Потужної Битви» + процедурна анімація. Дивиться в -Z.
 * Голова — картонна маска з обличчям зі спрайта (мемний bobblehead), ззаду — блок волосся/каски.
 * Ієрархія: root → body → hips → torso → голова/руки; hips → ноги → гомілки.
 * Санич замість ніг сидить у бочці на лижах.
 */
export class BlockCharacter implements CharacterView {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  private barrel: THREE.Group | null = null;
  private item: THREE.Group;
  private muzzle = new THREE.Object3D();
  private materials: THREE.MeshLambertMaterial[] = [];
  private faceMat: THREE.MeshBasicMaterial;
  private thrower: boolean;

  private phase = 0;
  private moveAmt = 0;
  private air = 0;
  private recoil = 0;
  private throwT = 1;
  private aimHold = 0;
  private flash = 0;
  private flinch = 0;
  private flinchDir = 1;
  private squash = 0;
  private dead = false;
  private deathT = 0;
  private spawnT = 1;
  private t = 0;

  constructor(readonly charId: CharId, team: Team) {
    const L = LOOKS[charId];
    const def = getChar(charId);
    this.thrower = def.weapon !== 'flamingo';
    const shirt = this.mat(L.shirt);
    const pants = this.mat(L.pants);
    const boots = this.mat(L.boots);
    const skin = this.mat(L.skin);
    const hair = this.mat(L.hair);
    const teamMat = this.mat(TEAM_COLORS[team]);

    this.root.add(this.body);
    this.body.add(this.hips);
    const legLen = 0.86 * L.legLen;
    this.hips.position.y = charId === 'sanych' ? 0.82 : legLen + 0.04;

    if (charId === 'sanych') {
      this.buildBarrel();
    } else {
      this.part(this.hips, pants, L.torsoW - 0.06, 0.18, 0.26, 0, 0, 0);
      const thigh = legLen * 0.52;
      const shin = legLen * 0.48;
      for (const [leg, sh, x] of [
        [this.legL, this.shinL, -0.13],
        [this.legR, this.shinR, 0.13],
      ] as const) {
        leg.position.set(x * (L.torsoW / 0.52), -0.05, 0);
        this.hips.add(leg);
        this.part(leg, pants, 0.19, thigh, 0.21, 0, -thigh / 2, 0);
        sh.position.y = -thigh;
        leg.add(sh);
        this.part(sh, pants, 0.17, shin - 0.06, 0.19, 0, -(shin - 0.06) / 2, 0);
        this.part(sh, boots, 0.19, 0.09, 0.3, 0, -shin + 0.06, -0.04);
      }
    }

    // Тулуб.
    this.torso.position.y = 0.06;
    this.hips.add(this.torso);
    const tw = L.torsoW;
    this.part(this.torso, shirt, tw, 0.52, 0.3, 0, 0.27, 0);
    if (L.vest) this.part(this.torso, this.mat(L.vest), tw + 0.03, 0.4, 0.33, 0, 0.3, 0);
    if (charId === 'kopach') this.part(this.torso, this.mat(0xe8dcc0), tw + 0.04, 0.12, 0.36, 0, 0.53, 0); // хутряний комір
    if (charId === 'dykyi') {
      this.part(this.torso, this.mat(0xf2f2f2), 0.14, 0.42, 0.02, 0, 0.3, -0.155); // сорочка
      this.part(this.torso, this.mat(0x34508f), 0.06, 0.34, 0.02, 0, 0.3, -0.165); // краватка
    }
    if (charId === 'sanych') this.part(this.torso, this.mat(0x1c1d21), 0.3, 0.14, 0.3, 0, 0.6, 0.06); // капюшон

    // Голова: блок волосся/каски + маска з обличчям.
    this.head.position.y = 0.56;
    this.torso.add(this.head);
    this.part(this.head, skin, 0.16, 0.12, 0.16, 0, 0.04, 0); // шия
    const back = this.part(this.head, hair, 0.4, 0.42, 0.36, 0, 0.27, 0.04);
    if (charId === 'kopach') back.scale.set(0.46, 0.4, 0.44); // каска ширша
    if (charId === 'dykyi') back.scale.set(0.46, 0.46, 0.4); // кучері
    this.faceMat = new THREE.MeshBasicMaterial({ map: faceTexture(charId), transparent: true, alphaTest: 0.35 });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(L.face.size, L.face.size), this.faceMat);
    face.position.set(0, L.face.y, L.face.z);
    face.rotation.y = Math.PI; // площина дивиться в -Z
    face.scale.x = -1; // спрайт не дзеркалимо
    this.head.add(face);

    // Руки.
    for (const [arm, x] of [
      [this.armL, -(tw / 2 + 0.08)],
      [this.armR, tw / 2 + 0.08],
    ] as const) {
      arm.position.set(x, 0.47, 0);
      this.torso.add(arm);
      this.part(arm, shirt, 0.15, 0.3, 0.16, 0, -0.13, 0);
      this.part(arm, skin, 0.12, 0.26, 0.13, 0, -0.4, 0);
    }
    // Пов'язка кольору команди на лівій руці — щоб розрізняти своїх і чужих.
    this.part(this.armL, teamMat, 0.17, 0.08, 0.18, 0, -0.12, 0);

    if (charId === 'lysyi') {
      // Кошик яєць у лівій руці з цінником «17».
      const basket = new THREE.Group();
      basket.position.set(0, -0.62, -0.05);
      this.armL.add(basket);
      this.part(basket, this.mat(0xa77a3e), 0.32, 0.18, 0.24, 0, 0, 0);
      for (const [ex, ez] of [
        [-0.08, -0.05],
        [0.07, 0.04],
        [0, -0.02],
      ])
        this.part(basket, this.mat(0xf4f1ea), 0.09, 0.09, 0.11, ex!, 0.1, ez!);
      this.part(basket, this.mat(0xf5d76e), 0.02, 0.1, 0.08, 0.17, 0, 0);
    }

    // Предмет у правій руці (снаряд, який полетить).
    this.item = makeItem(def.weapon);
    this.item.position.set(0, -0.64, -0.06);
    this.item.rotation.x = -Math.PI / 2; // вздовж руки
    if (def.weapon === 'shovel') this.item.position.y = -0.55;
    this.armR.add(this.item);
    this.muzzle.position.set(0, -0.85, -0.05);
    this.armR.add(this.muzzle);
  }

  private buildBarrel() {
    const b = new THREE.Group();
    b.position.y = 0.58;
    this.body.add(b);
    this.barrel = b;
    const blue = this.mat(0x2f6fd0);
    const yellow = this.mat(0xf5c518);
    const r = 0.4;
    const len = 1.15;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14, 1, true, -Math.PI / 2, Math.PI), blue);
    const bottom = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14, 1, true, Math.PI / 2, Math.PI), yellow);
    for (const m of [top, bottom]) {
      m.rotation.x = Math.PI / 2;
      b.add(m);
    }
    const lid = this.mat(0xd9d4c8);
    for (const z of [-len / 2, len / 2]) {
      const c = new THREE.Mesh(new THREE.CircleGeometry(r, 14), lid);
      c.position.z = z;
      c.rotation.y = z < 0 ? Math.PI : 0; // кришки дивляться назовні
      b.add(c);
    }
    // Крило-дошка і хвостовий стабілізатор.
    this.part(b, this.mat(0xe6dfcf), 1.7, 0.05, 0.36, 0, 0.05, -0.1);
    this.part(b, this.mat(0x2a2a2a), 0.05, 0.4, 0.3, 0, 0.5, 0.5);
    // Лижі-полозки.
    const runner = this.mat(0x5a3a22);
    const metal = this.mat(0x2a2a2a);
    for (const x of [-0.3, 0.3]) {
      this.part(b, runner, 0.08, 0.05, 1.6, x, -0.56, 0);
      const tip = this.part(b, runner, 0.08, 0.05, 0.25, x, -0.5, -0.86);
      tip.rotation.x = 0.6;
      for (const z of [-0.35, 0.35]) this.part(b, metal, 0.04, 0.16, 0.04, x, -0.46, z);
    }
  }

  private mat(color: number) {
    const m = new THREE.MeshLambertMaterial({ color, emissive: 0x000000 });
    this.materials.push(m);
    return m;
  }

  private part(parent: THREE.Object3D, m: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(boxGeo, m);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  update(dt: number, a: AnimInput) {
    this.t += dt;
    this.flash = Math.max(0, this.flash - dt * 9);
    const e = this.flash;
    for (const m of this.materials) m.emissive.setRGB(e, e, e);
    this.faceMat.color.setRGB(1 + e, 1 + e * 0.3, 1 + e * 0.3);

    if (this.spawnT < 1) {
      this.spawnT = Math.min(1, this.spawnT + dt * 3.5);
      const t = this.spawnT;
      const s = 1 + Math.sin(t * Math.PI) * 0.25 * (1 - t);
      this.root.scale.set(s, t < 1 ? 0.2 + 0.8 * easeOutBack(t) : 1, s);
    } else this.root.scale.set(1, 1, 1);

    if (this.dead) {
      this.updateDeath(dt);
      return;
    }

    // Предмет у руці: зникає після кидка й «вискакує», коли зброя знову готова.
    const pop = a.ready >= 1 ? 1 : this.thrower ? 0 : 0.6;
    const cur = this.item.scale.x;
    const next = pop > cur ? Math.min(pop, cur + dt * 8) : pop;
    this.item.scale.setScalar(next);
    this.item.visible = next > 0.02;

    // --- Ходьба ---
    const speedN = Math.min(a.speed / PLAYER.maxSpeed, 1.2);
    this.moveAmt = damp(this.moveAmt, a.grounded ? speedN : 0, 12, dt);
    this.phase += dt * a.speed * ((Math.PI * 2) / 1.7);
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);
    const amp = 0.75 * this.moveAmt;
    const len = Math.hypot(a.localForward, a.localRight) || 1;
    const fwd = a.localForward / len;
    const side = a.localRight / len;

    this.air = damp(this.air, a.grounded ? 0 : 1, a.grounded ? 18 : 10, dt);
    const air = this.air;
    const rising = a.vy > 0 ? 1 : 0;

    this.legL.rotation.x = lerp(s * amp * fwd, 0.9, air);
    this.legR.rotation.x = lerp(-s * amp * fwd, -0.25 + 0.3 * rising, air);
    this.legL.rotation.z = lerp(-s * amp * side * 0.6 - 0.02, -0.12, air);
    this.legR.rotation.z = lerp(s * amp * side * 0.6 + 0.02, 0.12, air);
    this.shinL.rotation.x = lerp(-Math.max(0, -c) * amp * 1.4, -1.3, air);
    this.shinR.rotation.x = lerp(-Math.max(0, c) * amp * 1.4, -0.5, air);

    this.squash = damp(this.squash, 0, 10, dt);
    if (this.barrel) {
      // Бочка гойдається і «пливе» над підлогою; у стрибку задирає ніс.
      const hover = Math.sin(this.t * 3) * 0.03;
      this.body.position.y = hover - this.squash * 0.15;
      this.barrel.rotation.x = -s * 0.06 * this.moveAmt + lerp(0, 0.35 * (rising ? 1 : -0.6), air);
      this.barrel.rotation.z = Math.sin(this.phase * 0.5) * 0.05 * this.moveAmt + side * 0.12 * this.moveAmt;
    } else {
      this.body.position.y = Math.abs(c) * 0.06 * this.moveAmt - this.squash * 0.18;
    }
    this.body.scale.set(1 + this.squash * 0.08, 1 - this.squash * 0.1, 1 + this.squash * 0.08);
    this.body.rotation.x = -0.12 * this.moveAmt * fwd;
    this.body.rotation.z = 0.06 * this.moveAmt * side;

    // --- Верх тіла ---
    this.recoil = damp(this.recoil, 0, 12, dt);
    this.flinch = damp(this.flinch, 0, 10, dt);
    this.aimHold = Math.max(0, this.aimHold - dt);
    this.throwT = Math.min(1, this.throwT + dt / 0.32);
    // Кидок: рука різко йде згори-ззаду вперед і трохи «провалюється» вниз.
    const tt = this.throwT;
    const throwArc = this.thrower ? (1 - tt) * (1 - tt) * -2.0 + Math.sin(tt * Math.PI) * 0.5 * (1 - tt) : 0;
    const twist = this.thrower ? Math.sin(tt * Math.PI) * 0.35 : 0;
    const aimBlend = this.aimHold > 0 ? 1 : 0;

    this.torso.rotation.x = a.pitch * 0.35 + this.recoil * 0.12;
    this.torso.rotation.y = -s * 0.12 * this.moveAmt + this.flinch * 0.5 * this.flinchDir + twist;
    this.torso.rotation.z = this.flinch * 0.2 * this.flinchDir;
    this.head.rotation.x = a.pitch * 0.45;
    this.head.rotation.y = -twist * 0.8;

    const armPitch = a.pitch - this.torso.rotation.x;
    this.armR.rotation.x = Math.PI / 2 + armPitch + this.recoil * 0.45 + (this.thrower ? -throwArc : 0);
    this.armR.rotation.z = 0.05;
    this.armR.rotation.y = -0.15;
    this.armR.position.z = this.recoil * 0.1;

    // Ліва рука махає при ходьбі; у Лисого тримає кошик, у Санича — тримається за бочку.
    const swing = -s * amp * 0.9 * Math.max(0.3, Math.abs(fwd));
    let leftX = lerp(swing, Math.PI / 2 + armPitch * 0.9 + this.recoil * 0.3, aimBlend * (this.thrower ? 0 : 1));
    let leftZ = lerp(-0.08, 0.55, aimBlend * (this.thrower ? 0 : 1));
    if (this.charId === 'lysyi') {
      leftX = 0.5 + swing * 0.3;
      leftZ = -0.1;
    }
    if (this.thrower && this.throwT < 1) {
      leftX = 1.2 * Math.sin(tt * Math.PI);
      leftZ = -0.4;
    }
    const airPose = this.charId === 'lysyi' || this.barrel ? 0 : air * (1 - aimBlend);
    this.armL.rotation.x = damp(this.armL.rotation.x, lerp(leftX, -2.4 * (1 - rising * 0.5), airPose), 20, dt);
    this.armL.rotation.z = damp(this.armL.rotation.z, lerp(leftZ, -0.5, airPose), 20, dt);
  }

  private updateDeath(dt: number) {
    this.deathT += dt;
    const t = Math.min(this.deathT / 0.55, 1);
    const fall = easeOutBounce(t);
    if (this.barrel) {
      // Бочка перекидається на бік.
      this.body.rotation.z = fall * (Math.PI / 2) * this.flinchDir;
      this.body.position.y = 0.1 * fall;
    } else {
      this.body.rotation.x = fall * (Math.PI / 2);
      this.body.rotation.z = fall * 0.15 * this.flinchDir;
      this.body.position.y = 0.12 * fall;
    }
    this.body.scale.set(1, 1, 1);
    this.item.visible = false;
    this.armL.rotation.x = damp(this.armL.rotation.x, -2.6, 8, dt);
    this.armL.rotation.z = damp(this.armL.rotation.z, -0.9, 8, dt);
    this.armR.rotation.x = damp(this.armR.rotation.x, -2.2, 8, dt);
    this.armR.rotation.z = damp(this.armR.rotation.z, 0.9, 8, dt);
    this.legL.rotation.z = damp(this.legL.rotation.z, -0.3, 8, dt);
    this.legR.rotation.z = damp(this.legR.rotation.z, 0.25, 8, dt);
    this.legL.rotation.x = damp(this.legL.rotation.x, 0.2, 8, dt);
    this.legR.rotation.x = damp(this.legR.rotation.x, -0.1, 8, dt);
    this.shinL.rotation.x = damp(this.shinL.rotation.x, -0.4, 8, dt);
    this.shinR.rotation.x = damp(this.shinR.rotation.x, 0, 8, dt);
    this.head.rotation.x = damp(this.head.rotation.x, 0.4, 6, dt);
    if (this.deathT > 1.6) this.root.position.y -= Math.min(this.deathT - 1.6, 1) * 0.6;
  }

  shoot() {
    this.recoil = this.thrower ? 0.3 : 1;
    this.throwT = 0;
    this.aimHold = 0.7;
    if (this.thrower) this.item.scale.setScalar(0);
  }
  hit() {
    this.flash = 1;
    this.flinch = 1;
    this.flinchDir = Math.random() < 0.5 ? -1 : 1;
  }
  jump() {
    this.squash = -0.4;
  }
  land(strength: number) {
    this.squash = Math.min(1, Math.max(this.squash, strength / 14));
  }
  die() {
    this.dead = true;
    this.deathT = 0;
    this.flash = 1;
  }
  respawn() {
    this.dead = false;
    this.deathT = 0;
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    this.armL.rotation.set(0, 0, 0);
    this.legL.rotation.set(0, 0, 0);
    this.legR.rotation.set(0, 0, 0);
    this.spawnT = 0;
    this.recoil = this.flinch = this.squash = 0;
    this.throwT = 1;
    this.item.visible = true;
    this.item.scale.setScalar(1);
  }
  getMuzzle(out: THREE.Vector3) {
    this.root.updateWorldMatrix(true, true);
    return this.muzzle.getWorldPosition(out);
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function easeOutBack(t: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
function easeOutBounce(x: number) {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}
