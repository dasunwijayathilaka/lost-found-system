import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { DonutChart } from '../components/charts';
import { Badge, EmptyState, ErrorBanner, LoadingBlock, StatCard } from '../components/ui';
import { trailBadge, type DashboardData } from '../types';

function formatDays(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return '<1 day';
  return `${days} day${days === 1 ? '' : 's'}`;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const staff = user!.role === 'staff' || user!.role === 'admin';
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!data) return <LoadingBlock label="Loading dashboard" />;

  const lostSlices = data.lostByCategory.map((row) => ({
    label: row.category,
    value: row.count,
    color: `var(--primary)`
  }));
  const foundSlices = data.foundByCategory.map((row) => ({
    label: row.category,
    value: row.count,
    color: 'var(--accent)'
  }));

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{staff ? 'Desk overview' : 'My lost & found'}</h1>
          <p className="muted">
            {staff
              ? 'Everything reported, found and claimed across the network.'
              : 'Your reports, finds and claims in one place.'}
          </p>
        </div>
        <div className="page-actions">
          <Link className="btn btn-ghost" to="/reports">
            Lost reports
          </Link>
          <Link className="btn btn-primary" to="/items">
            Found items
          </Link>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="stat-grid">
        <StatCard
          label="Lost reports"
          value={data.reports.total}
          hint={`${data.reports.open} open · ${data.reports.closed} closed`}
        />
        <StatCard
          label="Found items"
          value={data.items.total}
          hint={`${data.items.available} available · ${data.items.claimed} claimed · ${data.items.returned} returned`}
          tone="info"
        />
        <StatCard
          label={staff ? 'Claims at the desk' : 'My claims'}
          value={data.claims.total}
          hint={`${data.claims.pending} pending · ${data.claims.approved} approved · ${data.claims.rejected} rejected`}
          tone={data.claims.pending > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label={staff ? 'Oldest item waiting' : 'Oldest of my finds'}
          value={formatDays(data.oldestAvailableDays)}
          hint={staff ? 'since it was found' : 'awaiting a claimant'}
        />
      </div>

      {staff && (
        <div className="card">
          <div className="card-header">
            <h2>Pending claims</h2>
            <Link className="btn btn-ghost btn-sm" to="/claims">
              Open claim desk
            </Link>
          </div>
          {data.pendingClaims.length === 0 ? (
            <EmptyState title="No claims waiting" hint="New claims appear here the moment they are filed." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Claimant</th>
                    <th>Why it's theirs</th>
                    <th>Filed</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pendingClaims.map((claim) => (
                    <tr key={claim.id}>
                      <td>
                        <Link to="/items">{claim.item_title}</Link>
                      </td>
                      <td>{claim.claimant_name}</td>
                      <td className="cell-sub">{claim.message}</td>
                      <td>{new Date(claim.created_at).toLocaleDateString()}</td>
                      <td>
                        <Badge kind={trailBadge(claim.status)}>{claim.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Open lost reports {staff ? 'by category' : 'by category'}</h2>
          </div>
          {lostSlices.length === 0 ? (
            <EmptyState title="Nothing open" hint="Open lost reports show up here." />
          ) : (
            <DonutChart slices={lostSlices} centerLabel={`${data.reports.open} open`} />
          )}
        </div>
        <div className="card">
          <div className="card-header">
            <h2>Available finds by category</h2>
          </div>
          {foundSlices.length === 0 ? (
            <EmptyState title="Nothing on the board" hint="Available found items show up here." />
          ) : (
            <DonutChart slices={foundSlices} centerLabel={`${data.items.available} available`} />
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Recent lost reports</h2>
            <Link className="btn btn-ghost btn-sm" to="/reports">
              View all
            </Link>
          </div>
          {data.recentReports.length === 0 ? (
            <EmptyState title="No reports yet" />
          ) : (
            <ul className="activity-list">
              {data.recentReports.map((report) => (
                <li key={report.id}>
                  <Link to={`/reports/${report.id}`}>{report.title}</Link>
                  <Badge kind={trailBadge(report.status)}>{report.status}</Badge>
                  <span className="muted">{report.reporter_name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <div className="card-header">
            <h2>Recent finds</h2>
            <Link className="btn btn-ghost btn-sm" to="/items">
              View all
            </Link>
          </div>
          {data.recentItems.length === 0 ? (
            <EmptyState title="No items logged yet" />
          ) : (
            <ul className="activity-list">
              {data.recentItems.map((item) => (
                <li key={item.id}>
                  <Link to={`/items/${item.id}`}>{item.title}</Link>
                  <Badge kind={trailBadge(item.status)}>{item.status}</Badge>
                  <span className="muted">{item.finder_name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
