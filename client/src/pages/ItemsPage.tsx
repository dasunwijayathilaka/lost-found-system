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
import { trailBadge, type FoundItem } from '../types';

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

export default function ItemsPage() {
  const { user } = useAuth();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [rows, setRows] = useState<FoundItem[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?q=&status=&category=&scope=) initialise the filters, so a
  // shared or refreshed URL reproduces the same view instead of resetting it.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [category, setCategory] = useState(() => searchParams.get('category') ?? '');
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [scope, setScope] = useState<'all' | 'mine'>(() =>
    searchParams.get('scope') === 'mine' ? 'mine' : 'all'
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
      const result = await api.list<FoundItem>(`/api/items?${params.toString()}`);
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
      const created = await api.post<FoundItem>('/api/items', {
        title: String(form.get('title')),
        description: String(form.get('description')),
        category: String(form.get('category')),
        locationFound: String(form.get('locationFound')),
        foundOn: String(form.get('foundOn'))
      });
      setShowCreate(false);
      setSuccess(`“${created.title}” is on the board.`);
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
          <h1>Found items</h1>
          <p className="muted">
            {staff
              ? 'Everything on the board — approve claims from the item page.'
              : 'Spotted something that might be yours? Open an item to claim it.'}
          </p>
        </div>
        <div className="page-actions">
          <div className="seg-toggle" role="group" aria-label="Scope">
            <button
              className={scope === 'all' ? 'active' : ''}
              onClick={() => {
                setScope('all');
                setPage(1);
              }}
            >
              Board
            </button>
            <button
              className={scope === 'mine' ? 'active' : ''}
              onClick={() => {
                setScope('mine');
                setPage(1);
              }}
            >
              Mine
            </button>
          </div>
          <button className="btn btn-primary" id="btn-new-item" onClick={() => setShowCreate(true)}>
            Log a find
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
              aria-label="Search items"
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
              <option value="available">Available</option>
              <option value="claimed">Claimed</option>
              <option value="returned">Returned</option>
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
          <LoadingBlock label="Loading items" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No found items"
            hint={q || status || category ? 'Nothing matches these filters.' : 'Log the first find.'}
            action={
              <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                Log a find
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Category</th>
                  <th>Found at</th>
                  <th>Found on</th>
                  <th>Status</th>
                  {staff && <th>Claims</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/items/${row.id}`}>{row.title}</Link>
                    </td>
                    <td>{row.category}</td>
                    <td className="cell-sub">{row.location_found}</td>
                    <td>{row.found_on}</td>
                    <td>
                      <Badge kind={trailBadge(row.status)}>{row.status}</Badge>
                    </td>
                    {staff && (
                      <td>
                        {row.pending_claim_count ? (
                          <Badge kind="warning">{row.pending_claim_count} pending</Badge>
                        ) : row.claim_count ? (
                          <span className="cell-sub">{row.claim_count} total</span>
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>

      {showCreate && (
        <Modal title="Log a found item" onClose={() => setShowCreate(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onCreate} id="form-item">
            <Field label="What did you find?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={120} />
            </Field>
            <Field
              label="Description"
              htmlFor="description"
              hint="Distinctive marks help the owner recognise it. At least 10 characters."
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
            <Field label="Found at" htmlFor="locationFound" required>
              <input
                id="locationFound"
                name="locationFound"
                required
                minLength={2}
                maxLength={200}
                placeholder="Lost property office, bay 3"
              />
            </Field>
            <Field label="Date found" htmlFor="foundOn" required>
              <input id="foundOn" name="foundOn" type="date" required max={todayIso()} defaultValue={todayIso()} />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-item">
                Log find
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
