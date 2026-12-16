import * as THREE from 'three';
import {
  ARENA,
  BOT,
  CHARACTERS,
  PLAYER,
  FLY,
  RESPAWN_DELAY,
  TICK_DT,
  stepFighter,
  WEAPONS,
  ballisticDir,
  forwardFromYaw,
  getChar,
  movePlayer,
  newMoveState,
  playerAABB,
  raycastWorld,
  rightFromYaw,
  stepProjectile,
  type AABB,
  type CharId,
  type PlayerState,
  type Projectile,
  type ProjectileEvent,
  type LobbyState,
  type NetFighter,
  type NetHit,
  type Team,
  type Vec3,
  type WeaponDef, DAMAGE, SPIN, canSpin, newSpin, stepSpin, rollInput, rollDir, ROLL_VEC, type SpinState, MatchRules, matchKind, type MatchEvent, type NetMatch } from '@arena/shared';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BlockCharacter } from '../characters/BlockCharacter';
import type { CharacterView } from '../characters/CharacterView';
import { GltfCharacter } from '../characters/GltfCharacter';
import { makeItem } from '../characters/items';
import { loadFirst, loadGlb } from '../characters/loadModel';
import { Feathers } from './Feathers';
import { Menu, savedGoal, type MatchConfig } from './Menu';
import { Tutorial } from './Tutorial';
import { Net } from './Net';
import { Sfx } from './Audio';
import { BotBrain } from './Bot';
import { CameraRig } from './CameraRig';
import { Effects } from './Effects';
import { Hud } from './Hud';
import { Input } from './Input';
import { blobTexture, buildWorld, type WorldHandle } from './World';
import { buildMaidan } from './MaidanWorld';
import { IS_TOUCH, TouchControls } from './TouchControls';

const TEAM_HEX: Record<Team, number> = { red: 0xe04848, blue: 0x4a7ff0 };
/** Боти б'ють слабше, ніж гравець. */
const BOT_DAMAGE_SCALE = DAMAGE.botPercent / 100;

interface Actor {
  s: PlayerState;
  prev: Vec3;
  render: THREE.Vector3;
  view: CharacterView;
  blob: THREE.Mesh;
  ring: THREE.Mesh;
  bot: BotBrain | null;
  fireCd: number;
  /** Паливо польоту (лише для тих, хто вміє літати). */
  fuel: number;
  flying: boolean;
  /** Бот: залишок поточного «підльоту». */
  flyBurst: number;
  /** Таймер наступного клубу диму. */
  smokeT: number;
  flameAcc: number;
  /** Манекен у навчанні: стоїть і чекає влучань. */
  dummy?: boolean;
  /** Фіксована точка появи (навчання). */
  home?: Vec3;
  /** Онлайн: інший гравець — позицію дає сервер, ми лише малюємо (з невеликою затримкою). */
  remote?: { buf: { at: number; f: NetFighter }[] };
  /** Онлайн: номер «життя» з сервера (зміна = відродився). */
  netLife?: number;
  /** Суперсила «дзиґа» (Пінгвінатор) і коли кого востаннє зачепило. */
  spin: SpinState;
  spinHit: Map<Actor, number>;
}

/** Пауза між вбивством і фразою вбивці, с. */
const VOICE_DELAY = 0.9;
/** Ймовірність, що вбивця скаже фразу (0.5 — у половині вбивств). */
const VOICE_CHANCE = 0.5;

interface LiveProjectile {
  p: Projectile;
  owner: Actor;
  mesh: THREE.Group;
  prev: Vec3;
  lamp: THREE.Object3D | null;
  /** Яйце з пташкою: модель яйця, пташка всередині (з'являється, коли яйце «вилуплюється»). */
  egg?: THREE.Object3D;
  chick?: THREE.Object3D;
  hatched?: boolean;
  /** Онлайн: лише картинка — урон рахує сервер. id — номер снаряда на сервері (для чужих). */
  vis?: boolean;
  netId?: number;
  wait?: number;
}

/** Через скільки секунд польоту яйце точно вилупиться (або раніше — поруч із ціллю). */
const HATCH_AT = 0.55;
/** Модель пінгвіна (Tripo) уже дивиться дзьобом у −Z (наш «перед»). */
const PENGUIN_FACING = 0;
/** Пінгвін у руці й у польоті — однакового розміру, м. */
const PENGUIN_SIZE = 1.4;
/**
 * Поза пінгвіна в польоті (у системі снаряда після lookAt: −Z — куди летить, +Y — угору):
 * стоїть «рівно» — ногами донизу, дзьобом уперед (модель дивиться в +X → повертаємо на 90° навколо Y),
 * трохи нахилений уперед, і махає ластами.
 */
const PENGUIN_FLY_Q = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.35)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
/** Як часто Чорний маг б'є яйце ногою замість кидка рукою. */
const KICK_CHANCE = 0.1;
/** Заряджений удар ногою: скільки тримати до повної шкали, с; з якого моменту тиск — це вже заряд. */
const CHARGE_FULL = 1.4;
const CHARGE_START = 0.22;
const HATCH_NEAR = 4.5;

/** Моделі-снаряди з Tripo: копія сцени, приведена до розміру, низ — по центру, без «металу». */
/** Крила фламінго (у координатах моделі): плече, кінчик, висота осі змаху. */
const FLAP_SHOULDER = 0.12;
const FLAP_TIP = 0.42;
const FLAP_PIVOT_Y = 0.55;
const FLAP_HZ = 4.5;

/** На скільки в минуле малюємо інших гравців онлайн (2 знімки при 20/с). */
const NET_DELAY_MS = 100;

/**
 * Крила пінгвіна (у моделі одна сітка без кісток): вершини ласт по боках тулуба повертаються
 * назовні-вгору навколо «плеча» на кут flap. Координати — у просторі геометрії моделі (висота 0…1, ширина по Z).
 */
function penguinWings(mat: THREE.Material, flap: { value: number }) {
  mat.customProgramCacheKey = () => 'pflap';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWing = flap;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWing;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        float sz = transformed.z < 0.0 ? -1.0 : 1.0;
        float ww = smoothstep(0.24, 0.32, abs(transformed.z)) * smoothstep(0.1, 0.22, transformed.y) * (1.0 - smoothstep(0.6, 0.7, transformed.y));
        vec2 d = vec2(transformed.z - sz * 0.25, transformed.y - 0.63);
        float a = sz * uWing * ww;
        float c = cos(a), s = sin(a);
        transformed.zy = vec2(sz * 0.25, 0.63) + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
      }`,
    );
  };
  // Текстура від Tripo бліда: темне — темніше, біле — біліше, щоб пінгвін був чорно-білим, а не сірим.
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      diffuseColor.rgb = clamp((diffuseColor.rgb - 0.42) * 1.55 + 0.42, 0.0, 1.0);
      diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), diffuseColor.rgb, 1.35);`,
    ).replace(
      '#include <emissivemap_fragment>',
      // Підсвітка (щоб на нічній площі пінгвін не тонув у темряві) — з тим самим контрастом, а не сірою плямою.
      `#include <emissivemap_fragment>
      {
        vec3 e = totalEmissiveRadiance / max(emissive, vec3(0.0001));
        e = clamp((e - 0.42) * 1.7 + 0.42, 0.0, 1.0);
        e = mix(vec3(dot(e, vec3(0.299, 0.587, 0.114))), e, 1.4);
        totalEmissiveRadiance = e * e * emissive;
      }`,
    );
  };
  mat.needsUpdate = true;
}

function propModel(gltf: { scene: THREE.Object3D }, size: number) {
  const o = gltf.scene.clone(true);
  const b = new THREE.Box3().setFromObject(o);
  const dim = b.getSize(new THREE.Vector3());
  o.scale.setScalar(size / Math.max(dim.x, dim.y, dim.z));
  const b2 = new THREE.Box3().setFromObject(o);
  o.position.sub(b2.getCenter(new THREE.Vector3()));
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (mat.isMeshStandardMaterial) {
      mat.metalnessMap = null;
      mat.metalness = 0;
      mat.roughness = Math.max(mat.roughness, 0.6);
      if (mat.map) {
        mat.emissiveMap = mat.map;
        mat.emissive.setScalar(1);
        mat.emissiveIntensity = 0.35;
      }
    }
    mesh.material = mat;
  });
  const holder = new THREE.Group();
  holder.add(o);
  return holder;
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig: CameraRig;
  private effects: Effects;
  private input: Input;
  private hud: Hud;
  private world!: WorldHandle;
  private sfx = new Sfx();
  private actors: Actor[] = [];
  private projectiles: LiveProjectile[] = [];
  private projId = 0;
  private player!: Actor;
  private boxes = ARENA.boxes;
  private score: Record<Team, number> = { red: 0, blue: 0 };
  /** Правила матчу (до N вбивств / раундів); null — без ліміту (навчання). Онлайн рахує сервер, тут — лише для підписів. */
  private rules: MatchRules | null = null;
  private lastCfg: MatchConfig | null = null;
  /** Останній стан матчу від сервера (щоб помітити зміну раунду / кінець). */
  private netMatch: NetMatch | null = null;
  private playing = false;
  private play: () => void = () => {};
  private tutorial: Tutorial | null = null;
  private net: Net | null = null;
  private netChip: HTMLDivElement | null = null;
  /** Снаряд, чий урон зараз рахуємо (для навчання). */
  private curProj: LiveProjectile | null = null;
  private tutCounted = new WeakSet<LiveProjectile>();
  private acc = 0;
  private last = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private models = new Map<CharId, GLTF | null>();
  private selected: CharId = 'sanych';
  private menu!: Menu;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private eggModel: THREE.Group | null = null;
  private chickModel: THREE.Group | null = null;
  private flamingoModel: THREE.Group | null = null;
  /** Пінгвін Пінгвінатора — у руці й у польоті. */
  private penguinModel: THREE.Group | null = null;
  private feathers!: Feathers;
  private time = 0;
  /** Кут змаху крил фламінго (рад), спільний для всіх у польоті. */
  private flapU = { value: 0 };
  /** Ласти пінгвіна: у руці (ледь) і в польоті (щосили). */
  private wingIdle = { value: 0 };
  private wingFly = { value: 0 };
  private penguinFlyMat: THREE.Material | null = null;
  private flapT = 0;
  private flapPrev = 0;
  private tmpD = new THREE.Vector3();

  constructor(private root: HTMLElement) {
    // Безпечний режим графіки: вмикається сам, якщо на цьому компі вже був білий екран / збій.
    // Без згладжування, піксель 1:1 і вбудована відеокарта — на ноутбуках з Intel + NVIDIA
    // саме передача кадру між двома картами дає білий екран.
    const safe = localStorage.getItem(GPU_SAFE_KEY) === '1';
    this.gpuSafe = safe;
    this.renderer = new THREE.WebGLRenderer(safe ? { antialias: false, powerPreference: 'low-power' } : { antialias: true });
    const cv = this.renderer.domElement;
    let lostTimer = 0;
    cv.addEventListener('webglcontextlost', (e) => {
      // preventDefault — щоб браузер повернув графіку сам; three.js тоді все перезавантажить.
      e.preventDefault();
      console.warn('[gpu] WebGL context lost');
      lostTimer = window.setTimeout(() => this.gpuFailed('context lost'), 2500);
    });
    cv.addEventListener('webglcontextrestored', () => {
      console.info('[gpu] WebGL context restored');
      clearTimeout(lostTimer);
    });
    {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      console.info('[gpu]', safe ? '(safe)' : '', name);
      // Діагностика: відкрий гру з ?gpu у посиланні — і зроби скрін цього блоку.
      if (new URLSearchParams(location.search).has('gpu')) {
        const box = document.createElement('pre');
        box.className = 'gpu-diag';
        const errs: string[] = [];
        const oe = console.error.bind(console);
        console.error = (...a: unknown[]) => {
          errs.push(a.map(String).join(' ').slice(0, 300));
          oe(...a);
        };
        window.addEventListener('error', (e) => errs.push(String(e.message)));
        const show = () => {
          box.textContent = [
            `GPU: ${name}`,
            `WebGL2: ${this.renderer.capabilities.isWebGL2} · безпечний режим: ${safe ? 'так' : 'ні'}`,
            `Точки: ${gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)} · текстури: ${gl.getParameter(gl.MAX_TEXTURE_SIZE)} · DPR: ${devicePixelRatio}`,
            `Контекст втрачено: ${gl.isContextLost()} · білих перевірок: ${this.whiteHits}`,
            `Браузер: ${navigator.userAgent}`,
            errs.length ? `Помилки:\n${errs.slice(-6).join('\n')}` : 'Помилок нема',
          ].join('\n');
        };
        show();
        setInterval(show, 1000);
        document.body.appendChild(box);
        // Кнопка «скинути безпечний режим» для перевірок.
        if (safe) box.addEventListener('dblclick', () => { localStorage.removeItem(GPU_SAFE_KEY); location.reload(); });
      }
    }
    // Площини відсікання — для смерті «попелом».
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(safe ? 1 : Math.min(window.devicePixelRatio, IS_TOUCH ? 1.25 : 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    root.appendChild(this.renderer.domElement);
    this.rig = new CameraRig(window.innerWidth / window.innerHeight);
    this.effects = new Effects(this.scene);
    this.feathers = new Feathers(this.scene);
    this.feathers.groundAt = (x, z, y) => this.groundUnder(this.tmpD.set(x, y, z));
    this.input = new Input(this.renderer.domElement);
    this.hud = new Hud(root);

    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.rig.camera.aspect = window.innerWidth / window.innerHeight;
      this.rig.camera.updateProjectionMatrix();
    });
    // Телефон: замість захоплення миші — сенсорні кнопки, пауза — окремою кнопкою.
    const touch = IS_TOUCH ? new TouchControls(root, this.input) : null;
    if (touch) {
      document.body.classList.add('is-touch');
      const playBtn = root.querySelector('.overlay .play');
      if (playBtn) playBtn.textContent = 'Торкнись, щоб грати';
      const fuelLbl = root.querySelector('.weapon .fuel span');
      if (fuelLbl) fuelLbl.textContent = 'ПОЛІТ · тримай ⤒';
      touch.onAnyTouch = () => this.sfx.unlock();
      touch.onPause = () => {
        this.playing = false;
        touch.show(false);
        this.hud.showOverlay(true);
      };
    }
    const play = () => {
      this.sfx.unlock();
      this.sfx.preloadVoices(CHARACTERS.flatMap((c) => c.voiceKill ?? []));
      if (touch) {
        this.playing = true;
        this.hud.showOverlay(false);
        touch.show(true);
        void touch.enableGyro();
        // Повний екран і горизонтальна орієнтація — де браузер дозволяє (Android).
        void document.documentElement.requestFullscreen?.().catch(() => {});
        void (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {});
        return;
      }
      void this.input.lock();
    };
    this.play = play;
    this.hud.onPlayClick(play);
    this.hud.onMenuClick(() => this.toMenu());
    this.hud.onAgainClick(() => {
      if (!this.lastCfg || this.net) return;
      this.startMatch(this.lastCfg);
      this.play();
    });
    this.hud.showOverlay(false);
    this.renderer.domElement.addEventListener('click', () => {
      if (!touch && !this.input.locked && !this.menu.visible) play();
    });
    this.input.onLockChange = (locked) => {
      this.playing = locked;
      this.hud.showOverlay(!locked && !this.menu.visible && !this.tutorial?.cardOpen && this.rules?.phase !== 'over');
    };
    // Головне меню: повністю закриває арену, поки не почнеться бій.
    this.menu = new Menu(root, (id, team) => this.makeView(id, team), (cfg) => {
      this.startMatch(cfg);
      play();
    }, (id) => {
      this.startTutorial(id);
    }, (id, mode) => {
      void this.startOnline(id, mode, this.menu.joinCode ?? undefined);
    });
  }

  async start() {
    // Зала Ради лишилась (buildWorld) — карту перемикає ARENA у shared/src/maps.ts.
    this.world = ARENA.id === 'maidan' ? buildMaidan(this.scene, ARENA, this.renderer.domElement.parentElement ?? document.body, { noSnow: this.gpuSafe }) : buildWorld(this.scene, ARENA);

    // Пінгвін Пінгвінатора — потрібен ще до створення героїв (він тримає його в руці).
    const penguinG = await loadGlb('models/penguin.glb');
    if (penguinG) {
      this.penguinModel = propModel(penguinG, 1);
      this.penguinModel.children[0]!.rotation.y = PENGUIN_FACING;
      // Не «засвічувати» текстуру підсвіткою — тоді пінгвін сірий; чорна спина й білий живіт мають бути контрастні.
      this.penguinModel.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = 0.5;
        m.roughness = 0.55;
        // У руці — ледь ворушить ластами; у польоті — свій матеріал, що махає щосили.
        this.penguinFlyMat = m.clone();
        penguinWings(m, this.wingIdle);
        penguinWings(this.penguinFlyMat, this.wingFly);
      });
    }
    // .glb для кожного персонажа: models/<id>.glb → models/character.glb → блокова модель.
    await Promise.all(
      CHARACTERS.map(async (c) => {
        const r = await loadFirst([`models/${c.id}.glb`, 'models/character.glb']);
        this.models.set(c.id, r?.gltf ?? null);
        console.info(`[models] ${c.name}: ${r ? r.url : 'блокова модель'}`);
      }),
    );
    // Прийшли за посиланням-запрошенням: пропонуємо зайти в кімнату — вже коли моделі героїв завантажені.
    const code = new URLSearchParams(location.search).get('room');
    if (code) {
      this.menu.joinCode = code;
      this.menu.showOnline();
    }

    // Снаряд Володаря Жовтків: яйце, з якого вилуплюється сердита пташка.
    const [eggG, chickG, flamG] = await Promise.all([loadGlb('models/egg.glb'), loadGlb('models/chick.glb'), loadGlb('models/flamingo.glb')]);
    if (flamG) {
      // Ракета «Фламіндіч» (Tripo): модель дивиться в +Z → розвертаємо носом у -Z (напрям польоту).
      this.flamingoModel = propModel(flamG, 0.62);
      this.flamingoModel.children[0]!.rotation.y = Math.PI;
      // Насичений рожевий: підфарбовуємо текстуру (і її «самосвітіння»).
      this.flamingoModel.traverse((m) => {
        const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (!(m as THREE.Mesh).isMesh || !mat?.isMeshStandardMaterial) return;
        mat.color.set(0xff5cb4);
        mat.emissive.set(0xff4fae).multiplyScalar(0.8);
        // Махає крилами: усе, що далі від тіла по X, повертається навколо «плеча».
        // Кут спільний для всіх фламінго (одна uniform) — рахується в tickProjectiles.
        mat.onBeforeCompile = (sh) => {
          sh.uniforms.uFlap = this.flapU;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float uFlap;')
            .replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              {
                float ax = abs(transformed.x);
                float w = smoothstep(${FLAP_SHOULDER.toFixed(3)}, ${FLAP_TIP.toFixed(3)}, ax);
                if (w > 0.0) {
                  float sx = sign(transformed.x);
                  float a = uFlap * w * sx;
                  vec2 piv = vec2(sx * ${FLAP_SHOULDER.toFixed(3)}, ${FLAP_PIVOT_Y.toFixed(3)});
                  vec2 d = transformed.xy - piv;
                  float c = cos(a), sn = sin(a);
                  transformed.xy = piv + vec2(d.x * c - d.y * sn, d.x * sn + d.y * c);
                }
              }`,
            );
        };
        mat.customProgramCacheKey = () => 'flamingo-flap';
      });
    }
    if (eggG) {
      this.eggModel = propModel(eggG, 0.2);
      this.eggModel.children[0]!.rotation.x = Math.PI / 2; // довгою віссю вздовж польоту
    }
    if (chickG) {
      this.chickModel = propModel(chickG, 0.24);
      this.chickModel.children[0]!.rotation.y = Math.PI / 2; // модель дивиться в +X → у бік польоту
    }

    // Поки в меню — порожня арена з гравцем-заглушкою; бійців розставляє startMatch.
    this.player = this.spawnActor('player', 'Ти', 'red', this.selected, null);

    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Для перевірки без Pointer Lock (dev): керування клавіатурою, поворот через setLook. */
  forcePlay() {
    this.playing = true;
    this.hud.showOverlay(false);
  }
  setLook(yaw: number, pitch: number) {
    this.player.s.yaw = yaw;
    this.player.s.pitch = pitch;
  }
  debugFire() {
    this.fire(this.player, null);
  }
  get state() {
    return {
      player: this.player.s,
      bots: this.actors.filter((a) => a.bot).map((a) => a.s),
      score: this.score,
      fps: this.fps,
      projectiles: this.projectiles.length,
    };
  }

  // ---------- Створення та респавн ----------

  private makeView(charId: CharId, team: Team): CharacterView {
    const gltf = this.models.get(charId);
    return gltf ? new GltfCharacter(gltf, charId, { penguin: this.penguinModel }) : new BlockCharacter(charId, team);
  }

  /** Новий бій з меню: прибираємо всіх і розставляємо обраних бійців. */
  private startMatch(cfg: MatchConfig, opts: { keepNet?: boolean; team?: Team } = {}) {
    if (!opts.keepNet) this.leaveNet();
    this.whiteWatch = 10;
    this.whiteHits = 0;
    this.tutorial?.destroy();
    this.tutorial = null;
    this.cancelCharge(this.player);
    for (const a of this.actors) this.scene.remove(a.view.root, a.blob, a.ring);
    this.actors.length = 0;
    for (const lp of this.projectiles) this.scene.remove(lp.mesh);
    this.projectiles.length = 0;
    for (const t of this.tosses) this.scene.remove(t.mesh);
    this.tosses.length = 0;
    for (const h of this.handEggs.values()) this.scene.remove(h.mesh);
    this.handEggs.clear();
    this.timers.length = 0;
    this.rules = cfg.goal ? new MatchRules(matchKind(cfg.mode), cfg.goal) : null;
    this.score = this.rules?.score ?? { red: 0, blue: 0 };
    this.lastCfg = cfg;
    this.netMatch = null;
    this.hud.showResult(null);
    this.hud.setScore(0, 0);
    this.world.setVote(0, 0);
    this.matchNote();
    if (this.rules) this.roundIntro();

    this.selected = cfg.me;
    this.player = this.spawnActor('player', 'Ти', opts.team ?? 'red', cfg.me, null);
    cfg.allies.forEach((id, i) => this.spawnActor(`ally${i}`, getChar(id).name, 'red', id, new BotBrain()));
    cfg.enemies.forEach((id, i) => this.spawnActor(`bot${i}`, getChar(id).name, 'blue', id, new BotBrain()));
    this.hud.setupFighters(
      this.actors.map((a) => ({
        key: a.s.id,
        name: getChar(a.s.charId).name,
        charId: a.s.charId,
        team: a.s.team,
        tag: a === this.player ? 'ТИ' : a.s.team === 'red' ? 'СОЮЗНИК' : 'БОТ',
      })),
    );
    this.hud.setHp(PLAYER.maxHp);
    this.hud.setDead(null);
    this.menu.hide();
    this.rig.addShake(0);
  }

  /** Навчання: ти, манекен навпроти й покрокові підказки. */
  private startTutorial(id: CharId) {
    this.startMatch({ mode: '1v1', me: id, allies: [], enemies: [] });
    // Дві точки на відкритому місці ~11 м одна від одної, без перешкод між ними.
    const wps = ARENA.waypoints;
    // Вільна смуга від камери (4 м позаду гравця) до манекена, з запасом по боках.
    const clear = (a: Vec3, b: Vec3) => {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const ux = (b.x - a.x) / len;
      const uz = (b.z - a.z) / len;
      for (let t = -4.5; t <= len + 1.5; t += 0.5)
        for (const side of [-1.6, 0, 1.6]) {
          const x = a.x + ux * t - uz * side;
          const z = a.z + uz * t + ux * side;
          if (this.boxes.some((q) => q.max.y > 0.3 && x > q.min.x - 0.4 && x < q.max.x + 0.4 && z > q.min.z - 0.4 && z < q.max.z + 0.4)) return false;
        }
      return true;
    };
    let pair: [Vec3, Vec3] = [ARENA.spawns.red[0]!, ARENA.spawns.blue[0]!];
    let best = Infinity;
    for (const a of wps)
      for (const b of wps) {
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d < 9 || d > 13 || !clear(a, b)) continue;
        const score = Math.hypot((a.x + b.x) / 2, (a.z + b.z) / 2);
        if (score < best) {
          best = score;
          pair = [a, b];
        }
      }
    const other = id === 'lysyi' ? 'sanych' : 'lysyi';
    const dummy = this.spawnActor('dummy', 'Манекен', 'blue', other, null);
    dummy.dummy = true;
    dummy.home = pair[1];
    this.player.home = pair[0];
    this.respawn(this.player, true);
    this.respawn(dummy, true);
    this.hud.setupFighters([
      { key: 'player', name: getChar(id).name, charId: id, team: 'red', tag: 'ТИ' },
      { key: 'dummy', name: 'Манекен', charId: other, team: 'blue', tag: 'ЦІЛЬ' },
    ]);
    this.tutorial = new Tutorial(this.root, id, {
      resume: () => this.play(),
      pause: () => {
        this.cancelCharge(this.player);
        this.playing = false;
        this.hud.showOverlay(false);
        if (this.input.locked) document.exitPointerLock();
      },
      exit: () => this.toMenu(),
      restart: () => this.startTutorial(id),
    });
  }

  // ---------- Онлайн ----------

  /** Онлайн: підключитися (створити кімнату або зайти за кодом) → лобі → бій, коли господар натисне «Почати». */
  private async startOnline(id: CharId, mode: MatchConfig['mode'] | null, code?: string) {
    this.leaveNet();
    const link = (c: string) => `${location.origin}${location.pathname}?room=${c}`;
    const api = {
      code: code ?? '…',
      link: '',
      team: (t: Team) => this.net?.team(t),
      goal: (n: number) => this.net?.goal(n),
      start: () => this.net?.start(),
      leave: () => {
        this.leaveNet();
        this.menu.joinCode = null;
        history.replaceState(null, '', location.pathname);
        this.menu.show();
      },
    };
    this.menu.showLobby(api);
    let net: Net;
    try {
      net = await Net.connect({ name: getChar(id).name, charId: id, mode: mode ?? undefined }, code);
    } catch (err) {
      console.warn('[net]', err);
      const msg = String((err as Error)?.message ?? err);
      this.menu.lobbyError(
        /повна|full/i.test(msg) ? 'Кімната вже повна' : /Бій уже йде|locked/i.test(msg) ? 'У цій кімнаті вже йде бій' : code ? 'Кімнату не знайдено' : 'Сервер гри недоступний',
      );
      return;
    }
    this.net = net;
    // Своя кімната — одразу ставимо ліміт, який господар обирав минулого разу.
    if (!code && mode) net.goal(savedGoal(matchKind(mode)));
    this.menu.joinCode = null;
    history.replaceState(null, '', `${location.pathname}?room=${net.code}`);
    api.code = net.code;
    api.link = link(net.code);
    this.menu.showLobby(api);
    net.onClose = () => {
      if (this.net !== net) return;
      this.net = null;
      if (this.menu.visible) this.menu.lobbyError("Зв'язок із сервером втрачено");
      else this.showNetChip("Зв'язок із сервером втрачено", true);
    };
    net.onLobby = (l) => {
      this.menu.updateLobby(l, net.id);
      if (l.phase === 'battle' && !this.onlineBattle) this.beginOnlineBattle(l);
    };
    if (net.lobby) net.onLobby(net.lobby);
  }

  private onlineBattle = false;

  /** Господар натиснув «Почати»: ховаємо лобі, ставимо себе на свою сторону, далі все шле сервер. */
  private beginOnlineBattle(l: LobbyState) {
    const net = this.net;
    const me = l.slots.find((x) => x.id === net?.id);
    if (!net || !me?.charId) return;
    this.onlineBattle = true;
    this.startMatch({ mode: l.mode, me: me.charId, allies: [], enemies: [], goal: l.goal }, { keepNet: true, team: me.team });
    this.player.s.name = me.name;
    this.refreshNetHud();
    this.play();
  }

  private leaveNet() {
    this.onlineBattle = false;
    if (this.net) {
      this.net.leave();
      this.net = null;
      if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname);
    }
    this.netChip?.remove();
    this.netChip = null;
  }

  /** Плашка з кодом кімнати й кнопкою «Скопіювати посилання». */
  private showNetChip(text: string, error = false) {
    if (!this.netChip) {
      this.netChip = document.createElement('div');
      this.netChip.className = 'net-chip';
      this.root.appendChild(this.netChip);
    }
    const link = this.net ? `${location.origin}${location.pathname}?room=${this.net.code}` : '';
    this.netChip.classList.toggle('error', error);
    this.netChip.innerHTML = `<small>Онлайн</small><b>${text}</b>${link ? '<button class="btn btn-ghost net-copy">Скопіювати посилання</button>' : ''}${error ? '<button class="btn btn-ghost net-back">В меню</button>' : ''}`;
    this.netChip.querySelector('.net-copy')?.addEventListener('click', (e) => {
      void navigator.clipboard?.writeText(link);
      (e.currentTarget as HTMLElement).textContent = 'Скопійовано';
    });
    this.netChip.querySelector('.net-back')?.addEventListener('click', () => this.toMenu());
  }

  private refreshNetHud() {
    this.hud.setupFighters(
      this.actors.map((a) => ({
        key: a.s.id,
        name: a.s.name,
        charId: a.s.charId,
        team: a.s.team,
        tag: a === this.player ? 'ТИ' : this.net?.lobby?.slots.find((x) => x.id === a.s.id)?.bot ? 'БОТ' : a.s.team === this.player.s.team ? 'СОЮЗНИК' : 'СУПЕРНИК',
      })),
    );
  }

  /** Обробити знімки з сервера: свого бійця вирівняти й перерахувати наперед, інших — у буфер. */
  private netSync() {
    const net = this.net;
    if (!net) return;
    this.netEvents(net);
    if (!net.inbox.length) return;
    let changed = false;
    for (const { at, snap } of net.inbox) {
      const seen = new Set<string>();
      for (const f of snap.fighters) {
        seen.add(f.id);
        if (f.id === net.id) continue;
        let a = this.actors.find((o) => o.remote && o.s.id === f.id);
        if (!a) {
          a = this.spawnActor(f.id, f.name, f.team, f.charId, null);
          a.remote = { buf: [] };
          a.s.pos = { x: f.x, y: f.y, z: f.z };
          changed = true;
        }
        a.remote!.buf.push({ at, f });
        if (a.remote!.buf.length > 40) a.remote!.buf.shift();
      }
      for (let i = this.actors.length - 1; i >= 0; i--) {
        const a = this.actors[i]!;
        if (a.remote && !seen.has(a.s.id)) {
          this.scene.remove(a.view.root, a.blob, a.ring);
          this.actors.splice(i, 1);
          changed = true;
        }
      }
    }
    // Відродження (новий номер «життя») і рахунок — з найсвіжішого знімка.
    const snap = net.inbox[net.inbox.length - 1]!.snap;
    for (const f of snap.fighters) {
      const a = f.id === net.id ? this.player : this.actors.find((o) => o.remote && o.s.id === f.id);
      if (!a) continue;
      a.s.kills = f.k;
      if (a.remote) {
        a.spin.t = f.sp ?? 0;
        a.spin.dir = rollDir(f.sd);
      }
      a.s.deaths = f.d;
      if (f.alive) a.s.hp = f.hp;
      if (a.netLife === undefined) a.netLife = f.life;
      else if (f.life !== a.netLife && f.alive) {
        a.netLife = f.life;
        this.netRespawn(a, f);
      }
    }
    if (snap.m) this.netMatchUpdate(snap.m, snap.score);
    if (snap.score && (snap.score.red !== this.score.red || snap.score.blue !== this.score.blue)) {
      this.score = { ...snap.score };
      this.hud.setScore(this.score.red, this.score.blue);
      this.world.setVote(this.score.red, this.score.blue);
    }
    if (this.player.s.alive) this.hud.setHp(this.player.s.hp);
    // Свій боєць: беремо останній знімок як правду і доганяємо ще не підтверджені натискання.
    const last = snap.fighters.find((f) => f.id === net.id);
    net.inbox.length = 0;
    if (last) {
      const me = this.player;
      const s = me.s;
      if (s.team !== last.team) {
        s.team = last.team;
        changed = true;
      }
      net.ack(last.ack);
      const before = { ...s.pos };
      s.pos = { x: last.x, y: last.y, z: last.z };
      s.vel = { x: last.vx, y: last.vy, z: last.vz };
      s.grounded = last.g;
      s.airTime = last.air;
      s.jumpQueued = last.jq;
      s.jumpHeld = last.jh;
      me.fuel = last.fuel;
      me.flying = last.fl;
      me.spin.t = last.sp ?? 0;
      me.spin.charge = last.sc ?? me.spin.charge;
      me.spin.dir = rollDir(last.sd);
      for (const i of net.pending) {
        if (canSpin(s.charId)) stepSpin(me.spin, i.sp ?? 0, TICK_DT);
        stepFighter(s, me, s.charId, rollInput(me.spin, { forward: i.f, right: i.r, jump: i.j, yaw: i.yaw }), TICK_DT, this.boxes, { ceiling: ARENA.flyCeiling, speedFactor: me.spin.t > 0 ? SPIN.speed : 1 });
      }
      // Дрібну розбіжність не показуємо стрибком: зсуваємо й «попередню» позицію (рендер інтерполює між ними).
      const err = Math.hypot(s.pos.x - before.x, s.pos.y - before.y, s.pos.z - before.z);
      if (err < 1.5) {
        me.prev.x += s.pos.x - before.x;
        me.prev.y += s.pos.y - before.y;
        me.prev.z += s.pos.z - before.z;
      }
    }
    if (changed) this.refreshNetHud();
  }

  /** Події бою від сервера: чужі постріли, вибухи, урон і смерті. */
  private netEvents(net: Net) {
    for (const e of net.events) {
      if (e.t === 'shot') {
        const m = e.m;
        // Свій снаряд уже летить (намалювали в момент пострілу).
        if (m.owner === net.id) continue;
        const owner = this.actors.find((o) => o.s.id === m.owner);
        if (!owner) continue;
        const w = WEAPONS[getChar(owner.s.charId).weapon];
        const sp = Math.hypot(m.vx, m.vy, m.vz) || 1;
        const k = sp / w.speed;
        const lp = this.spawnProjectile(owner, w, new THREE.Vector3(m.x, m.y, m.z), new THREE.Vector3(m.vx / sp, m.vy / sp, m.vz / sp), m.power, m.size, k, m.blast);
        // Швидкість — точно як на сервері (там уже враховано рух стрільця).
        lp.p.vel = { x: m.vx, y: m.vy, z: m.vz };
        lp.vis = true;
        lp.netId = m.id;
        owner.view.shoot(!!m.blast);
        const vol = this.volumeFor(owner.s.pos);
        if (w.kind === 'flamingo') this.sfx.rocket(vol);
        else this.sfx.throwWhoosh(vol);
      } else if (e.t === 'imp') {
        const m = e.m;
        const i = this.projectiles.findIndex((lp) => lp.netId === m.id);
        if (i < 0) continue;
        const lp = this.projectiles[i]!;
        this.onProjectileEvent(lp, { type: 'impact', pos: { x: m.x, y: m.y, z: m.z }, normal: { x: m.nx, y: m.ny, z: m.nz }, target: -1 }, [], true);
        this.scene.remove(lp.mesh);
        this.projectiles.splice(i, 1);
      } else this.netHit(e.m, net);
    }
    net.events.length = 0;
  }

  private netHit(h: NetHit, net: Net) {
    const victim = h.victim === net.id ? this.player : this.actors.find((o) => o.s.id === h.victim);
    if (!victim || !victim.s.alive) return;
    const shooter = h.shooter === null ? null : h.shooter === net.id ? this.player : (this.actors.find((o) => o.s.id === h.shooter) ?? null);
    const dir = new THREE.Vector3(h.dx, 0, h.dz);
    if (h.amount > 0) {
      victim.s.hp = h.hp;
      victim.view.hit();
      if (!h.splash) {
        const chest = this.tmpB.set(victim.s.pos.x, victim.s.pos.y + 1.1, victim.s.pos.z);
        this.effects.burst(chest, dir.clone().negate(), 10, [TEAM_HEX[victim.s.team], 0xffffff], { speed: 5, spread: 0.9, size: 0.06, life: 0.4 });
      }
      if (shooter === this.player) {
        this.hud.showHit(h.killed);
        if (h.killed) {
          if (!getChar(shooter.s.charId).voiceKill) this.sfx.kill();
        } else this.sfx.hit();
      }
      if (victim === this.player) {
        this.hud.setHp(Math.max(0, h.hp));
        this.rig.addShake(0.35);
        this.sfx.hurt();
      }
    }
    if (h.killed) {
      // Рахунок і K/D прийдуть зі знімком — тут лише смерть, фраза й рядок у стрічці.
      const score = { ...this.score };
      const kills = shooter?.s.kills ?? 0;
      this.kill(victim, shooter, dir);
      this.score = score;
      this.hud.setScore(score.red, score.blue);
      if (shooter) shooter.s.kills = kills;
    }
  }

  /** Сервер відродив бійця: ставимо на нове місце й «оживляємо» модель. */
  private netRespawn(a: Actor, f: NetFighter) {
    const s = a.s;
    s.alive = true;
    s.hp = f.hp;
    s.respawnIn = 0;
    s.pos = { x: f.x, y: f.y, z: f.z };
    s.vel = { x: 0, y: 0, z: 0 };
    a.prev = { ...s.pos };
    if (a.remote) a.remote.buf.length = 0;
    else s.yaw = f.yaw;
    a.view.respawn();
    if (a === this.player) {
      this.hud.setDead(null);
      this.hud.setHp(f.hp);
      this.effects.burst(this.tmpA.set(f.x, f.y + 0.1, f.z), this.tmpB.set(0, 1, 0), 24, [TEAM_HEX[s.team], 0xffffff], { speed: 5, spread: 1.2, life: 0.5 });
    }
  }

  /** Інших гравців малюємо на 100 мс у минулому — між двома знімками, тож рух плавний. */
  private netInterpolate() {
    if (!this.net) return;
    const t = performance.now() - NET_DELAY_MS;
    for (const a of this.actors) {
      const buf = a.remote?.buf;
      if (!buf?.length) continue;
      let i = buf.length - 1;
      while (i > 0 && buf[i - 1]!.at > t) i--;
      const b = buf[i]!;
      const p = i > 0 ? buf[i - 1]! : b;
      const k = b.at === p.at ? 1 : Math.max(0, Math.min(1, (t - p.at) / (b.at - p.at)));
      const s = a.s;
      s.pos.x = p.f.x + (b.f.x - p.f.x) * k;
      s.pos.y = p.f.y + (b.f.y - p.f.y) * k;
      s.pos.z = p.f.z + (b.f.z - p.f.z) * k;
      a.prev.x = s.pos.x;
      a.prev.y = s.pos.y;
      a.prev.z = s.pos.z;
      let dy = b.f.yaw - p.f.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      s.yaw = p.f.yaw + dy * k;
      s.pitch = p.f.pitch + (b.f.pitch - p.f.pitch) * k;
      s.vel = { x: b.f.vx, y: b.f.vy, z: b.f.vz };
      s.grounded = b.f.g;
      a.flying = b.f.fl;
      a.fuel = b.f.fuel;
    }
  }

  /** З паузи — у головне меню. */
  private toMenu() {
    this.leaveNet();
    this.tutorial?.destroy();
    this.tutorial = null;
    if (this.input.locked) document.exitPointerLock();
    this.playing = false;
    this.hud.showOverlay(false);
    this.hud.showResult(null);
    this.rules = null;
    this.cancelCharge(this.player);
    this.menu.show();
  }

  private spawnActor(id: string, name: string, team: Team, charId: CharId, bot: BotBrain | null): Actor {
    const view = this.makeView(charId, team);
    this.scene.add(view.root);

    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 1.2),
      new THREE.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    this.scene.add(blob);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.6, 24),
      new THREE.MeshBasicMaterial({ color: TEAM_HEX[team], transparent: true, opacity: 0.75, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);

    const s: PlayerState = {
      ...newMoveState({ x: 0, y: 0, z: 0 }),
      id,
      name,
      team,
      charId,
      yaw: 0,
      pitch: 0,
      hp: PLAYER.maxHp,
      alive: true,
      kills: 0,
      deaths: 0,
      respawnIn: 0,
    };
    const a: Actor = { s, prev: { x: 0, y: 0, z: 0 }, render: new THREE.Vector3(), view, blob, ring, bot, fireCd: 0, fuel: FLY.fuel, flying: false, flyBurst: 0, smokeT: 0, flameAcc: 0, spin: newSpin(), spinHit: new Map() };
    this.actors.push(a);
    this.respawn(a, true);
    return a;
  }

  private respawn(a: Actor, initial = false) {
    const spawns = ARENA.spawns[a.s.team];
    let best = spawns[0]!;
    let bestD = -1;
    for (const sp of spawns) {
      let d = Infinity;
      for (const o of this.actors) if (o !== a && o.s.alive && o.s.team !== a.s.team) d = Math.min(d, Math.hypot(o.s.pos.x - sp.x, o.s.pos.z - sp.z));
      d += Math.random() * 3;
      if (initial) d = Math.random();
      if (d > bestD) {
        bestD = d;
        best = sp;
      }
    }
    if (a.home) best = a.home;
    Object.assign(a.s, newMoveState({ x: best.x, y: best.y + 0.05, z: best.z }));
    a.s.hp = PLAYER.maxHp;
    a.fuel = FLY.fuel;
    a.flying = false;
    a.s.alive = true;
    a.s.respawnIn = 0;
    a.s.yaw = Math.atan2(best.x, best.z);
    const foe = a.home ? this.actors.find((o) => o.s.team !== a.s.team && o.home) : undefined;
    if (foe?.home) a.s.yaw = Math.atan2(-(foe.home.x - best.x), -(foe.home.z - best.z));
    a.s.pitch = 0;
    a.prev = { ...a.s.pos };
    a.view.respawn();
    if (a === this.player) {
      this.hud.setDead(null);
      this.effects.burst(this.tmpA.set(best.x, best.y + 0.1, best.z), this.tmpB.set(0, 1, 0), 24, [TEAM_HEX[a.s.team], 0xffffff], { speed: 5, spread: 1.2, life: 0.5 });
    }
  }

  // ---------- Цикл ----------

  private frame(now: number) {
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    // У меню арену не рахуємо й не малюємо — у меню своя сцена.
    if (this.menu.visible) return;

    // Навчання: поки відкрита картка-підказка — світ стоїть, лише малюємо.
    if (this.tutorial?.cardOpen) {
      this.render(dt, this.acc / TICK_DT);
      return;
    }
    if (this.tutorial) this.tutorial.update(dt);

    if (this.player.s.alive) {
      const look = this.input.applyLook(this.player.s.yaw, this.player.s.pitch);
      if (this.tutorial && this.playing) this.tutorial.stats.look += Math.abs(look.yaw - this.player.s.yaw) + Math.abs(look.pitch - this.player.s.pitch);
      this.player.s.yaw = look.yaw;
      this.player.s.pitch = look.pitch;
    } else this.input.applyLook(0, 0);

    this.netSync();
    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK_DT && steps < 6) {
      if (this.rules?.phase !== 'over') this.tick(TICK_DT);
      this.acc -= TICK_DT;
      steps++;
    }
    if (steps === 6) this.acc = 0;
    this.net?.flush();
    this.netInterpolate();
    this.render(dt, this.acc / TICK_DT);

    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
      this.hud.setStats(this.player.s.kills, this.player.s.deaths, this.fps);
    }
  }

  private tick(dt: number) {
    this.time += dt;
    for (const a of this.actors) {
      const s = a.s;
      a.prev.x = s.pos.x;
      a.prev.y = s.pos.y;
      a.prev.z = s.pos.z;
      a.fireCd -= dt;
      if (a.remote) continue;

      if (!s.alive) {
        s.respawnIn -= dt;
        if (a === this.player) this.hud.setDead(Math.max(0, s.respawnIn));
        // Онлайн відроджує сервер (знімок з новим «життям»), не ми.
        if (this.net) continue;
        movePlayer(s, { forward: 0, right: 0, jump: false, yaw: s.yaw }, dt, this.boxes);
        if (s.respawnIn <= 0) this.respawn(a);
        continue;
      }

      let input;
      let spinTrig = 0;
      if (a.dummy) {
        // Манекен: якщо відкинуло — повертається на своє місце, далі стоїть обличчям до гравця.
        const h = a.home ?? s.pos;
        const dx = h.x - s.pos.x;
        const dz = h.z - s.pos.z;
        const far = Math.hypot(dx, dz) > 1.2;
        const p = this.player.s.pos;
        s.yaw = far ? Math.atan2(-dx, -dz) : Math.atan2(-(p.x - s.pos.x), -(p.z - s.pos.z));
        input = { forward: far && s.grounded ? 1 : 0, right: 0, jump: false, yaw: s.yaw };
      } else if (a.bot) {
        // Ціль — найближчий ворог; видимий важливіший за невидимого.
        let target: Actor | null = null;
        let sees: Vec3 | null = null;
        let best = Infinity;
        if (this.playing) {
          for (const o of this.actors) {
            if (o === a || !o.s.alive || o.s.team === s.team) continue;
            const v = this.botSees(a, o);
            const score = Math.hypot(o.s.pos.x - s.pos.x, o.s.pos.z - s.pos.z) + (v ? 0 : 1000);
            if (score < best) {
              best = score;
              target = o;
              sees = v;
            }
          }
        }
        a.bot.huntTarget = target ? target.s.pos : null;
        input = a.bot.think(s.pos, s.yaw, dt, sees);
        s.yaw = input.yaw;
        s.pitch = input.pitch;
        a.bot.fireT -= dt;
        // Кувирок уперед, на ворога: шкала повна, ворог видно і він близько.
        spinTrig = canSpin(s.charId) && a.spin.charge >= 1 && !!target && !!sees && Math.hypot(target.s.pos.x - s.pos.x, target.s.pos.z - s.pos.z) < 7 ? 1 : 0;
        if (sees && BOT.canShoot && a.bot.fireT <= 0 && a.fireCd <= 0 && a.spin.t <= 0) {
          a.bot.fireT = BOT.fireIntervalMin + Math.random() * (BOT.fireIntervalMax - BOT.fireIntervalMin);
          this.fire(a, target);
        }
      } else {
        const on = this.playing;
        input = { forward: on ? this.input.forward : 0, right: on ? this.input.right : 0, jump: on && this.input.jump, yaw: s.yaw };
        // Подвійне натискання напрямку — кувирок туди (лише хто вміє; інакше натискання просто губиться).
        const dbl = this.input.consumeDoubleTap();
        spinTrig = on && canSpin(s.charId) ? dbl : 0;
        // Онлайн: натискання йдуть на сервер, а в себе рахуємо те саме наперед (передбачення).
        if (this.net) this.net.push({ f: input.forward, r: input.right, j: input.jump, yaw: s.yaw, pitch: s.pitch, sp: spinTrig || undefined });
        if (a.view.kickWindup && a.view.holdKick) this.chargeInput(a, on, dt);
        else if (on && this.input.fireHeld && a.fireCd <= 0 && a.spin.t <= 0) this.fire(a, null);
      }

      // Політ: Space у повітрі — тяга вгору, поки є паливо.
      const canFly = !!getChar(s.charId).canFly;
      if (canFly && a.bot) {
        if (a.flyBurst <= 0 && Math.random() < dt * 0.35 && a.fuel > FLY.fuel * 0.6) a.flyBurst = 0.8 + Math.random() * 1.4;
        a.flyBurst -= dt;
        if (a.flyBurst > 0) input = { ...input, jump: true };
      }
      // У навчанні шкала кувирка заряджається одразу — не чекати.
      if (this.tutorial && a === this.player && a.spin.t <= 0) a.spin.charge = 1;
      if (canSpin(s.charId) && stepSpin(a.spin, spinTrig, dt)) this.spinStart(a);
      const spinning = a.spin.t > 0;
      const ev = stepFighter(s, a, s.charId, rollInput(a.spin, input), dt, this.boxes, { speedFactor: (a.bot ? BOT.speedFactor : 1) * (spinning ? SPIN.speed : 1), ceiling: ARENA.flyCeiling });
      if (spinning) this.spinTick(a, dt);
      if (a === this.player && this.tutorial && this.playing) {
        const t = this.tutorial.stats;
        t.move += Math.hypot(s.pos.x - a.prev.x, s.pos.z - a.prev.z);
        if (ev.jumped) t.jump++;
        if (a.flying) t.fly += dt;
      }
      if (ev.jumped) {
        a.view.jump();
        if (a === this.player) this.sfx.jump();
      }
      if (ev.landed && ev.landSpeed > 2) {
        a.view.land(ev.landSpeed);
        if (a === this.player) {
          this.sfx.land(ev.landSpeed);
          if (ev.landSpeed > 7) this.rig.addShake(ev.landSpeed / 40);
          if (ev.landSpeed > 6) this.effects.burst(this.tmpA.set(s.pos.x, s.pos.y + 0.05, s.pos.z), this.tmpB.set(0, 0.3, 0), 8, [0x8a8f99, 0x6a6f78], { speed: 3, spread: 1.4, size: 0.05, life: 0.35 });
        }
      }
      if (s.pos.y < -10 && !this.net) this.kill(a, null, new THREE.Vector3(0, 1, 0));
    }

    this.tickProjectiles(dt);

    // Матч з ботами: хто взяв раунд, новий раунд, кінець.
    if (this.rules && !this.net) {
      const alive = { red: 0, blue: 0 };
      for (const a of this.actors) if (a.s.alive) alive[a.s.team]++;
      this.onMatchEvent(this.rules.step(dt, alive));
    }
  }

  // ---------- Кувирок (суперсила Пінгвінатора) ----------

  private spinStart(a: Actor) {
    a.spinHit.clear();
    if (a === this.player && this.tutorial) this.tutorial.stats.rolls++;
    const vol = a === this.player ? 1 : this.volumeFor(a.s.pos);
    this.sfx.throwWhoosh(vol);
    if (a === this.player) this.rig.addShake(0.2);
    // Відштовхнувся — пил з-під ніг.
    const p = a.s.pos;
    for (let i = 0; i < 8; i++) {
      const ang = Math.random() * Math.PI * 2;
      this.effects.smoke(this.tmpA.set(p.x + Math.cos(ang) * 0.6, p.y + 0.15, p.z + Math.sin(ang) * 0.6), this.tmpB.set(Math.cos(ang) * 2.5, 0.5, Math.sin(ang) * 2.5), 0.45, 0.6, 0xd8d2c8);
    }
  }

  /** Поки котиться: повітря завихрюється навколо кулі, позаду — слід; удар тому, в кого влетів (онлайн б'є сервер). */
  private spinTick(a: Actor, dt: number) {
    const s = a.s;
    const c = this.tmpD.set(s.pos.x, s.pos.y + SPIN.radius, s.pos.z);
    const sp = Math.hypot(s.vel.x, s.vel.z) || 1;
    const bx = -s.vel.x / sp;
    const bz = -s.vel.z / sp;
    // Вихор: клубки повітря по колу навколо кулі, що обтікають її назад.
    if (Math.random() < dt * 45) {
      const ang = Math.random() * Math.PI * 2;
      const y = Math.cos(ang) * 1.7;
      const side = Math.sin(ang) * 1.7;
      const at = this.tmpA.set(c.x - bz * side, c.y + y, c.z + bx * side);
      this.effects.smoke(at, this.tmpB.set(bx * 7, Math.random() - 0.3, bz * 7), 0.28, 0.35, 0xeef4ff);
    }
    // Тонкі смужки повітря з боків.
    for (const k of [-1, 1]) {
      const at = this.tmpA.set(c.x - bz * 1.6 * k, c.y + (Math.random() - 0.5) * 1.4, c.z + bx * 1.6 * k);
      this.effects.burst(at, this.tmpB.set(bx, 0, bz), 1, [0xffffff, 0xe6f0ff], { speed: 5, spread: 0.1, size: 0.04, life: 0.25, gravity: 0 });
    }
    if (s.grounded && Math.random() < dt * 14) this.effects.smoke(this.tmpA.set(s.pos.x, s.pos.y + 0.1, s.pos.z), this.tmpB.set(bx * 2, 0.8, bz * 2), 0.4, 0.5, 0xd8d2c8);
    if (this.net) return;
    for (const o of this.actors) {
      if (o === a || !o.s.alive || o.s.team === s.team) continue;
      const dx = o.s.pos.x - s.pos.x;
      const dz = o.s.pos.z - s.pos.z;
      const r = SPIN.radius + (o.view.hitRadius ?? PLAYER.radius);
      if (dx * dx + dz * dz > r * r || Math.abs(o.s.pos.y - s.pos.y) > 3.5) continue;
      if ((a.spinHit.get(o) ?? -1) > this.time) continue;
      a.spinHit.set(o, this.time + SPIN.hitEvery);
      const dir = this.tmpC.set(dx || 0.01, 0, dz).normalize();
      if (a === this.player && this.tutorial && o.dummy) this.tutorial.stats.rollHits++;
      this.damage(a, o, SPIN.damage * (a.bot ? BOT_DAMAGE_SCALE : 1), dir.clone(), SPIN.knock);
      const at = this.tmpA.set(o.s.pos.x, o.s.pos.y + 1.2, o.s.pos.z);
      this.effects.burst(at, dir, 14, [0xffffff, 0xffe08a], { speed: 7, spread: 0.8, size: 0.07, life: 0.35 });
      this.sfx.hit();
      if (a === this.player) this.rig.addShake(0.3);
    }
  }

  // ---------- Матч: раунди / до N вбивств ----------

  /** Підпис під рахунком угорі. */
  private matchNote() {
    const r = this.rules;
    this.hud.setMatchNote(!r ? null : r.kind === 'rounds' ? `РАУНД ${r.round} · ДО ${r.goal}` : `ДО ${r.goal} ВБИВСТВ`);
  }

  /** Напис на початку матчу / раунду. */
  private roundIntro() {
    const r = this.rules;
    if (!r) return;
    if (r.kind === 'rounds') this.hud.showBanner(r.round === 1 ? `До ${r.goal} перемог` : `Рахунок ${this.score.red} : ${this.score.blue}`, `Раунд ${r.round}`);
    else this.hud.showBanner('Дуель', `До ${r.goal} вбивств`);
  }

  private onMatchEvent(ev: MatchEvent) {
    const r = this.rules;
    if (!r || !ev) return;
    if (ev === 'roundEnd') {
      this.hud.setScore(this.score.red, this.score.blue);
      this.world.setVote(this.score.red, this.score.blue);
      if (r.kind === 'rounds') {
        const mine = r.winner === this.player.s.team;
        this.hud.showBanner(`Раунд ${r.round}`, !r.winner ? 'Нічия' : mine ? 'Раунд ваш' : 'Раунд суперників', r.winner, 2.6);
      }
    } else if (ev === 'newRound') {
      if (!this.net) this.resetRound();
      this.matchNote();
      this.roundIntro();
    } else if (ev === 'over') this.endMatch();
  }

  /** Новий раунд (гра з ботами): снаряди геть, усі знову на своїх точках. */
  private resetRound() {
    this.cancelCharge(this.player);
    for (const lp of this.projectiles) this.scene.remove(lp.mesh);
    this.projectiles.length = 0;
    for (const t of this.tosses) this.scene.remove(t.mesh);
    this.tosses.length = 0;
    for (const a of this.actors) this.respawn(a, true);
    this.hud.setHp(PLAYER.maxHp);
  }

  /** Кінець матчу: світ зупиняється, курсор вільний, підсумок. */
  private endMatch() {
    const r = this.rules;
    if (!r) return;
    this.cancelCharge(this.player);
    this.playing = false;
    if (this.input.locked) document.exitPointerLock();
    this.hud.showOverlay(false);
    this.hud.setDead(null);
    const win = r.winner === this.player.s.team;
    this.sfx.kill();
    this.hud.showResult({
      title: win ? 'Перемога' : 'Поразка',
      win,
      red: this.score.red,
      blue: this.score.blue,
      rows: [...this.actors]
        .sort((a, b) => (a.s.team === b.s.team ? b.s.kills - a.s.kills : a.s.team === 'red' ? -1 : 1))
        .map((a) => ({ name: a === this.player ? `${getChar(a.s.charId).name} (ти)` : a.s.name, team: a.s.team, k: a.s.kills, d: a.s.deaths })),
      again: !this.net,
    });
  }

  /** Онлайн: сервер прислав стан матчу — показуємо зміни (раунд узято, новий раунд, кінець). */
  private netMatchUpdate(m: NetMatch, score: Record<Team, number>) {
    const r = this.rules;
    const prev = this.netMatch;
    this.netMatch = m;
    if (!r) return;
    r.round = m.round;
    r.phase = m.phase;
    r.winner = m.winner;
    r.score.red = score.red;
    r.score.blue = score.blue;
    if (!prev || (prev.phase === m.phase && prev.round === m.round)) return;
    this.score = { ...score };
    if (m.phase === 'roundEnd') this.onMatchEvent('roundEnd');
    else if (m.phase === 'fight' && m.round !== prev.round) this.onMatchEvent('newRound');
    else if (m.phase === 'over') this.onMatchEvent('over');
  }

  // ---------- Зброя ----------

  private enemyBoxes(owner: Actor) {
    const list: Actor[] = [];
    const boxes: AABB[] = [];
    for (const o of this.actors) {
      if (o === owner || !o.s.alive || o.s.team === owner.s.team) continue;
      list.push(o);
      boxes.push(this.hitBox(o));
    }
    return { list, boxes };
  }

  /** Тіло для влучань: за реальною висотою моделі, а не стандартні 1.8 м. */
  private hitBox(o: Actor): AABB {
    const b = playerAABB(o.s.pos);
    const h = o.view.hitHeight ?? PLAYER.height;
    const r = o.view.hitRadius ?? PLAYER.radius;
    b.max.y = o.s.pos.y + h;
    b.min.x = o.s.pos.x - r;
    b.max.x = o.s.pos.x + r;
    b.min.z = o.s.pos.z - r;
    b.max.z = o.s.pos.z + r;
    return b;
  }

  /** Точка, куди дивиться приціл гравця (промінь із центру екрана). */
  private aimPoint(a: Actor): THREE.Vector3 {
    const cam = this.rig.camera;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const startT = Math.max(0, this.tmpA.set(a.render.x, a.render.y + 1.4, a.render.z).sub(cam.position).dot(dir));
    const o = cam.position.clone().addScaledVector(dir, startT);
    const { boxes } = this.enemyBoxes(a);
    const hit = raycastWorld(o, dir, 120, this.boxes, boxes);
    return hit ? new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z) : o.addScaledVector(dir, 120);
  }

  /** Постріл/кидок: target = null — гравець цілиться прицілом, інакше бот цілиться в target. */
  private fire(a: Actor, target: Actor | null) {
    const w = WEAPONS[getChar(a.s.charId).weapon];
    a.fireCd = w.cooldown;
    // Персонаж із замахом: спершу анімація, снаряд вилітає з руки в кінці замаху.
    const windup = a.view.windup ?? 0;
    const kw = a.view.kickWindup;
    // Випадковий удар ногою — лише в ботів (гравець заряджає його, тримаючи мишку).
    if (kw && a.bot && a.view.getKickPoint && Math.random() < KICK_CHANCE) {
      // Фокус: підкидає яйце лівою рукою і б'є по ньому ногою.
      a.fireCd = Math.max(w.cooldown, kw + 0.3);
      a.view.shoot(true);
      this.startToss(a, kw);
      this.later(kw, () => {
        this.endToss(a);
        if (!a.s.alive) return;
        const foot = a.view.getKickPoint!(new THREE.Vector3());
        this.sfx.kick(a === this.player ? 1 : this.volumeFor(a.s.pos));
        this.release(a, target, w, false, foot, DAMAGE.eggKickPercent / 100);
      });
    } else if (windup > 0) {
      a.view.shoot();
      // Яйце весь замах у руці — і саме з кисті воно зривається; одразу ж у руці з'являється нове.
      this.later(windup, () => {
        if (!a.s.alive) return;
        this.release(a, target, w, false);
        const h = this.handEggs.get(a);
        if (h) h.hideT = 0.07;
      });
    } else this.release(a, target, w, true);
  }

  // ---------- Заряджений удар ногою ----------
  private holdT = 0;
  private charge: { t: number; egg: THREE.Object3D; swirl: THREE.Group; k: number } | null = null;

  /** Клік — звичайний кидок; тримаєш — заряджає удар ногою (відпустив або шкала повна — б'є). */
  private chargeInput(a: Actor, on: boolean, dt: number) {
    const held = on && this.input.fireHeld && a.s.alive;
    if (held) {
      this.holdT += dt;
      if (!this.charge && this.holdT >= CHARGE_START && a.fireCd <= 0) this.startCharge(a);
      if (this.charge) {
        this.charge.t += dt;
        this.charge.k = Math.min(1, this.charge.t / CHARGE_FULL);
        if (this.charge.k >= 1) this.releaseCharge(a);
      }
      return;
    }
    if (this.charge) this.releaseCharge(a);
    else if (this.holdT > 0 && a.s.alive && on && a.fireCd <= 0) this.fire(a, null);
    this.holdT = 0;
  }

  private startCharge(a: Actor) {
    a.view.holdKick!(0);
    const egg = this.eggModel ? this.eggModel.clone(true) : makeItem('egg');
    this.scene.add(egg);
    const swirl = this.makeSwirl();
    this.scene.add(swirl);
    this.charge = { t: 0, egg, swirl, k: 0 };
  }

  /** Міні-смерч: кілька прозорих смугастих конусів, що крутяться в різні боки. */
  private swirlTex: THREE.CanvasTexture | null = null;
  private makeSwirl() {
    if (!this.swirlTex) {
      // Дві широкі м'які смуги повітря (розмиті краї), що йдуть по спіралі.
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const x = c.getContext('2d')!;
      x.filter = 'blur(7px)';
      x.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const ox = i * 128;
        x.strokeStyle = 'rgba(240,246,255,0.75)';
        x.lineWidth = 26;
        x.beginPath();
        x.moveTo(ox - 90, 140);
        x.bezierCurveTo(ox, 110, ox + 110, 40, ox + 230, -12);
        x.stroke();
        // Тонший «хвіст» поруч — щоб не виглядало як рівна стрічка.
        x.strokeStyle = 'rgba(255,255,255,0.35)';
        x.lineWidth = 10;
        x.beginPath();
        x.moveTo(ox - 40, 140);
        x.bezierCurveTo(ox + 50, 112, ox + 150, 50, ox + 270, -12);
        x.stroke();
      }
      this.swirlTex = new THREE.CanvasTexture(c);
      this.swirlTex.wrapS = this.swirlTex.wrapT = THREE.RepeatWrapping;
    }
    const g = new THREE.Group();
    // Лійка: широка вгорі, вузька внизу; другий шар трохи менший і крутиться швидше.
    const layers = [
      { top: 0.6, bot: 0.16, h: 1.25, speed: 1 },
      { top: 0.42, bot: 0.12, h: 1.0, speed: 1.6 },
    ];
    for (const l of layers) {
      const tex = this.swirlTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(2, 1);
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(l.top, l.bot, l.h, 32, 1, true),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
      );
      m.userData.dir = l.speed;
      g.add(m);
    }
    return g;
  }

  /** Кадр заряду: яйце висить перед ногою й росте, навколо крутиться смерч, екран тремтить, шкала над головою. */
  private tickCharge(dt: number) {
    const c = this.charge;
    const a = this.player;
    if (!c) {
      this.hud.setCharge(null);
      return;
    }
    if (!a.s.alive) {
      this.cancelCharge(a);
      return;
    }
    const k = c.k;
    a.view.holdKick!(k);
    const fwdX = -Math.sin(a.s.yaw);
    const fwdZ = -Math.cos(a.s.yaw);
    const r = a.render;
    const size = 1 + k * 1.3;
    // Справа попереду (під праву ногу) — щоб з камери за спиною було видно, як воно росте.
    c.egg.position.set(r.x + fwdX * 1.1 - fwdZ * 0.75, r.y + 1.4 + Math.sin(c.t * 9) * 0.04 * (1 + k), r.z + fwdZ * 1.1 + fwdX * 0.75);
    c.egg.scale.setScalar(2.4 * size * (1 + Math.sin(c.t * 30) * 0.03 * k));
    c.egg.rotation.y += dt * (3 + k * 14);
    c.egg.rotation.z = Math.sin(c.t * 23) * 0.15 * k;
    c.swirl.position.copy(c.egg.position).y -= 0.15;
    c.swirl.scale.setScalar(0.6 + k * 1.1);
    for (const m of c.swirl.children as THREE.Mesh[]) {
      m.rotation.y += dt * (6 + k * 18) * m.userData.dir;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(0.6, 0.12 + k * 0.5);
      mat.map!.offset.y -= dt * (1 + k * 2);
    }
    // Пилюка / сніг, що затягує у вихор.
    // Сніг і пил по спіралі: летять по дотичній і вгору — видно, що повітря крутиться.
    const nDust = Math.round(dt * (40 + k * 120));
    for (let i = 0; i < nDust; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rr = (0.35 + Math.random() * 0.5) * (0.6 + k * 1.1);
      this.tmpA.set(c.egg.position.x + Math.cos(ang) * rr, c.egg.position.y - 0.9 + Math.random() * 1.2, c.egg.position.z + Math.sin(ang) * rr);
      this.tmpB.set(-Math.sin(ang) * 2.2 - Math.cos(ang) * 0.6, 0.9, Math.cos(ang) * 2.2 - Math.sin(ang) * 0.6);
      this.effects.burst(this.tmpA, this.tmpB, 1, [0xffffff, 0xe6eef8, 0xcfd8e3], { speed: 2.5 + k * 3, spread: 0.12, size: 0.02 + Math.random() * 0.025, life: 0.45, gravity: -1.5 });
    }
    this.rig.addShake(dt * (0.25 + k * 1.1));
    // Шкала — над головою (у центрі над персонажем).
    const head = this.tmpC.set(r.x, r.y + 3.05, r.z).project(this.rig.camera);
    const el = this.renderer.domElement;
    this.hud.setCharge(k, (head.x * 0.5 + 0.5) * el.clientWidth, (-head.y * 0.5 + 0.5) * el.clientHeight);
  }

  private cancelCharge(a: Actor) {
    const c = this.charge;
    if (!c) return;
    this.scene.remove(c.egg, c.swirl);
    this.charge = null;
    a.view.holdKick?.(null);
    this.hud.setCharge(null);
    this.holdT = 0;
  }

  /** Відпустив (або повна шкала): нога б'є, яйце летить — більше й сильніше залежно від заряду. */
  private releaseCharge(a: Actor) {
    const c = this.charge;
    if (!c) return;
    const k = c.k;
    const from = c.egg.position.clone();
    const strike = a.view.kickStrike ?? 0.15;
    a.view.shoot(true);
    if (a === this.player && this.tutorial) this.tutorial.stats.kicks++;
    this.charge = null;
    this.hud.setCharge(null);
    this.holdT = 0;
    a.fireCd = 0.5;
    // Смерч розлітається, яйце ще мить висить — і нога його б'є.
    this.later(strike, () => {
      this.scene.remove(c.egg, c.swirl);
      if (!a.s.alive) return;
      const w = WEAPONS[getChar(a.s.charId).weapon];
      const power = (DAMAGE.eggKickPercent + (DAMAGE.eggKickMaxPercent - DAMAGE.eggKickPercent) * k) / 100;
      this.sfx.kick(1);
      this.rig.addShake(0.25 + k * 0.5);
      this.effects.burst(from, this.tmpB.set(-Math.sin(a.s.yaw), 0.3, -Math.cos(a.s.yaw)), 14 + Math.round(k * 20), [0xffffff, 0xe6eef8], { speed: 4 + k * 5, spread: 1, size: 0.04, life: 0.5, gravity: 2 });
      const B = DAMAGE.eggKickBlast;
      const blast = { radius: B.radius * (0.6 + 0.4 * k), damage: B.damage * (0.4 + 0.6 * k) };
      this.release(a, null, w, false, from, power, 1 + k * 1.3, 1 + k * 0.35, blast);
    });
  }

  /** Яйце, яке Чорний маг завжди тримає в правій руці (після кидка одразу з'являється нове). */
  private handEggs = new Map<Actor, { mesh: THREE.Object3D; hideT: number }>();
  private tickInHand(dt: number) {
    for (const a of this.actors) {
      if (!a.view.windup || !this.eggModel || getChar(a.s.charId).weapon !== 'egg') continue;
      let h = this.handEggs.get(a);
      if (!h) {
        const mesh = this.eggModel.clone(true);
        mesh.scale.setScalar(1.65);
        this.scene.add(mesh);
        h = { mesh, hideT: 0 };
        this.handEggs.set(a, h);
      }
      h.hideT -= dt;
      const busy = (a === this.player && !!this.charge) || this.tosses.some((t) => t.a === a);
      h.mesh.visible = a.s.alive && h.hideT <= 0 && !busy;
      if (h.mesh.visible) a.view.getMuzzle(h.mesh.position);
    }
  }

  /** Попіл: на лінії розсипання сиплються чорні пластівці й розлітаються за вітром угору. */
  private ashWind = new THREE.Vector3(0.8, 0, 0.3);
  private tickAsh(dt: number) {
    for (const a of this.actors) {
      if (a.s.alive) continue;
      const line = a.view.ashLine?.();
      if (!line) continue;
      // Дрібний попіл з усього тіла одразу — і вітер його розносить.
      const n = Math.max(1, Math.round(dt * 520));
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const h = Math.random();
        const r = Math.random() * (0.18 + 0.22 * (1 - h));
        this.tmpA.set(line.x + Math.cos(ang) * r, line.y0 + (line.y1 - line.y0) * h, line.z + Math.sin(ang) * r);
        this.tmpB.set(this.ashWind.x + Math.cos(ang) * 0.5, 0.5 + Math.random() * 0.6, this.ashWind.z + Math.sin(ang) * 0.5);
        this.effects.burst(this.tmpA, this.tmpB, 1, [0x0b0b0b, 0x1c1a1a, 0x2a2626, 0x3a3434], { speed: 0.8 + Math.random() * 1.4, spread: 0.6, size: 0.01 + Math.random() * 0.014, life: 1.3 + Math.random() * 1.3, gravity: -0.35 });
      }
    }
  }

  /** Яйце, підкинуте перед ударом ногою: летить із руки вгору й падає на стопу. */
  private tosses: { a: Actor; mesh: THREE.Object3D; t: number; dur: number; from: THREE.Vector3; startPos: THREE.Vector3 }[] = [];
  private startToss(a: Actor, dur: number) {
    if (!this.eggModel || !a.view.getTossHand) return;
    const mesh = this.eggModel.clone(true);
    mesh.scale.setScalar(2.4);
    const from = a.view.getTossHand(new THREE.Vector3());
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.tosses.push({ a, mesh, t: 0, dur, from, startPos: new THREE.Vector3(a.s.pos.x, a.s.pos.y, a.s.pos.z) });
  }
  private endToss(a: Actor) {
    for (let i = this.tosses.length - 1; i >= 0; i--) {
      if (this.tosses[i]!.a !== a) continue;
      this.scene.remove(this.tosses[i]!.mesh);
      this.tosses.splice(i, 1);
    }
  }
  private tickTosses(dt: number) {
    for (const ts of this.tosses) {
      ts.t += dt;
      // Рука вилітає з першої третини: яйце в руці, далі — дуга вгору й на ногу.
      const u = THREE.MathUtils.clamp((ts.t / ts.dur - 0.2) / 0.8, 0, 1);
      const a = ts.a;
      const start = this.tmpA.copy(ts.from).add(this.tmpB.set(a.s.pos.x - ts.startPos.x, a.s.pos.y - ts.startPos.y, a.s.pos.z - ts.startPos.z));
      if (u <= 0) {
        a.view.getTossHand?.(ts.mesh.position);
      } else {
        const foot = a.view.getKickPoint!(this.tmpC);
        ts.mesh.position.copy(start).lerp(foot, u);
        ts.mesh.position.y += 4 * 1.1 * u * (1 - u);
      }
      ts.mesh.rotation.x += dt * 9;
      ts.mesh.rotation.z += dt * 5;
      if (!a.s.alive) ts.mesh.visible = false;
    }
  }

  private release(a: Actor, target: Actor | null, w: WeaponDef, anim: boolean, from?: THREE.Vector3, power = 1, size = 1, speedK = 1, blast?: { radius: number; damage: number }) {
    const muzzle = from ?? a.view.getMuzzle(new THREE.Vector3());

    let aim: THREE.Vector3;
    if (target) {
      // Бот: цілиться в груди, з поправкою на рух цілі й випадковим промахом.
      const lead = this.tmpA.set(target.s.vel.x, 0, target.s.vel.z).multiplyScalar(muzzle.distanceTo(this.tmpB.set(target.s.pos.x, 0, target.s.pos.z)) / w.speed);
      aim = new THREE.Vector3(target.s.pos.x, target.s.pos.y + 1.1, target.s.pos.z).add(lead);
      if (Math.random() < BOT.missChance) aim.add(new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 1.5, (Math.random() - 0.5) * 4));
    } else aim = this.aimPoint(a);

    // Балістика: снаряд із гравітацією полетить так, щоб упасти в точку прицілу.
    const bd = ballisticDir(muzzle, aim, w.speed * speedK, w.gravity);
    const dir = bd ? new THREE.Vector3(bd.x, bd.y, bd.z) : aim.clone().sub(muzzle).normalize().setY(0.7).normalize();

    // Онлайн: постріл рахує сервер; у себе малюємо снаряд одразу, щоб не чекати відповіді.
    let netSeq = 0;
    if (this.net && a === this.player) {
      const kick = blast ? (power * 100 - DAMAGE.eggKickPercent) / (DAMAGE.eggKickMaxPercent - DAMAGE.eggKickPercent) : undefined;
      netSeq = this.net.fire({ x: muzzle.x, y: muzzle.y, z: muzzle.z, dx: dir.x, dy: dir.y, dz: dir.z, kick });
    }
    for (let i = 0; i < w.count; i++) {
      const d = dir.clone();
      if (w.count > 1) {
        const off = ((i / (w.count - 1)) * 2 - 1) * THREE.MathUtils.degToRad(w.spread);
        d.applyAxisAngle(new THREE.Vector3(0, 1, 0), off);
      }
      const lp = this.spawnProjectile(a, w, muzzle, d, power, size, speedK, blast);
      if (netSeq) lp.vis = true;
    }

    if (anim) a.view.shoot();
    const isPlayer = a === this.player;
    const vol = isPlayer ? 1 : this.volumeFor(a.s.pos);
    if (w.kind === 'flamingo') {
      this.effects.muzzleFlash(muzzle, dir, isPlayer);
      this.sfx.rocket(vol);
    } else this.sfx.throwWhoosh(vol);
    if (isPlayer) {
      this.rig.addKick(w.kind === 'flamingo' ? 0.03 : 0.012);
      this.rig.addShake(w.kind === 'flamingo' ? 0.2 : 0.06);
      this.hud.bumpSpread(0.4);
    }
  }

  /** Стерео-позиція джерела відносно камери: −1 зліва … 1 справа. */
  private panFor(p: Vec3) {
    const cam = this.rig.camera;
    const right = this.tmpC.set(1, 0, 0).applyQuaternion(cam.quaternion);
    const to = this.tmpD.set(p.x - cam.position.x, p.y - cam.position.y, p.z - cam.position.z).normalize();
    return THREE.MathUtils.clamp(to.dot(right) * 0.8, -0.8, 0.8);
  }

  private volumeFor(p: Vec3) {
    const d = Math.hypot(p.x - this.player.s.pos.x, p.z - this.player.s.pos.z);
    return Math.max(0.15, 1 - d / 40);
  }

  private spawnProjectile(owner: Actor, w: WeaponDef, from: THREE.Vector3, dir: THREE.Vector3, power = 1, size = 1, speedK = 1, blast?: { radius: number; damage: number }) {
    const p: Projectile = {
      id: this.projId++,
      kind: w.kind,
      ownerId: owner.s.id,
      pos: { x: from.x, y: from.y, z: from.z },
      vel: { x: dir.x * w.speed * speedK, y: dir.y * w.speed * speedK, z: dir.z * w.speed * speedK },
      age: 0,
      spin: 0,
      alive: true,
      power,
      size,
      blast,
    };
    // Трохи швидкості власника — кидок «на бігу» відчувається природно.
    p.vel.x += owner.s.vel.x * 0.4;
    p.vel.z += owner.s.vel.z * 0.4;
    let mesh = makeItem(w.kind);
    let egg: THREE.Object3D | undefined;
    let chick: THREE.Object3D | undefined;
    if (w.kind === 'flamingo' && this.flamingoModel) mesh = this.flamingoModel.clone(true);
    if (w.kind === 'penguin' && this.penguinModel) {
      // Обгортка: зовнішня група дивиться вздовж польоту, внутрішня — кружляє.
      mesh = new THREE.Group();
      const spinner = this.penguinModel.clone(true);
      spinner.name = 'spinner';
      if (this.penguinFlyMat) {
        const fm = this.penguinFlyMat;
        spinner.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = fm;
        });
      }
      mesh.add(spinner);
    }
    if (w.kind === 'egg' && this.eggModel) {
      mesh = new THREE.Group();
      egg = this.eggModel.clone(true);
      mesh.add(egg);
      if (this.chickModel) {
        chick = this.chickModel.clone(true);
        chick.visible = false;
        mesh.add(chick);
      }
    }
    // Снаряди крупніші, ніж у руці, щоб у польоті було видно, що летить.
    mesh.scale.setScalar(w.kind === 'flamingo' ? 2 : w.kind === 'egg' ? 3.3 * size : w.kind === 'penguin' ? PENGUIN_SIZE : 1.6);
    mesh.position.copy(from);
    this.scene.add(mesh);
    const lp: LiveProjectile = { p, owner, mesh, prev: { ...p.pos }, lamp: mesh.getObjectByName('lamp') ?? null, egg, chick, hatched: false };
    this.projectiles.push(lp);
    return lp;
  }

  /**
   * Пінгвін летить так швидко, що горить: дзьобом уперед, крутиться «гвинтом» і перекидається,
   * спереду полум'я, за ним — шлейф диму й іскри.
   */
  private penguinFlight(lp: LiveProjectile, v: THREE.Vector3, dt: number) {
    const m = lp.mesh;
    m.lookAt(m.position.x - v.x, m.position.y - v.y, m.position.z - v.z);
    const spinner = m.getObjectByName('spinner');
    if (spinner) {
      const age = lp.p.age;
      // Летить ногами донизу, дзьобом уперед, махає ластами; трохи погойдується з боку на бік.
      spinner.quaternion.copy(PENGUIN_FLY_Q);
      spinner.rotateX(Math.sin(age * 9) * 0.14);
    }
    const back = this.tmpB.copy(v).normalize().negate();
    const pos = m.position;
    // Спершу видно, що це пінгвін; від тертя він загоряється лише за мить, і вогонь — лише язиками ззаду.
    const fire = THREE.MathUtils.clamp((lp.p.age - 0.3) / 0.4, 0, 1);
    if (fire > 0 && Math.random() < 0.35 + fire * 0.5) {
      const j = this.tmpC.set((Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.45);
      this.effects.flame(this.tmpD.copy(pos).addScaledVector(back, 0.25 + Math.random() * 0.5).add(j), this.tmpC.copy(back).multiplyScalar(3 + Math.random() * 2), (0.3 + Math.random() * 0.2) * fire, 0.18);
    }
    // Дим — тонший і теж не одразу.
    if (fire > 0 && Math.random() < dt * 22 * fire) this.effects.smoke(this.tmpD.copy(pos).addScaledVector(back, 0.7), this.tmpC.copy(back).multiplyScalar(1.5).setY(1), 0.45, 1.3, 0x3a3634);
    if (fire > 0.5 && Math.random() < 0.25) this.effects.burst(pos, back, 1, [0xffd27a, 0xff9a2e], { speed: 3, spread: 0.6, size: 0.06, life: 0.35, gravity: -1 });
    // Перша пір'їна-дві відлітають ще в польоті.
    if (Math.random() < dt * 6) this.feathers.burst(pos, 1, [0x1d1f24, 0xf4f1ea], 0.35);
  }

  /** На змаху вниз — з кінчиків крил легкі хмаринки повітря, що йдуть униз і назад. */
  private flamingoAir(lp: LiveProjectile) {
    const inner = lp.mesh.children[0];
    if (!inner) return;
    const back = this.tmpD.set(lp.p.vel.x, lp.p.vel.y, lp.p.vel.z).normalize().multiplyScalar(-1);
    // Кінчик крила з урахуванням поточного змаху.
    const a = this.flapU.value;
    const d = FLAP_TIP - FLAP_SHOULDER;
    const down = this.flapU.value < this.flapPrev;
    const puff = down && this.flapU.value <= 0.1 && this.flapPrev > 0.1; // раз за змах — крило проходить середину
    for (const sx of [-1, 1]) {
      const tip = inner.localToWorld(new THREE.Vector3(sx * (FLAP_SHOULDER + d * Math.cos(a)), FLAP_PIVOT_Y + d * Math.sin(a), 0));
      // Тонкий слід повітря з кінчика (як у літака).
      this.effects.burst(tip, back, 1, [0xffffff, 0xe6f0ff], { speed: 0.4, spread: 0.2, size: 0.035, life: 0.3, gravity: 0 });
      // На змаху вниз — клубок повітря, що збивається вниз і назад.
      if (puff) this.effects.smoke(tip, new THREE.Vector3(back.x * 1.2, -2.2, back.z * 1.2), 0.22, 0.42, 0xeaf2ff);
    }
  }

  private tickProjectiles(dt: number) {
    // Змах: швидко вниз, трохи повільніше вгору; ~4.5 змахи на секунду.
    this.flapPrev = this.flapU.value;
    this.flapT += dt * FLAP_HZ * Math.PI * 2;
    const ph = Math.sin(this.flapT);
    this.flapU.value = 0.15 + ph * 0.75;
    // Пінгвін: у польоті б'є ластами часто й широко (як птах), у руці — ледь ворушить.
    this.wingFly.value = 0.55 + Math.sin(this.flapT * 2.6) * 0.75;
    this.wingIdle.value = 0.12 + Math.sin(this.flapT * 0.5) * 0.1;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const lp = this.projectiles[i]!;
      lp.prev = { ...lp.p.pos };
      // Чужий онлайн-снаряд, що вже врізався в нас: ховаємо й чекаємо, що скаже сервер (там і ефект вибуху).
      if (lp.netId !== undefined && !lp.p.alive) {
        lp.mesh.visible = false;
        lp.wait = (lp.wait ?? 0) + dt;
        if (lp.wait > 1.5) {
          this.scene.remove(lp.mesh);
          this.projectiles.splice(i, 1);
        }
        continue;
      }
      const { list, boxes } = this.enemyBoxes(lp.owner);
      const ev = stepProjectile(lp.p, dt, this.boxes, boxes);
      if (ev) this.onProjectileEvent(lp, ev, list);
      this.curProj = null;
      if (lp.netId !== undefined && !lp.p.alive) continue;
      if (!lp.p.alive) {
        this.scene.remove(lp.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private onProjectileEvent(lp: LiveProjectile, ev: ProjectileEvent, targets: Actor[], fromServer = false) {
    const w = WEAPONS[lp.p.kind];
    const pos = new THREE.Vector3(ev.pos.x, ev.pos.y, ev.pos.z);
    const n = new THREE.Vector3(ev.normal.x, ev.normal.y, ev.normal.z);
    const vol = this.volumeFor(ev.pos);
    if (ev.type === 'bounce') {
      this.sfx.quack();
      this.effects.burst(pos, n, 4, [0xffffff, 0x1d1f24], { speed: 2, size: 0.04, life: 0.3 });
      return;
    }
    const botScale = lp.owner.bot ? BOT_DAMAGE_SCALE : 1;
    const scale = botScale * (lp.p.power ?? 1);
    const blastR = lp.p.blast?.radius ?? w.blast;
    const blastDmg = lp.p.blast?.damage ?? w.blastDamage;
    const knock = lp.p.blast ? 9 : w.knock;
    const vdir = new THREE.Vector3(lp.p.vel.x, lp.p.vel.y, lp.p.vel.z).normalize();

    // Онлайн: чужий снаряд — ефекти лише за повідомленням сервера; свій — ефекти одразу, урон усе одно від сервера.
    if (lp.vis && lp.netId !== undefined && !fromServer) return;
    const dmg = !lp.vis;
    // Пряме влучання.
    this.curProj = lp;
    const direct = ev.target >= 0 ? targets[ev.target] : undefined;
    if (direct && dmg) this.damage(lp.owner, direct, w.damage * scale, vdir, w.knock);

    // Вибух: урон і відкидання спадають від центру; власника лише відкидає (rocket jump).
    if (blastR > 0 && dmg) {
      for (const o of this.actors) {
        if (!o.s.alive) continue;
        const chest = this.tmpA.set(o.s.pos.x, o.s.pos.y + 0.9, o.s.pos.z);
        const d = chest.distanceTo(pos);
        if (d > blastR) continue;
        const k = 1 - d / blastR;
        const away = chest.clone().sub(pos).setY(0);
        if (away.lengthSq() < 1e-4) away.set(vdir.x, 0, vdir.z);
        away.normalize().setY(0.7).normalize();
        if (o === lp.owner) {
          o.s.vel.x += away.x * knock * k * 0.8;
          o.s.vel.z += away.z * knock * k * 0.8;
          o.s.vel.y = Math.max(o.s.vel.y, knock * k * 0.9);
          continue;
        }
        if (o.s.team === lp.owner.s.team) continue;
        this.damage(lp.owner, o, blastDmg * (o === direct ? 1 : k) * (lp.p.blast ? botScale : scale), away, knock * k, true);
      }
    }

    switch (w.kind) {
      case 'flamingo':
        this.effects.explosion(pos, w.blast * 0.8, 0xff8a5c);
        this.effects.burst(pos, n, 26, [0xff7eb6, 0xffd0e4, 0xff9a2e, 0xffe08a], { speed: 9, spread: 1.2, size: 0.09, life: 0.7 });
        this.effects.decal(pos, n, 0x1a1414, 4);
        this.sfx.boom(vol);
        this.shakeNear(ev.pos, 0.5);
        break;
      case 'penguin':
        this.effects.explosion(pos, w.blast * 0.8, 0xffb060);
        this.effects.burst(pos, n, 30, [0x1d1f24, 0xf4f1ea, 0xff9a2e, 0xffe08a], { speed: 10, spread: 1.3, size: 0.1, life: 0.8 });
        // Від пінгвіна лишається хмара пір'я — чорного, білого й трохи обгорілого.
        this.feathers.burst(pos, 70, [0x1d1f24, 0x2a2c33, 0xf4f1ea, 0xffffff, 0x6b5a4a, 0xffb347], 1.1);
        this.effects.smoke(pos, this.tmpB.set(0, 2, 0), 1.4, 2.2, 0x3a3634);
        this.effects.decal(pos, n, 0x141414, 5);
        this.sfx.boom(vol);
        this.shakeNear(ev.pos, 0.6);
        break;
      case 'egg':
        this.effects.burst(pos, n, 12, [0xffd54a, 0xfff3c4, 0xffffff], { speed: 4, spread: 1, size: 0.06, life: 0.45 });
        // Пташка врізалась: жовтий пух і зірочки.
        if (lp.hatched) this.effects.burst(pos, n, 16, [0xffe14a, 0xffc21a, 0xfff7b0, 0xff8a1a], { speed: 5, spread: 1.4, size: 0.05, life: 0.7, gravity: 3 });
        this.effects.decal(pos, n, 0xf5c518, 2.2);
        this.sfx.splat();
        if (lp.p.blast) {
          // Заряджене яйце з ноги — вибухає жовтком і полум'ям.
          const R = lp.p.blast.radius;
          this.effects.explosion(pos, R * 0.8, 0xffc23a);
          this.effects.burst(pos, n, 30, [0xffd54a, 0xffae2a, 0xfff3c4, 0xffffff], { speed: 9, spread: 1.2, size: 0.09, life: 0.7 });
          this.effects.decal(pos, n, 0x1a1414, R * 1.4);
          this.sfx.boom(vol);
          this.shakeNear(ev.pos, 0.3 + R * 0.12);
        }
        break;
      case 'shovel':
        this.effects.burst(pos, n, 14, [0xfff2a8, 0xffc04d, 0xcfd6de], { speed: 7, spread: 0.8, size: 0.05, life: 0.35 });
        this.effects.decal(pos, n, 0x141414, 1.2);
        this.sfx.clang();
        this.shakeNear(ev.pos, 0.15);
        break;
    }
  }

  private shakeNear(p: Vec3, amount: number) {
    const d = Math.hypot(p.x - this.player.s.pos.x, p.y - this.player.s.pos.y, p.z - this.player.s.pos.z);
    if (d < 12) this.rig.addShake(amount * (1 - d / 12));
  }

  private damage(shooter: Actor, victim: Actor, amount: number, dir: THREE.Vector3, knock: number, splash = false) {
    if (!victim.s.alive || victim.s.team === shooter.s.team) return;
    if (this.tutorial && shooter === this.player && victim.dummy) {
      const t = this.tutorial.stats;
      const lp = this.curProj;
      // Один снаряд — одне влучання (пряме чи вибухом поруч).
      if (!lp || !this.tutCounted.has(lp)) {
        if (lp) this.tutCounted.add(lp);
        t.hits++;
        if (lp?.p.blast && (lp.p.power ?? 1) >= DAMAGE.eggKickMaxPercent / 100 - 0.05) t.fullKickHits++;
      }
    }
    victim.s.hp -= amount;
    const hl = Math.hypot(dir.x, dir.z) || 1;
    victim.s.vel.x += (dir.x / hl) * knock;
    victim.s.vel.z += (dir.z / hl) * knock;
    victim.s.vel.y = Math.max(victim.s.vel.y, knock * 0.35);
    victim.s.grounded = false;
    victim.view.hit();
    if (!splash) {
      const chest = this.tmpB.set(victim.s.pos.x, victim.s.pos.y + 1.1, victim.s.pos.z);
      this.effects.burst(chest, dir.clone().negate(), 10, [TEAM_HEX[victim.s.team], 0xffffff], { speed: 5, spread: 0.9, size: 0.06, life: 0.4 });
    }
    const killed = victim.s.hp <= 0;
    if (shooter === this.player && amount > 0) {
      this.hud.showHit(killed);
      // Біп за вбивство — лише в героїв без озвучки (Санич замість нього говорить).
      if (killed) {
        if (!getChar(shooter.s.charId).voiceKill) this.sfx.kill();
      } else this.sfx.hit();
    }
    if (victim === this.player) {
      this.hud.setHp(victim.s.hp);
      this.rig.addShake(0.35);
      this.sfx.hurt();
    }
    if (killed) this.kill(victim, shooter, dir);
  }

  private botSees(bot: Actor, target: Actor): Vec3 | null {
    if (!target.s.alive) return null;
    const eye = { x: bot.s.pos.x, y: bot.s.pos.y + 1.5, z: bot.s.pos.z };
    const tgt = { x: target.s.pos.x, y: target.s.pos.y + 1.2, z: target.s.pos.z };
    const dx = tgt.x - eye.x;
    const dy = tgt.y - eye.y;
    const dz = tgt.z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > BOT.sightRange) return null;
    const blocked = raycastWorld(eye, { x: dx / d, y: dy / d, z: dz / d }, d, this.boxes);
    return blocked ? null : target.s.pos;
  }

  /** Дим із сопла бочки: легкий на землі, густий з вогнем у польоті. */
  private emitSmoke(a: Actor, dt: number) {
    if (!a.s.alive || !a.view.getExhaust) return;
    const p = a.view.getExhaust(this.tmpA);
    if (!p) return;
    if (a.flying) return this.emitJet(a, p, dt);
    const speed = Math.hypot(a.s.vel.x, a.s.vel.z);
    const interval = a.flying ? 0.025 : speed > 0.5 ? 0.07 : 0.22;
    a.smokeT -= dt;
    if (a.smokeT > 0) return;
    a.smokeT = interval;
    const back = this.tmpB.set(-a.s.vel.x * 0.15, 0.5, -a.s.vel.z * 0.15);
    this.effects.smoke(p, back, 0.32, 1.4, 0x7d7873);
  }

  /** Реактивний струмінь із сопла бочки: вогонь, світло, дим і пил від підлоги. */
  private emitJet(a: Actor, p: THREE.Vector3, dt: number) {
    const dir = a.view.getExhaustDir ? a.view.getExhaustDir(this.tmpC) : this.tmpC.set(0, -1, 0);
    this.effects.jetGlow(this.tmpD.copy(p).addScaledVector(dir, 0.5), 9);
    // Вогонь: ~150 язиків на секунду.
    a.flameAcc += dt * 150;
    while (a.flameAcc >= 1) {
      a.flameAcc--;
      const sp = 4.5 + Math.random() * 1.5;
      const v = this.tmpB.set(
        dir.x * sp + (Math.random() - 0.5) * 1.4 + a.s.vel.x * 0.6,
        dir.y * sp + (Math.random() - 0.5) * 1.4 + a.s.vel.y * 0.6,
        dir.z * sp + (Math.random() - 0.5) * 1.4 + a.s.vel.z * 0.6,
      );
      const start = this.tmpD.copy(p).addScaledVector(dir, Math.random() * 0.15);
      this.effects.flame(start, v, 0.6, 0.42);
    }
    // Гаряче ядро біля самого сопла.
    this.effects.flame(this.tmpD.copy(p).addScaledVector(dir, 0.1), this.tmpB.copy(dir).multiplyScalar(1.5), 0.75, 0.06);
    // Дим із кінчика полум'я.
    a.smokeT -= dt;
    if (a.smokeT <= 0) {
      a.smokeT = 0.035;
      const tip = this.tmpD.copy(p).addScaledVector(dir, 2);
      this.effects.smoke(tip, this.tmpB.set(dir.x * 2, dir.y * 2, dir.z * 2), 0.55, 1.5, 0x5a5552);
    }
    // Пил і пар, коли струмінь б'є в підлогу.
    const g = this.groundUnder(p);
    const h = p.y - g;
    if (h < 3 && Math.random() < dt * 25 * (1 - h / 3)) {
      const ang = Math.random() * Math.PI * 2;
      this.effects.smoke(this.tmpD.set(p.x + dir.x * h, g + 0.15, p.z + dir.z * h), this.tmpB.set(Math.cos(ang) * 3.5, 0.3, Math.sin(ang) * 3.5), 0.5, 1.1, 0xc9c2b6);
    }
    // Іскри.
    if (Math.random() < dt * 20) this.effects.burst(p, dir, 2, [0xffd27a, 0xff8a2a], { speed: 8, spread: 0.5, size: 0.05, life: 0.35, gravity: 6 });
  }

  private kill(victim: Actor, killer: Actor | null, dir: THREE.Vector3) {
    if (!victim.s.alive) return;
    victim.s.alive = false;
    victim.s.hp = 0;
    victim.s.deaths++;
    // У раундах загиблий чекає наступного раунду.
    victim.s.respawnIn = this.rules && !this.rules.respawns ? Infinity : RESPAWN_DELAY;
    if (killer && killer !== victim) {
      killer.s.kills++;
      killer.view.celebrate?.();
      const kc = getChar(killer.s.charId);
      const taunts = kc.taunts;
      // Озвучений герой каже фразу голосом (з паузою — щоб жертва встигла «здутися»); табличка — лише якщо озвучки немає.
      const spoke = !!kc.voiceKill && this.sfx.hasVoice(kc.voiceKill);
      // Говорить не щоразу — у VOICE_CHANCE випадків, щоб не набридало.
      if (spoke && Math.random() < VOICE_CHANCE) {
        const k = killer;
        const lines = kc.voiceKill!;
        this.later(VOICE_DELAY, () => this.sfx.voice(lines, k === this.player ? 1 : this.volumeFor(k.s.pos), k === this.player ? 0 : this.panFor(k.s.pos)));
      }
      if (!spoke) this.effects.bubble(
        new THREE.Vector3(killer.s.pos.x, killer.s.pos.y + (killer.view.visualHeight ?? PLAYER.height) + 0.5, killer.s.pos.z),
        taunts[(Math.random() * taunts.length) | 0]!,
        getChar(killer.s.charId).color,
      );
      if (!this.rules) this.score[killer.s.team]++;
    }
    // Рахунок матчу (онлайн його веде сервер).
    if (this.rules && !this.net) this.rules.onKill(victim.s.team, killer?.s.team ?? null);
    this.hud.setScore(this.score.red, this.score.blue);
    this.world.setVote(this.score.red, this.score.blue);
    const shrinker = !!getChar(victim.s.charId).canFly;
    if (shrinker) {
      // Санич не відлітає: стискається на місці до нуля й розтікається зеленою калюжею.
      victim.s.vel.x = victim.s.vel.z = 0;
      victim.s.vel.y = Math.min(victim.s.vel.y, 0);
      const vol = victim === this.player ? 1 : this.volumeFor(victim.s.pos);
      this.sfx.shrink(vol);
      this.sfx.puddle(vol, 0.6);
      const at = new THREE.Vector3(victim.s.pos.x, victim.s.pos.y, victim.s.pos.z);
      this.later(0.6, () => {
        const g = Math.max(this.groundUnder(at), 0);
        this.effects.burst(this.tmpD.set(at.x, g + 0.1, at.z), this.tmpB.set(0, 1, 0), 22, [0x5cff3a, 0x2fbf1f, 0xb8ff6a], { speed: 4, spread: 1.4, size: 0.07, life: 0.6, gravity: 14 });
      });
    } else if (victim.view.ashLine) {
      // Чорний маг застигає в повітрі й розсипається чорним попелом.
      victim.s.vel.x = victim.s.vel.z = 0;
      victim.s.vel.y = Math.min(victim.s.vel.y, 0);
    } else {
      victim.s.vel.x += dir.x * 4;
      victim.s.vel.z += dir.z * 4;
      victim.s.vel.y = 4;
    }
    victim.view.die();
    const chest = new THREE.Vector3(victim.s.pos.x, victim.s.pos.y + 1.1, victim.s.pos.z);
    if (!shrinker && !victim.view.ashLine) this.effects.burst(chest, new THREE.Vector3(dir.x, 0.6, dir.z), 36, [TEAM_HEX[victim.s.team], 0x222222, 0xffffff], { speed: 7, spread: 1.1, size: 0.11, life: 1.1, gravity: 20 });
    this.hud.killfeed(killer?.s.name ?? 'Гравітація', killer?.s.team ?? victim.s.team, victim.s.name, victim.s.team);
    if (victim === this.player) {
      this.hud.setHp(0);
      this.hud.setDead(victim.s.respawnIn);
      this.rig.addShake(0.6);
    }
  }

  // ---------- Рендер ----------

  /** Чи є ворог власника снаряда ближче за `r` метрів. */
  private nearEnemy(lp: LiveProjectile, r: number) {
    const p = lp.p.pos;
    for (const a of this.actors) {
      if (!a.s.alive || a.s.team === lp.owner.s.team) continue;
      const dx = a.s.pos.x - p.x;
      const dy = a.s.pos.y + 1 - p.y;
      const dz = a.s.pos.z - p.z;
      if (dx * dx + dy * dy + dz * dz < r * r) return true;
    }
    return false;
  }

  /** Яйце тріскає — вилітає пташка: шкаралупа врізнобіч, пух, писк. */
  private hatch(lp: LiveProjectile) {
    lp.hatched = true;
    (lp.p as { hatchAge?: number }).hatchAge = lp.p.age;
    if (lp.egg) lp.egg.visible = false;
    if (lp.chick) lp.chick.visible = true;
    const v = this.tmpB.set(lp.p.vel.x, lp.p.vel.y, lp.p.vel.z).normalize();
    this.effects.burst(lp.mesh.position, this.tmpC.copy(v).negate(), 10, [0xfffaf0, 0xf3e6cc, 0xffffff], { speed: 3.5, spread: 1.6, size: 0.05, life: 0.6, gravity: 9 });
    this.effects.burst(lp.mesh.position, v, 5, [0xffe14a, 0xfff7b0], { speed: 2, spread: 1.2, size: 0.035, life: 0.5, gravity: 2 });
    this.sfx.chirp(this.volumeFor(lp.p.pos));
  }

  /** Відкладена дія в ігровому часі (для коротких послідовностей ефектів). */
  private timers: { t: number; fn: () => void }[] = [];
  private later(t: number, fn: () => void) {
    this.timers.push({ t, fn });
  }
  private tickTimers(dt: number) {
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const tm = this.timers[i]!;
      tm.t -= dt;
      if (tm.t <= 0) {
        this.timers.splice(i, 1);
        tm.fn();
      }
    }
  }

  private groundUnder(p: Vec3) {
    let g = -100;
    for (const b of this.boxes) {
      if (p.x < b.min.x || p.x > b.max.x || p.z < b.min.z || p.z > b.max.z) continue;
      if (b.max.y <= p.y + 0.1 && b.max.y > g) g = b.max.y;
    }
    return g;
  }

  private render(dt: number, alpha: number) {
    for (const a of this.actors) {
      const s = a.s;
      a.render.set(
        a.prev.x + (s.pos.x - a.prev.x) * alpha,
        a.prev.y + (s.pos.y - a.prev.y) * alpha,
        a.prev.z + (s.pos.z - a.prev.z) * alpha,
      );
      a.view.root.position.copy(a.render);
      a.view.root.rotation.y = s.yaw;
      const f = forwardFromYaw(s.yaw);
      const r = rightFromYaw(s.yaw);
      const w = WEAPONS[getChar(s.charId).weapon];
      a.view.update(dt, {
        speed: Math.hypot(s.vel.x, s.vel.z),
        localForward: s.vel.x * f.x + s.vel.z * f.z,
        localRight: s.vel.x * r.x + s.vel.z * r.z,
        grounded: s.grounded,
        vy: s.vel.y,
        alive: s.alive,
        pitch: s.pitch,
        ready: 1 - Math.max(0, a.fireCd) / w.cooldown,
        flying: a.flying,
        roll: a.spin.t > 0 && a.spin.dir ? { k: 1 - a.spin.t / SPIN.duration, f: ROLL_VEC[a.spin.dir]![0], r: ROLL_VEC[a.spin.dir]![1] } : undefined,
      });
      this.emitSmoke(a, dt);
      // Відкусив пончик — крихти й посипка з рота.
      if (a.view.popBite?.(this.tmpA)) this.effects.burst(this.tmpA, this.tmpB.set(0, 0.4, 0), 10, [0xd99a55, 0xff5fae, 0xffe14a, 0x4fd1ff, 0xc2122a], { speed: 2.2, spread: 1.4, size: 0.045, life: 0.7, gravity: 9 });

      const g = this.groundUnder(a.render);
      a.view.groundY = Math.max(g, 0);
      const h = a.render.y - g;
      const k = Math.max(0, 1 - h / 4);
      a.blob.position.set(a.render.x, g + 0.015, a.render.z);
      a.blob.scale.setScalar(0.6 + 0.4 * k);
      (a.blob.material as THREE.MeshBasicMaterial).opacity = k;
      a.ring.visible = s.alive && a !== this.player;
      a.ring.position.set(a.render.x, g + 0.02, a.render.z);
    }

    // Снаряди: інтерполяція позиції, орієнтація по швидкості, обертання.
    for (const lp of this.projectiles) {
      const p = lp.p;
      lp.mesh.position.set(
        lp.prev.x + (p.pos.x - lp.prev.x) * alpha,
        lp.prev.y + (p.pos.y - lp.prev.y) * alpha,
        lp.prev.z + (p.pos.z - lp.prev.z) * alpha,
      );
      const v = this.tmpA.set(p.vel.x, p.vel.y, p.vel.z);
      if (p.kind === 'penguin') this.penguinFlight(lp, v, dt);
      else {
        // Яйце зривається з руки маленьким (як у кисті) і за мить виростає до «польотного» розміру.
        if (lp.egg && (p.size ?? 1) === 1) lp.mesh.scale.setScalar(3.3 * (p.size ?? 1) * Math.min(1, 0.5 + (p.age / 0.18) * 0.5));
        lp.mesh.lookAt(lp.mesh.position.x - v.x, lp.mesh.position.y - v.y, lp.mesh.position.z - v.z);
        if (lp.chick && !lp.hatched && (p.age > HATCH_AT || this.nearEnemy(lp, HATCH_NEAR))) this.hatch(lp);
        if (lp.hatched && lp.chick) {
          // Пташка летить дзьобом уперед, «гребе» крилами (хитається) і злісно підстрибує.
          lp.chick.rotation.set(Math.sin(p.age * 9) * 0.15, 0, Math.sin(p.age * 38) * 0.35);
          const k = Math.min(1, (p.age - (lp.p as { hatchAge?: number }).hatchAge!) / 0.15);
          lp.chick.scale.setScalar(0.4 + 0.6 * k + Math.sin(p.age * 38) * 0.05);
        } else if (p.kind === 'shovel' || p.kind === 'egg') lp.mesh.rotateX(p.spin);
        if (p.kind === 'flamingo') this.flamingoAir(lp);
        if (p.kind === 'flamingo' && Math.random() < 0.7) {
          this.effects.burst(lp.mesh.position, v.normalize().negate(), 1, [0xffd27a, 0xff9a2e, 0xffffff], { speed: 1.5, spread: 0.4, size: 0.07, life: 0.35, gravity: -1 });
        }
      }
    }

    const p = this.player;
    // Великий персонаж (Санич у бочці) — камера пропорційно далі й вище, щоб не затуляв приціл.
    const camScale = 1 + ((p.view.visualHeight ?? PLAYER.height) / PLAYER.height - 1) * 1.3;
    this.rig.update(dt, p.render, p.s.yaw, p.s.pitch, Math.hypot(p.s.vel.x, p.s.vel.z), this.boxes, false, camScale);
    // Якщо камера все одно впритул до спини — ховаємо свого персонажа, щоб не затуляв екран.
    const headDist = this.rig.camera.position.distanceTo(this.tmpA.set(p.render.x, p.render.y + 1.5, p.render.z));
    p.view.root.visible = headDist > 1.1;
    this.tickTimers(dt);
    this.tickTosses(dt);
    this.tickAsh(dt);
    this.tickCharge(dt);
    this.tickInHand(dt);
    this.effects.update(dt);
    this.feathers.update(dt);
    this.hud.setHp(p.s.hp);
    for (const a of this.actors) this.hud.updateFighter(a.s.id, a.s.hp, a.s.alive, a.s.respawnIn);
    const pw = WEAPONS[getChar(p.s.charId).weapon];
    this.hud.setWeapon(pw.name, 1 - Math.max(0, p.fireCd) / pw.cooldown);
    this.hud.setFuel(getChar(p.s.charId).canFly ? p.fuel / FLY.fuel : null);
    this.hud.setSuper(canSpin(p.s.charId) ? (p.spin.t > 0 ? -p.spin.t / SPIN.duration : p.spin.charge) : null);
    this.hud.update(dt, Math.hypot(p.s.vel.x, p.s.vel.z));
    this.world.update?.(dt, this.rig.camera);
    this.renderer.render(this.scene, this.rig.camera);
    this.checkWhite(dt);
  }

  /**
   * Сторож білого екрана: перші 10 с матчу раз на ~1.5 с читаємо кілька пікселів щойно намальованого кадру.
   * Небо й площа ніколи не бувають чисто білими по всьому екрану — якщо так кілька разів поспіль,
   * графіка зламалась: перемикаємось у безпечний режим.
   */
  private whiteT = 0;
  private whiteHits = 0;
  private px = new Uint8Array(4);
  /** Скільки ще секунд стежимо (лише на початку матчу — білий екран буває одразу на старті). */
  private whiteWatch = 0;
  private checkWhite(dt: number) {
    if (this.whiteWatch <= 0) return;
    this.whiteWatch -= dt;
    this.whiteT += dt;
    if (this.whiteT < 1.5) return;
    this.whiteT = 0;
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) return;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    let white = 0;
    const pts = [[0.5, 0.85], [0.2, 0.7], [0.8, 0.7], [0.15, 0.3], [0.85, 0.3], [0.5, 0.15]];
    for (const [fx, fy] of pts) {
      gl.readPixels(Math.floor(w * fx!), Math.floor(h * fy!), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
      if (this.px[0]! >= 250 && this.px[1]! >= 250 && this.px[2]! >= 250) white++;
    }
    this.whiteHits = white === pts.length ? this.whiteHits + 1 : 0;
    if (this.whiteHits >= 3) this.gpuFailed('white frame');
  }

  private gpuSafe = false;
  /** Графіка зламалась: перший раз — тихо перезапуск у безпечному режимі; вдруге — картка. */
  private gpuFailed(why: string) {
    console.warn('[gpu] failed:', why);
    if (!this.gpuSafe) {
      localStorage.setItem(GPU_SAFE_KEY, '1');
      sessionStorage.setItem('skipIntro', '1');
      location.reload();
      return;
    }
    if (document.querySelector('.gpu-note')) return;
    const note = document.createElement('div');
    note.className = 'overlay gpu-note';
    note.innerHTML = `<div class="card"><div class="pause-left">
      <small class="pause-kicker">Графіка</small><h1>Збій відео</h1>
      <p class="tut-text">Браузер скинув 3D-графіку. Онови сторінку.</p>
      <div class="pause-btns"><button class="btn btn-primary">Оновити <i>→</i></button></div></div></div>`;
    note.querySelector('button')!.addEventListener('click', () => location.reload());
    this.root.appendChild(note);
    if (this.input.locked) document.exitPointerLock();
  }
}

const GPU_SAFE_KEY = 'arena.gpuSafe';
