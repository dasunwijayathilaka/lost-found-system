import { useCallback, useEffect, useState } from 'react';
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
import { trailBadge, type Claim } from '../types';

const EMPTY_META: PageMeta = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

export default function ClaimsPage() {
  const { user } = useAuth();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [rows, setRows] = useState<Claim[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?status=&scope=) initialise the filters.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [scope, setScope] = useState<'mine' | 'all'>(() =>
    searchParams.get('scope') === 'all' ? 'all' : 'mine'
  );
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [withdrawing, setWithdrawing] = useState<Claim | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10', scope });
      if (status) params.set('status', status);
      const result = await api.list<Claim>(`/api/claims?${params.toString()}`);
      setRows(result.data);
      setMeta(result.meta);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, [page, scope, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const withdraw = async () => {
    if (!withdrawing) return;
    setBusy(true);
    try {
      await api.patch(`/api/claims/${withdrawing.id}`, { status: 'withdrawn' });
      setWithdrawing(null);
      setSuccess('Claim withdrawn.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Claims</h1>
          <p className="muted">
            {staff
              ? 'The claim desk — approve or reject with a decision note on each item.'
              : 'Your claims, with the desk decision on each one.'}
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
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="card-header">
          <div className="filters">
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
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </div>
        </div>

        {rows === null ? (
          <LoadingBlock label="Loading claims" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No claims"
            hint={
              status
                ? 'Nothing matches this status filter.'
                : staff
                  ? 'New claims land here when members file them.'
                  : 'Claims you file on found items appear here.'
            }
            action={
              <Link className="btn btn-primary" to="/items">
                Browse found items
              </Link>
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Claimant</th>
                  <th>Filed</th>
                  <th>Status</th>
                  <th>Decision</th>
                  <th className="row-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/items/${row.item_id}`}>{row.item_title}</Link>
                      <div className="cell-sub">{row.item_location}</div>
                    </td>
                    <td>{row.claimant_name}</td>
                    <td>{new Date(row.created_at).toLocaleDateString()}</td>
                    <td>
                      <Badge kind={trailBadge(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="cell-sub">
                      {row.decision_note ? (
                        <>
                          {row.decision_note}
                          <div>
                            {row.decided_by_name ? `${row.decided_by_name} · ` : ''}
                            {row.decided_at ? new Date(row.decided_at).toLocaleDateString() : ''}
                          </div>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        <Link className="btn btn-ghost btn-sm" to={`/items/${row.item_id}`}>
                          Open item
                        </Link>
                        {row.claimant_id === user!.id && row.status === 'pending' && (
                          <button
                            className="btn btn-danger btn-sm"
                            id={`btn-withdraw-${row.id}`}
                            onClick={() => setWithdrawing(row)}
                          >
                            Withdraw
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>

      {withdrawing && (
        <Modal title="Withdraw this claim?" onClose={() => setWithdrawing(null)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <p className="confirm-message">
            Your claim on “{withdrawing.item_title}” will be withdrawn. You cannot re-claim the same
            item afterwards.
          </p>
          <div className="form-actions">
            <button className="btn btn-ghost" onClick={() => setWithdrawing(null)} disabled={busy}>
              Keep claim
            </button>
            <button className="btn btn-danger" id="btn-confirm-withdraw" onClick={() => void withdraw()} disabled={busy}>
              {busy ? 'Withdrawing…' : 'Withdraw claim'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
