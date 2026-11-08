import type { Role } from '../modules/auth/types';

export type ReportStatus = 'open' | 'closed';
export type ItemStatus = 'available' | 'claimed' | 'returned';
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export const CATEGORIES = [
  'keys',
  'phone',
  'wallet',
  'bag',
  'laptop',
  'document',
  'clothing',
  'jewelry',
  'other'
] as const;

export const REPORT_STATUSES: ReportStatus[] = ['open', 'closed'];
export const ITEM_STATUSES: ItemStatus[] = ['available', 'claimed', 'returned'];
export const CLAIM_STATUSES: ClaimStatus[] = ['pending', 'approved', 'rejected', 'withdrawn'];

/**
 * A found item may be claimed from the moment it is logged until this many
 * days after `found_on`. Enforced server-side against the server clock; after
 * that the desk's holding period is over.
 */
export const CLAIM_WINDOW_DAYS = 30;

/** Legal report moves. Anything else (incl. same-status) is a 409. */
export const ALLOWED_REPORT_TRANSITIONS: Record<ReportStatus, ReportStatus[]> = {
  open: ['closed'],
  closed: ['open']
};

/**
 * Legal item moves. `available → claimed` happens **only** when a claim is
 * approved (never from a direct status PATCH), `claimed → returned` is the
 * staff handover, `returned` is terminal.
 */
export const ALLOWED_ITEM_TRANSITIONS: Record<ItemStatus, ItemStatus[]> = {
  available: ['claimed'],
  claimed: ['returned'],
  returned: []
};

export function isStaffRole(role: Role): boolean {
  return role === 'staff' || role === 'admin';
}

/** Today's date as YYYY-MM-DD (server clock), for "not in the future" rules. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** True when `foundOn + CLAIM_WINDOW_DAYS` is already in the past. */
export function claimWindowClosed(foundOn: string): boolean {
  // Tolerate both 'YYYY-MM-DD' and a full ISO timestamp, so a parser regression
  // can never silently reopen the window.
  const isoDay = String(foundOn).slice(0, 10);
  const found = new Date(`${isoDay}T00:00:00Z`).getTime();
  if (Number.isNaN(found)) return false;
  const deadline = found + CLAIM_WINDOW_DAYS * 86_400_000;
  return Date.now() > deadline;
}
