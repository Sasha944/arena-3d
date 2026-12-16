import { Room, type Client } from 'colyseus';
import {
  ARENA,
  BOT,
  BotBrain,
  CAMERA,
  DAMAGE,
  FLY,
  MSG_FIRE,
  MSG_HIT,
  MSG_IMPACT,
  MSG_SHOT,
  RESPAWN_DELAY,
  WEAPONS,
  ballisticDir,
  stepProjectile,
  type AABB,
  type NetFire,
  type NetHit,
  type Projectile,
  MSG_INPUT,
  MSG_LOBBY,
  MSG_SNAP,
  MSG_START,
  MSG_TEAM,
  MSG_GOAL,
  MatchRules,
  matchKind,
  cleanGoal,
  DEFAULT_GOAL,
  SPIN,
  canSpin,
  newSpin,
  stepSpin,
  rollInput,
  rollDir,
  type SpinState,
  SNAP_RATE,
  TICK_DT,
  TICK_RATE,
  getChar,
  newMoveState,
  raycastWorld,
  stepFighter,
  type CharId,
  type FlyState,
  type JoinOptions,
  type LobbySlot,
  type LobbyState,
  type MoveState,
  type NetFighter,
  type NetInput,
  type RoomMode,
  type Team,
  type Vec3,
} from '@arena/shared';

interface Fighter {
  id: string;
  name: string;
  charId: CharId;
  team: Team;
  s: MoveState;
  fly: FlyState;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  /** Черга ще не врахованих вводів; останній — щоб повторювати, якщо черга порожня. */
  queue: NetInput[];
  last: NetInput;
  ack: number;
  /** Скільки тактів поспіль не було вводу (вкладка згорнута / лаг). */
  starve: number;
  /** Бот: керує сервер. */
  bot: BotBrain | null;
  flyBurst: number;
  /** Коли можна наступний постріл (секунди бою). */
  nextShot: number;
  kills: number;
  deaths: number;
  respawnIn: number;
  life: number;
  /** Суперсила «дзиґа» (Пінгвінатор) і коли кого востаннє зачепило. */
  spin: SpinState;
  spinHit: Map<string, number>;
}

interface Shot {
  p: Projectile;
  owner: Fighter;
  power: number;
  blast?: { radius: number; damage: number };
}

/** Розмір тіла для влучань — як у моделей на клієнті (висота з урахуванням бочки / капелюха). */
const HITBOX: Partial<Record<CharId, { h: number; r: number }>> = {
  sanych: { h: 2.26, r: 0.38 },
  lysyi: { h: 2.77, r: 0.42 },
  dykyi: { h: 2.75, r: 0.65 },
};
const BOT_SCALE = DAMAGE.botPercent / 100;
/** Запас на лаг: постріл приймаємо трохи раніше кулдауну. */
const CD_SLACK = 0.8;
/** Скільки після удару ногою чекати до наступного пострілу (як на клієнті). */
const KICK_CD = 0.5;

const PLAYABLE: CharId[] = ['sanych', 'lysyi', 'dykyi'];
const MAX_QUEUE = 30;
/** Після скількох тактів без вводу боєць зупиняється (0.25 с). */
const STARVE_TICKS = 15;
const IDLE: NetInput = { seq: 0, f: 0, r: 0, j: false, yaw: 0, pitch: 0 };

/**
 * Кімната: спершу лобі (режим 1×1 / 2×2, місця по командах, «Очікування…»),
 * господар тисне «Почати» — порожні місця займають боти, і сервер сам рахує весь бій.
 * Клієнти шлють лише натискання.
 */
export class BattleRoom extends Room {
  maxClients = 4;
  private fighters = new Map<string, Fighter>();
  private tick = 0;
  private mode: RoomMode = '1v1';
  private phase: LobbyState['phase'] = 'lobby';
  private host = '';
  /** Місця: команда + хто сидить (id бійця) або null. */
  private slots: { team: Team; id: string | null }[] = [];
  private shots: Shot[] = [];
  private shotId = 0;
  private time = 0;
  private score = { red: 0, blue: 0 };
  /** До скількох вбивств / раундів (обирає господар у лобі). */
  private goal = DEFAULT_GOAL.kills;
  private rules: MatchRules | null = null;

  onCreate(opts: Partial<JoinOptions> = {}) {
    this.mode = opts.mode === '2v2' ? '2v2' : '1v1';
    const per = this.mode === '2v2' ? 2 : 1;
    this.maxClients = per * 2;
    for (const team of ['red', 'blue'] as Team[]) for (let i = 0; i < per; i++) this.slots.push({ team, id: null });
    this.goal = DEFAULT_GOAL[matchKind(this.mode)];

    this.onMessage(MSG_INPUT, (client: Client, batch: NetInput[]) => {
      const f = this.fighters.get(client.sessionId);
      if (!f || !Array.isArray(batch)) return;
      for (const raw of batch) {
        const inp = sanitize(raw);
        if (!inp || inp.seq <= (f.queue.at(-1)?.seq ?? f.ack)) continue;
        f.queue.push(inp);
      }
      // Клієнт не може «накопичити» ходи, щоб бігати швидше: зайве відкидаємо.
      if (f.queue.length > MAX_QUEUE) f.queue.splice(0, f.queue.length - MAX_QUEUE);
    });
    this.onMessage(MSG_TEAM, (client: Client, team: Team) => {
      if (this.phase !== 'lobby' || (team !== 'red' && team !== 'blue')) return;
      const f = this.fighters.get(client.sessionId);
      if (!f || f.team === team) return;
      const free = this.slots.find((s) => s.team === team && !s.id);
      if (!free) return;
      this.slots.find((s) => s.id === f.id)!.id = null;
      free.id = f.id;
      f.team = team;
      this.sendLobby();
    });
    this.onMessage(MSG_FIRE, (client: Client, raw: NetFire) => {
      const f = this.fighters.get(client.sessionId);
      if (f) this.playerFire(f, raw);
    });
    this.onMessage(MSG_GOAL, (client: Client, n: number) => {
      if (this.phase !== 'lobby' || client.sessionId !== this.host) return;
      this.goal = cleanGoal(n, matchKind(this.mode));
      this.sendLobby();
    });
    this.onMessage(MSG_START, (client: Client) => {
      if (this.phase !== 'lobby' || client.sessionId !== this.host) return;
      this.startBattle();
    });
    this.setSimulationInterval(() => this.step(), 1000 / TICK_RATE);
  }

  onJoin(client: Client, opts: Partial<JoinOptions> = {}) {
    if (this.phase !== 'lobby') throw new Error('Бій уже йде');
    const charId = PLAYABLE.includes(opts.charId as CharId) ? (opts.charId as CharId) : 'sanych';
    const name = String(opts.name ?? getChar(charId).name).slice(0, 24);
    // Господар — у червоних; хто приходить — спершу проти нього (сині), далі куди є місце.
    if (!this.host) this.host = client.sessionId;
    const slot =
      client.sessionId === this.host
        ? this.slots.find((s) => s.team === 'red' && !s.id)
        : (this.slots.find((s) => s.team === 'blue' && !s.id) ?? this.slots.find((s) => !s.id));
    if (!slot) throw new Error('Кімната повна');
    slot.id = client.sessionId;
    this.fighters.set(client.sessionId, makeFighter(client.sessionId, name, charId, slot.team, null));
    console.log(`[room ${this.roomId}] +${name} (${charId}, ${slot.team}) — ${this.fighters.size}/${this.slots.length}`);
    this.sendLobby();
  }

  onLeave(client: Client) {
    const f = this.fighters.get(client.sessionId);
    this.fighters.delete(client.sessionId);
    const slot = this.slots.find((s) => s.id === client.sessionId);
    if (slot) slot.id = null;
    // Господар пішов — кермо переходить до наступного гравця.
    if (client.sessionId === this.host) this.host = [...this.fighters.values()].find((o) => !o.bot)?.id ?? '';
    console.log(`[room ${this.roomId}] -${f?.name}`);
    this.sendLobby();
  }

  private lobbyState(): LobbyState {
    const slots: LobbySlot[] = this.slots.map((s) => {
      const f = s.id ? this.fighters.get(s.id) : undefined;
      return { team: s.team, id: f?.id ?? null, name: f?.name ?? '', charId: f?.charId ?? null, bot: !!f?.bot };
    });
    return { phase: this.phase, mode: this.mode, goal: this.goal, host: this.host, slots };
  }

  private sendLobby() {
    this.broadcast(MSG_LOBBY, this.lobbyState());
  }

  private startBattle() {
    let n = 0;
    for (const s of this.slots) {
      if (s.id) continue;
      const charId = PLAYABLE[(Math.random() * PLAYABLE.length) | 0]!;
      const id = `bot${++n}`;
      this.fighters.set(id, makeFighter(id, getChar(charId).name, charId, s.team, new BotBrain()));
      s.id = id;
    }
    this.rules = new MatchRules(matchKind(this.mode), this.goal);
    this.score = this.rules.score;
    for (const f of this.fighters.values()) this.spawn(f);
    this.phase = 'battle';
    // Під час бою нових не пускаємо.
    void this.lock();
    console.log(`[room ${this.roomId}] бій почався (${this.mode})`);
    this.sendLobby();
  }

  private spawn(f: Fighter) {
    const spots = ARENA.spawns[f.team];
    const taken = [...this.fighters.values()].filter((o) => o !== f).map((o) => o.s.pos);
    let best = spots[0]!;
    let bestD = -1;
    for (const p of spots) {
      const d = Math.min(...taken.map((t) => Math.hypot(t.x - p.x, t.z - p.z)), 1e9);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
    Object.assign(f.s, newMoveState({ x: best.x, y: best.y + 0.05, z: best.z }));
    f.yaw = Math.atan2(best.x, best.z);
    f.fly.fuel = FLY.fuel;
    f.hp = 100;
    f.alive = true;
    f.life++;
    f.spin.t = 0;
    f.spin.dir = 0;
  }

  private step() {
    if (this.phase !== 'battle' || !this.rules) return;
    const rules = this.rules;
    this.tick++;
    const snap = () => {
      if (this.tick % Math.round(TICK_RATE / SNAP_RATE) === 0)
        this.broadcast(MSG_SNAP, { t: this.tick, fighters: [...this.fighters.values()].map(pack), score: this.score, m: rules.snapshot() });
    };
    // Матч скінчився — світ стоїть, лише нагадуємо підсумок.
    if (rules.phase === 'over') return snap();
    this.time += TICK_DT;
    for (const f of this.fighters.values()) {
      const i = f.bot ? this.botInput(f) : this.humanInput(f);
      f.yaw = i.yaw;
      f.pitch = i.pitch;
      if (!f.alive) {
        // Мертвий лише падає; відроджується через RESPAWN_DELAY.
        stepFighter(f.s, f.fly, f.charId, { forward: 0, right: 0, jump: false, yaw: f.yaw }, TICK_DT, ARENA.boxes, { ceiling: ARENA.flyCeiling });
        // У раундах мертві чекають наступного раунду.
        if (!rules.respawns) continue;
        f.respawnIn -= TICK_DT;
        if (f.respawnIn <= 0) this.spawn(f);
        continue;
      }
      if (canSpin(f.charId)) stepSpin(f.spin, i.sp ?? 0, TICK_DT);
      const spinning = f.spin.t > 0;
      stepFighter(f.s, f.fly, f.charId, rollInput(f.spin, { forward: i.f, right: i.r, jump: i.j, yaw: i.yaw }), TICK_DT, ARENA.boxes, {
        ceiling: ARENA.flyCeiling,
        speedFactor: (f.bot ? BOT.speedFactor : 1) * (spinning ? SPIN.speed : 1),
      });
      if (spinning) this.spinHits(f);
      if (f.s.pos.y < -10) this.kill(f, null, 0, 0);
    }
    this.stepShots();
    const alive = { red: 0, blue: 0 };
    for (const f of this.fighters.values()) if (f.alive) alive[f.team]++;
    const ev = rules.step(TICK_DT, alive);
    if (ev === 'newRound') {
      // Новий раунд: снаряди геть, усі знову на своїх точках з повним здоров'ям.
      this.shots.length = 0;
      for (const f of this.fighters.values()) f.s.pos = { x: 1e4, y: 0, z: 1e4 }; // щоб розставити заново, а не «подалі від старих місць»
      for (const f of this.fighters.values()) this.spawn(f);
    }
    if (ev === 'over') console.log(`[room ${this.roomId}] кінець: ${this.score.red}:${this.score.blue}`);
    snap();
  }

  // ---------- Бій ----------

  private hitBox(f: Fighter): AABB {
    const hb = HITBOX[f.charId] ?? { h: 1.8, r: 0.4 };
    const p = f.s.pos;
    return { min: { x: p.x - hb.r, y: p.y, z: p.z - hb.r }, max: { x: p.x + hb.r, y: p.y + hb.h, z: p.z + hb.r } };
  }

  /** Постріл гравця: віримо лише напряму; звідки, як часто й наскільки сильно — перевіряємо самі. */
  private playerFire(f: Fighter, raw: NetFire) {
    if (this.phase !== 'battle' || !f.alive || !raw || f.spin.t > 0) return;
    const nums = [raw.x, raw.y, raw.z, raw.dx, raw.dy, raw.dz];
    if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v))) return;
    const w = WEAPONS[getChar(f.charId).weapon];
    const kick = w.kind === 'egg' && typeof raw.kick === 'number' && Number.isFinite(raw.kick) ? Math.max(0, Math.min(1, raw.kick)) : null;
    if (this.time < f.nextShot) return;
    f.nextShot = this.time + (kick !== null ? KICK_CD : w.cooldown) * CD_SLACK;
    // Точка вильоту — біля бійця (рука / нога / сопло), не з іншого кінця карти.
    const from = { x: raw.x, y: raw.y, z: raw.z };
    const p = f.s.pos;
    if (Math.hypot(from.x - p.x, from.y - (p.y + 1.2), from.z - p.z) > 4) Object.assign(from, { x: p.x, y: p.y + 1.4, z: p.z });
    const l = Math.hypot(raw.dx, raw.dy, raw.dz) || 1;
    const dir = { x: raw.dx / l, y: raw.dy / l, z: raw.dz / l };
    if (kick === null) this.launch(f, from, dir, 1, 1, 1, undefined, raw.seq);
    else {
      // Заряджений удар ногою — та сама формула, що й офлайн.
      const power = (DAMAGE.eggKickPercent + (DAMAGE.eggKickMaxPercent - DAMAGE.eggKickPercent) * kick) / 100;
      const B = DAMAGE.eggKickBlast;
      this.launch(f, from, dir, power, 1 + kick * 1.3, 1 + kick * 0.35, { radius: B.radius * (0.6 + 0.4 * kick), damage: B.damage * (0.4 + 0.6 * kick) }, raw.seq);
    }
  }

  private launch(f: Fighter, from: Vec3, dir: Vec3, power: number, size: number, speedK: number, blast: Shot['blast'], seq: number) {
    const w = WEAPONS[getChar(f.charId).weapon];
    const sp = w.speed * speedK;
    const p: Projectile = {
      id: ++this.shotId,
      kind: w.kind,
      ownerId: f.id,
      pos: { ...from },
      vel: { x: dir.x * sp + f.s.vel.x * 0.4, y: dir.y * sp, z: dir.z * sp + f.s.vel.z * 0.4 },
      age: 0,
      spin: 0,
      alive: true,
      power,
      size,
      blast,
    };
    this.shots.push({ p, owner: f, power, blast });
    this.broadcast(MSG_SHOT, { id: p.id, owner: f.id, seq: typeof seq === 'number' ? seq : 0, x: p.pos.x, y: p.pos.y, z: p.pos.z, vx: p.vel.x, vy: p.vel.y, vz: p.vel.z, power, size, blast });
  }

  private stepShots() {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const sh = this.shots[i]!;
      const targets = [...this.fighters.values()].filter((o) => o.alive && o.team !== sh.owner.team);
      const ev = stepProjectile(sh.p, TICK_DT, ARENA.boxes, targets.map((o) => this.hitBox(o)));
      if (ev?.type === 'impact') {
        this.broadcast(MSG_IMPACT, { id: sh.p.id, x: ev.pos.x, y: ev.pos.y, z: ev.pos.z, nx: ev.normal.x, ny: ev.normal.y, nz: ev.normal.z });
        this.explode(sh, ev.pos, ev.target >= 0 ? targets[ev.target]! : null);
      }
      if (!sh.p.alive) this.shots.splice(i, 1);
    }
  }

  /** Влучання: пряме + вибух (урон спадає від центру; власника лише відкидає — rocket jump). Як офлайн. */
  private explode(sh: Shot, pos: Vec3, direct: Fighter | null) {
    const w = WEAPONS[sh.p.kind];
    const owner = sh.owner;
    const botScale = owner.bot ? BOT_SCALE : 1;
    const scale = botScale * sh.power;
    const blastR = sh.blast?.radius ?? w.blast;
    const blastDmg = sh.blast?.damage ?? w.blastDamage;
    const knock = sh.blast ? 9 : w.knock;
    const v = sh.p.vel;
    const vl = Math.hypot(v.x, v.z) || 1;
    if (direct) this.damage(owner, direct, w.damage * scale, v.x / vl, v.z / vl, w.knock, false);
    if (blastR <= 0) return;
    for (const o of [...this.fighters.values()]) {
      if (!o.alive) continue;
      const cx = o.s.pos.x - pos.x;
      const cy = o.s.pos.y + 0.9 - pos.y;
      const cz = o.s.pos.z - pos.z;
      const d = Math.hypot(cx, cy, cz);
      if (d > blastR) continue;
      const k = 1 - d / blastR;
      let ax = cx;
      let az = cz;
      if (ax * ax + az * az < 1e-4) {
        ax = v.x;
        az = v.z;
      }
      const al = Math.hypot(ax, az) || 1;
      // Напрям «геть від вибуху» з підйомом, як на клієнті (normalize(x, 0.7, z)).
      const n = Math.hypot(ax / al, 0.7, az / al);
      const ux = ax / al / n;
      const uy = 0.7 / n;
      const uz = az / al / n;
      if (o === owner) {
        o.s.vel.x += ux * knock * k * 0.8;
        o.s.vel.z += uz * knock * k * 0.8;
        o.s.vel.y = Math.max(o.s.vel.y, knock * k * 0.9);
        o.s.grounded = false;
        continue;
      }
      if (o.team === owner.team) continue;
      void uy;
      this.damage(owner, o, blastDmg * (o === direct ? 1 : k) * (sh.blast ? botScale : scale), ux, uz, knock * k, true);
    }
  }

  private damage(shooter: Fighter, victim: Fighter, amount: number, dx: number, dz: number, knock: number, splash: boolean) {
    if (!victim.alive || victim.team === shooter.team) return;
    victim.hp -= amount;
    const hl = Math.hypot(dx, dz) || 1;
    victim.s.vel.x += (dx / hl) * knock;
    victim.s.vel.z += (dz / hl) * knock;
    victim.s.vel.y = Math.max(victim.s.vel.y, knock * 0.35);
    victim.s.grounded = false;
    const killed = victim.hp <= 0;
    const hit: NetHit = { victim: victim.id, shooter: shooter.id, amount, hp: Math.max(0, victim.hp), killed, dx: dx / hl, dz: dz / hl, splash };
    this.broadcast(MSG_HIT, hit);
    if (killed) this.kill(victim, shooter, dx / hl, dz / hl, false);
  }

  /** Кувирок: б'є й відкидає того, в кого влетів (кожного — раз за кувирок). */
  private spinHits(f: Fighter) {
    for (const o of this.fighters.values()) {
      if (o === f || !o.alive || o.team === f.team) continue;
      const dx = o.s.pos.x - f.s.pos.x;
      const dz = o.s.pos.z - f.s.pos.z;
      const r = SPIN.radius + (HITBOX[o.charId]?.r ?? 0.4);
      if (dx * dx + dz * dz > r * r || Math.abs(o.s.pos.y - f.s.pos.y) > 3.5) continue;
      if ((f.spinHit.get(o.id) ?? -1) > this.time) continue;
      f.spinHit.set(o.id, this.time + SPIN.hitEvery);
      this.damage(f, o, SPIN.damage * (f.bot ? BOT_SCALE : 1), dx || 0.01, dz, SPIN.knock, false);
    }
  }

  private kill(victim: Fighter, killer: Fighter | null, dx: number, dz: number, announce = true) {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.respawnIn = RESPAWN_DELAY;
    if (killer && killer !== victim) killer.kills++;
    this.rules?.onKill(victim.team, killer?.team ?? null);
    // Падіння з карти — окреме повідомлення (влучання вже розіслане в damage).
    if (announce) this.broadcast(MSG_HIT, { victim: victim.id, shooter: killer?.id ?? null, amount: 0, hp: 0, killed: true, dx, dz, splash: false } satisfies NetHit);
  }

  /** Один ввід гравця на такт — рівно стільки, скільки рахує клієнт у себе. */
  private humanInput(f: Fighter): NetInput {
    const inp = f.queue.shift();
    if (inp) {
      f.last = inp;
      f.ack = inp.seq;
      f.starve = 0;
      return inp;
    } else if (++f.starve > STARVE_TICKS) {
      // Довго без вводу — зупиняємо, а не повторюємо останнє натискання вічно.
      f.last = { ...f.last, f: 0, r: 0, j: false };
    }
    // Повтор останнього вводу — без повторного «подвійного натискання».
    return { ...f.last, sp: 0 };
  }

  /** Бот: той самий «мозок», що й у грі офлайн. Поки що лише ходить і полює (стрільба — далі). */
  private botInput(f: Fighter): NetInput {
    let target: Fighter | null = null;
    let sees: Vec3 | null = null;
    let best = Infinity;
    for (const o of this.fighters.values()) {
      if (o === f || !o.alive || o.team === f.team) continue;
      const v = this.sees(f, o);
      const score = Math.hypot(o.s.pos.x - f.s.pos.x, o.s.pos.z - f.s.pos.z) + (v ? 0 : 1000);
      if (score < best) {
        best = score;
        target = o;
        sees = v;
      }
    }
    const brain = f.bot!;
    brain.huntTarget = target ? target.s.pos : null;
    const i = brain.think(f.s.pos, f.yaw, TICK_DT, sees);
    let jump = i.jump;
    if (getChar(f.charId).canFly) {
      if (f.flyBurst <= 0 && Math.random() < TICK_DT * 0.35 && f.fly.fuel > FLY.fuel * 0.6) f.flyBurst = 0.8 + Math.random() * 1.4;
      f.flyBurst -= TICK_DT;
      if (f.flyBurst > 0) jump = true;
    }
    brain.fireT -= TICK_DT;
    if (f.alive && target && sees && BOT.canShoot && f.spin.t <= 0) {
      if (brain.fireT <= 0 && this.time >= f.nextShot) {
        brain.fireT = BOT.fireIntervalMin + Math.random() * (BOT.fireIntervalMax - BOT.fireIntervalMin);
        this.botFire(f, target);
      }
    }
    // Кувирок уперед, на ворога: коли шкала повна і він близько.
    const sp = canSpin(f.charId) && f.spin.charge >= 1 && !!target && sees && Math.hypot(target.s.pos.x - f.s.pos.x, target.s.pos.z - f.s.pos.z) < 7 ? 1 : 0;
    return { seq: 0, f: i.forward, r: i.right, j: jump, yaw: i.yaw, pitch: i.pitch, sp };
  }

  /** Бот цілиться в груди з поправкою на рух цілі й випадковим промахом — як офлайн. */
  private botFire(f: Fighter, target: Fighter) {
    const w = WEAPONS[getChar(f.charId).weapon];
    f.nextShot = this.time + w.cooldown;
    const p = f.s.pos;
    const from = { x: p.x - Math.sin(f.yaw) * 0.5, y: p.y + 1.4, z: p.z - Math.cos(f.yaw) * 0.5 };
    const t = target.s.pos;
    const flight = Math.hypot(t.x - from.x, t.z - from.z) / w.speed;
    const aim = { x: t.x + target.s.vel.x * flight, y: t.y + 1.1, z: t.z + target.s.vel.z * flight };
    if (Math.random() < BOT.missChance) {
      aim.x += (Math.random() - 0.5) * 4;
      aim.y += Math.random() * 1.5;
      aim.z += (Math.random() - 0.5) * 4;
    }
    let dir = ballisticDir(from, aim, w.speed, w.gravity);
    if (!dir) {
      const dx = aim.x - from.x;
      const dz = aim.z - from.z;
      const l = Math.hypot(dx, dz) || 1;
      const n = Math.hypot(dx / l, 0.7, dz / l);
      dir = { x: dx / l / n, y: 0.7 / n, z: dz / l / n };
    }
    this.launch(f, from, dir, 1, 1, 1, undefined, 0);
  }

  private sees(bot: Fighter, target: Fighter): Vec3 | null {
    const eye = { x: bot.s.pos.x, y: bot.s.pos.y + 1.5, z: bot.s.pos.z };
    const dx = target.s.pos.x - eye.x;
    const dy = target.s.pos.y + 1.2 - eye.y;
    const dz = target.s.pos.z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > BOT.sightRange) return null;
    return raycastWorld(eye, { x: dx / d, y: dy / d, z: dz / d }, d, ARENA.boxes) ? null : target.s.pos;
  }
}

function makeFighter(id: string, name: string, charId: CharId, team: Team, bot: BotBrain | null): Fighter {
  return {
    id,
    name,
    charId,
    team,
    s: newMoveState({ x: 0, y: 0, z: 0 }),
    fly: { fuel: FLY.fuel, flying: false },
    yaw: 0,
    pitch: 0,
    hp: 100,
    alive: true,
    queue: [],
    last: { ...IDLE },
    ack: 0,
    starve: 0,
    bot,
    flyBurst: 0,
    nextShot: 0,
    kills: 0,
    deaths: 0,
    respawnIn: 0,
    life: 0,
    spin: newSpin(),
    spinHit: new Map(),
  };
}

function pack(f: Fighter): NetFighter {
  const s = f.s;
  return {
    id: f.id,
    name: f.name,
    charId: f.charId,
    team: f.team,
    x: s.pos.x,
    y: s.pos.y,
    z: s.pos.z,
    vx: s.vel.x,
    vy: s.vel.y,
    vz: s.vel.z,
    yaw: f.yaw,
    pitch: f.pitch,
    g: s.grounded,
    fuel: f.fly.fuel,
    fl: f.fly.flying,
    air: s.airTime,
    jq: s.jumpQueued,
    jh: s.jumpHeld,
    hp: f.hp,
    alive: f.alive,
    ack: f.ack,
    k: f.kills,
    d: f.deaths,
    life: f.life,
    sp: f.spin.t,
    sc: f.spin.charge,
    sd: f.spin.dir,
  };
}

/** Не віримо клієнту: лише числа в межах, інакше відкидаємо. */
function sanitize(raw: unknown): NetInput | null {
  const r = raw as Partial<NetInput> | null;
  if (!r || typeof r.seq !== 'number' || !Number.isFinite(r.seq)) return null;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
  return {
    seq: Math.floor(r.seq),
    f: num(r.f, -1, 1),
    r: num(r.r, -1, 1),
    j: r.j === true,
    yaw: num(r.yaw, -1e6, 1e6),
    pitch: num(r.pitch, CAMERA.minPitch, CAMERA.maxPitch),
    sp: rollDir(r.sp),
  };
}
