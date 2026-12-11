import './style.css';
import { Game } from './game/Game';
import { showIntro } from './intro';

const root = document.getElementById('app')!;
const game = new Game(root);
// Заставка поверх меню; гра тим часом вантажиться під нею.
void showIntro();
game.start().catch((err) => {
  console.error(err);
  root.textContent = 'Не вдалося запустити гру: ' + String(err);
});

if (import.meta.env.DEV) {
  (window as unknown as { __game: Game }).__game = game;
}
