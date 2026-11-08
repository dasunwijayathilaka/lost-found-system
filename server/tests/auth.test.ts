import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createUser, login, req } from './helpers';
import { query } from '../db/pool';

describe('auth', () => {
  it('logs in, exposes /me, and logs out', async () => {
    const user = await createUser('member', 'auth');
    const loginRes = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: user.email, password: user.password });
    expect(loginRes.status).toBe(201);
    expect(loginRes.body.data).toMatchObject({ email: user.email, role: 'member', displayName: user.displayName });
    expect(loginRes.body.data).not.toHaveProperty('password_hash');

    const cookies = (loginRes.headers['set-cookie'] ?? []) as unknown as string[];
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
    expect(cookies[0]).toContain('lost09_sid');
    expect(cookies[0].toLowerCase()).toContain('httponly');
    expect(cookies[0]).toContain('SameSite=Lax');

    const me = await req(cookie).get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ id: user.id, email: user.email });

    await req(cookie).post('/api/auth/logout').send({});
    expect((await req(cookie).get('/api/auth/me')).status).toBe(401);
  });

  it('rejects a wrong password and an unknown email with the same 401 message', async () => {
    const user = await createUser('member', 'auth-pw');
    const wrong = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: user.email, password: 'WrongPassword!999' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toMatch(/invalid email or password/i);

    const ghost = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: `ghost-${Date.now()}@lostfound.test.local`, password: 'Whatever123!' });
    expect(ghost.status).toBe(401);
    expect(ghost.body.error.message).toMatch(/invalid email or password/i);
  });

  it('validates the login body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: 'not-an-email', password: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('bad_request');
  });

  it('requires authentication for /me', async () => {
    const res = await request(app).get('/api/auth/me').set('X-Requested-With', 'XMLHttpRequest');
    expect(res.status).toBe(401);
  });

  it('deactivating an account revokes its live session immediately', async () => {
    const admin = await createUser('admin', 'auth-admin');
    const adminCookie = await login(admin);
    const target = await createUser('member', 'auth-target');
    const targetCookie = await login(target);

    expect((await req(targetCookie).get('/api/auth/me')).status).toBe(200);

    const patch = await req(adminCookie).patch(`/api/auth/users/${target.id}`).send({ isActive: false });
    expect(patch.status).toBe(200);
    expect(patch.body.data.isActive).toBe(false);

    expect((await req(targetCookie).get('/api/auth/me')).status).toBe(401);
    const relogin = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: target.email, password: target.password });
    expect(relogin.status).toBe(403);

    const sessions = await query('SELECT id FROM sessions WHERE user_id = $1', [target.id]);
    expect(sessions.rows).toHaveLength(0);
  });

  it('admins can create users; duplicates and weak passwords are refused', async () => {
    const admin = await createUser('admin', 'auth-admin2');
    const cookie = await login(admin);

    const created = await req(cookie).post('/api/auth/users').send({
      email: `new-${Date.now()}@lostfound.test.local`,
      password: 'StrongPass!22',
      displayName: 'New Member',
      role: 'member'
    });
    expect(created.status).toBe(201);
    const newId = created.body.data.id as string;

    const dup = await req(cookie).post('/api/auth/users').send({
      email: created.body.data.email,
      password: 'StrongPass!22',
      displayName: 'Duplicate',
      role: 'member'
    });
    expect(dup.status).toBe(409);

    const weak = await req(cookie).post('/api/auth/users').send({
      email: `weak-${Date.now()}@lostfound.test.local`,
      password: 'short',
      displayName: 'Weak Password',
      role: 'member'
    });
    expect(weak.status).toBe(400);

    await query('DELETE FROM users WHERE id = $1', [newId]);
  });

  it('non-admins cannot list or create users', async () => {
    const member = await createUser('member', 'auth-nope');
    const cookie = await login(member);
    expect((await req(cookie).get('/api/auth/users')).status).toBe(403);
    const res = await req(cookie).post('/api/auth/users').send({
      email: `x-${Date.now()}@lostfound.test.local`,
      password: 'StrongPass!22',
      displayName: 'Nope',
      role: 'admin'
    });
    expect(res.status).toBe(403);
  });

  it('admins cannot deactivate themselves or change their own role', async () => {
    const admin = await createUser('admin', 'auth-self');
    const cookie = await login(admin);
    const deact = await req(cookie).patch(`/api/auth/users/${admin.id}`).send({ isActive: false });
    expect(deact.status).toBe(400);
    const reRole = await req(cookie).patch(`/api/auth/users/${admin.id}`).send({ role: 'member' });
    expect(reRole.status).toBe(400);
  });
});
