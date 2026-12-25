/**
 * Refreshes play/, the built copy that GitHub Pages serves when it publishes straight from the branch.
 *   npm run release   ->  runs every check, builds, then replaces play/ with dist/
 * It changes files here only. Nothing goes online until the commit is pushed.
 */
import { cpSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

rmSync('play', { recursive: true, force: true });
cpSync('dist', 'play', { recursive: true });
const files = readdirSync('play', { recursive: true }).map((f) => statSync(join('play', String(f)))).filter((s) => s.isFile());
console.log(`play/  ${files.length} files, ${(files.reduce((n, s) => n + s.size, 0) / 1e6).toFixed(1)} MB`);
