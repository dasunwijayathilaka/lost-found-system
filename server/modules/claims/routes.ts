import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { claimWindowClosed, CLAIM_WINDOW_DAYS, isStaffRole } from '../../lib/access';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { validate } from '../../lib/validate';
import { requireAuth } from '../../middleware/auth';
import type { Role } from '../auth/types';

const uuid = z.string().uuid('Invalid id');

const createSchema = z.object({
  message: z
    .string()
    .trim()
    .min(10, 'Describe how you know the item is yours (at least 10 characters)')
    .max(1000, 'Message is too long'),
  lostReportId: uuid.optional()
});

const decideSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  decisionNote: z.string().trim().min(3, 'Say why (at least 3 characters)').max(1000)
});

const withdrawSchema = z.object({ status: z.literal('withdrawn') });

const updateSchema = z.union([decideSchema, withdrawSchema]);

const listQuery = paginationQuery.extend({
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  scope: z.enum(['mine', 'all']).default('mine')
});

interface ClaimRow {
  id: string;
  item_id: string;
  claimant_id: string;
  lost_report_id: string | null;
  message: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

const CLAIM_SELECT = `
  SELECT c.*, u.display_name AS claimant_name,
         i.title AS item_title, i.status AS item_status, i.category AS item_category,
         i.location_found AS item_location, i.finder_id,
         d.display_name AS decided_by_name
    FROM claims c
    JOIN users u ON u.id = c.claimant_id
    JOIN found_items i ON i.id = c.item_id
    LEFT JOIN users d ON d.id = c.decided_by`;

async function claimEvents(claimId: string): Promise<unknown[]> {
  const result = await query(
    `SELECT e.id, e.type, e.from_value, e.to_value, e.created_at, e.actor_id,
            u.display_name AS actor_name
       FROM events e
       LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.claim_id = $1
      ORDER BY e.created_at ASC, e.id ASC`,
    [claimId]
  );
  return result.rows;
}

/**
 * Visibility: claimant and staff. Anyone else gets 404 so claim ids —
 * which unlock personal messages — cannot be probed.
 */
async function resolveClaim(
  id: string,
  user: { id: string; role: Role }
): Promise<ClaimRow> {
  const result = await query<ClaimRow>('SELECT * FROM claims WHERE id = $1', [id]);
  const row = result.rows[0];
  if (!row) throw notFound('Claim not found');
  if (row.claimant_id !== user.id && !isStaffRole(user.role)) {
    throw notFound('Claim not found');
  }
  return row;
}

export const claimsRouter = Router();

/** Staff see the whole claim desk; members always see their own. */
claimsRouter.get(
  '/claims',
  requireAuth,
  validate({ query: listQuery }),
  async (req, res) => {
    const user = req.user!;
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const staff = isStaffRole(user.role);
    if (q.scope === 'all' && !staff) {
      throw forbidden('Staff can browse every claim');
    }

    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!staff || q.scope === 'mine') {
      params.push(user.id);
      clauses.push(`c.claimant_id = $${params.length}`);
    }
    if (q.status) {
      params.push(q.status);
      clauses.push(`c.status = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const totalResult = await query<{ total: string }>(
      `SELECT count(*)::text AS total FROM claims c ${where}`,
      params
    );
    params.push(q.pageSize, offset(q));
    const rows = await query(
      `${CLAIM_SELECT} ${where}
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const total = Number(totalResult.rows[0].total);
    res.json({ data: rows.rows, meta: pageMeta(q.page, q.pageSize, total) });
  }
);

/**
 * Claim a found item. Enforced server-side:
 *  - item must be `available` (409) and inside the 30-day claim window (409)
 *  - the finder cannot claim their own find (409)
 *  - one claim per member per item, ever (unique pair → 409)
 *  - **one pending claim per item** — the partial unique index decides the
 *    race, so two members claiming simultaneously yield exactly 1×201 + 1×409
 *  - an optional lost-report link must belong to the caller (404 otherwise)
 */
claimsRouter.post(
  '/items/:id/claims',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: createSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const body = req.body as z.infer<typeof createSchema>;
    const staff = isStaffRole(user.role);
    if (staff) throw forbidden('Staff handle claims at the desk; they do not file them');

    const itemResult = await query<{
      id: string;
      finder_id: string;
      status: string;
      found_on: string;
    }>('SELECT id, finder_id, status, found_on FROM found_items WHERE id = $1', [id]);
    const item = itemResult.rows[0];
    if (!item) throw notFound('Found item not found');
    if (item.finder_id === user.id) throw conflict('You cannot claim an item you logged yourself');
    if (item.status !== 'available') {
      throw conflict(`This item is already ${item.status} and cannot be claimed`);
    }
    if (claimWindowClosed(item.found_on)) {
      throw conflict(
        `The claim window closed ${CLAIM_WINDOW_DAYS} days after the item was found`
      );
    }

    if (body.lostReportId) {
      const report = await query<{ id: string; status: string }>(
        'SELECT id, status FROM lost_reports WHERE id = $1 AND reporter_id = $2',
        [body.lostReportId, user.id]
      );
      if (!report.rows[0]) throw notFound('Lost report not found');
      if (report.rows[0].status !== 'open') {
        throw conflict('Link an open lost report, not one you already closed');
      }
    }

    try {
      const created = await withTransaction(async (client) => {
        const inserted = await client.query<ClaimRow>(
          `INSERT INTO claims (item_id, claimant_id, lost_report_id, message)
           VALUES ($1, $2, $3, $4) RETURNING *`,
          [id, user.id, body.lostReportId ?? null, body.message]
        );
        const row = inserted.rows[0];
        await client.query(
          `INSERT INTO events (item_id, claim_id, actor_id, type, to_value)
           VALUES ($1, $2, $3, 'claim_submitted', $4)`,
          [id, row.id, user.id, row.status]
        );
        return row;
      });
      res.status(201).json({ data: { ...created, events: await claimEvents(created.id) } });
    } catch (error) {
      const pgError = error as { code?: string; constraint?: string };
      if (pgError.code === '23505') {
        if (pgError.constraint === 'claims_one_pending_per_item') {
          throw conflict('Someone else is already claiming this item right now');
        }
        throw conflict('You have already claimed this item');
      }
      throw error;
    }
  }
);

claimsRouter.get(
  '/claims/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    await resolveClaim(id, user);
    const result = await query<ClaimRow>(`${CLAIM_SELECT} WHERE c.id = $1`, [id]);
    res.json({ data: { ...result.rows[0], events: await claimEvents(id) } });
  }
);

/**
 * Decide (staff) or withdraw (claimant) a claim.
 *  - approve: only while pending, requires a decision note, and atomically
 *    flips the item `available → claimed` (a lost race surfaces as 409)
 *  - reject: only while pending, requires a note; the item stays claimable
 *  - withdraw: claimant only, only while pending — a decided claim is final
 */
claimsRouter.patch(
  '/claims/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: updateSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const body = req.body as { status: string; decisionNote?: string };
    const claim = await resolveClaim(id, user);
    const isClaimant = claim.claimant_id === user.id;
    const staff = isStaffRole(user.role);

    if (body.status === 'withdrawn') {
      if (!isClaimant) throw forbidden('Only the claimant can withdraw a claim');
      if (claim.status !== 'pending') {
        throw conflict(`A ${claim.status} claim can no longer be withdrawn`);
      }
      const updated = await withTransaction(async (client) => {
        const result = await client.query<ClaimRow>(
          `UPDATE claims SET status = 'withdrawn', updated_at = now()
            WHERE id = $1 AND status = 'pending' RETURNING *`,
          [id]
        );
        const row = result.rows[0];
        if (!row) throw conflict('This claim is no longer pending');
        await client.query(
          `INSERT INTO events (item_id, claim_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, $3, 'claim_withdrawn', 'pending', 'withdrawn')`,
          [claim.item_id, id, user.id]
        );
        return row;
      });
      return res.json({ data: { ...updated, events: await claimEvents(id) } });
    }

    // approve / reject are staff decisions
    if (!staff) throw forbidden('Only staff can decide claims');
    if (claim.status !== 'pending') {
      throw conflict(`This claim has already been ${claim.status}`);
    }
    if (body.status === 'approved') {
      const itemResult = await query<{ status: string }>(
        'SELECT status FROM found_items WHERE id = $1',
        [claim.item_id]
      );
      if (itemResult.rows[0]?.status !== 'available') {
        throw conflict(`The item is already ${itemResult.rows[0]?.status ?? 'gone'}`);
      }
    }

    const eventType = body.status === 'approved' ? 'claim_approved' : 'claim_rejected';

    try {
      const updated = await withTransaction(async (client) => {
        // Decide the claim first: the row lock serialises racing staff decisions.
        const result = await client.query<ClaimRow>(
          `UPDATE claims
              SET status = $2, decision_note = $3, decided_by = $4, decided_at = now(), updated_at = now()
            WHERE id = $1 AND status = 'pending'
            RETURNING *`,
          [id, body.status, body.decisionNote, user.id]
        );
        const row = result.rows[0];
        if (!row) throw conflict('This claim is no longer pending');

        if (body.status === 'approved') {
          // Atomically take the item off the board; 0 rows = someone beat us.
          const taken = await client.query(
            `UPDATE found_items SET status = 'claimed', updated_at = now()
              WHERE id = $1 AND status = 'available'`,
            [claim.item_id]
          );
          if ((taken.rowCount ?? 0) === 0) {
            throw conflict('The item was just claimed by someone else');
          }
          await client.query(
            `INSERT INTO events (item_id, actor_id, type, from_value, to_value)
             VALUES ($1, $2, 'status_changed', 'available', 'claimed')`,
            [claim.item_id, user.id]
          );
        }
        await client.query(
          `INSERT INTO events (item_id, claim_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, $3, $4, 'pending', $5)`,
          [claim.item_id, id, user.id, eventType, body.status]
        );
        return row;
      });
      res.json({ data: { ...updated, events: await claimEvents(id) } });
    } catch (error) {
      const pgError = error as { code?: string; constraint?: string };
      if (pgError.code === '23505' && pgError.constraint === 'claims_one_pending_per_item') {
        throw conflict('Another claim on this item is still pending');
      }
      throw error;
    }
  }
);
