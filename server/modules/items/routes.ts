import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { CATEGORIES, isStaffRole, todayIso } from '../../lib/access';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { validate } from '../../lib/validate';
import { requireAuth } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');
const categoryEnum = z.enum(CATEGORIES);

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date')
  .refine((value) => value <= todayIso(), 'The date cannot be in the future');

const createSchema = z.object({
  title: z.string().trim().min(3, 'Title is too short').max(120, 'Title is too long'),
  description: z.string().trim().min(10, 'Describe the item in at least 10 characters').max(2000),
  category: categoryEnum,
  locationFound: z.string().trim().min(2, 'Location is too short').max(200, 'Location is too long'),
  foundOn: dateOnly
});

const updateSchema = z
  .object({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().min(10).max(2000).optional(),
    category: categoryEnum.optional(),
    locationFound: z.string().trim().min(2).max(200).optional(),
    foundOn: dateOnly.optional(),
    status: z.enum(['available', 'claimed', 'returned']).optional()
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided'
  });

const listQuery = paginationQuery.extend({
  status: z.enum(['available', 'claimed', 'returned']).optional(),
  category: categoryEnum.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  scope: z.enum(['mine', 'all']).default('all')
});

const CONTENT_FIELDS: (keyof z.infer<typeof updateSchema>)[] = [
  'title',
  'description',
  'category',
  'locationFound',
  'foundOn'
];

interface ItemRow {
  id: string;
  finder_id: string;
  title: string;
  description: string;
  category: string;
  location_found: string;
  found_on: string;
  status: 'available' | 'claimed' | 'returned';
  created_at: string;
  updated_at: string;
}

const ITEM_SELECT = `
  SELECT i.*, u.display_name AS finder_name,
         (SELECT count(*)::int FROM claims c WHERE c.item_id = i.id) AS claim_count,
         (SELECT count(*)::int FROM claims c2 WHERE c2.item_id = i.id AND c2.status = 'pending') AS pending_claim_count
    FROM found_items i
    JOIN users u ON u.id = i.finder_id`;

async function itemEvents(id: string): Promise<unknown[]> {
  const result = await query(
    `SELECT e.id, e.type, e.from_value, e.to_value, e.created_at, e.actor_id,
            u.display_name AS actor_name
       FROM events e
       LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.item_id = $1
      ORDER BY e.created_at ASC, e.id ASC`,
    [id]
  );
  return result.rows;
}

/** Found items are a public board for signed-in users; only ids are hidden (404). */
async function resolveItem(id: string): Promise<ItemRow> {
  const result = await query<ItemRow>('SELECT * FROM found_items WHERE id = $1', [id]);
  const row = result.rows[0];
  if (!row) throw notFound('Found item not found');
  return row;
}

export const itemsRouter = Router();

itemsRouter.get('/items', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const user = req.user!;
  const q = req.query as unknown as z.infer<typeof listQuery>;
  const staff = isStaffRole(user.role);

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (q.scope === 'mine') {
    params.push(user.id);
    clauses.push(`i.finder_id = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    clauses.push(`i.status = $${params.length}`);
  }
  if (q.category) {
    params.push(q.category);
    clauses.push(`i.category = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q}%`);
    clauses.push(
      `(i.title ILIKE $${params.length} OR i.description ILIKE $${params.length}
        OR i.location_found ILIKE $${params.length})`
    );
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalResult = await query<{ total: string }>(
    `SELECT count(*)::text AS total FROM found_items i ${where}`,
    params
  );
  params.push(q.pageSize, offset(q));
  const rows = await query(
    `${ITEM_SELECT} ${where}
      ORDER BY i.found_on DESC, i.created_at DESC, i.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  // Staff see every claim on the board; members only their own claim per row.
  const data = rows.rows.map((row) => {
    const record = row as Record<string, unknown>;
    if (!staff) {
      record.claim_count = undefined;
      record.pending_claim_count = undefined;
    }
    return record;
  });

  const total = Number(totalResult.rows[0].total);
  res.json({ data, meta: pageMeta(q.page, q.pageSize, total) });
});

itemsRouter.post('/items', requireAuth, validate({ body: createSchema }), async (req, res) => {
  const user = req.user!;
  const body = req.body as z.infer<typeof createSchema>;
  const created = await withTransaction(async (client) => {
    const inserted = await client.query<ItemRow>(
      `INSERT INTO found_items (finder_id, title, description, category, location_found, found_on)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, body.title, body.description, body.category, body.locationFound, body.foundOn]
    );
    const row = inserted.rows[0];
    await client.query(
      `INSERT INTO events (item_id, actor_id, type, to_value) VALUES ($1, $2, 'created', $3)`,
      [row.id, user.id, row.status]
    );
    return row;
  });
  res.status(201).json({ data: created });
});

itemsRouter.get(
  '/items/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    await resolveItem(id);
    const result = await query<Record<string, unknown>>(`${ITEM_SELECT} WHERE i.id = $1`, [id]);
    const item = result.rows[0];
    const staff = isStaffRole(user.role);
    if (!staff) {
      // Claim volume is desk-side bookkeeping; members only see their own claim.
      item.claim_count = undefined;
      item.pending_claim_count = undefined;
    }

    // Claims on this item: staff see them all; members see only their own.
    const claims = await query(
      `SELECT c.id, c.status, c.message, c.decision_note, c.decided_at, c.created_at,
              c.claimant_id, u.display_name AS claimant_name
         FROM claims c
         JOIN users u ON u.id = c.claimant_id
        WHERE c.item_id = $1 ${staff ? '' : 'AND c.claimant_id = $2'}
        ORDER BY c.created_at ASC`,
      staff ? [id] : [id, user.id]
    );

    res.json({
      data: {
        ...item,
        claims: claims.rows,
        events: await itemEvents(id)
      }
    });
  }
);

/**
 * Content fields: finder only, and only while the item is on the board
 * (after a claim is approved the record is frozen). Status: staff only —
 * `claimed → returned` is the handover; `available → claimed` happens only
 * when a claim is approved, never from this endpoint.
 */
itemsRouter.patch(
  '/items/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: updateSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<z.infer<typeof updateSchema>>;
    const item = await resolveItem(id);
    const isFinder = item.finder_id === user.id;
    const staff = isStaffRole(user.role);

    const wantsContent = CONTENT_FIELDS.some((field) => body[field] !== undefined);
    const wantsStatus = body.status !== undefined;

    if (wantsContent) {
      if (!isFinder) throw forbidden('Only the finder can change the item details');
      if (item.status !== 'available') {
        throw conflict('This item can no longer be edited once it has been claimed');
      }
    }
    if (wantsStatus) {
      if (!staff) throw forbidden('Only staff can change the item status');
      if (body.status === 'available' && item.status === 'claimed') {
        throw conflict('A claim can be rejected instead of un-claiming an item');
      }
      if (body.status !== item.status) {
        if (body.status === 'claimed') {
          throw conflict('Items are marked claimed by approving a claim, not by direct edit');
        }
        const legal: Record<string, string[]> = {
          available: [],
          claimed: ['returned'],
          returned: []
        };
        if (!legal[item.status]?.includes(body.status!)) {
          throw conflict(`Cannot move an item from ${item.status} to ${body.status}`);
        }
      }
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (body.title !== undefined) add('title', body.title);
    if (body.description !== undefined) add('description', body.description);
    if (body.category !== undefined) add('category', body.category);
    if (body.locationFound !== undefined) add('location_found', body.locationFound);
    if (body.foundOn !== undefined) add('found_on', body.foundOn);
    const statusChanged = wantsStatus && body.status !== item.status;
    if (statusChanged) add('status', body.status);
    if (sets.length === 0) {
      throw conflict(
        body.status !== undefined
          ? `Item is already ${String(body.status)}`
          : 'No fields to update'
      );
    }
    sets.push('updated_at = now()');
    params.push(id);

    const updated = await withTransaction(async (client) => {
      const result = await client.query<ItemRow>(
        `UPDATE found_items SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
        params as never
      );
      const row = result.rows[0];
      if (!row) throw notFound('Found item not found');
      if (statusChanged) {
        await client.query(
          `INSERT INTO events (item_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'status_changed', $3, $4)`,
          [id, user.id, item.status, body.status]
        );
      }
      return row;
    });

    res.json({ data: { ...updated, events: await itemEvents(id) } });
  }
);

itemsRouter.get(
  '/items/:id/events',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    await resolveItem(id);
    res.json({ data: await itemEvents(id) });
  }
);
