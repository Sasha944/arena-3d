import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { PLAYER, type CharId } from '@arena/shared';
import { damp, type AnimInput, type CharacterView } from './CharacterView';
import { findClips, type ClipName } from './loadModel';

const FADE = 0.2;

/** Особливості конкретних моделей (згенерованих нейромережею). */
interface ModelCfg {
  /** Поворот моделі, щоб вона дивилась у -Z (наш «перед»). glTF зазвичай дивиться в +Z → PI. */
  facing: number;
  /** Видимий зріст моделі, м (хітбокс лишається PLAYER.height). */
  height?: number;
  /** Підсвітка власною текстурою (0 — ні): робить темні моделі яскравішими. */
  glow?: number;
  /**
   * Персонаж сидить у транспорті (Санич у бочці). Автоскелет «розмазує» бочку по кістках,
   * тому переприв'язуємо всі вершини транспорту жорстко до таза — бочка не гнеться.
   */
  vehicle?: {
    anchorBone: string;
    /** Кістки ніг — їх не анімуємо, а вершини тіла від них відв'язуємо. */
    legBones: RegExp;
    /** Чи належить вершина (у вихідних координатах моделі) транспорту. */
    isVehicle: (p: THREE.Vector3) => boolean;
  };
  /** Процедурна анімація кістками (коли в моделі немає кліпів). */
  bones?: { head: string; chest: string; spine: string; armR: string; foreR: string; armL: string; hand: string };
}

const MODEL_CFG: Partial<Record<CharId, ModelCfg>> = {
  sanych: {
    facing: Math.PI / 2, // модель Tripo дивиться в +X
    height: 2.35,
    glow: 0.45,
    vehicle: {
      anchorBone: 'Pelvis',
      legBones: /Thigh|Calf|Foot|Toe|Pelvis/,
      isVehicle: (p) => p.y < 0.3 || Math.abs(p.z) > 0.24 || p.x < -0.17,
    },
    bones: { head: 'Head', chest: 'Spine02', spine: 'Spine01', armR: 'R_Upperarm', foreR: 'R_Forearm', armL: 'L_Upperarm', hand: 'R_Hand' },
  },
};

interface BoneCtl {
  bone: THREE.Bone;
  bindQ: THREE.Quaternion;
  /** Світова орієнтація батька в просторі персонажа (у bind-позі). */
  parentQ: THREE.Quaternion;
  parentQInv: THREE.Quaternion;
}

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();

/**
 * Персонаж із .glb. Якщо є кліпи — плавні crossFade між idle/walk/run/jump, shoot/hit поверх.
 * Якщо кліпів немає, але є скелет — процедурна анімація кістками (голова стежить за прицілом,
 * рука кидає, тулуб відхиляється від віддачі). Транспорт (бочка) рухається цілим.
 */
export class GltfCharacter implements CharacterView {
  readonly root = new THREE.Group();
  readonly visualHeight: number;
  /** Нахили/гойдання всього персонажа в просторі персонажа. */
  private tilt = new THREE.Group();
  private inner: THREE.Object3D;
  private model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions: Partial<Record<ClipName, THREE.AnimationAction>> = {};
  private current: THREE.AnimationAction | null = null;
  private materials: THREE.Material[] = [];
  private hand: THREE.Object3D | null = null;
  private cfg: ModelCfg;
  private ctl: Record<string, BoneCtl> = {};
  private flash = 0;
  private recoil = 0;
  private throwT = 1;
  private flinch = 0;
  private flinchDir = 1;
  private dead = false;
  /** Зелена калюжа, на яку розтікається Санич після смерті. */
  private puddle: THREE.Mesh | null = null;
  groundY = 0;
  private deathT = 0;
  private squash = 0;
  private t = 0;
  private air = 0;
  private headYaw = 0;
  private fly = 0;
  private celebT = 0;
  private gestT = 3;
  private gestKind = 0;
  private gestAge = 99;
  /** Точка сопла в просторі tilt (для диму). */
  private exhaust: THREE.Vector3 | null = null;

  constructor(gltf: GLTF, charId: CharId) {
    this.cfg = MODEL_CFG[charId] ?? { facing: Math.PI };
    this.visualHeight = this.cfg.height ?? PLAYER.height;
    this.model = cloneSkinned(gltf.scene);
    this.inner = new THREE.Group();
    this.inner.add(this.model);
    this.tilt.add(this.inner);
    this.root.add(this.tilt);

    if (this.cfg.vehicle) {
      this.fixVehicleWeights(this.cfg.vehicle);
      this.puddle = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: puddleTexture(), transparent: true, depthWrite: false, toneMapped: false }),
      );
      this.puddle.rotation.x = -Math.PI / 2;
      this.puddle.position.y = 0.025;
      this.puddle.renderOrder = 2;
      this.puddle.visible = false;
      this.root.add(this.puddle);
    }

    // Нормалізуємо: зріст 1.8 м, низ на y=0, центр по XZ.
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const scale = size.y > 0 ? (this.cfg.height ?? PLAYER.height) / size.y : 1;
    this.model.scale.setScalar(scale);
    const box2 = new THREE.Box3().setFromObject(this.model);
    const c = box2.getCenter(new THREE.Vector3());
    this.model.position.set(-c.x, -box2.min.y, -c.z);
    this.inner.rotation.y = this.cfg.facing;
    if (this.cfg.vehicle) {
      // Сопло — по центру задньої кришки бочки.
      this.root.updateMatrixWorld(true);
      // precise=true: рахує по скінованих вершинах (звичайна рамка в кістяка бреше).
      const b = new THREE.Box3().setFromObject(this.inner, true);
      this.exhaust = new THREE.Vector3(0, b.min.y + (b.max.y - b.min.y) * 0.47, b.max.z + 0.05);
    }

    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const cloned = mats.map((m) => {
          const c = m.clone() as THREE.MeshStandardMaterial;
          // Нейромережеві моделі часто «металеві»; без карти відблисків метал стає чорним.
          if (c.isMeshStandardMaterial) {
            c.metalnessMap = null;
            c.metalness = 0;
            c.roughness = Math.max(c.roughness, 0.75);
            if (this.cfg.glow && c.map) {
              c.emissiveMap = c.map;
              c.emissive.setScalar(1);
              c.emissiveIntensity = this.cfg.glow;
            }
          }
          return c;
        });
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
        this.materials.push(...cloned);
      }
      if (!this.hand && /(^|_)r_?hand$|right.?hand|hand_r\b/i.test(o.name)) this.hand = o;
    });

    if (this.cfg.bones) this.setupBones(this.cfg.bones);

    this.mixer = new THREE.AnimationMixer(this.model);
    const clips = findClips(gltf.animations);
    for (const [name, clip] of Object.entries(clips) as [ClipName, THREE.AnimationClip][]) {
      // Для транспорту відкидаємо доріжки ніг і таза — інакше бочка «танцює».
      const legs = this.cfg.vehicle?.legBones;
      const c2 = legs ? new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.filter((t) => !legs.test(t.name.split('.')[0]!))) : clip;
      const action = this.mixer.clipAction(c2);
      if (name === 'shoot' || name === 'hit' || name === 'death' || name === 'jump') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[name] = action;
    }
    this.playBase('idle', 0);
  }

  /** Переприв'язка ваг: транспорт — 100% до кістки-якоря; тіло — без впливу кісток ніг. */
  private fixVehicleWeights(v: NonNullable<ModelCfg['vehicle']>) {
    this.model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const names = mesh.skeleton.bones.map((b) => b.name);
      const anchor = names.indexOf(v.anchorBone);
      if (anchor < 0) return;
      const isLeg = names.map((n) => v.legBones.test(n));
      const g = mesh.geometry;
      const P = g.getAttribute('position');
      const J = g.getAttribute('skinIndex');
      const W = g.getAttribute('skinWeight');
      const p = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) {
        p.fromBufferAttribute(P, i);
        // Домінантна кістка вершини.
        let best = 0;
        let bw = -1;
        for (let k = 0; k < 4; k++) {
          const w = W.getComponent(i, k);
          if (w > bw) {
            bw = w;
            best = J.getComponent(i, k);
          }
        }
        if (v.isVehicle(p) || isLeg[best]) {
          J.setXYZW(i, anchor, 0, 0, 0);
          W.setXYZW(i, 1, 0, 0, 0);
          continue;
        }
        // Тіло: прибираємо вплив ніг і нормалізуємо решту.
        let sum = 0;
        const ws = [0, 0, 0, 0];
        for (let k = 0; k < 4; k++) {
          ws[k] = isLeg[J.getComponent(i, k)] ? 0 : W.getComponent(i, k);
          sum += ws[k]!;
        }
        if (sum < 1e-4) {
          J.setXYZW(i, anchor, 0, 0, 0);
          W.setXYZW(i, 1, 0, 0, 0);
        } else W.setXYZW(i, ws[0]! / sum, ws[1]! / sum, ws[2]! / sum, ws[3]! / sum);
      }
      J.needsUpdate = true;
      W.needsUpdate = true;
    });
  }

  private setupBones(names: NonNullable<ModelCfg['bones']>) {
    this.root.updateMatrixWorld(true);
    const rootInv = this.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const [key, name] of Object.entries(names)) {
      const bone = this.model.getObjectByName(name) as THREE.Bone | undefined;
      if (!bone || !bone.parent) continue;
      const parentQ = rootInv.clone().multiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()));
      this.ctl[key] = { bone, bindQ: bone.quaternion.clone(), parentQ, parentQInv: parentQ.clone().invert() };
    }
  }

  /** Повертає кістку з bind-пози на кути навколо осей простору персонажа (X — вправо, Y — вгору, Z — назад). */
  private pose(key: string, rx: number, ry = 0, rz = 0) {
    const c = this.ctl[key];
    if (!c) return;
    qa.setFromAxisAngle(AX.y, ry);
    qb.setFromAxisAngle(AX.x, rx);
    qa.multiply(qb);
    qb.setFromAxisAngle(AX.z, rz);
    qa.multiply(qb);
    // Дельта в просторі батька: P⁻¹ · Δ · P.
    const local = c.parentQInv.clone().multiply(qa).multiply(c.parentQ);
    c.bone.quaternion.copy(local).multiply(c.bindQ);
  }

  private playBase(name: ClipName, fade = FADE) {
    const next = this.actions[name] ?? this.actions.idle ?? null;
    if (!next || next === this.current) return;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (this.current) this.current.fadeOut(fade);
    this.current = next;
  }

  private overlay(name: ClipName, weight: number) {
    const a = this.actions[name];
    if (!a) return false;
    a.reset().setEffectiveWeight(weight).fadeIn(0.05).play();
    const dur = a.getClip().duration;
    setTimeout(() => a.fadeOut(0.15), Math.max(0, dur * 1000 - 150));
    return true;
  }

  update(dt: number, a: AnimInput) {
    this.t += dt;
    this.mixer.update(dt);

    this.flash = Math.max(0, this.flash - dt * 9);
    for (const m of this.materials) {
      const sm = m as THREE.MeshStandardMaterial;
      if (!sm.emissive) continue;
      if (sm.emissiveMap) sm.emissiveIntensity = (this.cfg.glow ?? 0) + this.flash * 1.5;
      else sm.emissive.setScalar(this.flash * 0.8);
    }

    if (this.dead) {
      this.deathT += dt;
      const t = Math.min(this.deathT / 0.55, 1);
      const fall = easeOutBounce(t);
      if (this.cfg.vehicle) {
        this.vehicleDeath(dt);
        return;
      } else if (!this.actions.death) {
        this.tilt.rotation.x = fall * (Math.PI / 2);
      }
      if (this.deathT > 1.6) this.root.position.y -= Math.min(this.deathT - 1.6, 1) * 0.6;
      return;
    }

    if (!a.grounded && this.actions.jump) this.playBase('jump', 0.12);
    else if (a.speed > PLAYER.maxSpeed * 0.7 && this.actions.run) this.playBase('run');
    else if (a.speed > 0.6) this.playBase(this.actions.walk ? 'walk' : 'run');
    else this.playBase('idle');
    if (this.current && (this.current === this.actions.walk || this.current === this.actions.run)) {
      const ref = this.current === this.actions.run ? PLAYER.maxSpeed : PLAYER.maxSpeed * 0.5;
      this.current.timeScale = THREE.MathUtils.clamp(a.speed / ref, 0.6, 1.4);
    }

    this.recoil = damp(this.recoil, 0, 12, dt);
    this.squash = damp(this.squash, 0, 10, dt);
    this.flinch = damp(this.flinch, 0, 9, dt);
    this.throwT = Math.min(1, this.throwT + dt / 0.38);
    this.air = damp(this.air, a.grounded ? 0 : 1, a.grounded ? 14 : 8, dt);
    const speedN = Math.min(a.speed / PLAYER.maxSpeed, 1);
    const len = Math.hypot(a.localForward, a.localRight) || 1;
    const side = (a.localRight / len) * speedN;
    const fwd = (a.localForward / len) * speedN;

    this.fly = damp(this.fly, a.flying ? 1 : 0, a.flying ? 10 : 4, dt);
    this.celebT = Math.max(0, this.celebT - dt);
    const cel = this.celebT > 0 ? Math.min(1, this.celebT / 0.25, (1.6 - this.celebT) / 0.15 + 0.2) : 0;

    if (this.cfg.vehicle) {
      // Бочка: «пливе» над підлогою, гойдається на ходу, задирає ніс у стрибку, кренить у поворотах.
      // У польоті — двигун трясе, ніс угору; при радості — підскакує й крутиться.
      const hover = Math.sin(this.t * 3) * 0.03;
      const rising = a.vy > 0 ? 1 : -0.5;
      const shake = this.fly * 0.018;
      this.tilt.position.set(
        Math.sin(this.t * 61) * shake,
        hover - this.squash * 0.12 + Math.abs(Math.sin(this.t * 11)) * 0.14 * cel + Math.sin(this.t * 53) * shake,
        0,
      );
      this.tilt.rotation.x = -fwd * (0.08 + this.fly * 0.12) + Math.sin(this.t * 9) * 0.02 * speedN + this.air * (0.3 - this.fly * 0.15) * rising + this.fly * 0.22 + this.recoil * 0.06;
      this.tilt.rotation.z = -side * (0.18 + this.fly * 0.2) + Math.sin(this.t * 4.5) * 0.03 * speedN + Math.sin(this.t * 14) * 0.08 * cel;
      this.tilt.rotation.y = Math.sin(this.t * 9) * 0.12 * cel;
    } else {
      this.tilt.rotation.x = this.recoil * 0.06;
      this.tilt.position.y = -this.squash * 0.12;
    }

    if (this.cfg.bones && !this.current) {
      // Процедурні кістки: дихання, голова за прицілом, кидок правою рукою.
      const breathe = Math.sin(this.t * 2.2) * 0.035;
      const tt = this.throwT;
      const launch = Math.sin(Math.min(tt, 1) * Math.PI) * (1 - tt * 0.3);

      // Жести, коли стоїть: роззирається, махає лівою, киває.
      const idle = speedN < 0.15 && a.grounded && this.celebT <= 0 && tt >= 1;
      this.gestAge += dt;
      this.gestT -= dt;
      if (this.gestT <= 0) {
        this.gestT = 3 + Math.random() * 4;
        if (idle) {
          this.gestKind = (Math.random() * 3) | 0;
          this.gestAge = 0;
        }
      }
      const gp = this.gestAge < 1.8 && idle ? Math.sin((this.gestAge / 1.8) * Math.PI) : 0;
      const look = this.gestKind === 0 ? gp * Math.sin(this.gestAge * 3.5) * 0.75 : 0;
      const wave = this.gestKind === 1 ? gp : 0;
      const nod = this.gestKind === 2 ? gp * Math.sin(this.gestAge * 9) * 0.18 : 0;

      this.headYaw = damp(this.headYaw, Math.sin(this.t * 0.7) * 0.15 * (1 - speedN) + look, 6, dt);
      const fl = this.flinch * this.flinchDir;
      // Сміх: голова назад і трусіння, груди підскакують.
      const laugh = Math.sin(this.t * 30) * cel;
      this.pose('spine', breathe + this.recoil * 0.12 + this.air * -0.1 - this.fly * 0.12 + laugh * 0.05, fl * 0.2, fl * 0.15);
      this.pose('chest', a.pitch * 0.25 + this.recoil * 0.15 + cel * 0.15 + laugh * 0.06, fl * 0.25, 0);
      this.pose('head', a.pitch * 0.45 - this.recoil * 0.2 + cel * 0.45 + laugh * 0.1 + nod + this.fly * 0.1, this.headYaw - fl * 0.3, fl * 0.2 + Math.sin(this.t * 7) * 0.12 * cel);
      // Права рука: на пострілі різко йде вперед-угору (запуск фламінго); після вбивства — кулак угору.
      const pump = cel * (2.2 + Math.sin(this.t * 12) * 0.35);
      this.pose('armR', Math.max(launch * 1.3 + a.pitch * 0.4 + this.air * 0.5 * (1 - this.fly), pump), -launch * 0.3, -this.air * 0.6 * (1 - this.fly) - cel * 0.3);
      this.pose('foreR', -launch * 0.6 - cel * 0.9, 0, 0);
      // Ліва: махає в повітрі (у польоті тримається за кермо), вітається, коли стоїть.
      this.pose(
        'armL',
        this.air * 0.9 * (1 - this.fly) + this.fly * 0.5 + Math.sin(this.t * 2.2 + 1) * 0.04 + wave * 2.3 + cel * 0.6,
        0,
        this.air * 0.7 * (1 - this.fly) + fl * 0.3 + wave * (0.5 + Math.sin(this.gestAge * 14) * 0.35),
      );
    }
  }

  celebrate() {
    this.celebT = 1.6;
  }
  getExhaust(out: THREE.Vector3) {
    if (!this.exhaust || this.dead) return null;
    this.tilt.updateWorldMatrix(true, false);
    return this.tilt.localToWorld(out.copy(this.exhaust));
  }
  getExhaustDir(out: THREE.Vector3) {
    this.tilt.updateWorldMatrix(true, false);
    return out.set(0, -1.1, 0.75).normalize().transformDirection(this.tilt.matrixWorld);
  }
  shoot() {
    this.recoil = 1;
    this.throwT = 0;
    this.overlay('shoot', 0.7);
  }
  hit() {
    this.flash = 1;
    this.flinch = 1;
    this.flinchDir = Math.random() < 0.5 ? -1 : 1;
    this.overlay('hit', 0.6);
  }
  jump() {
    this.squash = -0.3;
  }
  /**
   * Смерть Санича (≈1.3 с): 0–0.6 с — тремтить, крутиться й стискається до нуля;
   * 0.55–1.3 с — на землі розтікається зелена калюжа (з пружинкою) і ледь «дихає».
   */
  private vehicleDeath(dt: number) {
    const t = this.deathT;
    const k = Math.min(t / 0.6, 1);
    const s = Math.max(0, 1 - k * k * (1.6 - 0.6 * k)); // повільно, потім різко в нуль
    const shake = (1 - k) * 0.06;
    this.tilt.scale.set(s * (1 + Math.sin(t * 40) * 0.08), s * (1 - Math.sin(t * 40) * 0.06), s);
    this.tilt.rotation.set(Math.sin(t * 31) * shake * 3, k * k * Math.PI * 3 * this.flinchDir, Math.cos(t * 27) * shake * 3);
    this.tilt.position.x = Math.sin(t * 53) * shake;
    this.tilt.visible = s > 0.002;
    this.pose('armR', -1.3 * k, 0, -0.8 * k);
    this.pose('armL', -1.3 * k, 0, 0.8 * k);
    this.pose('head', -0.4 * k, 0, 0);
    if (this.puddle) {
      const p = Math.max(0, (t - 0.55) / 0.75);
      if (p > 0) {
        this.puddle.visible = true;
        const grow = p >= 1 ? 1 : 1 - Math.pow(2, -9 * p) * Math.cos(p * 11); // пружинка
        const breathe = 1 + Math.sin(t * 3) * 0.02 * Math.min(1, p);
        const r = 1.7 * grow * breathe;
        this.puddle.scale.set(r, r * 0.86, 1);
        this.puddle.rotation.z = this.flinchDir * 0.6;
        this.puddle.position.y = this.groundY - this.root.position.y + 0.025;
        (this.puddle.material as THREE.MeshBasicMaterial).opacity = Math.min(1, p * 3);
      }
    }
    void dt;
  }

  land(strength: number) {
    this.squash = Math.min(1, strength / 14);
  }
  die() {
    this.dead = true;
    this.deathT = 0;
    this.flash = 1;
    this.flinchDir = Math.random() < 0.5 ? -1 : 1;
    const d = this.actions.death;
    if (d) {
      this.mixer.stopAllAction();
      d.reset().setEffectiveWeight(1).play();
      this.current = d;
    }
  }
  respawn() {
    this.dead = false;
    this.celebT = 0;
    this.fly = 0;
    this.deathT = 0;
    this.tilt.rotation.set(0, 0, 0);
    this.tilt.position.set(0, 0, 0);
    this.tilt.scale.set(1, 1, 1);
    this.tilt.visible = true;
    if (this.puddle) this.puddle.visible = false;
    for (const k of Object.keys(this.ctl)) this.pose(k, 0);
    this.mixer.stopAllAction();
    this.current = null;
    this.playBase('idle', 0);
  }
  getMuzzle(out: THREE.Vector3) {
    this.root.updateWorldMatrix(true, true);
    if (this.hand) {
      this.hand.getWorldPosition(out);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.root.quaternion);
      return out.addScaledVector(fwd, 0.3);
    }
    return out.set(0.28, 1.35, -0.6).applyMatrix4(this.root.matrixWorld);
  }
}

function easeOutBounce(x: number) {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

/** Зелена «слизова» калюжа: нерівний край, темніший обідок, відблиски й бульбашки. */
function puddleTexture() {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const blob = (r: number, wob: number, seed: number) => {
    g.beginPath();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const rr = r * (1 + Math.sin(a * 3 + seed) * wob + Math.sin(a * 5 + seed * 2) * wob * 0.6 + Math.sin(a * 9 + seed) * wob * 0.25);
      const x = N / 2 + Math.cos(a) * rr;
      const y = N / 2 + Math.sin(a) * rr;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.closePath();
  };
  // Бризки довкола.
  g.fillStyle = '#2f9e1c';
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = 92 + Math.random() * 28;
    g.beginPath();
    g.arc(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d, 3 + Math.random() * 6, 0, Math.PI * 2);
    g.fill();
  }
  blob(96, 0.12, 1.3);
  g.fillStyle = '#2a8f18';
  g.fill();
  blob(84, 0.1, 1.3);
  const grd = g.createRadialGradient(N / 2 - 20, N / 2 - 20, 10, N / 2, N / 2, 96);
  grd.addColorStop(0, '#b6ff5c');
  grd.addColorStop(0.55, '#5fe02c');
  grd.addColorStop(1, '#36b81e');
  g.fillStyle = grd;
  g.fill();
  // Відблиски.
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.beginPath();
  g.ellipse(N / 2 - 34, N / 2 - 30, 22, 9, -0.6, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(N / 2 + 30, N / 2 + 26, 9, 4, -0.6, 0, Math.PI * 2);
  g.fill();
  // Бульбашки.
  for (let i = 0; i < 7; i++) {
    const x = N / 2 + (Math.random() - 0.5) * 110;
    const y = N / 2 + (Math.random() - 0.5) * 110;
    const r = 3 + Math.random() * 5;
    g.strokeStyle = 'rgba(220,255,180,0.8)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
