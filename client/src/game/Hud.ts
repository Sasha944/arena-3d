import { PLAYER, RESPAWN_DELAY, type CharId, type Team } from '@arena/shared';

export class Hud {
  readonly el: HTMLDivElement;
  private q = <T extends HTMLElement>(s: string) => this.el.querySelector(s) as T;
  private hpNum: HTMLElement;
  private hpFill: HTMLElement;
  private hpGhost: HTMLElement;
  private scoreRed: HTMLElement;
  private scoreBlue: HTMLElement;
  private stats: HTMLElement;
  private feed: HTMLElement;
  private hitmarker: HTMLElement;
  private chLines: HTMLElement[];
  private wName: HTMLElement;
  private wFill: HTMLElement;
  private fuelBox: HTMLElement;
  private fFill: HTMLElement;
  private lastFuel = -1;
  private lastReady = -1;
  private lastGap = -1;
  private vignette: HTMLElement;
  private dead: HTMLElement;
  private deadTimer: HTMLElement;
  private overlay: HTMLElement;
  private banner: HTMLElement;
  private bannerT = 0;
  private result: HTMLElement;
  private matchNote: HTMLElement;
  private hitTimer = 0;
  private lastHp = -1;
  private spread = 0;
  private charge: HTMLElement | null = null;
  private chargeFill: HTMLElement | null = null;

  /** Шкала сили удару над головою (k 0…1, екранні координати); null — сховати. */
  setCharge(k: number | null, x = 0, y = 0) {
    this.charge ??= this.q('.charge');
    this.chargeFill ??= this.q('.charge-fill');
    if (k === null) {
      this.charge.classList.remove('on', 'full');
      return;
    }
    this.charge.classList.add('on');
    this.charge.classList.toggle('full', k >= 0.999);
    this.charge.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    this.chargeFill.style.width = `${(k * 100).toFixed(1)}%`;
    this.chargeFill.style.background = `hsl(${(110 - k * 110).toFixed(0)}, 90%, 52%)`;
  }

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="vignette"></div>
      <div class="crosshair"><i class="dot"></i><i class="l"></i><i class="r"></i><i class="t"></i><i class="b"></i></div>
      <div class="hitmarker"></div>
      <div class="charge"><div class="charge-fill"></div></div>
      <div class="fighters"><div class="fside red"></div><div class="fcenter"><div class="fscore"><b class="red">0</b><i>:</i><b class="blue">0</b></div><small>ПОТУЖНА РАДА</small></div><div class="fside blue"></div></div>
      <div class="stats shadow"></div>
      <div class="killfeed"></div>
      <div class="hp shadow"><div class="num">100</div><div class="bar"><div class="fill"></div><div class="ghost"></div></div></div>
      <div class="weapon shadow"><div class="super"><span>ДЗИҐА</span><div class="wbar"><div class="sfill"></div></div></div><div class="fuel"><span>ПОЛІТ · тримай Space</span><div class="wbar"><div class="ffill"></div></div></div><div class="wname"></div><div class="wbar"><div class="wfill"></div></div></div>
      <div class="dead shadow">ВИБУТО<small></small></div>
      <div class="round-banner"><small></small><b></b></div>
      <div class="overlay result" style="display:none"><div class="card">
        <div class="pause-left">
          <small class="pause-kicker">Матч завершено</small>
          <h1></h1>
          <div class="result-score"></div>
          <div class="pause-btns">
            <button class="btn btn-primary again">Ще раз <i>→</i></button>
            <button class="btn btn-ghost res-menu">Вийти в меню</button>
          </div>
        </div>
        <div class="result-table"></div>
      </div></div>
      <div class="overlay"><div class="card">
        <div class="pause-left">
          <small class="pause-kicker">Гру зупинено</small>
          <h1>Пауза</h1>
          <div class="pause-btns">
            <button class="btn btn-primary play">Продовжити <i>→</i></button>
            <button class="btn btn-ghost to-menu">Вийти в меню</button>
          </div>
        </div>
        <dl class="pause-keys">
          <dt>W A S D</dt><dd>Рух</dd>
          <dt>Миша</dt><dd>Огляд і приціл</dd>
          <dt>ЛКМ</dt><dd>Кинути / стріляти</dd>
          <dt>Тримай ЛКМ</dt><dd>Чорний маг — удар ногою</dd>
          <dt>Space</dt><dd>Стрибок · Воздухан — політ</dd>
          <dt>Esc</dt><dd>Пауза</dd>
        </dl>
      </div></div>`;
    parent.appendChild(this.el);
    this.hpNum = this.q('.hp .num');
    this.hpFill = this.q('.hp .fill');
    this.hpGhost = this.q('.hp .ghost');
    this.scoreRed = this.q('.fscore .red');
    this.scoreBlue = this.q('.fscore .blue');
    this.stats = this.q('.stats');
    this.feed = this.q('.killfeed');
    this.hitmarker = this.q('.hitmarker');
    this.chLines = ['.l', '.r', '.t', '.b'].map((c) => this.q('.crosshair ' + c));
    this.vignette = this.q('.vignette');
    this.dead = this.q('.dead');
    this.deadTimer = this.q('.dead small');
    this.overlay = this.q('.overlay:not(.result)');
    this.banner = this.q('.round-banner');
    this.result = this.q('.overlay.result');
    this.matchNote = this.q('.fcenter small');
    this.wName = this.q('.weapon .wname');
    this.wFill = this.q('.weapon .wfill');
    this.fuelBox = this.q('.weapon .fuel');
    this.fFill = this.q('.weapon .ffill');
  }

  onPlayClick(cb: () => void) {
    this.q('.overlay .play').addEventListener('click', cb);
  }

  private superBox: HTMLElement | null = null;
  private sFill: HTMLElement | null = null;
  private lastSuper = '';
  /**
   * Шкала дзиґи: 0…1 — заряд (1 — готова), від’ємне — крутиться (−1…0, скільки лишилось); null — немає суперсили.
   */
  setSuper(v: number | null) {
    this.superBox ??= this.q('.weapon .super');
    this.sFill ??= this.q('.weapon .sfill');
    const key = v === null ? 'n' : v.toFixed(2);
    if (key === this.lastSuper) return;
    this.lastSuper = key;
    this.superBox.style.display = v === null ? 'none' : 'block';
    if (v === null) return;
    const ready = v >= 1;
    const spinning = v < 0;
    this.superBox.classList.toggle('ready', ready);
    this.sFill.style.width = `${Math.round((spinning ? -v : v) * 100)}%`;
    this.sFill.style.background = spinning ? '#ff9a2e' : ready ? '#ffd54a' : '#8a8f99';
    (this.superBox.firstElementChild as HTMLElement).textContent = spinning ? 'КУВИРОК!' : ready ? 'КУВИРОК ГОТОВИЙ · двічі натисни напрям' : 'КУВИРОК · заряджається';
  }

  /** Шкала палива польоту; null — у персонажа немає польоту. */
  setFuel(v: number | null) {
    const show = v !== null;
    if ((this.fuelBox.style.display !== 'none') !== show) this.fuelBox.style.display = show ? '' : 'none';
    if (v === null) return;
    const w = Math.round(v * 100);
    if (w === this.lastFuel) return;
    this.lastFuel = w;
    this.fFill.style.width = w + '%';
    this.fFill.style.background = w > 30 ? '#5fd3ff' : '#ff7a4a';
  }

  setWeapon(name: string, ready: number) {
    if (this.wName.textContent !== name) this.wName.textContent = name;
    const w = Math.round(Math.min(1, ready) * 100);
    if (w !== this.lastReady) {
      this.lastReady = w;
      this.wFill.style.width = w + '%';
      this.wFill.style.background = w >= 100 ? '#ffd54a' : '#8a8f99';
    }
  }
  showOverlay(v: boolean) {
    this.overlay.style.display = v ? 'flex' : 'none';
  }

  setHp(hp: number) {
    if (hp === this.lastHp) return;
    if (hp < this.lastHp) {
      this.vignette.style.transition = 'none';
      this.vignette.style.opacity = String(Math.min(1, 0.4 + (this.lastHp - hp) / 40));
      requestAnimationFrame(() => {
        this.vignette.style.transition = '';
        this.vignette.style.opacity = hp < 30 ? '0.35' : '0';
      });
    } else this.vignette.style.opacity = hp < 30 ? '0.35' : '0';
    this.lastHp = hp;
    const pct = Math.max(0, (hp / PLAYER.maxHp) * 100);
    this.hpNum.textContent = String(Math.max(0, Math.ceil(hp)));
    this.hpFill.style.width = pct + '%';
    this.hpGhost.style.width = pct + '%';
  }

  setScore(red: number, blue: number) {
    this.scoreRed.textContent = String(red);
    this.scoreBlue.textContent = String(blue);
  }

  onMenuClick(cb: () => void) {
    this.q('.overlay .to-menu').addEventListener('click', cb);
    this.q('.overlay .res-menu').addEventListener('click', cb);
  }
  onAgainClick(cb: () => void) {
    this.q('.overlay .again').addEventListener('click', cb);
  }

  /** Підпис під рахунком: «До 5 вбивств» / «Раунд 2 · до 3». null — стандартний. */
  setMatchNote(text: string | null) {
    this.matchNote.textContent = text ?? 'ПОТУЖНА РАДА';
  }

  /** Великий напис посеред екрана на кілька секунд (раунд, хто взяв раунд). */
  showBanner(kicker: string, title: string, team: Team | null = null, seconds = 2.5) {
    this.q('.round-banner small').textContent = kicker;
    const b = this.q('.round-banner b');
    b.textContent = title;
    b.className = team ?? '';
    this.banner.classList.add('on');
    this.bannerT = seconds;
  }

  /** Підсумок матчу. again=false — без кнопки «Ще раз» (онлайн). */
  showResult(
    r: { title: string; win: boolean; red: number; blue: number; rows: { name: string; team: Team; k: number; d: number }[]; again: boolean } | null,
  ) {
    if (!r) {
      this.result.style.display = 'none';
      return;
    }
    this.banner.classList.remove('on');
    const h = this.q('.result h1');
    h.textContent = r.title;
    h.classList.toggle('win', r.win);
    this.q('.result-score').innerHTML = `<span class="red">${r.red}</span><i>:</i><span class="blue">${r.blue}</span>`;
    this.q('.result-table').innerHTML =
      '<div class="h">Боєць</div><div class="h n">Вбив</div><div class="h n">Загинув</div>' +
      r.rows.map((x) => `<div class="${x.team}">${x.name}</div><div class="n">${x.k}</div><div class="n">${x.d}</div>`).join('');
    (this.q('.result .again') as HTMLElement).style.display = r.again ? '' : 'none';
    this.result.style.display = 'flex';
  }

  /** Шкали життя бійців угорі (як у файтингах): твоя команда зліва, суперники справа. */
  private fRows = new Map<string, { el: HTMLElement; fill: HTMLElement; ghost: HTMLElement; note: HTMLElement; hp: number; alive: boolean; note$: string }>();
  setupFighters(list: { key: string; name: string; charId: CharId; team: Team; tag: string }[]) {
    this.fRows.clear();
    for (const team of ['red', 'blue'] as Team[]) {
      const side = this.q(`.fighters .fside.${team}`);
      side.innerHTML = '';
      list
        .filter((f) => f.team === team)
        .forEach((f, i) => {
          const row = document.createElement('div');
          row.className = `frow ${i > 0 ? 'small' : ''}`;
          row.innerHTML = `<div class="fface"><img src="faces/${f.charId}.png" alt=""></div>
            <div class="fbody"><div class="fname"><b>${f.name}</b><small>${f.tag}</small><em></em></div>
            <div class="fhp"><div class="ghost"></div><div class="fill"></div></div></div>`;
          side.appendChild(row);
          this.fRows.set(f.key, { el: row, fill: row.querySelector('.fill')!, ghost: row.querySelector('.ghost')!, note: row.querySelector('em')!, hp: -1, alive: true, note$: '' });
        });
    }
  }
  updateFighter(key: string, hp: number, alive: boolean, respawnIn: number) {
    const r = this.fRows.get(key);
    if (!r) return;
    const v = Math.max(0, Math.ceil(hp));
    if (v !== r.hp) {
      const pct = `${(v / PLAYER.maxHp) * 100}%`;
      r.fill.style.width = pct;
      r.ghost.style.width = pct;
      r.el.classList.toggle('low', v < 30);
      if (v < r.hp) {
        r.el.classList.remove('hit');
        void r.el.offsetWidth;
        r.el.classList.add('hit');
      }
      r.hp = v;
    }
    if (alive !== r.alive) {
      r.alive = alive;
      r.el.classList.toggle('dead', !alive);
    }
    const note = alive || !Number.isFinite(respawnIn) ? '' : `${Math.ceil(Math.max(0, respawnIn))}`;
    if (note !== r.note$) {
      r.note$ = note;
      r.note.textContent = note ? `↻ ${note}` : '';
    }
  }

  setStats(kills: number, deaths: number, fps: number) {
    this.stats.innerHTML = `K/D: <b>${kills}</b> / <b>${deaths}</b><br>FPS: ${fps}<br>Пінг: — мс (офлайн)`;
  }

  showHit(kill: boolean) {
    this.hitmarker.classList.toggle('kill', kill);
    this.hitmarker.style.transition = 'none';
    this.hitmarker.style.opacity = '1';
    this.hitmarker.style.transform = kill ? 'scale(1.35)' : 'scale(1)';
    this.hitTimer = kill ? 0.3 : 0.12;
  }

  /** Розкид прицілу «дихає» при пострілах і русі. */
  bumpSpread(v: number) {
    this.spread = Math.min(1, this.spread + v);
  }

  killfeed(killer: string, kTeam: Team, victim: string, vTeam: Team) {
    const d = document.createElement('div');
    d.innerHTML = `<span class="${kTeam}">${killer}</span> ✖ <span class="${vTeam}">${victim}</span>`;
    this.feed.prepend(d);
    setTimeout(() => d.remove(), 4000);
    while (this.feed.children.length > 5) this.feed.lastChild!.remove();
  }

  setDead(respawnIn: number | null) {
    if (respawnIn === null) {
      this.dead.style.display = 'none';
      return;
    }
    this.dead.style.display = 'flex';
    this.deadTimer.textContent = Number.isFinite(respawnIn) ? `Респавн через ${Math.ceil(Math.min(respawnIn, RESPAWN_DELAY))}…` : 'Чекай наступного раунду';
  }

  update(dt: number, moveSpeed: number) {
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) this.banner.classList.remove('on');
    }
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) {
        this.hitmarker.style.transition = '';
        this.hitmarker.style.opacity = '0';
      }
    }
    this.spread = Math.max(0, this.spread - dt * 4);
    const gap = 5 + this.spread * 10 + Math.min(moveSpeed / PLAYER.maxSpeed, 1) * 4;
    if (Math.abs(gap - this.lastGap) < 0.05) return;
    this.lastGap = gap;
    const [l, r, t, b] = this.chLines;
    l!.style.left = -gap - 9 + 'px';
    r!.style.left = gap + 'px';
    t!.style.top = -gap - 9 + 'px';
    b!.style.top = gap + 'px';
  }
}
