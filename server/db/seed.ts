import 'node:process';
import { pool, withTransaction } from './pool';
import { hashPassword } from '../lib/password';

const PASSWORD: string = (() => { const value = process.env.ADMIN_PASSWORD; if (!value || value.length < 16) throw new Error('ADMIN_PASSWORD must be at least 16 characters.'); return value; })();
if (!PASSWORD || PASSWORD.length < 16) {
  throw new Error('ADMIN_PASSWORD is required and must have at least 16 characters.');
}

async function ensureUser(
  client: import('pg').PoolClient,
  email: string,
  displayName: string,
  role: string
): Promise<string> {
  const hash = await hashPassword(PASSWORD);
  const result = await client.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, role = EXCLUDED.role
     RETURNING id`,
    [email.toLowerCase(), hash, displayName, role]
  );
  return result.rows[0].id;
}

function daysAgo(n: number): string {
  const d = new Date(Date.now() - n * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function seed(): Promise<void> {
  const identity = await pool.query<{ db: string; db_role: string }>(
    'SELECT current_database() AS db, current_user AS db_role'
  );
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.VITEST === 'true' ||
    process.env.USE_TEST_DB === '1' ||
    identity.rows[0]?.db !== 'lost_found_p09' ||
    identity.rows[0]?.db_role !== 'lost_found_p09_app'
  ) {
    throw new Error('Seed refused: Project 09 development database/role identity mismatch.');
  }
  await withTransaction(async (client) => {
    // Wipe demo rows (idempotent re-seed); sessions die with their users' rows.
    await client.query('TRUNCATE events, claims, found_items, lost_reports, sessions, users CASCADE');

    const admin = await ensureUser(client, 'admin@lost.local', 'Avery Admin', 'admin');
    const staff = await ensureUser(client, 'staff@lost.local', 'Sam Staff', 'staff');
    const staff2 = await ensureUser(client, 'staff2@lost.local', 'Robin Staff', 'staff');
    const member = await ensureUser(client, 'member@lost.local', 'Morgan Member', 'member');
    const member2 = await ensureUser(client, 'member2@lost.local', 'Morgan Member', 'member');
    void staff2;

    /* ---- lost reports: 2 open (member), 1 open (member2), 1 closed ---- */
    const r1 = await client.query<{ id: string }>(
      `INSERT INTO lost_reports (reporter_id, title, description, category, location_last_seen, lost_on, status)
       VALUES ($1, 'Black commuter backpack', 'Black backpack with a bike light clipped to the strap, left on the 7:40 service.',
              'bag', 'Platform 2, morning service', $2, 'open') RETURNING id`,
      [member, daysAgo(2)]
    );
    const r2 = await client.query<{ id: string }>(
      `INSERT INTO lost_reports (reporter_id, title, description, category, location_last_seen, lost_on, status)
       VALUES ($1, 'Single house key on a red tag', 'One silver house key with a red plastic tag, lost somewhere near the central kiosk.',
              'keys', 'Central station kiosk', $2, 'open') RETURNING id`,
      [member, daysAgo(5)]
    );
    const r3 = await client.query<{ id: string }>(
      `INSERT INTO lost_reports (reporter_id, title, description, category, location_last_seen, lost_on, status)
       VALUES ($1, 'Reading glasses in a hard case', 'Tortoiseshell reading glasses in a burgundy hard case.',
              'other', 'Gate B bench area', $2, 'open') RETURNING id`,
      [member2, daysAgo(1)]
    );
    const r4 = await client.query<{ id: string }>(
      `INSERT INTO lost_reports (reporter_id, title, description, category, location_last_seen, lost_on, status)
       VALUES ($1, 'Blue umbrella', 'Small folding umbrella, already collected back from the depot.',
              'other', 'Depot lost-and-found desk', $2, 'closed') RETURNING id`,
      [member, daysAgo(12)]
    );

    /* ---- found items: available ×3, claimed ×1, returned ×1 ---- */
    const i1 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Black backpack (bike light)', 'Black commuter backpack handed in by the driver, contains notebooks only.',
              'bag', 'Depot counter 1', $2, 'available') RETURNING id`,
      [staff, daysAgo(3)]
    );
    const i2 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Silver key with red tag', 'Single key with a red tag, found swept under the kiosk.',
              'keys', 'Central station kiosk', $2, 'available') RETURNING id`,
      [staff2, daysAgo(4)]
    );
    const i3 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Folded newspaper', 'Left behind on a seat, no identifying marks.',
              'other', 'Route 12 seating', $2, 'available') RETURNING id`,
      [member2, daysAgo(1)]
    );
    // An item past its claim window: found 40 days ago (> 30-day window).
    const i4 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Unclaimed leather wallet', 'Held at the desk beyond the claim window, awaiting disposal decision.',
              'wallet', 'Depot counter 2', $2, 'available') RETURNING id`,
      [staff, daysAgo(40)]
    );
    const i5 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Wireless earbuds case', 'White earbuds case, already handed to its owner with ID.',
              'phone', 'Depot counter 1', $2, 'claimed') RETURNING id`,
      [staff, daysAgo(6)]
    );
    const i6 = await client.query<{ id: string }>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on, status)
       VALUES ($1, 'Umbrella (burgundy)', 'Full-size burgundy umbrella, returned to its owner.',
              'other', 'Shelter near Bay 3', $2, 'returned') RETURNING id`,
      [staff, daysAgo(9)]
    );

    /* ---- claims: approved (on i5), rejected, withdrawn ---- */
    const c1 = await client.query<{ id: string }>(
      `INSERT INTO claims (item_id, claimant_id, message, status, decision_note, decided_by, decided_at)
       VALUES ($1, $2, 'White case with my initials scratched inside the lid — happy to describe the scratch pattern.',
               'approved', 'Photo of the inside scratch matched at the counter.', $3, now()) RETURNING id`,
      [i5.rows[0].id, member, staff]
    );
    const c2 = await client.query<{ id: string }>(
      `INSERT INTO claims (item_id, claimant_id, message, status, decision_note, decided_by, decided_at)
       VALUES ($1, $2, 'That wallet is mine, it has a photo of my dog inside the card slot.',
               'rejected', 'ID in the wallet did not match the claimant.', $3, now()) RETURNING id`,
      [i4.rows[0].id, member2, staff]
    );
    const c3 = await client.query<{ id: string }>(
      `INSERT INTO claims (item_id, claimant_id, message, status)
       VALUES ($1, $2, 'The key ring matches the one I described — I withdrew after finding the spare at home.',
               'withdrawn') RETURNING id`,
      [i2.rows[0].id, member2]
    );

    /* ---- events mirroring the above history ---- */
    const event = (
      cols: { reportId?: string; itemId?: string; claimId?: string; actorId: string },
      type: string,
      from?: string,
      to?: string
    ) =>
      client.query(
        `INSERT INTO events (report_id, item_id, claim_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [cols.reportId ?? null, cols.itemId ?? null, cols.claimId ?? null, cols.actorId, type, from ?? null, to ?? null]
      );

    for (const [reportId, actor] of [
      [r1.rows[0].id, member],
      [r2.rows[0].id, member],
      [r3.rows[0].id, member2],
      [r4.rows[0].id, member]
    ] as const) {
      await event({ reportId, actorId: actor }, 'created', undefined, 'open');
    }
    await event({ reportId: r4.rows[0].id, actorId: member }, 'status_changed', 'open', 'closed');

    for (const [itemId, actor, status] of [
      [i1.rows[0].id, staff, 'available'],
      [i2.rows[0].id, staff2, 'available'],
      [i3.rows[0].id, member2, 'available'],
      [i4.rows[0].id, staff, 'available'],
      [i6.rows[0].id, staff, 'available']
    ] as const) {
      await event({ itemId, actorId: actor }, 'created', undefined, status);
    }
    await event({ itemId: i5.rows[0].id, actorId: staff }, 'created', undefined, 'available');
    await event(
      { itemId: i5.rows[0].id, claimId: c1.rows[0].id, actorId: member },
      'claim_submitted',
      undefined,
      'pending'
    );
    await event(
      { itemId: i5.rows[0].id, claimId: c1.rows[0].id, actorId: staff },
      'claim_approved',
      'pending',
      'approved'
    );
    await event({ itemId: i5.rows[0].id, actorId: staff }, 'status_changed', 'available', 'claimed');
    await event(
      { itemId: i4.rows[0].id, claimId: c2.rows[0].id, actorId: member2 },
      'claim_submitted',
      undefined,
      'pending'
    );
    await event(
      { itemId: i4.rows[0].id, claimId: c2.rows[0].id, actorId: staff },
      'claim_rejected',
      'pending',
      'rejected'
    );
    await event(
      { itemId: i2.rows[0].id, claimId: c3.rows[0].id, actorId: member2 },
      'claim_submitted',
      undefined,
      'pending'
    );
    await event(
      { itemId: i2.rows[0].id, claimId: c3.rows[0].id, actorId: member2 },
      'claim_withdrawn',
      'pending',
      'withdrawn'
    );
    await event({ itemId: i6.rows[0].id, actorId: staff }, 'status_changed', 'claimed', 'returned');
  });

  console.log('Seeded demo accounts (password not displayed).');
  console.log('  admin@lost.local     role=admin');
  console.log('  staff@lost.local     role=staff');
  console.log('  staff2@lost.local    role=staff');
  console.log('  member@lost.local    role=member');
  console.log('  member2@lost.local   role=member');
  console.log('Seeded 4 lost reports, 6 found items (4 available incl. 1 past window, 1 claimed, 1 returned), 3 claims.');
}

seed()
  .then(() => pool.end())
  .catch((error) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return pool.end();
  });
