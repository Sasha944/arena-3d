import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { PLAYER, type CharId } from '@arena/shared';
import { damp, type AnimInput, type CharacterView } from './CharacterView';
import { findClips, type ClipName } from './loadModel';
import { Donut } from './Donut';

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
  /**
   * Ширяє над землею (чарівник у плащі): ніг не анімуємо, тримаємо сталу висоту,
   * нахиляємось у бік руху — уперед помітно, назад і вбік менше.
   */
  hover?: { height: number };
  /** Чорна тінь-привид, що постійно клубочиться довкола (кількість клубів). */
  aura?: number;
  /** Смерть — розсипається чорним попелом зверху вниз (тривалість, с). */
  ash?: number;
  /** Тривалість анімації кидка, с (снаряд вилітає на THROW_RELEASE від неї). */
  throwDur?: number;
  /** Кидок з ноги: тривалість анімації, с (вильот на KICK_RELEASE). */
  kickDur?: number;
  /** Розтягнути модель ушир (1 — як є). */
  width?: number;
  /** Радіус тіла для влучань, м (якщо модель товща за стандарт). */
  hitR?: number;
  /** Товстун на ногах (Пінгвінатор): хода перевальцем, пінгвін у правій, пончик у лівій, дзиґа. */
  fat?: { penguinSize: number };
  /** Процедурна анімація кістками (коли в моделі немає кліпів). */
  bones?: { head: string; chest: string; spine: string; armR: string; foreR: string; armL: string; hand: string; foreL?: string; neck?: string; handL?: string; thighR?: string; shinR?: string; footR?: string; thighL?: string; shinL?: string };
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
  dykyi: {
    facing: Math.PI / 2, // модель Tripo дивиться в +X
    height: 2.85, // як Чорний маг разом із левітацією
    hitR: 0.65,
    glow: 0.3,
    throwDur: 0.62,
    fat: { penguinSize: 1.25 },
    bones: {
      head: 'Head',
      neck: 'NeckTwist01',
      chest: 'Spine02',
      spine: 'Spine01',
      armR: 'R_Upperarm',
      foreR: 'R_Forearm',
      hand: 'R_Hand',
      armL: 'L_Upperarm',
      foreL: 'L_Forearm',
      handL: 'L_Hand',
      thighR: 'R_Thigh',
      shinR: 'R_Calf',
      thighL: 'L_Thigh',
      shinL: 'L_Calf',
    },
  },
  lysyi: {
    facing: Math.PI / 2, // модель Tripo дивиться в +X
    height: 2.55, // +30% у висоту
    width: 1.1, // +10% ушир
    glow: 0.35,
    hover: { height: 0.32 },
    ash: 0.9,
    aura: 18,
    throwDur: 0.62,
    kickDur: 1.12, // на 40% повільніше, щоб було видно удар
    bones: {
      head: 'mixamorigHead',
      neck: 'mixamorigNeck',
      foreL: 'mixamorigLeftForeArm',
      handL: 'mixamorigLeftHand',
      thighR: 'mixamorigRightUpLeg',
      shinR: 'mixamorigRightLeg',
      footR: 'mixamorigRightFoot',
      chest: 'mixamorigSpine2',
      spine: 'mixamorigSpine1',
      armR: 'mixamorigRightArm',
      foreR: 'mixamorigRightForeArm',
      armL: 'mixamorigLeftArm',
      hand: 'mixamorigRightHand',
    },
  },
};

interface BoneCtl {
  bone: THREE.Bone;
  bindQ: THREE.Quaternion;
  /** Світова орієнтація батька в просторі персонажа (у bind-позі). */
  parentQ: THREE.Quaternion;
  parentQInv: THREE.Quaternion;
  /** Наступна кістка ланцюжка (для напрямку). */
  child?: THREE.Object3D;
}

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();
const vd = new THREE.Vector3();
const qr = new THREE.Quaternion();
const qp = new THREE.Quaternion();
const qw = new THREE.Quaternion();
/** Вісь згину пальців у їхньому локальному просторі (риг Tripo). */
const FINGER_AXIS = new THREE.Vector3(1, 0, 0);
const ikT = new THREE.Vector3();
const ikS = new THREE.Vector3();
const ikD = new THREE.Vector3();
const ikP = new THREE.Vector3();
const ikE = new THREE.Vector3();
const ikH = new THREE.Vector3();
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();

/**
 * Кидок привида (час 0…1): замах угору-назад → різко вперед і прямо → рука донизу → спокій.
 * dir — напрям плеча→лікоть, fore — лікоть→кисть (простір персонажа: X вправо, Y вгору, −Z уперед).
 */
const THROW_KEYS = [
  { t: 0, dir: V(0.3, -0.95, -0.1), fore: V(0.15, -0.9, -0.4), twist: 0, bend: 0 },
  // Замах: лікоть угорі, кисть з яйцем далеко за головою.
  { t: 0.32, dir: V(0.55, 0.65, 0.55), fore: V(0.1, 0.25, 1), twist: -0.95, bend: -0.3 },
  // Вильот: рука випрямлена вперед-угору — яйце зривається з кисті.
  { t: 0.42, dir: V(0.2, 0.45, -1), fore: V(0.05, 0.35, -1), twist: 0.45, bend: 0.25 },
  // Дотягує: рука проходить через тіло донизу-ліворуч.
  { t: 0.62, dir: V(-0.45, -0.35, -0.85), fore: V(-0.6, -0.55, -0.55), twist: 0.85, bend: 0.5 },
  { t: 1, dir: V(0.3, -0.95, -0.1), fore: V(0.15, -0.9, -0.4), twist: 0, bend: 0 },
]
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Текстура вихору: білі закручені смуги різної товщини й прозорості на прозорому тлі. */
let airTex: THREE.CanvasTexture | null = null;
function airTexture() {
  if (airTex) return airTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    const y = Math.random() * 256;
    const x = Math.random() * 512;
    const len = 120 + Math.random() * 260;
    g.strokeStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.6})`;
    g.lineWidth = 2 + Math.random() * 9;
    g.beginPath();
    g.moveTo(x, y);
    // Хвилясті смуги — як потоки повітря; з перенесенням через край, щоб шов не було видно.
    for (let k = 1; k <= 12; k++) {
      const t = k / 12;
      g.lineTo(x + len * t, y + Math.sin(t * Math.PI * 1.5 + i) * (10 + Math.random() * 4));
    }
    g.stroke();
    if (x + len > 512) {
      g.beginPath();
      g.moveTo(x - 512, y);
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        g.lineTo(x - 512 + len * t, y + Math.sin(t * Math.PI * 1.5 + i) * 10);
      }
      g.stroke();
    }
  }
  airTex = new THREE.CanvasTexture(c);
  airTex.colorSpace = THREE.SRGBColorSpace;
  airTex.wrapS = THREE.RepeatWrapping;
  return airTex;
}

/** Повітряна куля кувирка (радіус 1): зовнішній і внутрішній шари вихору. */
function makeAirBall() {
  const g = new THREE.Group();
  for (const [r, tint] of [
    [1, 0xffffff],
    [0.86, 0xdbe9ff],
  ] as const) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 32, 20),
      new THREE.MeshBasicMaterial({ map: airTexture(), color: tint, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    m.renderOrder = 3;
    g.add(m);
  }
  return g;
}
/**
 * Щелепа й кивок під час їжі за фазою ep (−1 — не їсть). jaw: <0 — рот ширше, >0 — закритий.
 * Перед укусом рот широко відкривається, на укусі клацає, далі — жування до наступного.
 */
function chew(ep: number) {
  if (ep < 0.2 || ep > 0.95) return { jaw: 0, nod: 0 };
  const next = BITES.find((b) => b > ep - 0.005);
  const last = [...BITES].reverse().find((b) => b <= ep);
  if (next !== undefined && next - ep < 0.08) {
    const o = smooth(1 - (next - ep) / 0.08);
    return { jaw: -0.3 * o, nod: -0.3 * o };
  }
  if (last === undefined) return { jaw: 0, nod: 0 };
  const c = Math.sin((ep - last) * EAT_DUR * Math.PI * 2 * 3.2);
  return { jaw: 0.04 + c * 0.1, nod: c };
}
/** Скільки триває один «підхід» до пончика (підніс, три укуси, опустив), с. */
const EAT_DUR = 2.8;
/** Координати підібрані на зріст 4.6 м; FS — перерахунок на теперішній (2.85). */
const FS = 2.85 / 4.6;
const DONUT_SCALE = 1.6 * FS;
/** Пінгвінатор (простір tilt, м): де кисті тримають пінгвіна й пончик і куди підносить пончик. */
const FV = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).multiplyScalar(FS);
const FAT = {
  /** Права кисть під пінгвіном: тримає його біля боку, притиснутим до пуза. */
  handR: FV(1.0, 1.95, -0.62),
  handL: FV(-1.2, 2.05, -0.45),
  mouth: FV(0, 3.42, -0.66),
  /**
   * Пончик біля рота: кільце стоїть ребром до глядача спереду (обличчя видно), площиною вбік;
   * центр — перед ротом, відкушений край — у роті. Кисть тримає кільце знизу.
   */
  donutEat: FV(-0.04, 3.3, -1.12),
  handEat: FV(-0.42, 2.72, -1.05),
  /** Кувирок: кисті обіймають коліна; центр кулі. */
  hugR: FV(0.62, 1.35, -1.05),
  hugL: FV(-0.62, 1.35, -1.05),
  /** Радіус повітряної кулі (= висота її центру над землею). */
  ball: 1.65 * FS,
  /** Центр мас згорнутого тіла над ногами. */
  bodyC: 2.05 * FS,
};
/** Щелепа (простір геометрії моделі): лінія рота, точка обертання біля вуха. */
const JAW = { mouthY: 0.722, pivotX: -0.03, pivotY: 0.738 };
/** Моменти укусів у циклі їжі (частка EAT_DUR). */
const BITES = [0.36, 0.55, 0.74];
const ASH_BLACK = new THREE.Color(0x0a0909);

/** Частка кидка, де рука вже попереду й відпускає яйце. */
const THROW_RELEASE = 0.42;

/** Тіло під час кидка: нахил (+ — назад), підйом, м. Замах — відкидається й підстрибує, ривок — кидається вперед. */
const THROW_BODY = [
  { t: 0, lean: 0, rise: 0 },
  { t: 0.32, lean: 0.38, rise: 0.2 },
  { t: 0.46, lean: -0.5, rise: -0.05 },
  { t: 0.66, lean: -0.42, rise: -0.08 },
  { t: 1, lean: 0, rise: 0 },
];

/**
 * Кидок з ноги (0…1): ліва рука підкидає яйце → права нога замахується назад →
 * удар уперед (вильот на KICK_RELEASE) → нога повертається.
 */
const KICK_RELEASE = 0.6;
/** Поза «нога замахнута назад» — тут тримаємо, поки заряджаємо. */
export const KICK_HOLD = 0.45;
/** Від пози заряду до удару, частка анімації. */
export const KICK_STRIKE = KICK_RELEASE - KICK_HOLD;
const KICK_KEYS = [
  { t: 0, thigh: V(0, -1, 0), shin: V(0, -1, 0), armL: V(-0.42, -0.86, -0.15), armR: V(0.32, -0.92, -0.12), lean: 0, rise: 0 },
  { t: 0.22, thigh: V(0, -1, 0.05), shin: V(0, -1, 0.1), armL: V(-0.2, 0.9, -0.4), armR: V(0.6, -0.6, 0), lean: -0.05, rise: 0.05 },
  { t: 0.45, thigh: V(0, -0.8, 0.6), shin: V(0, -0.35, 0.95), armL: V(-0.95, 0.2, -0.15), armR: V(0.95, 0.2, 0.1), lean: 0.12, rise: 0.12 },
  { t: 0.6, thigh: V(0, 0.3, -1), shin: V(0, 0.5, -1), armL: V(-0.8, 0.45, 0.4), armR: V(0.8, 0.45, 0.4), lean: 0.42, rise: 0.2 },
  { t: 0.75, thigh: V(0, 0.15, -1), shin: V(0, 0.2, -1), armL: V(-0.8, 0.2, 0.3), armR: V(0.8, 0.2, 0.3), lean: 0.3, rise: 0.12 },
  { t: 1, thigh: V(0, -1, 0), shin: V(0, -1, 0), armL: V(-0.42, -0.86, -0.15), armR: V(0.32, -0.92, -0.12), lean: 0, rise: 0 },
];

/** Знаходить пару ключів і плавну частку між ними. */
function keyAt<T extends { t: number }>(keys: T[], t: number): [T, T, number] {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1]!.t) i++;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  return [a, b, smooth(THREE.MathUtils.clamp((t - a.t) / (b.t - a.t), 0, 1))];
}

/**
 * Персонаж із .glb. Якщо є кліпи — плавні crossFade між idle/walk/run/jump, shoot/hit поверх.
 * Якщо кліпів немає, але є скелет — процедурна анімація кістками (голова стежить за прицілом,
 * рука кидає, тулуб відхиляється від віддачі). Транспорт (бочка) рухається цілим.
 */
export class GltfCharacter implements CharacterView {
  readonly root = new THREE.Group();
  readonly visualHeight: number;
  readonly hitHeight: number;
  readonly hitRadius: number;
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
  /** Плавні нахили ширяючого героя. */
  /** Скільки секунд замаху перед вильотом снаряда (0 — одразу). */
  readonly windup: number;
  readonly kickWindup: number | undefined;
  /** Від відпускання заряду до вильоту яйця, с. */
  readonly kickStrike: number | undefined;
  /** Фаза кидка з ноги (1 — не б'є). */
  private kickT = 1;
  /** Заряд удару ногою (null — не заряджає). */
  private kickHold: number | null = null;
  private ashTop = 0;
  /** Клуби чорного диму-привида довкола. */
  private aura: { spr: THREE.Sprite; mat: THREE.SpriteMaterial; ph: number; ang: number; spd: number; r: number }[] = [];
  private auraK = 1;
  private ashBase = 0;
  private leanX = 0;
  private leanZ = 0;
  private glide = 0;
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

  /** Товстун: пінгвін у правій руці, пончик у лівій. */
  private penguin: THREE.Object3D | null = null;
  private donut: Donut | null = null;
  private walkPh = 0;
  /** Їсть: фаза 0…1 (−1 — не їсть), пауза до наступного разу, «рука біля рота» 0…1. */
  private eatPh = -1;
  private eatWait = 2;
  private eatUp = 0;
  private biteFlag = false;
  private biteAt = new THREE.Vector3();
  private bitesDone = 0;
  private penguinPop = 1;
  private biteJerk = 0;
  idleEating?: boolean;
  private rollK = 0;
  private airBall: THREE.Group | null = null;
  private rollQ = new THREE.Quaternion();
  private jawU: { value: number } | null = null;
  private jaw = 0;

  constructor(gltf: GLTF, charId: CharId, props: { penguin?: THREE.Object3D | null } = {}) {
    this.cfg = MODEL_CFG[charId] ?? { facing: Math.PI };
    this.windup = this.cfg.throwDur ? this.cfg.throwDur * THROW_RELEASE : 0;
    this.kickWindup = this.cfg.kickDur ? this.cfg.kickDur * KICK_RELEASE : undefined;
    this.kickStrike = this.cfg.kickDur ? this.cfg.kickDur * KICK_STRIKE : undefined;
    this.visualHeight = this.cfg.height ?? PLAYER.height;
    // Голова має «влучатися» по всій висоті моделі (разом із левітацією).
    this.hitHeight = this.visualHeight * 0.96 + (this.cfg.hover?.height ?? 0);
    this.hitRadius = this.cfg.hitR ?? PLAYER.radius * (this.cfg.width ?? 1);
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
    const wid = this.cfg.width ?? 1;
    this.model.scale.set(scale * wid, scale, scale * wid);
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
    if (this.cfg.fat) {
      this.setupJaw();
      if (props.penguin) {
        this.penguin = props.penguin.clone(true);
        this.penguin.scale.setScalar(this.cfg.fat.penguinSize);
        this.tilt.add(this.penguin);
      }
      this.airBall = makeAirBall();
      this.airBall.visible = false;
      this.root.add(this.airBall);
      this.donut = new Donut();
      this.donut.root.scale.setScalar(DONUT_SCALE);
      this.tilt.add(this.donut.root);
    }
    if (this.cfg.aura) this.makeAura(this.cfg.aura);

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
      // Наступна кістка ланцюжка — найдальша дочірня (у Tripo-рігу біля ліктя/коліна є допоміжні
      // «twist»/«share»-кістки нульової довжини, за ними напрям не визначити).
      let child: THREE.Object3D | undefined;
      let far = -1;
      for (const o of bone.children) {
        if (!(o as THREE.Bone).isBone) continue;
        const d = o.position.lengthSq();
        if (d > far) {
          far = d;
          child = o;
        }
      }
      this.ctl[key] = { bone, bindQ: bone.quaternion.clone(), parentQ, parentQInv: parentQ.clone().invert(), child };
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

    this.updateAura(dt);
    if (this.dead) {
      this.deathT += dt;
      const t = Math.min(this.deathT / 0.55, 1);
      const fall = easeOutBounce(t);
      if (this.cfg.vehicle) {
        this.vehicleDeath(dt);
        return;
      } else if (this.cfg.ash) {
        // Чорний маг: миттєво чорніє цілком і розвіюється дрібним попелом (Game сипле його з усього тіла).
        const k = Math.min(this.deathT / this.cfg.ash, 1);
        this.tilt.position.y += dt * 0.12;
        const dark = Math.min(1, this.deathT / 0.12);
        const fade = 1 - smooth(THREE.MathUtils.clamp((k - 0.1) / 0.75, 0, 1));
        for (const m of this.materials as THREE.MeshStandardMaterial[]) {
          if (!m.color) continue;
          m.color.copy(m.userData.baseColor ?? m.color).lerp(ASH_BLACK, dark);
          m.emissiveIntensity = 0;
          m.transparent = true;
          m.opacity = fade;
          m.depthWrite = fade > 0.5;
        }
        if (k >= 1) this.tilt.visible = false;
        return;
      } else if (!this.actions.death) {
        this.tilt.rotation.x = fall * (Math.PI / 2);
        // Ширяючий падає з висоти на землю.
        if (this.cfg.hover) this.tilt.position.set(0, this.cfg.hover.height * (1 - fall), 0);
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
    this.throwT = Math.min(1, this.throwT + dt / (this.cfg.throwDur ?? 0.38));
    if (this.cfg.kickDur) this.kickT = this.kickHold !== null ? KICK_HOLD : Math.min(1, this.kickT + dt / this.cfg.kickDur);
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
    } else if (this.cfg.hover) {
      // Привид у плащі: тримає висоту, ледь гойдається, нахиляється в бік руху (вперед — сильніше).
      const H = this.cfg.hover.height;
      const wantX = fwd > 0 ? -fwd * 0.42 : -fwd * 0.18; // уперед −, назад +
      const wantZ = -side * 0.2;
      this.leanX = damp(this.leanX, wantX + this.flinch * 0.1, 5, dt);
      this.leanZ = damp(this.leanZ, wantZ + this.flinch * this.flinchDir * 0.12, 5, dt);
      this.glide += dt * (2.1 + speedN * 2.4);
      const bob = Math.sin(this.glide) * (0.045 + speedN * 0.05) + Math.sin(this.t * 3.7) * 0.015;
      // Нахил навколо стегон (~1 м), а не навколо ніг — так природніше.
      const P = 1.0;
      // Кидок / удар ногою: тіло відкидається, підстрибує, кидається вперед.
      let bodyLean = 0;
      let bodyRise = 0;
      if (this.kickT < 1) {
        const [k0, k1, f] = keyAt(KICK_KEYS, this.kickT);
        bodyLean = THREE.MathUtils.lerp(k0.lean, k1.lean, f);
        bodyRise = THREE.MathUtils.lerp(k0.rise, k1.rise, f);
        if (this.kickHold !== null) {
          // Заряджає: тремтить, що сильніше — то дужче, ще трохи відкидається назад.
          const h = this.kickHold;
          bodyLean += h * 0.12 + Math.sin(this.t * 47) * 0.02 * h;
          bodyRise += Math.sin(this.t * 61) * 0.015 * h;
        }
      } else if (this.throwT < 1) {
        const [k0, k1, f] = keyAt(THROW_BODY, this.throwT);
        bodyLean = THREE.MathUtils.lerp(k0.lean, k1.lean, f);
        bodyRise = THREE.MathUtils.lerp(k0.rise, k1.rise, f);
      }
      this.tilt.rotation.set(
        this.leanX + bodyLean + Math.sin(this.t * 1.3) * 0.015 + Math.sin(this.glide * 2) * 0.03 * speedN,
        Math.sin(this.t * 11) * 0.1 * cel + Math.sin(this.glide) * 0.07 * speedN,
        this.leanZ + Math.sin(this.t * 1.7) * 0.02 + Math.sin(this.glide) * 0.04 * speedN,
      );
      this.tilt.position.set(P * Math.sin(this.leanZ), H + bob + bodyRise - this.squash * 0.1 + Math.abs(Math.sin(this.t * 11)) * 0.12 * cel, -P * Math.sin(this.leanX));
    } else {
      this.tilt.rotation.x = this.recoil * 0.06;
      this.tilt.position.y = -this.squash * 0.12;
    }

    if (this.cfg.fat && this.cfg.bones) this.fatBones(a, dt, speedN, fwd, side, cel);
    else if (this.cfg.hover && this.cfg.bones && !this.current) this.ghostBones(a, dt, speedN, fwd, side, cel);
    else if (this.cfg.bones && !this.current) {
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

  /**
   * Привид у плащі: тулуб і голова гойдаються, руки «пливуть» за ним у русі,
   * кидок — замах угору-назад, різко вперед і прямо, потім рука донизу.
   */
  getKickPoint(out: THREE.Vector3) {
    const foot = this.ctl.footR?.bone;
    if (!foot) return this.getMuzzle(out);
    this.root.updateWorldMatrix(true, true);
    return foot.getWorldPosition(out);
  }
  getTossHand(out: THREE.Vector3) {
    const h = this.ctl.handL?.bone;
    if (!h) return this.getMuzzle(out);
    this.root.updateWorldMatrix(true, true);
    return h.getWorldPosition(out);
  }

  /** Кидок з ноги: підкидає яйце лівою, замах ногою назад, удар уперед. */
  private kickBones(a: AnimInput) {
    const [k0, k1, f] = keyAt(KICK_KEYS, this.kickT);
    const lerpDir = (x: THREE.Vector3, y: THREE.Vector3, out: THREE.Vector3) => out.copy(x).lerp(y, f).normalize();
    const kickPhase = Math.sin(THREE.MathUtils.clamp((this.kickT - 0.4) / 0.45, 0, 1) * Math.PI);
    this.pose('spine', -kickPhase * 0.25, 0, 0);
    this.pose('chest', -kickPhase * 0.15, 0, 0);
    // Голова стежить за яйцем: угору, коли підкидає, донизу — коли б'є.
    const up = Math.sin(THREE.MathUtils.clamp(this.kickT / 0.5, 0, 1) * Math.PI);
    this.pose('head', up * 0.6 - kickPhase * 0.5 + a.pitch * 0.3, 0, 0);
    this.aimBone('armL', lerpDir(k0.armL, k1.armL, va));
    this.aimBone('foreL', vb.copy(va).add(vc.set(0, 0.25, -0.2)).normalize());
    this.aimBone('armR', lerpDir(k0.armR, k1.armR, va));
    this.aimBone('foreR', vb.copy(va).add(vc.set(0, 0.25, -0.2)).normalize());
    this.aimBone('thighR', lerpDir(k0.thigh, k1.thigh, va));
    this.aimBone('shinR', lerpDir(k0.shin, k1.shin, vb));
  }

  private ghostBones(a: AnimInput, dt: number, speedN: number, fwd: number, side: number, cel: number) {
    if (this.kickT < 1) {
      this.kickBones(a);
      return;
    }
    // Ноги в спокої (після удару повертаємо в bind-позу).
    for (const k of ['thighR', 'shinR']) {
      const c = this.ctl[k];
      if (c) c.bone.quaternion.copy(c.bindQ);
    }
    const tt = this.throwT;
    // Ключі кидка.
    const [k0, k1, f] = keyAt(THROW_KEYS, tt);
    const throwing = tt < 1;
    const twist = THREE.MathUtils.lerp(k0.twist, k1.twist, f);
    const bend = THREE.MathUtils.lerp(k0.bend, k1.bend, f);

    // Рух: руки відносить назад (ніби вітер), у бік — навпаки руху.
    const trail = Math.max(0, fwd) * 0.9;
    const sway = Math.sin(this.glide) * (0.12 + speedN * 0.15);
    const idleFloat = Math.sin(this.t * 1.6) * 0.08;

    this.headYaw = damp(this.headYaw, Math.sin(this.t * 0.6) * 0.18 * (1 - speedN), 5, dt);
    const fl = this.flinch * this.flinchDir;
    this.pose('spine', Math.sin(this.t * 2) * 0.03 + bend * 0.6 + this.recoil * 0.05, twist * 0.45 + fl * 0.2 + sway * 0.2, -side * 0.08 + fl * 0.12);
    this.pose('chest', a.pitch * 0.2 + bend * 0.5 + cel * 0.15, twist * 0.55, Math.sin(this.glide) * 0.05 * speedN);
    // Голова дивиться вперед, хоч тіло й нахилене; трохи за прицілом.
    this.pose('head', a.pitch * 0.4 - this.leanX * 0.8 - bend * 0.5 + cel * 0.35, this.headYaw - twist * 0.6 - fl * 0.3, Math.sin(this.t * 7) * 0.1 * cel);

    // Права рука.
    const rest = vc.set(0.32 + side * 0.15, -0.92, -0.12 + trail * 0.9 + idleFloat).normalize();
    if (throwing) {
      va.copy(k0.dir).lerp(k1.dir, f);
      vb.copy(k0.fore).lerp(k1.fore, f);
      // На вильоті рука дивиться туди, куди цілимось (вгору/вниз).
      const aimW = Math.sin(Math.min(1, tt / 0.66) * Math.PI);
      va.y += a.pitch * aimW * 0.8;
      vb.y += a.pitch * aimW * 0.9;
      // Наприкінці — плавно до пози спокою.
      if (tt > 0.62) {
        const r = smooth((tt - 0.62) / 0.38);
        va.lerp(rest, r);
        vb.lerp(rest, r);
      }
      this.aimBone('armR', va.normalize());
      this.aimBone('foreR', vb.normalize());
    } else {
      this.aimBone('armR', rest);
      this.aimBone('foreR', vb.copy(rest).add(va.set(-0.1, 0.25, -0.35 - speedN * 0.1)).normalize());
    }
    // Ліва рука: розставлена «чарівна» поза, пливе за рухом; на замаху — вперед для рівноваги.
    const tw = throwing ? Math.sin(Math.min(1, tt / 0.62) * Math.PI) : 0;
    va.set(-0.42 - side * 0.15 + tw * 0.2, -0.86 + tw * 0.4 - cel * 0.2, -0.15 + trail * 0.85 - idleFloat - tw * 0.7 + sway * 0.3).normalize();
    this.aimBone('armL', va);
    this.aimBone('foreL', vb.copy(va).add(vc.set(0.1, 0.3 + cel * 0.6, -0.45 + trail * 0.3)).normalize());
  }


  // ---------- Пінгвінатор: товстун з пінгвіном і пончиком ----------

  /**
   * Хода перевальцем (ноги кістками), права рука тримає пінгвіна й кидає його,
   * ліва — пончик, який він час від часу підносить до рота й відкушує. Дзиґа — крутиться
   * з розставленими руками. Кидок перериває їжу.
   */
  private fatBones(a: AnimInput, dt: number, speedN: number, fwd: number, side: number, cel: number) {
    void side;
    const tt = this.throwT;
    const throwing = tt < 1;
    // Кувирок: згортається в кулю (rollK) і робить повний оберт у бік руху.
    const roll = a.roll;
    this.rollK = damp(this.rollK, roll ? 1 : 0, roll ? 22 : 9, dt);
    const rk = this.rollK;
    if (roll) {
      // Вісь — перпендикулярно до руху (up × напрям); кут — повний оберт, з розгоном і гальмуванням.
      const k = roll.k;
      const ang = (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2) * Math.PI * 2;
      vc.set(-roll.f, 0, -roll.r).normalize();
      this.rollQ.setFromAxisAngle(vc, ang);
      if (this.eatPh >= 0) {
        this.eatPh = -1;
        this.eatWait = 1.5;
      }
    } else this.rollQ.identity();

    // Їжа: раз на кілька секунд, якщо не кидає й не крутиться.
    if (this.eatPh < 0) {
      // У грі час від часу їсть; на подіумі меню — лише тримає.
      if (this.idleEating !== false && !throwing && rk < 0.1 && a.grounded) this.eatWait -= dt;
      if (this.eatWait <= 0) {
        this.eatPh = 0;
        this.bitesDone = 0;
        if (this.donut && this.donut.bites >= 7) this.donut.renew();
      }
    } else {
      this.eatPh += dt / EAT_DUR;
      const bites = BITES;
      while (this.bitesDone < bites.length && this.eatPh >= bites[this.bitesDone]!) {
        this.bitesDone++;
        if (this.donut && this.donut.bites < 7) {
          this.donut.bite();
          this.biteFlag = true;
          this.biteJerk = 1;
          this.mouth(this.biteAt);
        }
      }
      if (this.eatPh >= 1) {
        this.eatPh = -1;
        this.eatWait = 2.5 + Math.random() * 3;
      }
    }
    const ep = this.eatPh;
    const upT = ep < 0 ? 0 : smooth(THREE.MathUtils.clamp(ep / 0.2, 0, 1)) * (1 - smooth(THREE.MathUtils.clamp((ep - 0.8) / 0.2, 0, 1)));
    this.eatUp = damp(this.eatUp, upT, 14, dt);

    // Хода: ноги — маятник, тіло перевалюється з боку на бік.
    this.walkPh += dt * (2 + speedN * 6.5);
    const st = Math.sin(this.walkPh) * speedN * (1 - rk);
    const kneeR = Math.max(0, -Math.cos(this.walkPh)) * speedN * 0.55;
    const kneeL = Math.max(0, Math.cos(this.walkPh)) * speedN * 0.55;
    // У кулі: стегна до пуза, коліна зігнуті до кінця.
    this.pose('thighR', THREE.MathUtils.lerp(st * 0.5 * Math.sign(fwd || 1), 1.75, rk), 0, -0.25 * rk);
    this.pose('thighL', THREE.MathUtils.lerp(-st * 0.5 * Math.sign(fwd || 1), 1.75, rk), 0, 0.25 * rk);
    this.pose('shinR', THREE.MathUtils.lerp(-kneeR, -2.3, rk));
    this.pose('shinL', THREE.MathUtils.lerp(-kneeL, -2.3, rk));

    let lean = 0;
    if (throwing) {
      const [k0, k1, f] = keyAt(THROW_BODY, tt);
      lean = THREE.MathUtils.lerp(k0.lean, k1.lean, f) * 0.5;
    }
    const laugh = Math.sin(this.t * 30) * cel;
    this.tilt.position.set(0, Math.abs(Math.sin(this.walkPh)) * 0.1 * speedN * (1 - rk) - this.squash * 0.25 + Math.abs(laugh) * 0.08, 0);
    this.tilt.rotation.set(
      (this.recoil * 0.05 + lean - fwd * 0.05) * (1 - rk),
      0,
      (Math.cos(this.walkPh) * 0.07 * speedN + this.flinch * this.flinchDir * 0.06) * (1 - rk),
    );
    // Оберт кулі навколо її центру (а не ніг): зсуваємо tilt так, щоб центр лишався на місці; і трохи нижче —
    // згорнутий, він менший і котиться по землі.
    // Тіло в кулі трохи менше: більшість ховається у вихорі, назовні — то рука, то нога, то голова.
    const bs = 1 - 0.22 * rk;
    this.tilt.scale.setScalar(bs);
    if (rk > 0.001) {
      this.tilt.quaternion.premultiply(this.rollQ);
      // Центр мас згорнутого тіла (у його власних координатах) — тут він і обертається, точно в центрі кулі.
      vc.set(0, FAT.bodyC, -0.25 * FS).multiplyScalar(bs).applyQuaternion(this.tilt.quaternion);
      vd.set(0, FAT.ball, 0).sub(vc);
      this.tilt.position.lerp(vd, rk);
    }
    // Повітряна куля: два шари вихрових смуг, що крутяться разом із кувирком і ще й самі по собі.
    const ab = this.airBall;
    if (ab) {
      ab.visible = rk > 0.03;
      if (ab.visible) {
        ab.position.set(0, FAT.ball, 0);
        ab.scale.setScalar(FAT.ball * (0.6 + 0.4 * rk));
        ab.quaternion.copy(this.rollQ);
        const [outer, inner] = ab.children as THREE.Mesh[];
        outer!.rotation.set(this.t * 3.1, this.t * 5.3, 0);
        inner!.rotation.set(-this.t * 4.2, 0, this.t * 6.7);
        (outer!.material as THREE.MeshBasicMaterial).opacity = 0.75 * rk;
        (inner!.material as THREE.MeshBasicMaterial).opacity = 0.6 * rk;
      }
    }

    const fl = this.flinch * this.flinchDir;
    this.headYaw = damp(this.headYaw, Math.sin(this.t * 0.6) * 0.15 * (1 - speedN) * (1 - this.eatUp), 5, dt);
    this.biteJerk = damp(this.biteJerk, 0, 10, dt);
    // Жування: щелепа відкривається перед укусом, клацає на ньому й жує до наступного; голова в такт.
    const { jaw, nod } = chew(this.eatPh);
    this.jaw = damp(this.jaw, jaw, 30, dt);
    if (this.jawU) this.jawU.value = this.jaw;
    const curl = -0.55 * rk;
    this.pose('spine', Math.sin(this.t * 2) * 0.025 + laugh * 0.04 + curl, fl * 0.15 * (1 - rk), 0);
    this.pose('chest', (a.pitch * 0.15 + cel * 0.12) * (1 - rk) + curl, fl * 0.2 * (1 - rk), 0);
    this.pose(
      'head',
      (a.pitch * 0.35 + cel * 0.4 + laugh * 0.1) * (1 - rk) - 0.6 * rk - nod * 0.09 * this.eatUp - this.biteJerk * 0.12,
      (this.headYaw - fl * 0.25) * (1 - rk),
      0,
    );

    // Права рука з пінгвіном: тримає збоку перед пузом; кидок — замах і ривок уперед; у дзизі — врізнобіч.
    if (throwing) {
      const [k0, k1, f] = keyAt(THROW_KEYS, tt);
      va.copy(k0.dir).lerp(k1.dir, f);
      vb.copy(k0.fore).lerp(k1.fore, f);
      const aimW = Math.sin(Math.min(1, tt / 0.66) * Math.PI);
      va.y += a.pitch * aimW * 0.8;
      vb.y += a.pitch * aimW * 0.9;
      this.aimBone('armR', va.normalize());
      this.aimBone('foreR', vb.normalize());
      // Наприкінці — плавно назад до пози «тримає пінгвіна».
      if (tt > 0.62) this.ikArm('armR', 'foreR', ikT.copy(FAT.handR), 1, smooth((tt - 0.62) / 0.38));
    } else this.ikArm('armR', 'foreR', ikT.copy(FAT.handR).setY(FAT.handR.y + cel * 1.2).lerp(FAT.hugR, rk), 1, 1);
    // Ліва з пончиком: біля пуза → до рота (кисть точно туди, куди треба, — розрахунок по довжинах кісток).
    ikT.copy(FAT.handL).lerp(FAT.handEat, this.eatUp).lerp(FAT.hugL, rk);
    this.ikArm('armL', 'foreL', ikT, -1, 1);
    // Пальці стискають пінгвіна й пончик.
    // Кулак за спиною пінгвіна — щоб жоден палець не прорізався крізь нього.
    this.grip('R_', 1.25);
    this.grip('L_', 0.8);

    this.placeProps(dt);
  }

  /** Пальці зігнуті «в кулак навколо предмета». prefix — 'R_' / 'L_'. */
  private grip(prefix: string, k: number) {
    if (!this.fingers) {
      this.fingers = [];
      this.model.traverse((o) => {
        const m = /^([RL]_)(Index|Mid|Ring|Pinky|Thumb)(\d)$/.exec(o.name);
        if (m) this.fingers!.push({ bone: o as THREE.Bone, bind: o.quaternion.clone(), side: m[1]!, thumb: m[2] === 'Thumb', seg: +m[3]! });
      });
    }
    for (const f of this.fingers) {
      if (f.side !== prefix) continue;
      const ang = (f.thumb ? 0.9 : f.seg === 1 ? 0.95 : 0.85) * k;
      qw.setFromAxisAngle(FINGER_AXIS, ang);
      f.bone.quaternion.copy(f.bind).multiply(qw);
    }
  }
  private fingers: { bone: THREE.Bone; bind: THREE.Quaternion; side: string; thumb: boolean; seg: number }[] | null = null;

  /**
   * Щелепи в моделі немає — робимо її у шейдері: вершини підборіддя й бороди (під лінією рота,
   * спереду, прив'язані до голови) повертаються навколо точки біля вуха на кут jawU.
   */
  private setupJaw() {
    this.model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const g = mesh.geometry;
      if (!g.getAttribute('jawW')) {
        const bones = mesh.skeleton.bones;
        const ids = new Set(bones.map((b, i) => (/^(Head|NeckTwist0[12])$/.test(b.name) ? i : -1)).filter((i) => i >= 0));
        const si = g.getAttribute('skinIndex');
        const sw = g.getAttribute('skinWeight');
        const pos = g.getAttribute('position');
        const w = new Float32Array(pos.count);
        const ss = (e0: number, e1: number, x: number) => {
          const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
          return t * t * (3 - 2 * t);
        };
        for (let i = 0; i < pos.count; i++) {
          let hw = 0;
          for (let k = 0; k < 4; k++) if (ids.has(si.getComponent(i, k))) hw += sw.getComponent(i, k);
          const y = pos.getY(i);
          const x = pos.getX(i);
          const z = Math.abs(pos.getZ(i));
          w[i] = Math.min(1, hw * 1.5) * ss(JAW.mouthY + 0.004, JAW.mouthY - 0.016, y) * ss(-0.06, 0.02, x) * ss(0.2, 0.14, z);
        }
        g.setAttribute('jawW', new THREE.BufferAttribute(w, 1));
      }
      const u = { value: 0 };
      this.jawU = u;
      for (const m of this.materials) {
        m.customProgramCacheKey = () => 'jaw';
        m.onBeforeCompile = (sh) => {
          sh.uniforms.jawAng = u;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float jawW;\nuniform float jawAng;')
            .replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              {
                // Нижня щелепа з бородою: трохи повертається навколо точки біля вуха й опускається.
                float ja = jawAng * jawW * 1.4;
                vec2 d = transformed.xy - vec2(${JAW.pivotX.toFixed(3)}, ${JAW.pivotY.toFixed(3)});
                float c = cos(ja), s = sin(ja);
                transformed.xy = vec2(${JAW.pivotX.toFixed(3)}, ${JAW.pivotY.toFixed(3)}) + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
                transformed.y += jawAng * jawW * 0.11;
              }`,
            );
        };
        m.needsUpdate = true;
      }
    });
  }

  /**
   * Дволанкова рука (плече → лікоть → кисть): ставить кисть у точку target (простір tilt).
   * side: 1 — права, −1 — ліва (лікоть дивиться назовні й донизу). w — наскільки застосувати (0…1).
   */
  private ikArm(arm: string, fore: string, target: THREE.Vector3, side: number, w: number) {
    const ca = this.ctl[arm];
    const cf = this.ctl[fore];
    if (!ca?.child || !cf?.child || w <= 0) return;
    // Довжини — з bind-пози (раз).
    const len = (this.ikLen[arm] ??= (() => {
      ca.bone.quaternion.copy(ca.bindQ);
      cf.bone.quaternion.copy(cf.bindQ);
      this.root.updateWorldMatrix(true, true);
      const s0 = ca.bone.getWorldPosition(new THREE.Vector3());
      const e0 = cf.bone.getWorldPosition(new THREE.Vector3());
      const h0 = cf.child!.getWorldPosition(new THREE.Vector3());
      const k = 1 / this.root.getWorldScale(new THREE.Vector3()).x;
      return [s0.distanceTo(e0) * k, e0.distanceTo(h0) * k] as [number, number];
    })());
    const [L1, L2] = len;
    this.tilt.updateWorldMatrix(true, false);
    ca.bone.updateWorldMatrix(true, false);
    const S = this.tilt.worldToLocal(ca.bone.getWorldPosition(ikS));
    const D = ikD.copy(target).sub(S);
    const d = THREE.MathUtils.clamp(D.length(), Math.abs(L1 - L2) + 0.01, L1 + L2 - 0.01);
    D.normalize();
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - along * along));
    // Лікоть — назовні, донизу й трохи назад.
    const pole = ikP.set(side * 0.8, -1, 0.35);
    pole.addScaledVector(D, -pole.dot(D)).normalize();
    const E = ikE.copy(S).addScaledVector(D, along).addScaledVector(pole, h);
    const H = ikH.copy(S).addScaledVector(D, d);
    // Напрями з простору tilt — у простір персонажа (root), де працює aimBone.
    // Власні вектори: aimBone користується спільними тимчасовими va/vb.
    const up = E.clone().sub(S).normalize().applyQuaternion(this.tilt.quaternion);
    const fo = H.clone().sub(E).normalize().applyQuaternion(this.tilt.quaternion);
    if (w < 1) {
      this.blendAim(arm, up, w);
      this.blendAim(fore, fo, w);
    } else {
      this.aimBone(arm, up);
      this.aimBone(fore, fo);
    }
  }
  private ikLen: Record<string, [number, number]> = {};

  /** Плавно довертає кістку від поточної пози до напрямку dir (частка w). */
  private blendAim(key: string, dir: THREE.Vector3, w: number) {
    const c = this.ctl[key];
    if (!c) return;
    const before = c.bone.quaternion.clone();
    this.aimBone(key, dir);
    c.bone.quaternion.copy(before.slerp(c.bone.quaternion, w));
  }

  /** Пінгвін і пончик — у кистях (позиції кісток щокадру, простір tilt). */
  private placeProps(dt: number) {
    if (!this.penguin && !this.donut) return;
    this.root.updateMatrixWorld(true);
    const handR = this.hand;
    if (this.penguin && handR) {
      // Після вильоту пінгвіна в руці порожньо, наприкінці кидка з'являється новий.
      const flying = this.throwT >= THROW_RELEASE && this.throwT < 0.95;
      this.penguinPop = flying ? 0 : Math.min(1, this.penguinPop + dt / 0.25);
      const k = this.penguinPop;
      this.penguin.visible = k > 0.01;
      this.tilt.worldToLocal(handR.getWorldPosition(va));
      // Пінгвін сидить на долоні: низ — у кисті, бік притиснутий до пуза, дивиться вперед і трохи назовні.
      // Під час кидка — тримається за кисть і перекидається разом із нею.
      const throwing = this.throwT < THROW_RELEASE;
      this.penguin.position.copy(va).add(vb.set(-0.22, -0.1, -0.62).multiplyScalar(FS));
      // Модель пінгвіна дивиться в +X — повертаємо дзьобом уперед і трохи назовні.
      this.penguin.rotation.set(0, Math.PI / 2 - 0.4, throwing ? this.throwT * 2.4 : -0.08, 'YXZ');
      const sc = (this.cfg.fat?.penguinSize ?? 1) * (k < 1 ? 1 - Math.pow(1 - k, 3) : 1);
      this.penguin.scale.setScalar(sc);
    }
    const handL = this.ctl.handL?.bone;
    if (this.donut && handL) {
      // Тримає перед собою (кільце дивиться вперед) → біля рота: центр точно в FAT.donutEat,
      // відкушений край повернутий до рота; на укусі — ривок до рота.
      this.tilt.worldToLocal(handL.getWorldPosition(va));
      const hold = vb.copy(va).add(vc.set(0.05, 0.12, -0.42).multiplyScalar(FS));
      const eat = vc.copy(FAT.donutEat).lerp(FAT.mouth, this.biteJerk * 0.15);
      const e = this.eatUp;
      this.donut.root.position.copy(hold).lerp(eat, e);
      // Напрям від центру пончика до рота — у площині кільця (після повороту на 90° навколо Y): y = sinφ, z = −cosφ.
      const toMouth = Math.atan2(FAT.mouth.y - FAT.donutEat.y, -(FAT.mouth.z - FAT.donutEat.z));
      const holdZ = Math.PI * 0.5 - this.donut.biteAngle;
      const eatZ = toMouth - this.donut.biteAngle;
      this.donut.root.rotation.set(0, (Math.PI / 2) * e, holdZ + (eatZ - holdZ) * e);
      this.donut.root.visible = this.donut.bites < 7 || this.eatPh >= 0;
    }
  }

  /** Точка рота (світові координати). */
  private mouth(out: THREE.Vector3) {
    const h = this.ctl.head?.bone;
    if (!h) return out.set(0, this.visualHeight * 0.8, 0).applyMatrix4(this.root.matrixWorld);
    this.root.updateWorldMatrix(true, true);
    h.getWorldPosition(out);
    const fwd = vb.set(0, -0.35, -0.5).applyQuaternion(this.root.quaternion);
    return out.add(fwd);
  }

  popBite(out: THREE.Vector3) {
    if (!this.biteFlag) return false;
    this.biteFlag = false;
    out.copy(this.biteAt);
    return true;
  }

  /** Повертає кістку (від bind-пози) так, щоб вона дивилась у напрямку `dir` (простір персонажа). */
  private aimBone(key: string, dir: THREE.Vector3) {
    const c = this.ctl[key];
    if (!c || !c.child) return;
    const bone = c.bone;
    bone.quaternion.copy(c.bindQ);
    bone.updateWorldMatrix(true, false);
    c.child.updateWorldMatrix(false, false);
    this.root.getWorldQuaternion(qr);
    const from = bone.getWorldPosition(va.clone());
    const cur = c.child.getWorldPosition(vb.clone()).sub(from).applyQuaternion(qp.copy(qr).invert()).normalize();
    qa.setFromUnitVectors(cur, dir); // дельта в просторі персонажа
    qw.copy(qr).multiply(qa).multiply(qp); // → світовий простір
    bone.getWorldQuaternion(qb);
    qb.premultiply(qw);
    bone.parent!.getWorldQuaternion(qa);
    bone.quaternion.copy(qa.invert().multiply(qb));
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
  holdKick(k: number | null) {
    if (!this.cfg.kickDur) return;
    this.kickHold = k;
    if (k !== null) this.throwT = 1;
  }
  shoot(kick = false) {
    this.recoil = 1;
    if (kick && this.cfg.kickDur) {
      // Після заряду — одразу удар (без підкидання).
      this.kickT = this.kickHold !== null ? KICK_HOLD : 0;
      this.kickHold = null;
      this.throwT = 1;
      return;
    }
    this.throwT = 0;
    // Кидає пінгвіна — пончик опускає.
    if (this.eatPh >= 0) {
      this.eatPh = -1;
      this.eatWait = 2.5 + Math.random() * 2;
    }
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
  /** Чорні напівпрозорі клуби, що кружляють довкола, здіймаються й тануть — тінь-привид. */
  private makeAura(n: number) {
    const tex = auraTexture();
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false });
      const spr = new THREE.Sprite(mat);
      spr.renderOrder = 2;
      this.root.add(spr);
      this.aura.push({ spr, mat, ph: i / n, ang: Math.random() * Math.PI * 2, spd: (0.5 + Math.random() * 0.6) * (i % 2 ? 1 : -1), r: 0.65 + Math.random() * 0.5 });
    }
  }
  private updateAura(dt: number) {
    if (!this.aura.length) return;
    // Під час смерті тінь розсіюється разом із попелом.
    this.auraK = damp(this.auraK, this.dead ? 0 : 1, this.dead ? 3 : 2, dt);
    const H = this.visualHeight;
    const base = this.tilt.position.y;
    for (const c of this.aura) {
      c.ph = (c.ph + dt * 0.28) % 1;
      c.ang += dt * c.spd;
      const p = c.ph;
      const r = c.r * (0.8 + p * 0.7);
      c.spr.position.set(Math.cos(c.ang) * r + this.tilt.position.x * (1 - p), base + p * H * 1.05, Math.sin(c.ang) * r + this.tilt.position.z * (1 - p));
      const s = 0.55 + p * 0.95;
      c.spr.scale.set(s, s * 1.6, 1);
      c.mat.rotation += dt * c.spd * 0.6;
      c.mat.opacity = Math.sin(p * Math.PI) * 0.6 * this.auraK;
    }
  }

  /** Висота лінії розсипання (світова), поки персонаж обертається на попіл; інакше null. */
  ashLine(): { x: number; z: number; y0: number; y1: number } | null {
    if (!this.dead || !this.cfg.ash || !this.tilt.visible || this.deathT > this.cfg.ash * 0.8) return null;
    const p = this.root.getWorldPosition(va);
    return { x: p.x, z: p.z, y0: this.ashBase, y1: this.ashTop };
  }

  die() {
    this.dead = true;
    if (this.cfg.ash) {
      this.root.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(this.tilt, true);
      this.ashTop = b.max.y;
      this.ashBase = b.min.y;
      for (const m of this.materials as THREE.MeshStandardMaterial[]) if (m.color) m.userData.baseColor ??= m.color.clone();
    }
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
    this.kickHold = null;
    this.kickT = 1;
    this.celebT = 0;
    this.fly = 0;
    this.deathT = 0;
    this.tilt.rotation.set(0, 0, 0);
    this.tilt.position.set(0, 0, 0);
    this.tilt.scale.set(1, 1, 1);
    this.tilt.visible = true;
    if (this.cfg.ash) {
      for (const m of this.materials as THREE.MeshStandardMaterial[]) {
        if (m.userData.baseColor) m.color.copy(m.userData.baseColor);
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
        if (m.emissiveMap) m.emissiveIntensity = this.cfg.glow ?? 0;
      }
    }
    if (this.puddle) this.puddle.visible = false;
    this.rollK = 0;
    this.tilt.scale.setScalar(1);
    if (this.airBall) this.airBall.visible = false;
    this.jaw = 0;
    this.rollQ.identity();
    this.eatPh = -1;
    this.eatUp = 0;
    this.penguinPop = 1;
    this.donut?.renew();
    for (const k of Object.keys(this.ctl)) this.pose(k, 0);
    this.mixer.stopAllAction();
    this.current = null;
    this.playBase('idle', 0);
  }
  getMuzzle(out: THREE.Vector3) {
    this.root.updateWorldMatrix(true, true);
    // Ширяючий кидає з кисті — яйце вилітає рівно з руки.
    if (this.hand && this.cfg.hover) return this.hand.getWorldPosition(out);
    if (this.penguin) return this.penguin.getWorldPosition(out);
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

/** М'яка чорна пляма з рваними краями — клуб диму для тіні-привида. */
let auraTex: THREE.CanvasTexture | null = null;
function auraTexture() {
  if (auraTex) return auraTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 7; i++) {
    const cx = 64 + (Math.random() - 0.5) * 40;
    const cy = 64 + (Math.random() - 0.5) * 40;
    const r = 26 + Math.random() * 22;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  }
  auraTex = new THREE.CanvasTexture(c);
  return auraTex;
}
