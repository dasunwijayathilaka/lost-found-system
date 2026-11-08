import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  SuccessBanner
} from '../components/ui';
import { describeEvent, trailBadge, type ClaimOnItem, type FoundItem, type LostReport, type TrailEvent } from '../types';

const CATEGORIES = [
  'keys',
  'phone',
  'wallet',
  'bag',
  'laptop',
  'document',
  'clothing',
  'jewelry',
  'other'
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function ItemDetailPage() {
  const { itemId } = useParams<{ itemId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [item, setItem] = useState<FoundItem | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showEdit, setShowEdit] = useState(false);
  const [showClaim, setShowClaim] = useState(false);
  const [confirmReturn, setConfirmReturn] = useState(false);
  const [deciding, setDeciding] = useState<ClaimOnItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [openReports, setOpenReports] = useState<LostReport[]>([]);

  const load = useCallback(async () => {
    try {
      setItem(await api.get<FoundItem>(`/api/items/${itemId}`));
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [itemId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Members may link one of their own open lost reports as supporting evidence.
  useEffect(() => {
    if (!showClaim || staff) return;
    api
      .list<LostReport>('/api/reports?scope=mine&status=open&pageSize=50')
      .then((result) => setOpenReports(result.data))
      .catch(() => setOpenReports([]));
  }, [showClaim, staff]);

  const patch = async (body: Record<string, unknown>, message?: string) => {
    setBusy(true);
    try {
      const updated = await api.patch<FoundItem>(`/api/items/${itemId}`, body);
      setItem(updated);
      setSuccess(message ?? 'Item updated.');
      setShowEdit(false);
      setConfirmReturn(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onEdit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void patch(
      {
        title: String(form.get('title')),
        description: String(form.get('description')),
        category: String(form.get('category')),
        locationFound: String(form.get('locationFound')),
        foundOn: String(form.get('foundOn'))
      },
      'Item details saved.'
    );
  };

  const onClaim = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reportId = String(form.get('lostReportId') ?? '');
    setBusy(true);
    try {
      await api.post(`/api/items/${itemId}/claims`, {
        message: String(form.get('message')),
        ...(reportId ? { lostReportId: reportId } : {})
      });
      setShowClaim(false);
      setSuccess('Claim filed — the desk will review it.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (status: 'approved' | 'rejected', decisionNote: string) => {
    if (!deciding) return;
    setBusy(true);
    try {
      await api.patch(`/api/claims/${deciding.id}`, { status, decisionNote });
      setDeciding(null);
      setSuccess(status === 'approved' ? 'Claim approved — item marked claimed.' : 'Claim rejected.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error && !item) {
    return (
      <>
        <ErrorBanner message={error} />
        <Link className="btn btn-ghost" to="/items">
          ← Back to items
        </Link>
      </>
    );
  }
  if (!item) return <LoadingBlock label="Loading item" />;

  const isFinder = item.finder_id === user!.id;
  const ownClaim = item.claims?.find((c) => c.claimant_id === user!.id);
  const canClaim =
    !staff && item.status === 'available' && !ownClaim && !isFinder;
  const events: TrailEvent[] = item.events ?? [];
  const claims: ClaimOnItem[] = item.claims ?? [];

  return (
    <>
      <div className="page-header">
        <div>
          <p className="muted" style={{ marginBottom: 4 }}>
            <Link to="/items">Found items</Link> / detail
          </p>
          <h1>{item.title}</h1>
          <p className="muted">
            Logged by {item.finder_name ?? 'you'} · {item.category} ·{' '}
            <Badge kind={trailBadge(item.status)}>{item.status}</Badge>
            {staff && typeof item.pending_claim_count === 'number' && item.pending_claim_count > 0 && (
              <>
                {' '}
                <Badge kind="warning">{item.pending_claim_count} pending claim</Badge>
              </>
            )}
          </p>
        </div>
        <div className="page-actions">
          {canClaim && (
            <button className="btn btn-primary" id="btn-claim" onClick={() => setShowClaim(true)}>
              Claim this item
            </button>
          )}
          {isFinder && item.status === 'available' && (
            <button className="btn btn-ghost" id="btn-edit-item" onClick={() => setShowEdit(true)}>
              Edit details
            </button>
          )}
          {staff && item.status === 'claimed' && (
            <button className="btn btn-primary" id="btn-handover" onClick={() => setConfirmReturn(true)}>
              Mark returned
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Item details</h2>
          </div>
          <dl className="detail-list">
            <dt>Description</dt>
            <dd>{item.description}</dd>
            <dt>Category</dt>
            <dd>{item.category}</dd>
            <dt>Found at</dt>
            <dd>{item.location_found}</dd>
            <dt>Date found</dt>
            <dd>{item.found_on}</dd>
            <dt>Status</dt>
            <dd>
              <Badge kind={trailBadge(item.status)}>{item.status}</Badge>
            </dd>
            <dt>Logged</dt>
            <dd>{new Date(item.created_at).toLocaleString()}</dd>
          </dl>
          <p className="muted" style={{ marginTop: 14, fontSize: '0.88rem' }}>
            {item.status === 'available'
              ? 'Claims are open for 30 days from the date found.'
              : item.status === 'claimed'
                ? 'A claim has been approved — the desk hands the item over and marks it returned.'
                : 'This item was handed back to its owner.'}
          </p>
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Activity trail</h2>
          </div>
          {events.length === 0 ? (
            <p className="muted">No events recorded yet.</p>
          ) : (
            <ul className="activity-list" id="event-trail">
              {events.map((event) => (
                <li key={event.id}>
                  <span>{describeEvent(event)}</span>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    {event.actor_name ?? 'system'} · {new Date(event.created_at).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2>{staff ? 'Claims on this item' : 'My claim'}</h2>
          {!staff && item.status === 'available' && !ownClaim && (
            <button className="btn btn-ghost btn-sm" onClick={() => setShowClaim(true)}>
              Claim this item
            </button>
          )}
        </div>
        {claims.length === 0 ? (
          <EmptyState
            title={staff ? 'No claims yet' : 'You have not claimed this item'}
            hint={staff ? 'Claims appear here the moment they are filed.' : 'Explain how you know it is yours.'}
            action={
              !staff && item.status === 'available' && !isFinder ? (
                <button className="btn btn-primary" onClick={() => setShowClaim(true)}>
                  Claim this item
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Claimant</th>
                  <th>Why it's theirs</th>
                  <th>Filed</th>
                  <th>Status</th>
                  {staff && <th className="row-actions">Decision</th>}
                </tr>
              </thead>
              <tbody>
                {claims.map((claim) => (
                  <tr key={claim.id}>
                    <td>{claim.claimant_name}</td>
                    <td className="cell-sub">
                      {claim.message}
                      {claim.decision_note && (
                        <>
                          <br />
                          <strong>Desk note:</strong> {claim.decision_note}
                        </>
                      )}
                    </td>
                    <td>{new Date(claim.created_at).toLocaleDateString()}</td>
                    <td>
                      <Badge kind={trailBadge(claim.status)}>{claim.status}</Badge>
                    </td>
                    {staff && (
                      <td>
                        <div className="row-actions">
                          {claim.status === 'pending' ? (
                            <button
                              className="btn btn-primary btn-sm"
                              id={`btn-approve-${claim.id}`}
                              onClick={() => setDeciding(claim)}
                              disabled={item.status !== 'available'}
                            >
                              Decide
                            </button>
                          ) : (
                            <span className="cell-sub">
                              {claim.decided_at
                                ? `by desk ${new Date(claim.decided_at).toLocaleDateString()}`
                                : '—'}
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showEdit && (
        <Modal title="Edit item" onClose={() => setShowEdit(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onEdit} id="form-edit-item">
            <Field label="What did you find?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={120} defaultValue={item.title} />
            </Field>
            <Field label="Description" htmlFor="description" required>
              <textarea
                id="description"
                name="description"
                rows={3}
                required
                minLength={10}
                maxLength={2000}
                defaultValue={item.description}
              />
            </Field>
            <Field label="Category" htmlFor="category" required>
              <select id="category" name="category" defaultValue={item.category} required>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Found at" htmlFor="locationFound" required>
              <input
                id="locationFound"
                name="locationFound"
                required
                minLength={2}
                maxLength={200}
                defaultValue={item.location_found}
              />
            </Field>
            <Field label="Date found" htmlFor="foundOn" required>
              <input
                id="foundOn"
                name="foundOn"
                type="date"
                required
                max={todayIso()}
                defaultValue={item.found_on}
              />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowEdit(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-item-edit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showClaim && (
        <Modal title={`Claim “${item.title}”`} onClose={() => setShowClaim(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onClaim} id="form-claim">
            <p className="muted" style={{ marginTop: 0 }}>
              Describe how you know this item is yours. The desk reviews every claim before it is
              approved.
            </p>
            <Field
              label="Why is it yours?"
              htmlFor="message"
              hint="Scratches, contents, where you lost it — at least 10 characters."
              required
            >
              <textarea id="message" name="message" rows={3} required minLength={10} maxLength={1000} />
            </Field>
            <Field label="Link a lost report (optional)" htmlFor="lostReportId" hint="If you filed a matching lost report, link it as evidence.">
              <select id="lostReportId" name="lostReportId" defaultValue="">
                <option value="">No linked report</option>
                {openReports.map((report) => (
                  <option key={report.id} value={report.id}>
                    {report.title} · {report.lost_on}
                  </option>
                ))}
              </select>
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowClaim(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-file-claim" disabled={busy}>
                {busy ? 'Filing…' : 'File claim'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deciding && (
        <DecisionModal
          claim={deciding}
          busy={busy}
          error={error}
          onDismissError={() => setError('')}
          onCancel={() => setDeciding(null)}
          onDecide={(status, note) => void decide(status, note)}
        />
      )}

      {confirmReturn && (
        <ConfirmDialog
          title="Hand the item over?"
          message={
            <>
              “{item.title}” will be marked returned. This is the end of its lifecycle — it cannot go
              back on the board.
            </>
          }
          confirmLabel="Mark returned"
          danger={false}
          busy={busy}
          onConfirm={() => void patch({ status: 'returned' }, 'Item handed over and marked returned.')}
          onCancel={() => setConfirmReturn(false)}
        />
      )}

      <div style={{ marginTop: 16 }}>
        <button className="btn btn-ghost" onClick={() => navigate('/items')}>
          ← Back to items
        </button>
      </div>
    </>
  );
}

function DecisionModal({
  claim,
  busy,
  error,
  onDismissError,
  onCancel,
  onDecide
}: {
  claim: ClaimOnItem;
  busy: boolean;
  error: string;
  onDismissError: () => void;
  onCancel: () => void;
  onDecide: (status: 'approved' | 'rejected', note: string) => void;
}) {
  const [note, setNote] = useState('');
  const valid = note.trim().length >= 3;

  return (
    <Modal title={`Decide ${claim.claimant_name}'s claim`} onClose={onCancel}>
      <ErrorBanner message={error} onDismiss={onDismissError} />
      <form
        id="form-decide"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onDecide('approved', note.trim());
        }}
      >
        <dl className="detail-list">
          <dt>Claimant</dt>
          <dd>{claim.claimant_name}</dd>
          <dt>Their case</dt>
          <dd>{claim.message}</dd>
        </dl>
        <Field
          label="Decision note"
          htmlFor="decisionNote"
          hint="Recorded on the claim — required either way. At least 3 characters."
          required
        >
          <textarea
            id="decisionNote"
            name="decisionNote"
            rows={2}
            required
            minLength={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            id="btn-reject-claim"
            disabled={busy || !valid}
            onClick={() => onDecide('rejected', note.trim())}
          >
            Reject
          </button>
          <button type="submit" className="btn btn-primary" id="btn-approve-claim" disabled={busy || !valid}>
            {busy ? 'Working…' : 'Approve'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
