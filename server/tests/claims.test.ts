import { describe, expect, it } from 'vitest';
import { createItem, createSession, req } from './helpers';

const WHY = 'Mine has the same scratch on the lid and my keys still inside.';

describe('claims', () => {
  it('files a claim and records the trail events', async () => {
    const finder = await createSession('staff', 'clm-finder');
    const claimant = await createSession('member', 'clm-claimant');
    const item = await createItem(finder.cookie);

    const created = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: WHY });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('pending');
    expect(created.body.data.events).toHaveLength(1);
    expect(created.body.data.events[0]).toMatchObject({ type: 'claim_submitted', to_value: 'pending' });

    const detail = await req(claimant.cookie).get(`/api/claims/${created.body.data.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ item_title: item.title, claimant_name: claimant.user.displayName });
  });

  it('validates the claim message', async () => {
    const finder = await createSession('staff', 'clm-v-finder');
    const claimant = await createSession('member', 'clm-v-claimant');
    const item = await createItem(finder.cookie);

    const short = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'mine' });
    expect(short.status).toBe(400);

    const noHeader = await req(claimant.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: 'x'.repeat(1001) });
    expect(noHeader.status).toBe(400);
  });

  it('refuses claims from staff (the desk does not file claims)', async () => {
    const finder = await createSession('staff', 'clm-staff-finder');
    const otherStaff = await createSession('staff', 'clm-other-staff');
    const item = await createItem(finder.cookie);

    const res = await req(otherStaff.cookie)
      .post(`/api/items/${item.id}/claims`)
      .send({ message: WHY });
    expect(res.status).toBe(403);
  });

  it('the finder cannot claim their own find', async () => {
    const finder = await createSession('member', 'clm-self');
    const item = await createItem(finder.cookie);
    const res = await req(finder.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/logged yourself/i);
  });

  it('only available items can be claimed (claimed/returned → 409)', async () => {
    const finder = await createSession('staff', 'clm-avail-finder');
    const claimant = await createSession('member', 'clm-avail-claimant');
    const second = await createSession('member', 'clm-avail-second');
    const item = await createItem(finder.cookie);

    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(claim.status).toBe(201);
    await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'approved', decisionNote: 'Keys matched the description.' });

    const after = await req(second.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(after.status).toBe(409);
    expect(after.body.error.message).toMatch(/already claimed/i);
  });

  it('enforces the 30-day claim window against the server clock', async () => {
    const finder = await createSession('staff', 'clm-window-finder');
    const claimant = await createSession('member', 'clm-window-claimant');
    const item = await createItem(finder.cookie, { foundOn: '2025-01-01' });

    const res = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/claim window/i);
  });

  it('one pending claim per item: a second member is refused while the first is pending', async () => {
    const finder = await createSession('staff', 'clm-pending-finder');
    const first = await createSession('member', 'clm-pending-first');
    const rival = await createSession('member', 'clm-pending-rival');
    const item = await createItem(finder.cookie);

    const a = await req(first.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(a.status).toBe(201);

    const b = await req(rival.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(b.status).toBe(409);
    expect(b.body.error.message).toMatch(/already claiming|someone else/i);

    // Once the first claim is withdrawn, the slot frees up.
    await req(first.cookie).patch(`/api/claims/${a.body.data.id}`).send({ status: 'withdrawn' });
    const c = await req(rival.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(c.status).toBe(201);
  });

  it('one claim per member per item, ever (unique pair → 409)', async () => {
    const finder = await createSession('staff', 'clm-once-finder');
    const claimant = await createSession('member', 'clm-once-claimant');
    const item = await createItem(finder.cookie);

    const first = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(first.status).toBe(201);
    await req(claimant.cookie).patch(`/api/claims/${first.body.data.id}`).send({ status: 'withdrawn' });

    const again = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/already claimed/i);
  });

  it('staff decide with a required note; approval flips the item to claimed atomically', async () => {
    const finder = await createSession('staff', 'clm-dec-finder');
    const claimant = await createSession('member', 'clm-dec-claimant');
    const item = await createItem(finder.cookie);
    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });

    // No note → 400
    const noNote = await req(finder.cookie).patch(`/api/claims/${claim.body.data.id}`).send({ status: 'approved' });
    expect(noNote.status).toBe(400);

    const approve = await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'approved', decisionNote: 'Keys matched, owner verified at desk.' });
    expect(approve.status).toBe(200);
    expect(approve.body.data).toMatchObject({ status: 'approved', decided_by: finder.user.id });
    expect(approve.body.data.decided_at).not.toBeNull();
    expect(approve.body.data.events.map((e: { type: string }) => e.type)).toEqual([
      'claim_submitted',
      'claim_approved'
    ]);

    const itemAfter = await req(finder.cookie).get(`/api/items/${item.id}`);
    expect(itemAfter.body.data.status).toBe('claimed');
    expect(itemAfter.body.data.events.map((e: { type: string }) => e.type)).toEqual([
      'created',
      'claim_submitted',
      'status_changed',
      'claim_approved'
    ]);

    // A decided claim is final: re-deciding is a 409.
    const again = await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'rejected', decisionNote: 'Changed my mind later.' });
    expect(again.status).toBe(409);
  });

  it('rejection keeps the item claimable and records the note', async () => {
    const finder = await createSession('staff', 'clm-rej-finder');
    const claimant = await createSession('member', 'clm-rej-claimant');
    const rival = await createSession('member', 'clm-rej-rival');
    const item = await createItem(finder.cookie);
    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });

    const reject = await req(finder.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'rejected', decisionNote: 'Description did not match the item.' });
    expect(reject.status).toBe(200);
    expect(reject.body.data.status).toBe('rejected');

    const itemAfter = await req(finder.cookie).get(`/api/items/${item.id}`);
    expect(itemAfter.body.data.status).toBe('available');

    // The rejection freed the pending slot for the next claimant.
    const next = await req(rival.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    expect(next.status).toBe(201);
  });

  it('members cannot decide claims (403), even their own', async () => {
    const finder = await createSession('staff', 'clm-rb-finder');
    const claimant = await createSession('member', 'clm-rb-claimant');
    const item = await createItem(finder.cookie);
    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });

    const selfApprove = await req(claimant.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'approved', decisionNote: 'I approve myself.' });
    expect(selfApprove.status).toBe(403);
  });

  it('only the claimant may withdraw, and only while pending', async () => {
    const finder = await createSession('staff', 'clm-wd-finder');
    const claimant = await createSession('member', 'clm-wd-claimant');
    const rival = await createSession('member', 'clm-wd-rival');
    const item = await createItem(finder.cookie);

    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });
    const strangerWithdraw = await req(rival.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'withdrawn' });
    expect(strangerWithdraw.status).toBe(404);

    const withdraw = await req(claimant.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'withdrawn' });
    expect(withdraw.status).toBe(200);
    expect(withdraw.body.data.status).toBe('withdrawn');

    const twice = await req(claimant.cookie)
      .patch(`/api/claims/${claim.body.data.id}`)
      .send({ status: 'withdrawn' });
    expect(twice.status).toBe(409);
  });

  it('claim list scoping: members see their own, staff see all', async () => {
    const finder = await createSession('staff', 'clm-list-finder');
    const claimant = await createSession('member', 'clm-list-claimant');
    const stranger = await createSession('member', 'clm-list-stranger');
    const item = await createItem(finder.cookie);
    const claim = await req(claimant.cookie).post(`/api/items/${item.id}/claims`).send({ message: WHY });

    const mine = await req(claimant.cookie).get('/api/claims?scope=mine');
    expect(mine.status).toBe(200);
    expect(mine.body.data.find((c: { id: string }) => c.id === claim.body.data.id)).toBeDefined();

    const strangerList = await req(stranger.cookie).get('/api/claims');
    expect(strangerList.body.data.find((c: { id: string }) => c.id === claim.body.data.id)).toBeUndefined();

    const staffAll = await req(finder.cookie).get('/api/claims?scope=all');
    expect(staffAll.body.data.find((c: { id: string }) => c.id === claim.body.data.id)).toBeDefined();

    const filtered = await req(finder.cookie).get('/api/claims?scope=all&status=pending');
    expect(filtered.body.data.every((c: { status: string }) => c.status === 'pending')).toBe(true);
  });
});
