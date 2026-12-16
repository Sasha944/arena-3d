import * as THREE from 'three';
import { CHARACTERS, DEFAULT_GOAL, GOAL_OPTIONS, WEAPONS, cleanGoal, getChar, matchKind, type CharId, type LobbyState, type MatchKind, type Team } from '@arena/shared';
import type { AnimInput, CharacterView } from '../characters/CharacterView';

export type MatchMode = '1v1' | '2v2';

/** Хто з ким б'ється: гравець + союзники-боти (червоні) проти ботів (сині). */
export interface MatchConfig {
  mode: MatchMode;
  me: CharId;
  allies: CharId[];
  enemies: CharId[];
  /** До скількох вбивств (1×1) / раундів (2×2); нема — без ліміту (навчання). */
  goal?: number;
}

/** Підпис вибору: 1×1 — вбивства, 2×2 — раунди. */
function goalLabel(kind: MatchKind) {
  return kind === 'rounds' ? 'Раундів до перемоги' : 'Вбивств до перемоги';
}

/** Кнопки 3 / 5 / 7 / 9 (або просто текст, якщо обирати не тобі). */
function goalPicker(kind: MatchKind, goal: number, canPick: boolean) {
  return `<div class="goal-pick"><span>${goalLabel(kind)}</span>${
    canPick
      ? GOAL_OPTIONS.map((n) => `<button class="${n === goal ? 'on' : ''}" data-goal="${n}">${n}</button>`).join('')
      : `<b>${goal}</b>`
  }</div>`;
}

/** Останній вибір запам'ятовуємо окремо для вбивств і раундів. */
export function savedGoal(kind: MatchKind) {
  return cleanGoal(Number(localStorage.getItem(`arena.goal.${kind}`)) || DEFAULT_GOAL[kind], kind);
}
function saveGoal(kind: MatchKind, n: number) {
  localStorage.setItem(`arena.goal.${kind}`, String(n));
}

interface Slot {
  team: Team;
  label: string;
  /** Гравець (інакше — бот). */
  human: boolean;
  id: CharId;
}

/** Що лобі вміє робити (дає гра). */
export interface LobbyApi {
  code: string;
  link: string;
  team: (t: Team) => void;
  goal: (n: number) => void;
  start: () => void;
  leave: () => void;
}

/** Герої, яких уже можна обрати (решта — «Скоро», поки немає нормальних 3D-моделей). */
const PLAYABLE: CharId[] = ['sanych', 'lysyi', 'dykyi'];

const IDLE: AnimInput = { speed: 0, localForward: 0, localRight: 0, grounded: true, vy: 0, alive: true, pitch: 0, ready: 1 };

/**
 * Головне меню (поверх гри, повністю закриває арену):
 * вкладки «Товариський бій» / «Онлайн» / «Навчання» → режим 1×1 чи 2×2 → вибір бійців (як у файтингах).
 */
export class Menu {
  readonly el: HTMLDivElement;
  private stage: MenuStage | null = null;
  private slots: Slot[] = [];
  private active = 0;
  private mode: MatchMode = '1v1';

  constructor(
    parent: HTMLElement,
    private makeView: (id: CharId, team: Team) => CharacterView,
    private onStart: (cfg: MatchConfig) => void,
    private onTutorial: (id: CharId) => void,
    private onOnline: (id: CharId, mode: MatchMode | null) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'menu';
    parent.appendChild(this.el);
    this.showMain();
  }

  get visible() {
    return this.el.style.display !== 'none';
  }
  show() {
    this.el.style.display = '';
    this.showMain();
  }
  hide() {
    this.lobbyApi = null;
    this.el.style.display = 'none';
    this.stage?.dispose();
    this.stage = null;
  }

  // ---------- Головна: бічна панель з вкладками + банер праворуч ----------
  private showMain() {
    this.renderHub('main');
  }

  private showModes() {
    this.renderHub('modes');
  }

  private renderHub(page: 'main' | 'modes' | 'online' | 'online-modes') {
    this.stage?.dispose();
    this.stage = null;
    type Item = { key: string; title: string; sub: string; banner: string; text: string; soon?: boolean };
    const items: Item[] =
      page === 'main'
        ? [
            { key: 'friendly', title: 'Товариський бій', sub: 'Проти ботів', banner: 'Товариський бій', text: 'Ти і боти — 1 × 1 або 2 × 2. Розминка перед справжньою Радою.' },
            { key: 'online', title: 'Онлайн', sub: 'Кімната з друзями', banner: 'Онлайн', text: 'Створи кімнату й кинь другу її ID — або зайди в чужу. До 4 гравців.' },
            { key: 'learn', title: 'Навчання', sub: 'Що вміють герої', banner: 'Навчання', text: 'Покроково: рух, стрільба й фішки кожного героя.' },
          ]
        : page === 'online'
          ? [
              { key: 'create', title: 'Створити', sub: 'Нова', banner: 'Нова кімната', text: 'Обереш режим і героя — отримаєш ID кімнати, який можна одразу скопіювати й кинути другу.' },
              { key: 'join', title: 'Приєднатися', sub: 'За ID', banner: 'Зайти за ID', text: 'Встав ID кімнати, який тобі кинув друг (або все посилання).' },
            ]
          : page === 'online-modes'
          ? [
              { key: '1v1', title: '1 × 1', sub: 'Дуель', banner: 'Онлайн 1 × 1', text: 'Ти проти друга. Якщо ніхто не зайде — проти бота.' },
              { key: '2v2', title: '2 × 2', sub: 'До 4 гравців', banner: 'Онлайн 2 × 2', text: 'Разом з другом проти ботів або одне проти одного. Порожні місця займуть боти.' },
            ]
          : [
              { key: '1v1', title: '1 × 1', sub: 'Ти проти бота', banner: 'Дуель 1 × 1', text: 'Один на один із ботом. Хто потужніший — той і правий.' },
              { key: '2v2', title: '2 × 2', sub: 'З союзником', banner: 'Командний бій 2 × 2', text: 'Ти і бот-союзник проти двох ботів.' },
            ];
    this.el.innerHTML = `
      <div class="menu-bg"></div>
      <div class="hub">
        <nav class="hub-side">
          <div class="hub-logo">Потужна Рада <span>3D</span></div>
          <div class="hub-nav">
            ${page !== 'main' ? `<div class="hub-crumb"><button class="link-back hub-back">← Назад</button>/ ${page === 'online' ? 'Онлайн' : page === 'online-modes' ? 'Онлайн / Нова кімната' : 'Товариський бій'}</div>` : ''}
            ${items
              .map(
                (it, k) => `<button class="hub-item ${k === 0 ? 'on' : ''}" data-key="${it.key}"><b>${it.title}</b>${it.soon ? '<em class="tag-soon">Скоро</em>' : ''}</button>`,
              )
              .join('')}
          </div>
        </nav>
        <section class="hub-art">
          <div class="hub-pic"><img src="menu-heroes.png" alt=""></div>
          <div class="hub-info">
            <div><h3 class="hub-banner-name"></h3><p class="hub-text"></p></div>
            <input class="hub-code" placeholder="ID кімнати" spellcheck="false" autocomplete="off" hidden>
            <button class="btn btn-primary hub-go"></button>
          </div>
        </section>
      </div>`;
    let cur = items[0]!;
    const name = this.el.querySelector('.hub-banner-name')!;
    const text = this.el.querySelector('.hub-text')!;
    const go = this.el.querySelector('.hub-go') as HTMLButtonElement;
    const focus = (it: Item) => {
      cur = it;
      for (const b of this.el.querySelectorAll('.hub-item')) b.classList.toggle('on', (b as HTMLElement).dataset.key === it.key);
      name.textContent = it.banner;
      text.textContent = it.text;
      go.innerHTML = it.soon ? 'Скоро' : it.key === 'join' ? 'Приєднатися <i>→</i>' : 'Вперед <i>→</i>';
      go.disabled = !!it.soon;
      code.hidden = it.key !== 'join';
    };
    const code = this.el.querySelector('.hub-code') as HTMLInputElement;
    const join = () => {
      // Приймаємо і сам ID, і все посилання з ?room=.
      const raw = code.value.trim();
      const id = (raw.match(/[?&]room=([^&#\s]+)/)?.[1] ?? raw).trim();
      if (!id) {
        code.focus();
        code.classList.remove('shake');
        void code.offsetWidth;
        code.classList.add('shake');
        return;
      }
      this.joinCode = id;
      this.showOnline();
    };
    code.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') join();
    });
    const choose = (it: Item, btn?: HTMLElement) => {
      if (it.soon) {
        if (!btn) return;
        btn.classList.remove('shake');
        void btn.offsetWidth;
        btn.classList.add('shake');
        return;
      }
      if (it.key === 'friendly') this.showModes();
      else if (it.key === 'learn') this.showSelect('1v1', true);
      else if (it.key === 'online') this.renderHub('online');
      else if (it.key === 'create') this.renderHub('online-modes');
      else if (it.key === 'join') {
        if (code.value.trim()) join();
        else code.focus();
      } else if (page === 'online-modes') this.showOnline(it.key as MatchMode);
      else this.showSelect(it.key as MatchMode);
    };
    for (const b of this.el.querySelectorAll<HTMLElement>('.hub-item')) {
      const it = items.find((x) => x.key === b.dataset.key)!;
      b.addEventListener('mouseenter', () => focus(it));
      b.addEventListener('click', () => {
        focus(it);
        choose(it, b);
      });
    }
    go.addEventListener('click', () => choose(cur));
    this.el.querySelector('.hub-back')?.addEventListener('click', () => (page === 'online-modes' ? this.renderHub('online') : this.showMain()));
    focus(cur);
  }

  // ---------- Онлайн-лобі ----------
  private lobbyApi: LobbyApi | null = null;

  /** Лобі кімнати: як вибір бійців — герої на подіумах, у порожніх місцях «Очікування…». */
  showLobby(api: LobbyApi) {
    this.lobbyApi = api;
    this.el.style.display = '';
    this.stage?.dispose();
    this.el.innerHTML = `
      <div class="menu-bg"></div>
      <canvas class="sel-stage"></canvas>
      <div class="sel lobby-screen">
        <button class="link-back menu-back">← Вийти з кімнати</button>
        <div class="sel-head">
          <div class="sel-role"><i>Онлайн</i></div>
          <div class="sel-name small">ID кімнати: <span class="lobby-code">${api.code}</span></div>
          <div class="sel-weapon lobby-status">Підключаємось…</div>
        </div>
        <div class="sel-bottom lobby-bottom">
          <div class="sel-actions lobby-actions"></div>
        </div>
      </div>
      <div class="sel-swaps"></div>`;
    this.stage = new MenuStage(this.el.querySelector('.sel-stage') as HTMLCanvasElement, this.makeView);
    this.el.querySelector('.menu-back')!.addEventListener('click', () => api.leave());
  }

  /** Новий склад кімнати від сервера. */
  updateLobby(l: LobbyState, me: string) {
    const api = this.lobbyApi;
    if (!api || !this.stage) return;
    const mine = l.slots.findIndex((x) => x.id === me);
    this.stage.setSlots(
      l.slots.map((x) => ({ team: x.team, id: x.charId ?? 'sanych', show: !!x.charId })),
      mine,
    );
    const host = l.slots.find((x) => x.id === l.host);
    const isHost = l.host === me;
    const empty = l.slots.filter((x) => !x.id).length;
    const mode = l.mode === '2v2' ? '2 × 2' : '1 × 1';
    this.el.querySelector('.sel-role')!.innerHTML = `<i>Онлайн · ${mode}</i>`;
    const status = this.el.querySelector('.lobby-status')!;
    status.textContent = empty
      ? `Очікування гравців… Вільних місць: ${empty}${isHost ? ' — або починай, їх займуть боти' : ''}`
      : 'Усі на місцях';

    // Підписи під кожним місцем.
    const swaps = this.el.querySelector('.sel-swaps')!;
    this.stage.anchors.clear();
    swaps.innerHTML = '';
    l.slots.forEach((x, i) => {
      const el = document.createElement('div');
      el.className = `lobby-tag ${x.team}${x.id ? '' : ' wait'}`;
      const tags = [x.id === me ? 'Ти' : '', x.id === l.host ? 'Господар' : '', x.bot ? 'Бот' : ''].filter(Boolean).join(' · ');
      el.innerHTML = x.id ? `<b>${x.name}</b><small>${tags || (x.team === 'red' ? 'Червоні' : 'Сині')}</small>` : '<b>Очікування…</b><small>вільне місце</small>';
      swaps.appendChild(el);
      this.stage!.anchors.set(i, el);
    });

    // Кнопки: посилання; вибір сторони (2×2, не господар); «Почати» (господар).
    const actions = this.el.querySelector('.lobby-actions')!;
    const meSlot = l.slots[mine];
    const freeIn = (t: Team) => l.slots.some((x) => x.team === t && !x.id);
    let side = '';
    if (l.mode === '2v2' && !isHost && meSlot && host) {
      const other: Team = meSlot.team === 'red' ? 'blue' : 'red';
      const label = other === host.team ? `Грати разом з ${host.name}` : `Грати проти ${host.name}`;
      side = `<button class="btn btn-ghost" data-l="side" data-team="${other}"${freeIn(other) ? '' : ' disabled'}>${label}</button>`;
    }
    const kind = matchKind(l.mode);
    actions.innerHTML = `
      ${goalPicker(kind, l.goal, isHost)}
      <button class="btn btn-ghost" data-l="copyid">Скопіювати ID</button>
      <button class="btn btn-ghost" data-l="copy">Скопіювати посилання</button>
      ${side}
      ${isHost ? `<button class="btn btn-primary" data-l="start">Почати <i>→</i></button>` : `<button class="btn btn-primary" disabled>Чекаємо, поки ${host?.name ?? 'господар'} почне</button>`}`;
    actions.querySelector('[data-l="copy"]')!.addEventListener('click', (e) => {
      const b = e.currentTarget as HTMLElement;
      void navigator.clipboard?.writeText(api.link).then(
        () => (b.textContent = 'Скопійовано ✓'),
        () => (b.textContent = api.link),
      );
    });
    actions.querySelector('[data-l="copyid"]')!.addEventListener('click', (e) => {
      const b = e.currentTarget as HTMLElement;
      void navigator.clipboard?.writeText(api.code).then(
        () => (b.textContent = 'ID скопійовано ✓'),
        () => (b.textContent = api.code),
      );
    });
    actions.querySelector('[data-l="side"]')?.addEventListener('click', (e) => api.team((e.currentTarget as HTMLElement).dataset.team as Team));
    actions.querySelector('[data-l="start"]')?.addEventListener('click', () => api.start());
    for (const b of actions.querySelectorAll<HTMLElement>('[data-goal]'))
      b.addEventListener('click', () => {
        const n = Number(b.dataset.goal);
        saveGoal(kind, n);
        api.goal(n);
      });
  }

  /** Не вдалося підключитися — показуємо причину й кнопку «Назад». */
  lobbyError(text: string) {
    const st = this.el.querySelector('.lobby-status');
    if (st) {
      st.textContent = text;
      st.classList.add('error');
    }
    const actions = this.el.querySelector('.lobby-actions');
    if (actions) actions.innerHTML = '';
  }

  // ---------- Вибір бійців ----------
  /** Хто вже підтверджений; active — слот, який зараз обираємо (-1 — усі обрані). */
  private confirmed: boolean[] = [];

  /** Навчання: обираєш лише себе, далі — «Почати навчання». */
  private learn = false;
  /** Онлайн: як навчання — обираєш лише себе. */
  private online = false;
  /** Код кімнати з посилання (?room=…), якщо прийшли по запрошенню. */
  joinCode: string | null = null;

  /** Онлайн-кімната: вибір героя, далі «В онлайн». */
  showOnline(mode: MatchMode | null = null) {
    this.showSelect('1v1', true);
    this.online = true;
    this.onlineMode = mode;
    this.renderSlots();
  }
  private onlineMode: MatchMode | null = null;

  private showSelect(mode: MatchMode, learn = false) {
    this.mode = mode;
    this.learn = learn;
    this.online = false;
    const ids = PLAYABLE;
    const pick = (i: number) => ids[i % ids.length]!;
    this.slots = learn
      ? [{ team: 'red', label: 'ТИ', human: true, id: pick(0) }]
      : mode === '1v1'
        ? [
            { team: 'red', label: 'ТИ', human: true, id: pick(0) },
            { team: 'blue', label: 'БОТ-СУПЕРНИК', human: false, id: pick(1) },
          ]
        : [
            { team: 'red', label: 'ТИ', human: true, id: pick(0) },
            { team: 'red', label: 'БОТ-СОЮЗНИК', human: false, id: pick(2) },
            { team: 'blue', label: 'БОТ-СУПЕРНИК 1', human: false, id: pick(1) },
            { team: 'blue', label: 'БОТ-СУПЕРНИК 2', human: false, id: pick(3) },
          ];
    this.confirmed = this.slots.map(() => false);
    this.active = 0;
    this.el.innerHTML = `
      <div class="menu-bg"></div>
      <canvas class="sel-stage"></canvas>
      <div class="sel">
        <button class="link-back menu-back">← Назад</button>
        <div class="sel-head">
          <div class="sel-role"></div>
          <div class="sel-name"></div>
          <div class="sel-weapon"></div>
          <div class="sel-dots">${this.slots.map(() => '<b></b>').join('')}</div>
        </div>
        <div class="sel-bottom">
          <div class="sel-grid">${CHARACTERS.map(
            (c) => {
              const soon = !PLAYABLE.includes(c.id);
              return `<button class="sel-tile ${soon ? 'soon' : ''}" data-id="${c.id}" title="${c.name}"${soon ? ' disabled' : ''}><img src="faces/${c.id}.png" alt=""><span class="tags"></span>${soon ? '<em class="tag-soon">Скоро</em>' : ''}</button>`;
            },
          ).join('')}</div>
          <div class="sel-actions"></div>
        </div>
      </div>
      <div class="sel-swaps"></div>`;
    this.el.querySelector('.menu-back')!.addEventListener('click', () =>
      this.online ? (this.joinCode ? ((this.joinCode = null), this.renderHub('online')) : this.renderHub('online-modes')) : this.learn ? this.showMain() : this.showModes(),
    );
    // Клік по обличчю — лише переглянути бійця (у слоті, який обираєш); фіксує кнопка «Підтвердити».
    this.el.querySelector('.sel-grid')!.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('.sel-tile') as HTMLElement | null;
      if (!t || this.active < 0 || t.classList.contains('soon')) return;
      this.slots[this.active]!.id = t.dataset.id as CharId;
      this.renderSlots();
    });
    this.el.querySelector('.sel-actions')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.goal) {
        saveGoal(matchKind(this.mode), Number(b.dataset.goal));
        for (const x of b.parentElement!.querySelectorAll('button')) x.classList.toggle('on', x === b);
        return;
      }
      if (b.dataset.act === 'ok') {
        this.confirmed[this.active] = true;
        this.active = this.nextFree();
      } else if (b.dataset.act === 'change') {
        this.confirmed = this.slots.map(() => false);
        this.active = 0;
      } else if (b.dataset.act === 'go') {
        if (this.online) {
          this.onOnline(this.slots[0]!.id, this.onlineMode);
          return;
        }
        if (this.learn) {
          this.onTutorial(this.slots[0]!.id);
          return;
        }
        this.onStart({
          mode: this.mode,
          me: this.slots[0]!.id,
          allies: this.slots.filter((s, i) => i > 0 && s.team === 'red').map((s) => s.id),
          enemies: this.slots.filter((s) => s.team === 'blue').map((s) => s.id),
          goal: savedGoal(matchKind(this.mode)),
        });
        return;
      }
      this.renderSlots();
    });
    this.stage = new MenuStage(this.el.querySelector('.sel-stage') as HTMLCanvasElement, this.makeView);
    this.renderSlots();
  }

  /** Перший ще не підтверджений слот (-1 — усі готові). */
  private nextFree() {
    return this.confirmed.findIndex((c) => !c);
  }

  private renderSlots() {
    const act = this.active;
    this.stage?.setSlots(
      this.slots.map((s, i) => ({ ...s, show: this.confirmed[i] || i === act })),
      act,
    );
    for (const t of this.el.querySelectorAll<HTMLElement>('.sel-tile')) {
      const id = t.dataset.id as CharId;
      t.classList.toggle('cur', act >= 0 && this.slots[act]!.id === id);
      t.querySelector('.tags')!.innerHTML = this.slots
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) => s.id === id && this.confirmed[i])
        .map(({ s }) => `<i class="${s.team}">${s.human ? 'ТИ' : s.team === 'red' ? 'СОЮЗ' : 'БОТ'}</i>`)
        .join('');
    }
    this.el.querySelector('.sel-grid')!.classList.toggle('locked', act < 0);
    this.el.querySelectorAll('.sel-dots b').forEach((d, i) => {
      d.className = this.confirmed[i] ? 'done' : i === act ? 'on' : '';
    });

    const role = this.el.querySelector('.sel-role')!;
    const name = this.el.querySelector('.sel-name')!;
    const weapon = this.el.querySelector('.sel-weapon')!;
    const actions = this.el.querySelector('.sel-actions')!;
    name.classList.toggle('small', act < 0);
    if (act >= 0) {
      const s = this.slots[act]!;
      const c = getChar(s.id);
      const who = this.online ? 'Онлайн · обери героя' : this.learn ? 'Навчання · обери героя' : s.human ? 'Твій боєць' : s.team === 'red' ? 'Союзник' : this.mode === '2v2' ? `Суперник ${s.label.slice(-1)}` : 'Суперник';
      role.innerHTML = `<span class="${s.team}">${who}</span>`;
      name.textContent = c.name;
      weapon.textContent = c.subtitle ?? WEAPONS[c.weapon].name;
      actions.innerHTML = `<button class="btn btn-primary" data-act="ok">Вперед <i>→</i></button>`;
    } else {
      const names = (team: Team) => this.slots.filter((s) => s.team === team).map((s) => getChar(s.id).name).join(' + ');
      role.innerHTML = this.online ? '<i>Онлайн</i>' : this.learn ? '<i>Навчання</i>' : '<i>Готово</i>';
      name.innerHTML = this.learn ? names('red') : `${names('red')}<span class="vs">vs</span>${names('blue')}`;
      name.classList.toggle('small', !this.learn);
      weapon.textContent = this.online
        ? (this.joinCode ? `Заходиш у кімнату ${this.joinCode}` : `Створиш кімнату ${this.onlineMode === '2v2' ? '2 × 2' : '1 × 1'} — посилання кинеш друзям`)
        : this.learn
          ? 'Покрокові підказки: рух, стрільба, фішки героя'
          : '';
      const kind = matchKind(this.mode);
      actions.innerHTML = `${this.online || this.learn ? '' : goalPicker(kind, savedGoal(kind), true)}<button class="btn btn-primary" data-act="go">${this.online ? (this.joinCode ? 'Зайти в кімнату' : 'Створити кімнату') : this.learn ? 'Почати навчання' : 'В бій'} <i>→</i></button>`;
    }
    // Під кожним бійцем — своя кнопка «Поміняти» (лише коли всі обрані).
    const swaps = this.el.querySelector('.sel-swaps')!;
    this.stage?.anchors.clear();
    swaps.innerHTML = '';
    if (act < 0) {
      this.slots.forEach((_, i) => {
        const b = document.createElement('button');
        b.className = 'btn btn-ghost sel-swap';
        b.innerHTML = `<small>${getChar(this.slots[i]!.id).name}</small>↺ Поміняти`;
        b.addEventListener('click', () => {
          this.confirmed[i] = false;
          this.active = i;
          this.renderSlots();
        });
        swaps.appendChild(b);
        this.stage?.anchors.set(i, b);
      });
    }
  }
}

/**
 * 3D-сцена вибору: обрані бійці стоять зліва (твоя команда) і справа (суперники), дихають і ширяють.
 * Окремий маленький рендерер — сама арена тут не показується.
 */
class MenuStage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  private views: { view: CharacterView; id: CharId; slot: number; spin: number; t: number }[] = [];
  private raf = 0;
  private last = performance.now();
  private active = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private makeView: (id: CharId, team: Team) => CharacterView,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x302040, 2.2));
    const key = new THREE.DirectionalLight(0xffe2b0, 2.4);
    key.position.set(2, 5, 6);
    this.scene.add(key);
    const rimL = new THREE.DirectionalLight(0xff6a5a, 2.5);
    rimL.position.set(-6, 3, -4);
    this.scene.add(rimL);
    const rimR = new THREE.DirectionalLight(0x5a9aff, 2.5);
    rimR.position.set(6, 3, -4);
    this.scene.add(rimR);
    // Подіуми під бійцями.
    this.camera.position.set(0, 2.0, 12.5);
    this.camera.lookAt(0, 1.35, 0);
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  private place(i: number, slots: { team: Team }[]) {
    const team = slots[i]!.team;
    const same = slots.map((s, k) => ({ s, k })).filter(({ s }) => s.team === team);
    const idx = same.findIndex(({ k }) => k === i);
    const side = team === 'red' ? -1 : 1;
    // Перший — ближче до центру й попереду, другий — збоку й трохи позаду.
    const x = side * (2.3 + idx * 2.2);
    const z = -idx * 1.3;
    return { x, z, side };
  }

  private lastSlots: { team: Team; id: CharId; show: boolean }[] = [];
  setSlots(slots: { team: Team; id: CharId; show: boolean }[], active: number) {
    this.active = active;
    this.lastSlots = slots;
    slots.forEach((s, i) => {
      let v = this.views.find((w) => w.slot === i);
      if (v && (v.id !== s.id || !s.show)) {
        this.scene.remove(v.view.root);
        this.views.splice(this.views.indexOf(v), 1);
        v = undefined;
      }
      if (!v && s.show) {
        const view = this.makeView(s.id, s.team);
        // На подіумі Пінгвінатор пончик лише тримає (їсть — у грі).
        view.idleEating = false;
        const p = this.place(i, slots);
        view.root.position.set(p.x, 0, p.z);
        // Боком один до одного (трохи розвернуті до камери).
        view.root.rotation.y = p.side < 0 ? -Math.PI / 2 - 0.45 : Math.PI / 2 + 0.45;
        view.root.userData.baseYaw = view.root.rotation.y;
        this.scene.add(view.root);
        // Підсвітка-подіум у кольорі команди.
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.9, 0.94, 64),
          new THREE.MeshBasicMaterial({ color: s.team === 'red' ? 0xe04848 : 0x4a7ff0, transparent: true, opacity: 0.55, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.02;
        ring.name = 'podium';
        view.root.add(ring);
        v = { view, id: s.id, slot: i, spin: 0, t: 0 };
        this.views.push(v);
      }
    });
  }

  private frame() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.floor(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.floor(h * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    for (const v of this.views) {
      v.view.update(dt, IDLE);
      // Мінімальна анімація: новий боєць плавно «виринає», далі ледь погойдується.
      v.t += dt;
      const pop = Math.min(1, v.t / 0.35);
      const e = 1 - (1 - pop) ** 3;
      // Велетень (Пінгвінатор) на подіумі — у зріст решти, щоб влазив у кадр.
      const fit = Math.min(1, 2.6 / (v.view.visualHeight ?? 1.8));
      v.view.root.scale.setScalar((0.85 + 0.15 * e) * fit);
      v.view.root.position.y = (1 - e) * -0.25;
      v.view.root.rotation.y = v.view.root.userData.baseYaw + Math.sin(v.t * 0.8 + v.slot) * 0.06;
      const ring = v.view.root.getObjectByName('podium') as THREE.Mesh | undefined;
      if (ring) {
        const on = v.slot === this.active;
        (ring.material as THREE.MeshBasicMaterial).opacity = on ? 0.9 : 0.35;
      }
    }
    // Кнопки «Поміняти» тримаємо під ногами відповідних бійців.
    for (const [slot, el] of this.anchors) {
      const v = this.views.find((x) => x.slot === slot);
      // Порожнє місце (лобі) — підпис там, де стояв би боєць.
      if (!v && !this.lastSlots[slot]) {
        el.style.display = 'none';
        continue;
      }
      const at = v ? null : this.place(slot, this.lastSlots);
      const p = v ? v.view.root.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(at!.x, 0, at!.z);
      p.y -= 0.35;
      p.project(this.camera);
      el.style.display = '';
      el.style.left = `${((p.x + 1) / 2) * w}px`;
      el.style.top = `${((1 - p.y) / 2) * h}px`;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** HTML-елементи, що їздять за бійцем у слоті (кнопки «Поміняти»). */
  anchors = new Map<number, HTMLElement>();

  dispose() {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    // Звільняємо WebGL-контекст одразу: браузер тримає їх обмежено, і зайвий може «вибити» контекст гри.
    this.renderer.forceContextLoss();
  }
}
