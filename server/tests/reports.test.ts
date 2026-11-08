import { describe, expect, it } from 'vitest';
import { app, createReport, createSession, daysAgo, req } from './helpers';
import request from 'supertest';

describe('lost reports', () => {
  it('requires authentication on every endpoint', async () => {
    const anon = (path: string, method: 'get' | 'post' | 'patch' = 'get') =>
      request(app)[method](path).set('X-Requested-With', 'XMLHttpRequest');
    expect((await anon('/api/reports')).status).toBe(401);
    expect(
      (
        await anon('/api/reports', 'post').send({
          title: 'Anon report',
          description: 'An anonymous attempt that must not persist.',
          category: 'keys',
          locationLastSeen: 'Platform 1',
          lostOn: daysAgo(1)
        })
      ).status
    ).toBe(401);
  });

  it('creates a report with validation and records a created event', async () => {
    const { cookie } = await createSession('member', 'rep-create');

    const bad = await req(cookie).post('/api/reports').send({
      title: 'x',
      description: 'too short',
      category: 'keys',
      locationLastSeen: 'Platform 1',
      lostOn: daysAgo(1)
    });
    expect(bad.status).toBe(400);

    const future = await req(cookie).post('/api/reports').send({
      title: 'Future loss',
      description: 'Dating a report in the future should be refused.',
      category: 'phone',
      locationLastSeen: 'Platform 1',
      lostOn: daysAgo(-3)
    });
    expect(future.status).toBe(400);
    // Zod rejects it before the handler; the issue is attached as detail.
    const futureIssues = future.body.error.details as { path: string; message: string }[] | undefined;
    expect(JSON.stringify(futureIssues ?? future.body.error)).toMatch(/future/i);

    const badCategory = await req(cookie).post('/api/reports').send({
      title: 'Odd category',
      description: 'The category must come from the published enum.',
      category: 'spaceship',
      locationLastSeen: 'Platform 1',
      lostOn: daysAgo(1)
    });
    expect(badCategory.status).toBe(400);

    const created = await createReport(cookie, { title: 'Blue rucksack' });
    expect(created.status).toBe('open');

    const detail = await req(cookie).get(`/api/reports/${created.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.title).toBe('Blue rucksack');
    expect(detail.body.data.events).toHaveLength(1);
    expect(detail.body.data.events[0]).toMatchObject({ type: 'created', to_value: 'open' });
  });

  it('supports list filters: status, category, q and pagination', async () => {
    const { cookie } = await createSession('member', 'rep-filters');
    await createReport(cookie, { title: 'Black phone case', category: 'phone' });
    await createReport(cookie, { title: 'Cabin keys', category: 'keys' });
    await createReport(cookie, { title: 'Leather wallet', category: 'wallet' });

    const phones = await req(cookie).get('/api/reports?status=open&category=phone');
    expect(phones.status).toBe(200);
    expect(phones.body.data.length).toBeGreaterThanOrEqual(1);
    expect(phones.body.data.every((r: { category: string }) => r.category === 'phone')).toBe(true);

    const search = await req(cookie).get('/api/reports?q=cabin');
    expect(search.status).toBe(200);
    expect(search.body.data).toHaveLength(1);
    expect(search.body.data[0].title).toBe('Cabin keys');

    const paged = await req(cookie).get('/api/reports?page=1&pageSize=2');
    expect(paged.status).toBe(200);
    expect(paged.body.data.length).toBeLessThanOrEqual(2);
    expect(paged.body.meta).toMatchObject({ page: 1, pageSize: 2 });
    expect(paged.body.meta.total).toBeGreaterThanOrEqual(3);

    const badPage = await req(cookie).get('/api/reports?page=0');
    expect(badPage.status).toBe(400);
  });

  it('members see only their own reports even in list results', async () => {
    const alice = await createSession('member', 'rep-alice');
    const bob = await createSession('member', 'rep-bob');
    const mine = await createReport(alice.cookie, { title: 'Alice passport wallet' });

    const bobList = await req(bob.cookie).get('/api/reports');
    expect(bobList.status).toBe(200);
    expect(bobList.body.data.find((r: { id: string }) => r.id === mine.id)).toBeUndefined();

    // scope=all is staff-only
    expect((await req(bob.cookie).get('/api/reports?scope=all')).status).toBe(403);

    // staff can flip to everyone's board
    const staff = await createSession('staff', 'rep-staff');
    const all = await req(staff.cookie).get('/api/reports?scope=all');
    expect(all.status).toBe(200);
    expect(all.body.data.find((r: { id: string }) => r.id === mine.id)).toBeDefined();
  });

  it('owner edits content while open; closed reports are frozen', async () => {
    const { cookie } = await createSession('member', 'rep-edit');
    const report = await createReport(cookie, { title: 'Original title here' });

    const edited = await req(cookie)
      .patch(`/api/reports/${report.id}`)
      .send({ title: 'Updated title here', locationLastSeen: 'Bay 4' });
    expect(edited.status).toBe(200);
    expect(edited.body.data.title).toBe('Updated title here');

    const close = await req(cookie).patch(`/api/reports/${report.id}`).send({ status: 'closed' });
    expect(close.status).toBe(200);
    expect(close.body.data.status).toBe('closed');
    expect(close.body.data.events).toHaveLength(2);
    expect(close.body.data.events[1]).toMatchObject({
      type: 'status_changed',
      from_value: 'open',
      to_value: 'closed'
    });

    // Same-status patch is a conflict, not a silent no-op.
    const repeat = await req(cookie).patch(`/api/reports/${report.id}`).send({ status: 'closed' });
    expect(repeat.status).toBe(409);

    // Content edits after close are refused.
    const frozen = await req(cookie).patch(`/api/reports/${report.id}`).send({ title: 'Too late to edit' });
    expect(frozen.status).toBe(409);

    // Reopen (staff-only path is exercised in dashboard/claims; owner may reopen too).
    const reopen = await req(cookie).patch(`/api/reports/${report.id}`).send({ status: 'open' });
    expect(reopen.status).toBe(200);
    expect(reopen.body.data.status).toBe('open');
  });

  it("blocks non-owners from editing someone else's report", async () => {
    const owner = await createSession('member', 'rep-owner');
    const other = await createSession('member', 'rep-other');
    const staff = await createSession('staff', 'rep-staff2');
    const report = await createReport(owner.cookie);

    expect(
      (await req(other.cookie).patch(`/api/reports/${report.id}`).send({ title: 'Hijacked title' })).status
    ).toBe(404);
    // Staff may close/reopen, but may not rewrite the reporter's content.
    const staffEdit = await req(staff.cookie)
      .patch(`/api/reports/${report.id}`)
      .send({ title: 'Staff rewrite attempt' });
    expect(staffEdit.status).toBe(403);
    const staffClose = await req(staff.cookie).patch(`/api/reports/${report.id}`).send({ status: 'closed' });
    expect(staffClose.status).toBe(200);
  });

  it('validates ids so garbage never reaches the database as a 500', async () => {
    const { cookie } = await createSession('member', 'rep-ids');
    expect((await req(cookie).get('/api/reports/not-a-uuid')).status).toBe(400);
    expect((await req(cookie).patch('/api/reports/not-a-uuid').send({ status: 'closed' })).status).toBe(400);
    // `/reports/events` is parsed as an :id param and must fail uuid validation, not 500.
    expect((await req(cookie).get('/api/reports/events')).status).toBe(400);
  });

  it('exposes the event trail endpoint for the reporter', async () => {
    const { cookie } = await createSession('member', 'rep-events');
    const report = await createReport(cookie);
    await req(cookie).patch(`/api/reports/${report.id}`).send({ status: 'closed' });

    const events = await req(cookie).get(`/api/reports/${report.id}/events`);
    expect(events.status).toBe(200);
    expect(events.body.data).toHaveLength(2);
    expect(events.body.data.map((e: { type: string }) => e.type)).toEqual(['created', 'status_changed']);
  });
});
