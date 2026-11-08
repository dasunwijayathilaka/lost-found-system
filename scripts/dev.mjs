import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const procs = [
  spawn(process.execPath, [fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url)), 'watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn(process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))], { stdio: 'inherit' })
];
const stop = () => { for (const p of procs) { try { p.kill('SIGTERM'); } catch {} } process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code !== 0 && code !== null) { stop(); process.exitCode = code; } });
