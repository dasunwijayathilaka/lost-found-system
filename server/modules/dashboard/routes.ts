import { Router } from 'express';
import { query } from '../../db/pool';
import { CATEGORIES, isStaffRole } from '../../lib/access';
import { requireAuth } from '../../middleware/auth';

export const dashboardRouter = Router();

interface CountRow {
  total: number;
  open?: number;
  closed?: number;
  available?: number;
  claimed?: number;
  returned?: number;
  pending?: number;
  approved?: number;
  rejected?: number;
  withdrawn?: number;
}

/**
 * Passenger-side numbers are scoped `WHERE reporter/finder/claimant = me` in
 * SQL; staff get the desk's network-wide picture. Nothing is aggregated in
 * the browser.
 */
dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const user = req.user!;
  const staff = isStaffRole(user.role);

  const reports = await query<CountRow>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'open')::int AS open,
            count(*) FILTER (WHERE status = 'closed')::int AS closed
       FROM lost_reports
      ${staff ? '' : 'WHERE reporter_id = $1'}`,
    staff ? [] : [user.id]
  );

  const items = await query<CountRow>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'available')::int AS available,
            count(*) FILTER (WHERE status = 'claimed')::int AS claimed,
            count(*) FILTER (WHERE status = 'returned')::int AS returned
       FROM found_items
      ${staff ? '' : 'WHERE finder_id = $1'}`,
    staff ? [] : [user.id]
  );

  const claims = await query<CountRow>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE status = 'approved')::int AS approved,
            count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
            count(*) FILTER (WHERE status = 'withdrawn')::int AS withdrawn
       FROM claims
      ${staff ? '' : 'WHERE claimant_id = $1'}`,
    staff ? [] : [user.id]
  );

  // Category mix of open lost reports vs available found items — the matching view.
  const lostByCategory = await query<{ category: string; count: number }>(
    `SELECT category, count(*)::int AS count FROM lost_reports
      ${staff ? "WHERE status = 'open'" : "WHERE reporter_id = $1 AND status = 'open'"}
      GROUP BY category ORDER BY count DESC, category ASC`,
    staff ? [] : [user.id]
  );

  const foundByCategory = await query<{ category: string; count: number }>(
    `SELECT category, count(*)::int AS count FROM found_items
      ${staff ? "WHERE status = 'available'" : "WHERE finder_id = $1 AND status = 'available'"}
      GROUP BY category ORDER BY count DESC, category ASC`,
    staff ? [] : [user.id]
  );

  // Pending claim queue for the desk; members see their own in-flight claims.
  const pendingClaims = await query(
    `SELECT c.id, c.status, c.created_at, c.message,
            i.title AS item_title, i.category AS item_category,
            u.display_name AS claimant_name
       FROM claims c
       JOIN found_items i ON i.id = c.item_id
       JOIN users u ON u.id = c.claimant_id
      WHERE ${staff ? "c.status = 'pending'" : 'c.claimant_id = $1 AND c.status = \'pending\''}
      ORDER BY c.created_at ASC
      LIMIT 8`,
    staff ? [] : [user.id]
  );

  // Oldest available items age (staff holding-period view).
  const holding = await query<{ oldest_available_days: number | null }>(
    `SELECT CASE
              WHEN count(*) = 0 THEN NULL
              ELSE (floor(extract(epoch FROM (now() - min(found_on))) / 86400))::int
            END AS oldest_available_days
       FROM found_items
      ${staff ? "WHERE status = 'available'" : "WHERE finder_id = $1 AND status = 'available'"}`,
    staff ? [] : [user.id]
  );

  const recentReports = await query(
    `SELECT r.id, r.title, r.status, r.lost_on, r.created_at, r.category,
            u.display_name AS reporter_name
       FROM lost_reports r
       JOIN users u ON u.id = r.reporter_id
      ${staff ? '' : 'WHERE r.reporter_id = $1'}
      ORDER BY r.created_at DESC
      LIMIT 6`,
    staff ? [] : [user.id]
  );

  const recentItems = await query(
    `SELECT i.id, i.title, i.status, i.found_on, i.created_at, i.category,
            u.display_name AS finder_name
       FROM found_items i
       JOIN users u ON u.id = i.finder_id
      ${staff ? '' : 'WHERE i.finder_id = $1'}
      ORDER BY i.created_at DESC
      LIMIT 6`,
    staff ? [] : [user.id]
  );

  res.json({
    data: {
      scope: staff ? 'network' : 'personal',
      reports: reports.rows[0],
      items: items.rows[0],
      claims: claims.rows[0],
      lostByCategory: lostByCategory.rows,
      foundByCategory: foundByCategory.rows,
      pendingClaims: pendingClaims.rows,
      oldestAvailableDays: holding.rows[0].oldest_available_days,
      recentReports: recentReports.rows,
      recentItems: recentItems.rows
    }
  });
});

/** The category enum is published so the client never hardcodes it. */
dashboardRouter.get('/meta/categories', requireAuth, async (_req, res) => {
  res.json({ data: CATEGORIES });
});
