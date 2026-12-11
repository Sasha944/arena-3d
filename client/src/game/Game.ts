import * as THREE from 'three';
import {
  ARENA,
  BOT,
  CHARACTERS,
  PLAYER,
  FLY,
  RESPAWN_DELAY,
  TICK_DT,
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
  type Team,
  type Vec3,
  type WeaponDef,
} from '@arena/shared';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BlockCharacter } from '../characters/BlockCharacter';
import type { CharacterView } from '../characters/CharacterView';
import { GltfCharacter } from '../characters/GltfCharacter';
import { makeItem } from '../characters/items';
import { loadFirst } from '../characters/loadModel';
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
const BOT_DAMAGE_SCALE = 0.45;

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
}

/** Пауза між вбивством і фразою вбивці, с. */
const VOICE_DELAY = 0.9;

interface LiveProjectile {
  p: Projectile;
  owner: Actor;
  mesh: THREE.Group;
  prev: Vec3;
  lamp: THREE.Object3D | null;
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
  private playing = false;
  private acc = 0;
  private last = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private models = new Map<CharId, GLTF | null>();
  private selected: CharId = 'sanych';
  private opponent: CharId = 'dykyi';
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpD = new THREE.Vector3();

  constructor(root: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, IS_TOUCH ? 1.25 : 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    root.appendChild(this.renderer.domElement);
    this.rig = new CameraRig(window.innerWidth / window.innerHeight);
    this.effects = new Effects(this.scene);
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
    this.hud.onPlayClick(play);
    this.hud.setupCharSelect(this.selected, (id) => this.selectChar(id));
    this.hud.setupCharSelect(this.opponent, (id) => this.selectOpponent(id), 'opp');
    this.renderer.domElement.addEventListener('click', () => {
      if (!touch && !this.input.locked) play();
    });
    this.input.onLockChange = (locked) => {
      this.playing = locked;
      this.hud.showOverlay(!locked);
    };
  }

  async start() {
    // Зала Ради лишилась (buildWorld) — карту перемикає ARENA у shared/src/maps.ts.
    this.world = ARENA.id === 'maidan' ? buildMaidan(this.scene, ARENA, this.renderer.domElement.parentElement ?? document.body) : buildWorld(this.scene, ARENA);

    // .glb для кожного персонажа: models/<id>.glb → models/character.glb → блокова модель.
    await Promise.all(
      CHARACTERS.map(async (c) => {
        const r = await loadFirst([`models/${c.id}.glb`, 'models/character.glb']);
        this.models.set(c.id, r?.gltf ?? null);
        console.info(`[models] ${c.name}: ${r ? r.url : 'блокова модель'}`);
      }),
    );

    this.player = this.spawnActor('player', 'Ти', 'red', this.selected, null);
    // Демо-режим 1 на 1: один бот-суперник, якого обираєш у меню.
    this.spawnActor('bot0', getChar(this.opponent).name, 'blue', this.opponent, new BotBrain());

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
    return gltf ? new GltfCharacter(gltf, charId) : new BlockCharacter(charId, team);
  }

  /** Суперник (єдиний бот): міняємо персонажа і респавнимо. */
  private selectOpponent(id: CharId) {
    this.opponent = id;
    this.sfx.unlock();
    const a = this.actors.find((x) => x.bot);
    if (!a || a.s.charId === id) return;
    this.scene.remove(a.view.root);
    a.s.charId = id;
    a.s.name = getChar(id).name;
    a.view = this.makeView(id, a.s.team);
    this.scene.add(a.view.root);
    a.fireCd = 0;
    this.respawn(a);
  }

  private selectChar(id: CharId) {
    this.selected = id;
    this.sfx.unlock();
    const a = this.player;
    if (!a || a.s.charId === id) return;
    this.scene.remove(a.view.root);
    a.s.charId = id;
    a.s.name = 'Ти';
    a.view = this.makeView(id, a.s.team);
    this.scene.add(a.view.root);
    a.fireCd = 0;
    this.respawn(a);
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
    const a: Actor = { s, prev: { x: 0, y: 0, z: 0 }, render: new THREE.Vector3(), view, blob, ring, bot, fireCd: 0, fuel: FLY.fuel, flying: false, flyBurst: 0, smokeT: 0, flameAcc: 0 };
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
    Object.assign(a.s, newMoveState({ x: best.x, y: best.y + 0.05, z: best.z }));
    a.s.hp = PLAYER.maxHp;
    a.fuel = FLY.fuel;
    a.flying = false;
    a.s.alive = true;
    a.s.respawnIn = 0;
    a.s.yaw = Math.atan2(best.x, best.z);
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

    if (this.player.s.alive) {
      const look = this.input.applyLook(this.player.s.yaw, this.player.s.pitch);
      this.player.s.yaw = look.yaw;
      this.player.s.pitch = look.pitch;
    } else this.input.applyLook(0, 0);

    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK_DT && steps < 6) {
      this.tick(TICK_DT);
      this.acc -= TICK_DT;
      steps++;
    }
    if (steps === 6) this.acc = 0;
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
    for (const a of this.actors) {
      const s = a.s;
      a.prev.x = s.pos.x;
      a.prev.y = s.pos.y;
      a.prev.z = s.pos.z;
      a.fireCd -= dt;

      if (!s.alive) {
        movePlayer(s, { forward: 0, right: 0, jump: false, yaw: s.yaw }, dt, this.boxes);
        s.respawnIn -= dt;
        if (a === this.player) this.hud.setDead(s.respawnIn);
        if (s.respawnIn <= 0) this.respawn(a);
        continue;
      }

      const speedScale = getChar(s.charId).speed * (a.bot ? BOT.speedFactor : 1);
      let input;
      if (a.bot) {
        const sees = this.playing ? this.botSees(a, this.player) : null;
        a.bot.huntTarget = this.playing && this.player.s.alive ? this.player.s.pos : null;
        input = a.bot.think(s.pos, s.yaw, dt, sees);
        s.yaw = input.yaw;
        s.pitch = input.pitch;
        a.bot.fireT -= dt;
        if (sees && BOT.canShoot && a.bot.fireT <= 0 && a.fireCd <= 0) {
          a.bot.fireT = BOT.fireIntervalMin + Math.random() * (BOT.fireIntervalMax - BOT.fireIntervalMin);
          this.fire(a, this.player);
        }
      } else {
        const on = this.playing;
        input = { forward: on ? this.input.forward : 0, right: on ? this.input.right : 0, jump: on && this.input.jump, yaw: s.yaw };
        if (on && this.input.fireHeld && a.fireCd <= 0) this.fire(a, null);
      }

      // Політ: Space у повітрі — тяга вгору, поки є паливо.
      const canFly = !!getChar(s.charId).canFly;
      if (canFly && a.bot) {
        if (a.flyBurst <= 0 && Math.random() < dt * 0.35 && a.fuel > FLY.fuel * 0.6) a.flyBurst = 0.8 + Math.random() * 1.4;
        a.flyBurst -= dt;
        if (a.flyBurst > 0) input = { ...input, jump: true };
      }
      a.flying = canFly && input.jump && !s.grounded && a.fuel > 0;
      if (a.flying) {
        s.vel.y = Math.min(s.vel.y + FLY.thrust * dt, FLY.maxClimb);
        a.fuel = Math.max(0, a.fuel - dt);
      } else if (canFly) a.fuel = Math.min(FLY.fuel, a.fuel + (s.grounded ? FLY.regenGround : FLY.regenAir) * dt);

      const ev = movePlayer(s, input, dt, this.boxes, speedScale, canFly && !s.grounded ? FLY.airAccel : PLAYER.airAccel);
      const ceiling = ARENA.flyCeiling ?? FLY.ceiling;
      if (canFly && s.pos.y > ceiling) {
        s.pos.y = ceiling;
        if (s.vel.y > 0) s.vel.y = 0;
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
      if (s.pos.y < -10) this.kill(a, null, new THREE.Vector3(0, 1, 0));
    }

    this.tickProjectiles(dt);
  }

  // ---------- Зброя ----------

  private enemyBoxes(owner: Actor) {
    const list: Actor[] = [];
    const boxes: AABB[] = [];
    for (const o of this.actors) {
      if (o === owner || !o.s.alive || o.s.team === owner.s.team) continue;
      list.push(o);
      boxes.push(playerAABB(o.s.pos));
    }
    return { list, boxes };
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
    const muzzle = a.view.getMuzzle(new THREE.Vector3());

    let aim: THREE.Vector3;
    if (target) {
      // Бот: цілиться в груди, з поправкою на рух цілі й випадковим промахом.
      const lead = this.tmpA.set(target.s.vel.x, 0, target.s.vel.z).multiplyScalar(muzzle.distanceTo(this.tmpB.set(target.s.pos.x, 0, target.s.pos.z)) / w.speed);
      aim = new THREE.Vector3(target.s.pos.x, target.s.pos.y + 1.1, target.s.pos.z).add(lead);
      if (Math.random() < BOT.missChance) aim.add(new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 1.5, (Math.random() - 0.5) * 4));
    } else aim = this.aimPoint(a);

    // Балістика: снаряд із гравітацією полетить так, щоб упасти в точку прицілу.
    const bd = ballisticDir(muzzle, aim, w.speed, w.gravity);
    const dir = bd ? new THREE.Vector3(bd.x, bd.y, bd.z) : aim.clone().sub(muzzle).normalize().setY(0.7).normalize();

    for (let i = 0; i < w.count; i++) {
      const d = dir.clone();
      if (w.count > 1) {
        const off = ((i / (w.count - 1)) * 2 - 1) * THREE.MathUtils.degToRad(w.spread);
        d.applyAxisAngle(new THREE.Vector3(0, 1, 0), off);
      }
      this.spawnProjectile(a, w, muzzle, d);
    }

    a.view.shoot();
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

  private spawnProjectile(owner: Actor, w: WeaponDef, from: THREE.Vector3, dir: THREE.Vector3) {
    const p: Projectile = {
      id: this.projId++,
      kind: w.kind,
      ownerId: owner.s.id,
      pos: { x: from.x, y: from.y, z: from.z },
      vel: { x: dir.x * w.speed, y: dir.y * w.speed, z: dir.z * w.speed },
      age: 0,
      spin: 0,
      alive: true,
    };
    // Трохи швидкості власника — кидок «на бігу» відчувається природно.
    p.vel.x += owner.s.vel.x * 0.4;
    p.vel.z += owner.s.vel.z * 0.4;
    const mesh = makeItem(w.kind);
    // Снаряди крупніші, ніж у руці, щоб у польоті було видно, що летить.
    mesh.scale.setScalar(w.kind === 'flamingo' ? 2 : w.kind === 'egg' ? 2.2 : 1.6);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.projectiles.push({ p, owner, mesh, prev: { ...p.pos }, lamp: mesh.getObjectByName('lamp') ?? null });
  }

  private tickProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const lp = this.projectiles[i]!;
      lp.prev = { ...lp.p.pos };
      const { list, boxes } = this.enemyBoxes(lp.owner);
      const ev = stepProjectile(lp.p, dt, this.boxes, boxes);
      if (ev) this.onProjectileEvent(lp, ev, list);
      if (!lp.p.alive) {
        this.scene.remove(lp.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private onProjectileEvent(lp: LiveProjectile, ev: ProjectileEvent, targets: Actor[]) {
    const w = WEAPONS[lp.p.kind];
    const pos = new THREE.Vector3(ev.pos.x, ev.pos.y, ev.pos.z);
    const n = new THREE.Vector3(ev.normal.x, ev.normal.y, ev.normal.z);
    const vol = this.volumeFor(ev.pos);
    if (ev.type === 'bounce') {
      this.sfx.quack();
      this.effects.burst(pos, n, 4, [0xffffff, 0x1d1f24], { speed: 2, size: 0.04, life: 0.3 });
      return;
    }
    const scale = lp.owner.bot ? BOT_DAMAGE_SCALE : 1;
    const vdir = new THREE.Vector3(lp.p.vel.x, lp.p.vel.y, lp.p.vel.z).normalize();

    // Пряме влучання.
    const direct = ev.target >= 0 ? targets[ev.target] : undefined;
    if (direct) this.damage(lp.owner, direct, w.damage * scale, vdir, w.knock);

    // Вибух: урон і відкидання спадають від центру; власника лише відкидає (rocket jump).
    if (w.blast > 0) {
      for (const o of this.actors) {
        if (!o.s.alive) continue;
        const chest = this.tmpA.set(o.s.pos.x, o.s.pos.y + 0.9, o.s.pos.z);
        const d = chest.distanceTo(pos);
        if (d > w.blast) continue;
        const k = 1 - d / w.blast;
        const away = chest.clone().sub(pos).setY(0);
        if (away.lengthSq() < 1e-4) away.set(vdir.x, 0, vdir.z);
        away.normalize().setY(0.7).normalize();
        if (o === lp.owner) {
          o.s.vel.x += away.x * w.knock * k * 0.8;
          o.s.vel.z += away.z * w.knock * k * 0.8;
          o.s.vel.y = Math.max(o.s.vel.y, w.knock * k * 0.9);
          continue;
        }
        if (o.s.team === lp.owner.s.team) continue;
        this.damage(lp.owner, o, w.blastDamage * (o === direct ? 1 : k) * scale, away, w.knock * k, true);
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
        this.effects.explosion(pos, w.blast * 0.8, 0xffc070);
        this.effects.burst(pos, n, 30, [0x1d1f24, 0xf4f1ea, 0xff9a2e, 0xffe08a], { speed: 10, spread: 1.3, size: 0.1, life: 0.8 });
        this.effects.decal(pos, n, 0x141414, 5);
        this.sfx.boom(vol);
        this.shakeNear(ev.pos, 0.6);
        break;
      case 'egg':
        this.effects.burst(pos, n, 12, [0xffd54a, 0xfff3c4, 0xffffff], { speed: 4, spread: 1, size: 0.06, life: 0.45 });
        this.effects.decal(pos, n, 0xf5c518, 2.2);
        this.sfx.splat();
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
    victim.s.respawnIn = RESPAWN_DELAY;
    if (killer && killer !== victim) {
      killer.s.kills++;
      killer.view.celebrate?.();
      const kc = getChar(killer.s.charId);
      const taunts = kc.taunts;
      // Озвучений герой каже фразу голосом (з паузою — щоб жертва встигла «здутися»); табличка — лише якщо озвучки немає.
      const spoke = !!kc.voiceKill && this.sfx.hasVoice(kc.voiceKill);
      if (spoke) {
        const k = killer;
        const lines = kc.voiceKill!;
        this.later(VOICE_DELAY, () => this.sfx.voice(lines, k === this.player ? 1 : this.volumeFor(k.s.pos), k === this.player ? 0 : this.panFor(k.s.pos)));
      }
      if (!spoke) this.effects.bubble(
        new THREE.Vector3(killer.s.pos.x, killer.s.pos.y + (killer.view.visualHeight ?? PLAYER.height) + 0.5, killer.s.pos.z),
        taunts[(Math.random() * taunts.length) | 0]!,
        getChar(killer.s.charId).color,
      );
      this.score[killer.s.team]++;
      this.hud.setScore(this.score.red, this.score.blue);
      this.world.setVote(this.score.red, this.score.blue);
    }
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
    } else {
      victim.s.vel.x += dir.x * 4;
      victim.s.vel.z += dir.z * 4;
      victim.s.vel.y = 4;
    }
    victim.view.die();
    const chest = new THREE.Vector3(victim.s.pos.x, victim.s.pos.y + 1.1, victim.s.pos.z);
    if (!shrinker) this.effects.burst(chest, new THREE.Vector3(dir.x, 0.6, dir.z), 36, [TEAM_HEX[victim.s.team], 0x222222, 0xffffff], { speed: 7, spread: 1.1, size: 0.11, life: 1.1, gravity: 20 });
    this.hud.killfeed(killer?.s.name ?? 'Гравітація', killer?.s.team ?? victim.s.team, victim.s.name, victim.s.team);
    if (victim === this.player) {
      this.hud.setHp(0);
      this.hud.setDead(RESPAWN_DELAY);
      this.rig.addShake(0.6);
    }
  }

  // ---------- Рендер ----------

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
      });
      this.emitSmoke(a, dt);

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
      if (p.kind === 'penguin') {
        // Пінгвін летить «стоячи» й крутиться; лампочка блимає частіше перед вибухом.
        lp.mesh.rotation.set(0, p.spin, Math.sin(p.spin * 2) * 0.3);
        if (lp.lamp) {
          const left = WEAPONS.penguin.fuse - p.age;
          lp.lamp.visible = Math.sin(p.age * (8 + (1 - left / WEAPONS.penguin.fuse) * 40)) > 0;
        }
      } else {
        lp.mesh.lookAt(lp.mesh.position.x - v.x, lp.mesh.position.y - v.y, lp.mesh.position.z - v.z);
        if (p.kind === 'shovel' || p.kind === 'egg') lp.mesh.rotateX(p.spin);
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
    this.effects.update(dt);
    this.hud.setHp(p.s.hp);
    const pw = WEAPONS[getChar(p.s.charId).weapon];
    this.hud.setWeapon(pw.name, 1 - Math.max(0, p.fireCd) / pw.cooldown);
    this.hud.setFuel(getChar(p.s.charId).canFly ? p.fuel / FLY.fuel : null);
    this.hud.update(dt, Math.hypot(p.s.vel.x, p.s.vel.z));
    this.world.update?.(dt, this.rig.camera);
    this.renderer.render(this.scene, this.rig.camera);
  }
}
