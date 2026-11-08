import { describe, expect, it } from 'vitest';
import { app, createItem, createReport, createSession, req } from './helpers';
import request from 'supertest';

describe('dashboard', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/dashboard').set('X-Requested-With', 'XMLHttpRequest');
    expect(res.status).toBe(401);
  });

  it('serves a personal scope for members and the network scope for staff', async () => {
    const member = await createSession('member', 'dash-member');
    await createReport(member.cookie, { title: 'My lost headphones', category: 'other' });
    await createItem(member.cookie, { title: 'My found charger', category: 'other' });

    const personal = await req(member.cookie).get('/api/dashboard');
    expect(personal.status).toBe(200);
    expect(personal.body.data.scope).toBe('personal');
    expect(personal.body.data.reports.total).toBeGreaterThanOrEqual(1);
    expect(personal.body.data.items.total).toBeGreaterThanOrEqual(1);
    expect(personal.body.data.claims).toMatchObject({ total: 0, pending: 0 });
    expect(Array.isArray(personal.body.data.recentReports)).toBe(true);
    expect(Array.isArray(personal.body.data.pendingClaims)).toBe(true);

    const staff = await createSession('staff', 'dash-staff');
    const network = await req(staff.cookie).get('/api/dashboard');
    expect(network.status).toBe(200);
    expect(network.body.data.scope).toBe('network');
    // The staff view is network-wide, so it cannot be smaller than one member's own.
    expect(network.body.data.reports.total).toBeGreaterThanOrEqual(personal.body.data.reports.total);
  });

  it('members never see other people pending claims in their queue', async () => {
    const finder = await createSession('staff', 'dash-finder');
    const claimant = await createSession('member', 'dash-claimant');
    const bystander = await createSession('member', 'dash-bystander');
    const item = await createItem(finder.cookie);
    await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'Mine has the same scratch and my keys inside.' });

    const staffDash = await req(finder.cookie).get('/api/dashboard');
    expect(staffDash.body.data.pendingClaims.length).toBeGreaterThanOrEqual(1);

    const bystanderDash = await req(bystander.cookie).get('/api/dashboard');
    expect(bystanderDash.body.data.pendingClaims).toHaveLength(0);
    expect(bystanderDash.body.data.claims.pending).toBe(0);

    const claimantDash = await req(claimant.cookie).get('/api/dashboard');
    expect(claimantDash.body.data.claims.pending).toBe(1);
    expect(claimantDash.body.data.pendingClaims).toHaveLength(1);
    expect(claimantDash.body.data.pendingClaims[0]).toMatchObject({ item_title: item.title });
  });

  it('reports category mix and oldest-available holding age', async () => {
    const staff = await createSession('staff', 'dash-mix');
    await createReport(staff.cookie, { title: 'Lost glasses case', category: 'other' });
    await createItem(staff.cookie, { title: 'Waiting umbrella', foundOn: '2026-10-01' });

    const dash = await req(staff.cookie).get('/api/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.data.lostByCategory.length).toBeGreaterThanOrEqual(1);
    expect(dash.body.data.lostByCategory[0]).toHaveProperty('category');
    expect(dash.body.data.lostByCategory[0]).toHaveProperty('count');
    expect(dash.body.data.foundByCategory.length).toBeGreaterThanOrEqual(1);
    expect(typeof dash.body.data.oldestAvailableDays).toBe('number');
    expect(dash.body.data.oldestAvailableDays).toBeGreaterThanOrEqual(19);
  });

  it('publishes the category enum so the client never hardcodes it', async () => {
    const { cookie } = await createSession('member', 'dash-meta');
    const res = await req(cookie).get('/api/meta/categories');
    expect(res.status).toBe(200);
    expect(res.body.data).toContain('keys');
    expect(res.body.data).toContain('wallet');
    expect(res.body.data).toHaveLength(9);

    const anon = await request(app).get('/api/meta/categories');
    expect(anon.status).toBe(401);
  });
});
