import type { PageMeta } from './api';

export type Role = 'member' | 'staff' | 'admin';
export type ReportStatus = 'open' | 'closed';
export type ItemStatus = 'available' | 'claimed' | 'returned';
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface LostReport {
  id: string;
  reporter_id: string;
  reporter_name?: string;
  title: string;
  description: string;
  category: string;
  location_last_seen: string;
  lost_on: string;
  status: ReportStatus;
  created_at: string;
  updated_at: string;
  events?: TrailEvent[];
}

export interface FoundItem {
  id: string;
  finder_id: string;
  finder_name?: string;
  title: string;
  description: string;
  category: string;
  location_found: string;
  found_on: string;
  status: ItemStatus;
  created_at: string;
  updated_at: string;
  claim_count?: number | null;
  pending_claim_count?: number | null;
  claims?: ClaimOnItem[];
  events?: TrailEvent[];
}

export interface ClaimOnItem {
  id: string;
  status: ClaimStatus;
  message: string;
  decision_note: string | null;
  decided_at: string | null;
  created_at: string;
  claimant_id: string;
  claimant_name: string;
}

export interface Claim {
  id: string;
  item_id: string;
  claimant_id: string;
  claimant_name?: string;
  lost_report_id: string | null;
  message: string;
  status: ClaimStatus;
  decision_note: string | null;
  decided_by: string | null;
  decided_by_name?: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  item_title?: string;
  item_status?: ItemStatus;
  item_category?: string;
  item_location?: string;
  finder_id?: string;
  events?: TrailEvent[];
}

export interface TrailEvent {
  id: number;
  type: string;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
}

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
}

export interface CategoryCount {
  category: string;
  count: number;
}

export interface PendingClaim {
  id: string;
  status: ClaimStatus;
  created_at: string;
  message: string;
  item_title: string;
  item_category: string;
  claimant_name: string;
}

export interface DashboardData {
  scope: 'network' | 'personal';
  reports: { total: number; open: number; closed: number };
  items: { total: number; available: number; claimed: number; returned: number };
  claims: { total: number; pending: number; approved: number; rejected: number; withdrawn: number };
  lostByCategory: CategoryCount[];
  foundByCategory: CategoryCount[];
  pendingClaims: PendingClaim[];
  oldestAvailableDays: number | null;
  recentReports: Array<
    Pick<LostReport, 'id' | 'title' | 'status' | 'lost_on' | 'created_at' | 'category' | 'reporter_name'>
  >;
  recentItems: Array<
    Pick<FoundItem, 'id' | 'title' | 'status' | 'found_on' | 'created_at' | 'category' | 'finder_name'>
  >;
}

export interface ListResult<T> {
  data: T[];
  meta: PageMeta;
}

/** Maps raw API events/statuses onto the shared badge palette. */
export function trailBadge(kind: string): string {
  const map: Record<string, string> = {
    open: 'danger',
    closed: 'muted',
    available: 'info',
    claimed: 'warning',
    returned: 'success',
    pending: 'warning',
    approved: 'success',
    rejected: 'muted',
    withdrawn: 'muted'
  };
  return map[kind] ?? 'muted';
}

/** Renders `claim_submitted` / `status_changed` rows as human sentences. */
export function describeEvent(event: TrailEvent): string {
  switch (event.type) {
    case 'created':
      return `Created (${event.to_value ?? ''})`;
    case 'status_changed':
      return `Status ${event.from_value} → ${event.to_value}`;
    case 'claim_submitted':
      return 'Claim submitted';
    case 'claim_approved':
      return 'Claim approved';
    case 'claim_rejected':
      return 'Claim rejected';
    case 'claim_withdrawn':
      return 'Claim withdrawn';
    default:
      return event.type.replace(/_/g, ' ');
  }
}
