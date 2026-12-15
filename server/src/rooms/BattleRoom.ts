import { Room, type Client } from 'colyseus';
import {
  ARENA,
  BOT,
  BotBrain,
  CAMERA,
  FLY,
  MSG_INPUT,
  MSG_LOBBY,
  MSG_SNAP,
  MSG_START,
  MSG_TEAM,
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
}

const PLAYABLE: CharId[] = ['sanych', 'lysyi'];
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

  onCreate(opts: Partial<JoinOptions> = {}) {
    this.mode = opts.mode === '2v2' ? '2v2' : '1v1';
    const per = this.mode === '2v2' ? 2 : 1;
    this.maxClients = per * 2;
    for (const team of ['red', 'blue'] as Team[]) for (let i = 0; i < per; i++) this.slots.push({ team, id: null });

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
    return { phase: this.phase, mode: this.mode, host: this.host, slots };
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
  }

  private step() {
    if (this.phase !== 'battle') return;
    this.tick++;
    for (const f of this.fighters.values()) {
      const i = f.bot ? this.botInput(f) : this.humanInput(f);
      f.yaw = i.yaw;
      f.pitch = i.pitch;
      stepFighter(f.s, f.fly, f.charId, { forward: i.f, right: i.r, jump: i.j, yaw: i.yaw }, TICK_DT, ARENA.boxes, {
        ceiling: ARENA.flyCeiling,
        speedFactor: f.bot ? BOT.speedFactor : 1,
      });
      if (f.s.pos.y < -10) this.spawn(f);
    }
    if (this.tick % Math.round(TICK_RATE / SNAP_RATE) === 0) this.broadcast(MSG_SNAP, { t: this.tick, fighters: [...this.fighters.values()].map(pack) });
  }

  /** Один ввід гравця на такт — рівно стільки, скільки рахує клієнт у себе. */
  private humanInput(f: Fighter): NetInput {
    const inp = f.queue.shift();
    if (inp) {
      f.last = inp;
      f.ack = inp.seq;
      f.starve = 0;
    } else if (++f.starve > STARVE_TICKS) {
      // Довго без вводу — зупиняємо, а не повторюємо останнє натискання вічно.
      f.last = { ...f.last, f: 0, r: 0, j: false };
    }
    return f.last;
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
    return { seq: 0, f: i.forward, r: i.right, j: jump, yaw: i.yaw, pitch: i.pitch };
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
  };
}
