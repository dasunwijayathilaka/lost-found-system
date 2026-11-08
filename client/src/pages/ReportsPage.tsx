import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, type PageMeta } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  Pagination,
  SuccessBanner
} from '../components/ui';
import { trailBadge, type LostReport } from '../types';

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

const EMPTY_META: PageMeta = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const { user } = useAuth();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [rows, setRows] = useState<LostReport[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?q=&status=&category=&scope=) initialise the filters.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [category, setCategory] = useState(() => searchParams.get('category') ?? '');
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [scope, setScope] = useState<'mine' | 'all'>(() =>
    searchParams.get('scope') === 'all' ? 'all' : 'mine'
  );
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10', scope });
      if (status) params.set('status', status);
      if (category) params.set('category', category);
      if (q.trim()) params.set('q', q.trim());
      const result = await api.list<LostReport>(`/api/reports?${params.toString()}`);
      setRows(result.data);
      setMeta(result.meta);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, [page, scope, status, category, q]);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const created = await api.post<LostReport>('/api/reports', {
        title: String(form.get('title')),
        description: String(form.get('description')),
        category: String(form.get('category')),
        locationLastSeen: String(form.get('locationLastSeen')),
        lostOn: String(form.get('lostOn'))
      });
      setShowCreate(false);
      setSuccess(`Report “${created.title}” filed.`);
      setPage(1);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Lost reports</h1>
          <p className="muted">
            {staff
              ? 'Every report on the network — your own are filed under Mine.'
              : 'Only you and the desk can see your reports.'}
          </p>
        </div>
        <div className="page-actions">
          {staff && (
            <div className="seg-toggle" role="group" aria-label="Scope">
              <button
                className={scope === 'mine' ? 'active' : ''}
                onClick={() => {
                  setScope('mine');
                  setPage(1);
                }}
              >
                Mine
              </button>
              <button
                className={scope === 'all' ? 'active' : ''}
                onClick={() => {
                  setScope('all');
                  setPage(1);
                }}
              >
                Everyone's
              </button>
            </div>
          )}
          <button className="btn btn-primary" id="btn-new-report" onClick={() => setShowCreate(true)}>
            Report a loss
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="card-header">
          <div className="filters">
            <input
              id="filter-q"
              placeholder="Search title, description, place…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="Search reports"
            />
            <select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="">Any status</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>
            <select
              id="filter-category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by category"
            >
              <option value="">Any category</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {rows === null ? (
          <LoadingBlock label="Loading reports" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No lost reports"
            hint={q || status || category ? 'Nothing matches these filters.' : 'File one to get started.'}
            action={
              <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                Report a loss
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Category</th>
                  <th>Last seen</th>
                  <th>Lost on</th>
                  <th>Status</th>
                  {staff && <th>Reporter</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/reports/${row.id}`}>{row.title}</Link>
                    </td>
                    <td>{row.category}</td>
                    <td className="cell-sub">{row.location_last_seen}</td>
                    <td>{row.lost_on}</td>
                    <td>
                      <Badge kind={trailBadge(row.status)}>{row.status}</Badge>
                    </td>
                    {staff && <td>{row.reporter_name}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>

      {showCreate && (
        <Modal title="Report a lost item" onClose={() => setShowCreate(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onCreate} id="form-report">
            <Field label="What did you lose?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={120} />
            </Field>
            <Field
              label="Description"
              htmlFor="description"
              hint="Distinctive marks help the desk match it. At least 10 characters."
              required
            >
              <textarea id="description" name="description" rows={3} required minLength={10} maxLength={2000} />
            </Field>
            <Field label="Category" htmlFor="category" required>
              <select id="category" name="category" defaultValue="keys" required>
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
                placeholder="Platform 2, morning service"
              />
            </Field>
            <Field label="Date lost" htmlFor="lostOn" required>
              <input id="lostOn" name="lostOn" type="date" required max={todayIso()} defaultValue={todayIso()} />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-report">
                File report
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
