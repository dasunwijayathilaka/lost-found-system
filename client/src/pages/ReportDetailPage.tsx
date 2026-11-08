import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  ConfirmDialog,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  SuccessBanner
} from '../components/ui';
import { describeEvent, trailBadge, type LostReport, type TrailEvent } from '../types';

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

export default function ReportDetailPage() {
  const { reportId } = useParams<{ reportId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [report, setReport] = useState<LostReport | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showEdit, setShowEdit] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setReport(await api.get<LostReport>(`/api/reports/${reportId}`));
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const updated = await api.patch<LostReport>(`/api/reports/${reportId}`, body);
      setReport(updated);
      setSuccess('Report updated.');
      setShowEdit(false);
      setConfirmClose(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onEdit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void patch({
      title: String(form.get('title')),
      description: String(form.get('description')),
      category: String(form.get('category')),
      locationLastSeen: String(form.get('locationLastSeen')),
      lostOn: String(form.get('lostOn'))
    });
  };

  if (error && !report) {
    return (
      <>
        <ErrorBanner message={error} />
        <Link className="btn btn-ghost" to="/reports">
          ← Back to reports
        </Link>
      </>
    );
  }
  if (!report) return <LoadingBlock label="Loading report" />;

  const isOwner = report.reporter_id === user!.id;
  const canEdit = isOwner && report.status === 'open';
  const events: TrailEvent[] = report.events ?? [];

  return (
    <>
      <div className="page-header">
        <div>
          <p className="muted" style={{ marginBottom: 4 }}>
            <Link to="/reports">Lost reports</Link> / detail
          </p>
          <h1>{report.title}</h1>
          <p className="muted">
            Filed by {report.reporter_name ?? 'you'} · {report.category} ·{' '}
            <Badge kind={trailBadge(report.status)}>{report.status}</Badge>
          </p>
        </div>
        <div className="page-actions">
          {canEdit && (
            <button className="btn btn-ghost" id="btn-edit-report" onClick={() => setShowEdit(true)}>
              Edit details
            </button>
          )}
          {report.status === 'open' && (isOwner || staff) && (
            <button className="btn btn-danger" id="btn-close-report" onClick={() => setConfirmClose(true)}>
              Close report
            </button>
          )}
          {report.status === 'closed' && staff && (
            <button className="btn btn-ghost" id="btn-reopen-report" onClick={() => void patch({ status: 'open' })}>
              Reopen report
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Report details</h2>
          </div>
          <dl className="detail-list">
            <dt>Description</dt>
            <dd>{report.description}</dd>
            <dt>Category</dt>
            <dd>{report.category}</dd>
            <dt>Last seen at</dt>
            <dd>{report.location_last_seen}</dd>
            <dt>Date lost</dt>
            <dd>{report.lost_on}</dd>
            <dt>Status</dt>
            <dd>
              <Badge kind={trailBadge(report.status)}>{report.status}</Badge>
            </dd>
            <dt>Filed</dt>
            <dd>{new Date(report.created_at).toLocaleString()}</dd>
            <dt>Last updated</dt>
            <dd>{new Date(report.updated_at).toLocaleString()}</dd>
          </dl>
          <p className="muted" style={{ marginTop: 14, fontSize: '0.88rem' }}>
            {report.status === 'open'
              ? 'The desk can match this report against found items while it is open.'
              : 'Closed reports are read-only. Staff can reopen one if the item turns up.'}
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

      {showEdit && (
        <Modal title="Edit report" onClose={() => setShowEdit(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onEdit} id="form-edit-report">
            <Field label="What did you lose?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={120} defaultValue={report.title} />
            </Field>
            <Field label="Description" htmlFor="description" required>
              <textarea
                id="description"
                name="description"
                rows={3}
                required
                minLength={10}
                maxLength={2000}
                defaultValue={report.description}
              />
            </Field>
            <Field label="Category" htmlFor="category" required>
              <select id="category" name="category" defaultValue={report.category} required>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Last seen at" htmlFor="locationLastSeen" required>
              <input
                id="locationLastSeen"
                name="locationLastSeen"
                required
                minLength={2}
                maxLength={200}
                defaultValue={report.location_last_seen}
              />
            </Field>
            <Field label="Date lost" htmlFor="lostOn" required>
              <input
                id="lostOn"
                name="lostOn"
                type="date"
                required
                max={todayIso()}
                defaultValue={report.lost_on}
              />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowEdit(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-edit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {confirmClose && (
        <ConfirmDialog
          title="Close this report?"
          message={
            <>
              “{report.title}” will be marked closed and can no longer be edited. Staff can reopen it
              later if needed.
            </>
          }
          confirmLabel="Close report"
          busy={busy}
          onConfirm={() => void patch({ status: 'closed' })}
          onCancel={() => setConfirmClose(false)}
        />
      )}

      <div style={{ marginTop: 16 }}>
        <button className="btn btn-ghost" onClick={() => navigate('/reports')}>
          ← Back to reports
        </button>
      </div>
    </>
  );
}
