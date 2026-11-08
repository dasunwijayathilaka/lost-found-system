import { describe, expect, it } from 'vitest';
import { app, createItem, createSession, createReport, daysAgo, req } from './helpers';
import request from 'supertest';

describe('found items', () => {
  it('requires authentication on every endpoint', async () => {
    expect((await request(app).get('/api/items').set('X-Requested-With', 'XMLHttpRequest')).status).toBe(401);
    const post = await request(app)
      .post('/api/items')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        title: 'Anon find',
        description: 'An anonymous attempt that must not persist.',
        category: 'keys',
        locationFound: 'Bay 3',
        foundOn: daysAgo(1)
      });
    expect(post.status).toBe(401);
  });

  it('logs an item with validation and records the created event', async () => {
    const { cookie } = await createSession('member', 'itm-create');

    const short = await req(cookie).post('/api/items').send({
      title: 'x',
      description: 'too short',
      category: 'keys',
      locationFound: 'Bay 3',
      foundOn: daysAgo(1)
    });
    expect(short.status).toBe(400);

    const future = await req(cookie).post('/api/items').send({
      title: 'Tomorrow find',
      description: 'Items cannot be found in the future.',
      category: 'phone',
      locationFound: 'Bay 3',
      foundOn: daysAgo(-2)
    });
    expect(future.status).toBe(400);

    const created = await createItem(cookie, { title: 'Found bicycle key' });
    expect(created.status).toBe('available');

    const detail = await req(cookie).get(`/api/items/${created.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.events).toHaveLength(1);
    expect(detail.body.data.claims).toEqual([]);
  });

  it('the board is shared: everyone sees items, scope=mine narrows to own finds', async () => {
    const finder = await createSession('member', 'itm-finder');
    const other = await createSession('member', 'itm-other');
    const mine = await createItem(finder.cookie, { title: 'Shared umbrella find' });

    const board = await req(other.cookie).get('/api/items');
    expect(board.status).toBe(200);
    expect(board.body.data.find((i: { id: string }) => i.id === mine.id)).toBeDefined();

    const scoped = await req(other.cookie).get('/api/items?scope=mine');
    expect(scoped.status).toBe(200);
    expect(scoped.body.data.find((i: { id: string }) => i.id === mine.id)).toBeUndefined();

    // Members never see claim counters (desk bookkeeping).
    expect(scoped.body.data.every((i: { claim_count?: number }) => i.claim_count === undefined)).toBe(true);
    const staff = await createSession('staff', 'itm-staff');
    const staffBoard = await req(staff.cookie).get('/api/items');
    expect(staffBoard.body.data.every((i: { claim_count?: number }) => typeof i.claim_count === 'number')).toBe(
      true
    );
  });

  it('supports filters and pagination on the board', async () => {
    const { cookie } = await createSession('member', 'itm-filters');
    await createItem(cookie, { title: 'Steel padlock found', category: 'keys' });
    await createItem(cookie, { title: 'Reading glasses found', category: 'other' });

    const keys = await req(cookie).get('/api/items?category=keys&status=available');
    expect(keys.status).toBe(200);
    expect(keys.body.data.length).toBeGreaterThanOrEqual(1);
    expect(keys.body.data.every((i: { category: string }) => i.category === 'keys')).toBe(true);

    const search = await req(cookie).get('/api/items?q=padlock');
    expect(search.status).toBe(200);
    expect(search.body.data).toHaveLength(1);

    const paged = await req(cookie).get('/api/items?page=1&pageSize=2');
    expect(paged.body.meta.pageSize).toBe(2);
    expect(paged.body.data.length).toBeLessThanOrEqual(2);
  });

  it('only the finder may edit content, and only while available', async () => {
    const finder = await createSession('member', 'itm-finder2');
    const stranger = await createSession('member', 'itm-stranger');
    const staff = await createSession('staff', 'itm-staff2');
    const item = await createItem(finder.cookie, { title: 'Water bottle found' });

    // Stranger cannot even read-modify: 404 for edit attempts? No — the board is
    // readable by all, but content edits are finder-only (403).
    const strangerEdit = await req(stranger.cookie)
      .patch(`/api/items/${item.id}`)
      .send({ title: 'Hijacked bottle' });
    expect(strangerEdit.status).toBe(403);

    const staffEdit = await req(staff.cookie).patch(`/api/items/${item.id}`).send({ title: 'Staff rewrite' });
    expect(staffEdit.status).toBe(403);

    const ok = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ locationFound: 'Shelf B' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.location_found).toBe('Shelf B');
  });

  it('status rules: direct claim, illegal moves and same-status are all 409; staff handover works', async () => {
    const finder = await createSession('staff', 'itm-status-finder');
    const member = await createSession('member', 'itm-status-member');
    const item = await createItem(finder.cookie);

    // available -> claimed directly is refused (only a claim approval may do it)
    const direct = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ status: 'claimed' });
    expect(direct.status).toBe(409);

    // available -> returned skips the claim step: refused
    const skip = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ status: 'returned' });
    expect(skip.status).toBe(409);

    // same-status move is a conflict, not a no-op
    const same = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ status: 'available' });
    expect(same.status).toBe(409);

    // a member cannot change status at all
    const memberStatus = await req(member.cookie).patch(`/api/items/${item.id}`).send({ status: 'returned' });
    expect(memberStatus.status).toBe(403);

    // approve a claim -> available to claimed happens inside the claim flow
    const claim = await req(member.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'Mine has the same scratch and my keys inside.' });
    expect(claim.status).toBe(201);
    const approve = await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'approved', decisionNote: 'Description matched exactly.' });
    expect(approve.status).toBe(200);

    const afterApprove = await req(finder.cookie).get(`/api/items/${item.id}`);
    expect(afterApprove.body.data.status).toBe('claimed');
    expect(afterApprove.body.data.claims[0]).toMatchObject({ status: 'approved' });

    // claimed -> returned is the staff handover
    const handover = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ status: 'returned' });
    expect(handover.status).toBe(200);
    expect(handover.body.data.status).toBe('returned');

    // returned is terminal
    const terminal = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ status: 'available' });
    expect(terminal.status).toBe(409);
  });

  it('content edits freeze once a claim has been approved', async () => {
    const finder = await createSession('staff', 'itm-freeze-finder');
    const claimant = await createSession('member', 'itm-freeze-claimant');
    const item = await createItem(finder.cookie, { title: 'Frozen laptop bag' });

    const claim = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'My laptop sticker is on the front pocket still.' });
    expect(claim.status).toBe(201);
    await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'approved', decisionNote: 'Sticker description matched.' });

    const edit = await req(finder.cookie).patch(`/api/items/${item.id}`).send({ title: 'Too late rename' });
    expect(edit.status).toBe(409);
  });

  it('rejects invalid ids and unknown ids without 500s', async () => {
    const { cookie } = await createSession('member', 'itm-ids');
    expect((await req(cookie).get('/api/items/not-a-uuid')).status).toBe(400);
    expect((await req(cookie).patch('/api/items/not-a-uuid').send({ status: 'returned' })).status).toBe(400);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await req(cookie).get(`/api/items/${unknown}`)).status).toBe(404);
    expect((await req(cookie).get(`/api/items/${unknown}/events`)).status).toBe(404);
  });

  it('links a claim to one of the caller’s own open lost reports (404 otherwise)', async () => {
    const finder = await createSession('staff', 'itm-link-finder');
    const claimant = await createSession('member', 'itm-link-claimant');
    const stranger = await createSession('member', 'itm-link-stranger');
    const item = await createItem(finder.cookie);

    const foreignReport = await createReport(stranger.cookie, { title: 'Stranger lost report' });
    const notMine = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'Linking someone elses report should 404.', lostReportId: foreignReport.id });
    expect(notMine.status).toBe(404);

    const own = await createReport(claimant.cookie, { title: 'My matching lost report' });
    const ok = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'Linked to my own open lost report.', lostReportId: own.id });
    expect(ok.status).toBe(201);

    // A closed report cannot be linked.
    const otherItem = await createItem(finder.cookie);
    await req(claimant.cookie).patch(`/api/reports/${own.id}`).send({ status: 'closed' });
    const closed = await req(claimant.cookie)
      .post(`/api/items/${otherItem.id}/claims`)
      .send({ message: 'Linking a closed report should be refused.', lostReportId: own.id });
    expect(closed.status).toBe(409);
  });
});
