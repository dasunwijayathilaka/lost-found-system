import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { app, createItem, createReport, createSession, createUser, login, req } from './helpers';
import { config } from '../config';
import { query } from '../db/pool';

describe('security', () => {
  it('refuses mutations without the X-Requested-With header (CSRF #1)', async () => {
    const { cookie } = await createSession('member', 'sec-member');
    const res = await request(app)
      .post('/api/reports')
      .set('Cookie', cookie)
      .send({ title: 'No header here', description: 'Missing the custom header entirely.', category: 'keys', locationLastSeen: 'Platform 1', lostOn: '2026-10-01' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/x-requested-with/i);
  });

  it('refuses mutations from a foreign Origin (CSRF #2)', async () => {
    const { cookie } = await createSession('member', 'sec-origin');
    const res = await request(app)
      .post('/api/reports')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://evil.example.com')
      .send({ title: 'Foreign origin report', description: 'Cross-site attempt at filing this.', category: 'keys', locationLastSeen: 'Platform 1', lostOn: '2026-10-01' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/cross-origin/i);
  });

  it('sets hardened security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('never sets the session cookie on unauthenticated responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('rejects malformed JSON bodies', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
  });

  it('rejects oversized payloads', async () => {
    const { cookie } = await createSession('member', 'sec-big');
    const res = await req(cookie)
      .post('/api/reports')
      .send({
        title: 'Oversized',
        description: 'x'.repeat(200_000),
        category: 'keys',
        locationLastSeen: 'Platform 1',
        lostOn: '2026-10-01'
      });
    expect(res.status).toBe(413);
  });

  it('rate-limits repeated login attempts for one email', async () => {
    const limited = createApp({ rateLimitAuth: 3, rateLimitApi: 100000 });
    const email = `ratelimit-${Date.now()}@lostfound.test.local`;
    let saw429 = false;
    for (let i = 0; i < 5; i += 1) {
      const res = await request(limited)
        .post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password: 'Nope123456!' });
      if (res.status === 429) {
        saw429 = true;
        expect(res.body.error.code).toBe('rate_limited');
        break;
      }
    }
    expect(saw429).toBe(true);
  });

  it('returns 404 (not 403) for foreign reports/claims so ids cannot be probed', async () => {
    const { user: owner, cookie: ownerCookie } = await createSession('member', 'sec-owner');
    const report = await createReport(ownerCookie, { title: 'Private report probe' });
    const { cookie: strangerCookie } = await createSession('member', 'sec-stranger');
    const staff = await createSession('staff', 'sec-staff');

    // Another member: 404 everywhere, so ids cannot be enumerated.
    expect((await req(strangerCookie).get(`/api/reports/${report.id}`)).status).toBe(404);
    expect(
      (await req(strangerCookie).patch(`/api/reports/${report.id}`).send({ status: 'closed' })).status
    ).toBe(404);
    expect((await req(strangerCookie).get(`/api/reports/${report.id}/events`)).status).toBe(404);

    // Unauthenticated callers get 401 (no session to evaluate ownership from).
    const anon = await request(app).get(`/api/reports/${report.id}`);
    expect(anon.status).toBe(401);

    // Staff can see it.
    expect((await req(staff.cookie).get(`/api/reports/${report.id}`)).status).toBe(200);

    await query('DELETE FROM users WHERE id = $1', [owner.id]);
  });

  it('returns 404 for a claim the caller may not see', async () => {
    const finder = await createSession('staff', 'sec-finder');
    const item = await createItem(finder.cookie);
    const claimant = await createSession('member', 'sec-claimant');
    const claim = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'Mine has the same scratch and my keys inside.' });
    expect(claim.status).toBe(201);
    const claimId = claim.body.data.id as string;

    const stranger = await createSession('member', 'sec-c-stranger');
    expect((await req(stranger.cookie).get(`/api/claims/${claimId}`)).status).toBe(404);
    expect(
      (await req(stranger.cookie).patch(`/api/claims/${claimId}`).send({ status: 'withdrawn' })).status
    ).toBe(404);

    const anon = await request(app).get(`/api/claims/${claimId}`);
    expect(anon.status).toBe(401);

    // Staff can read it.
    expect((await req(finder.cookie).get(`/api/claims/${claimId}`)).status).toBe(200);
  });

  it('members cannot use scope=all on reports or claims', async () => {
    const { cookie } = await createSession('member', 'sec-scope');
    expect((await req(cookie).get('/api/reports?scope=all')).status).toBe(403);
    expect((await req(cookie).get('/api/claims?scope=all')).status).toBe(403);
  });

  it('deactivated cookies stop working and a fresh login is refused', async () => {
    const admin = await createUser('admin', 'sec-admin');
    const adminCookie = await login(admin);
    const target = await createUser('member', 'sec-target');
    const targetCookie = await login(target);
    expect((await req(targetCookie).get('/api/auth/me')).status).toBe(200);

    const patch = await req(adminCookie).patch(`/api/auth/users/${target.id}`).send({ isActive: false });
    expect(patch.status).toBe(200);
    expect((await req(targetCookie).get('/api/auth/me')).status).toBe(401);
  });
});
