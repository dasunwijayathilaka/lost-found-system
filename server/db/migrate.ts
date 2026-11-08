import fs from 'node:fs';
import path from 'node:path';
import { pool } from './pool';
import { config } from '../config';

const LOCK_KEY = 2026101201;

export async function runMigrations(db = pool): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    const identity = await client.query<{ db: string; db_role: string }>(
      'SELECT current_database() AS db, current_user AS db_role'
    );
    const expectedDb = config.isTest ? 'lost_found_p09_test' : 'lost_found_p09';
    const expectedRole = config.isTest ? 'lost_found_p09_test' : 'lost_found_p09_app';
    if (
      identity.rows[0]?.db !== expectedDb ||
      identity.rows[0]?.db_role !== expectedRole ||
      config.nodeEnv === 'production' ||
      (config.isTest && config.nodeEnv !== 'test')
    ) {
      throw new Error('Migration refused: Project 09 database/role/environment mismatch.');
    }
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`
    );
    const dir = path.resolve(__dirname, '../../migrations');
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
      if ((done.rowCount ?? 0) > 0) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}

if (require.main === module) {
  runMigrations()
    .then((files) => {
      console.log(files.length ? `Applied migrations: ${files.join(', ')}` : 'Database schema is up to date');
      return pool.end();
    })
    .catch((error) => {
      console.error('Migration failed:', error instanceof Error ? error.message : error);
      process.exitCode = 1;
      return pool.end();
    });
}
