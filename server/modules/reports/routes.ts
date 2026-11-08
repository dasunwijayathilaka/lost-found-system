import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import {
  ALLOWED_REPORT_TRANSITIONS,
  CATEGORIES,
  isStaffRole,
  todayIso
} from '../../lib/access';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { validate } from '../../lib/validate';
import { requireAuth } from '../../middleware/auth';
import type { Role } from '../auth/types';

const uuid = z.string().uuid('Invalid id');
const categoryEnum = z.enum(CATEGORIES);

/** YYYY-MM-DD that is a real date and not in the future (server clock). */
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date')
  .refine((value) => value <= todayIso(), 'The date cannot be in the future');

const createSchema = z.object({
  title: z.string().trim().min(3, 'Title is too short').max(120, 'Title is too long'),
  description: z.string().trim().min(10, 'Describe the item in at least 10 characters').max(2000),
  category: categoryEnum,
  locationLastSeen: z
    .string()
    .trim()
    .min(2, 'Location is too short')
    .max(200, 'Location is too long'),
  lostOn: dateOnly
});

const updateSchema = z
  .object({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().min(10).max(2000).optional(),
    category: categoryEnum.optional(),
    locationLastSeen: z.string().trim().min(2).max(200).optional(),
    lostOn: dateOnly.optional(),
    status: z.enum(['open', 'closed']).optional()
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided'
  });

const listQuery = paginationQuery.extend({
  status: z.enum(['open', 'closed']).optional(),
  category: categoryEnum.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  scope: z.enum(['mine', 'all']).default('mine')
});

const CONTENT_FIELDS: (keyof z.infer<typeof updateSchema>)[] = [
  'title',
  'description',
  'category',
  'locationLastSeen',
  'lostOn'
];

interface ReportRow {
  id: string;
  reporter_id: string;
  title: string;
  description: string;
  category: string;
  location_last_seen: string;
  lost_on: string;
  status: 'open' | 'closed';
  created_at: string;
  updated_at: string;
}

/**
 * Visibility: members own their reports, staff see the desk's board.
 * A well-formed id outside that scope is 404 — ids cannot be probed.
 */
async function resolveReport(
  id: string,
  user: { id: string; role: Role }
): Promise<ReportRow> {
  const result = await query<ReportRow>('SELECT * FROM lost_reports WHERE id = $1', [id]);
  const row = result.rows[0];
  if (!row) throw notFound('Lost report not found');
  if (!isStaffRole(user.role) && row.reporter_id !== user.id) {
    throw notFound('Lost report not found');
  }
  return row;
}

const REPORT_SELECT = `
  SELECT r.*, u.display_name AS reporter_name
    FROM lost_reports r
    JOIN users u ON u.id = r.reporter_id`;

async function reportEvents(id: string): Promise<unknown[]> {
  const result = await query(
    `SELECT e.id, e.type, e.from_value, e.to_value, e.created_at, e.actor_id,
            u.display_name AS actor_name
       FROM events e
       LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.report_id = $1
      ORDER BY e.created_at ASC, e.id ASC`,
    [id]
  );
  return result.rows;
}

export const reportsRouter = Router();

/** Staff see every report; members always see their own (scope=all is staff-only). */
reportsRouter.get('/reports', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const user = req.user!;
  const q = req.query as unknown as z.infer<typeof listQuery>;
  const staff = isStaffRole(user.role);
  if (q.scope === 'all' && !staff) {
    throw forbidden('Staff can browse every lost report');
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!staff || q.scope === 'mine') {
    params.push(user.id);
    clauses.push(`r.reporter_id = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    clauses.push(`r.status = $${params.length}`);
  }
  if (q.category) {
    params.push(q.category);
    clauses.push(`r.category = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q}%`);
    clauses.push(
      `(r.title ILIKE $${params.length} OR r.description ILIKE $${params.length}
        OR r.location_last_seen ILIKE $${params.length})`
    );
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalResult = await query<{ total: string }>(
    `SELECT count(*)::text AS total FROM lost_reports r ${where}`,
    params
  );
  params.push(q.pageSize, offset(q));
  const rows = await query(
    `${REPORT_SELECT} ${where}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const total = Number(totalResult.rows[0].total);
  res.json({ data: rows.rows, meta: pageMeta(q.page, q.pageSize, total) });
});

reportsRouter.post('/reports', requireAuth, validate({ body: createSchema }), async (req, res) => {
  const user = req.user!;
  const body = req.body as z.infer<typeof createSchema>;
  const created = await withTransaction(async (client) => {
    const inserted = await client.query<ReportRow>(
      `INSERT INTO lost_reports (reporter_id, title, description, category, location_last_seen, lost_on)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, body.title, body.description, body.category, body.locationLastSeen, body.lostOn]
    );
    const row = inserted.rows[0];
    await client.query(
      `INSERT INTO events (report_id, actor_id, type, to_value) VALUES ($1, $2, 'created', $3)`,
      [row.id, user.id, row.status]
    );
    return row;
  });
  res.status(201).json({ data: created });
});

reportsRouter.get(
  '/reports/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    await resolveReport(id, user);
    const result = await query<ReportRow & { reporter_name: string }>(
      `${REPORT_SELECT} WHERE r.id = $1`,
      [id]
    );
    res.json({ data: { ...result.rows[0], events: await reportEvents(id) } });
  }
);

/**
 * Content fields: reporter only, and only while the report is open.
 * Status: reporter or staff, legal transitions only (same-status → 409).
 */
reportsRouter.patch(
  '/reports/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: updateSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const body = req.body as Partial<z.infer<typeof updateSchema>>;
    const report = await resolveReport(id, user);
    const isOwner = report.reporter_id === user.id;

    const wantsContent = CONTENT_FIELDS.some((field) => body[field] !== undefined);
    const wantsStatus = body.status !== undefined;

    if (wantsContent && !isOwner) {
      throw forbidden('Only the reporter can change the report details');
    }
    if (wantsContent && report.status === 'closed') {
      throw conflict('This report can no longer be edited after it was closed');
    }
    if (wantsStatus && body.status !== report.status) {
      if (!ALLOWED_REPORT_TRANSITIONS[report.status].includes(body.status!)) {
        throw conflict(`Cannot move a report from ${report.status} to ${body.status}`);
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
    if (body.locationLastSeen !== undefined) add('location_last_seen', body.locationLastSeen);
    if (body.lostOn !== undefined) add('lost_on', body.lostOn);
    const statusChanged = wantsStatus && body.status !== report.status;
    if (statusChanged) add('status', body.status);
    if (sets.length === 0) {
      throw conflict(
        body.status !== undefined
          ? `Report is already ${String(body.status)}`
          : 'No fields to update'
      );
    }
    sets.push('updated_at = now()');
    params.push(id);

    const updated = await withTransaction(async (client) => {
      const result = await client.query<ReportRow>(
        `UPDATE lost_reports SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
        params as never
      );
      const row = result.rows[0];
      if (!row) throw notFound('Lost report not found');
      if (statusChanged) {
        await client.query(
          `INSERT INTO events (report_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'status_changed', $3, $4)`,
          [id, user.id, report.status, body.status]
        );
      }
      return row;
    });

    res.json({ data: { ...updated, events: await reportEvents(id) } });
  }
);

reportsRouter.get(
  '/reports/:id/events',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    await resolveReport(id, user);
    res.json({ data: await reportEvents(id) });
  }
);

export { resolveReport };
