import './style.css';
import { Game } from './game/Game';
import { showIntro } from './intro';

const root = document.getElementById('app')!;
// Заставка поверх меню (ставиться першою, щоб меню не мигнуло); гра тим часом вантажиться під нею.
void showIntro();
const game = new Game(root);
game.start().catch((err) => {
  console.error(err);
  root.textContent = 'Не вдалося запустити гру: ' + String(err);
});

if (import.meta.env.DEV) {
  (window as unknown as { __game: Game }).__game = game;
}
