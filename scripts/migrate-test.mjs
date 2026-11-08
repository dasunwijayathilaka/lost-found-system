import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cli = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
const result = spawnSync(process.execPath, [cli, 'server/db/migrate.ts'], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test', USE_TEST_DB: '1' }
});
process.exit(result.status ?? 1);