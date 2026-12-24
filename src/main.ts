import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-600.css';
import '@fontsource/saira-condensed/latin-700.css';
import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import './ui/style.css';
import { Game } from './app/game';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const game = new Game(canvas, ui);

// ?dev exposes the session for automated playtests and console tinkering.
if (new URLSearchParams(location.search).has('dev')) {
  (window as unknown as { game: Game }).game = game;
}
game.start();
