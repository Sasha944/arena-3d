import { CHARACTERS, PLAYER, RESPAWN_DELAY, WEAPONS, type CharId, type Team } from '@arena/shared';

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
  private hitTimer = 0;
  private lastHp = -1;
  private spread = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="vignette"></div>
      <div class="crosshair"><i class="dot"></i><i class="l"></i><i class="r"></i><i class="t"></i><i class="b"></i></div>
      <div class="hitmarker"></div>
      <div class="score shadow"><div class="red">ЗА 0</div><div class="mid">ПОТУЖНА РАДА</div><div class="blue">ПРОТИ 0</div></div>
      <div class="stats shadow"></div>
      <div class="killfeed"></div>
      <div class="hp shadow"><div class="num">100</div><div class="bar"><div class="fill"></div><div class="ghost"></div></div></div>
      <div class="weapon shadow"><div class="fuel"><span>ПОЛІТ · тримай Space</span><div class="wbar"><div class="ffill"></div></div></div><div class="wname"></div><div class="wbar"><div class="wfill"></div></div></div>
      <div class="dead shadow">ВИБУТО<small></small></div>
      <div class="overlay"><div class="card">
        <h1>Потужна Рада 3D</h1>
        <p>Бій 1 на 1. Обери себе:</p>
        <div class="chars me"></div>
        <p>І проти кого граєш:</p>
        <div class="chars opp"></div>
        <div class="play">Клікни, щоб грати</div>
        <table>
          <tr><td><kbd>W A S D</kbd></td><td>рух</td></tr>
          <tr><td><kbd>Миша</kbd></td><td>огляд і приціл</td></tr>
          <tr><td><kbd>ЛКМ</kbd></td><td>кинути / стріляти</td></tr>
          <tr><td><kbd>Space</kbd></td><td>стрибок; Санич — тримай, щоб летіти</td></tr>
          <tr><td><kbd>Esc</kbd></td><td>пауза</td></tr>
        </table>
      </div></div>`;
    parent.appendChild(this.el);
    this.hpNum = this.q('.hp .num');
    this.hpFill = this.q('.hp .fill');
    this.hpGhost = this.q('.hp .ghost');
    this.scoreRed = this.q('.score .red');
    this.scoreBlue = this.q('.score .blue');
    this.stats = this.q('.stats');
    this.feed = this.q('.killfeed');
    this.hitmarker = this.q('.hitmarker');
    this.chLines = ['.l', '.r', '.t', '.b'].map((c) => this.q('.crosshair ' + c));
    this.vignette = this.q('.vignette');
    this.dead = this.q('.dead');
    this.deadTimer = this.q('.dead small');
    this.overlay = this.q('.overlay');
    this.wName = this.q('.weapon .wname');
    this.wFill = this.q('.weapon .wfill');
    this.fuelBox = this.q('.weapon .fuel');
    this.fFill = this.q('.weapon .ffill');
  }

  onPlayClick(cb: () => void) {
    this.q('.overlay .play').addEventListener('click', cb);
  }

  /** Картки вибору персонажа (обличчя з «Потужної Битви»). */
  setupCharSelect(selected: CharId, onSelect: (id: CharId) => void, which: 'me' | 'opp' = 'me') {
    const box = this.q(`.overlay .chars.${which}`);
    const render = (sel: CharId) => {
      box.innerHTML = CHARACTERS.map(
        (c) => `<button class="char ${c.id === sel ? 'sel' : ''}" data-id="${c.id}" style="--c:${c.color}">
          <img src="faces/${c.id}.png" alt=""><b>${c.name}</b><span>${WEAPONS[c.weapon].name}</span></button>`,
      ).join('');
    };
    render(selected);
    box.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.char') as HTMLElement | null;
      if (!btn) return;
      e.stopPropagation();
      const id = btn.dataset.id as CharId;
      render(id);
      onSelect(id);
    });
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
    this.scoreRed.textContent = `ЗА ${red}`;
    this.scoreBlue.textContent = `ПРОТИ ${blue}`;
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
    this.deadTimer.textContent = `Респавн через ${Math.ceil(Math.min(respawnIn, RESPAWN_DELAY))}…`;
  }

  update(dt: number, moveSpeed: number) {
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
