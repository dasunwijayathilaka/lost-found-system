import { runMigrations } from '../db/migrate';
import { pool } from '../db/pool';
import { config } from '../config';

/**
 * Recreates the test database schema before the suite and applies migrations.
 * Runs against TEST_DATABASE_URL only (enforced by config.ts).
 */
export default async function globalSetup(): Promise<void> {
  const client = await pool.connect();
  try {
    if (!config.isTest || config.nodeEnv !== 'test') {
      throw new Error('Test schema reset refused: NODE_ENV=test is required.');
    }
    const identity = await client.query<{ db: string; db_role: string }>(
      'SELECT current_database() AS db, current_user AS db_role'
    );
    if (
      identity.rows[0]?.db !== 'lost_found_p09_test' ||
      identity.rows[0]?.db_role !== 'lost_found_p09_test'
    ) {
      throw new Error('Test schema reset refused: Project 09 test database/role mismatch.');
    }
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    client.release();
  }
  await runMigrations();
  await pool.end();
}
