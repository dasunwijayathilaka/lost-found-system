import request from 'supertest';
import { createApp } from '../app';
import { query } from '../db/pool';
import { hashPassword } from '../lib/password';
import type { Role } from '../modules/auth/types';

export const app = createApp({ rateLimitAuth: 100000, rateLimitApi: 1000000 });

let counter = 0;
export function nextId(prefix = 'x'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  role: Role;
  displayName: string;
}

export async function createUser(role: Role, label = 'user'): Promise<TestUser> {
  const email = `${label}-${nextId()}@lostfound.test.local`;
  const password = 'TestPass!2345';
  const displayName = `${label}-${counter}`;
  const hash = await hashPassword(password);
  const result = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email, hash, displayName, role]
  );
  return { id: result.rows[0].id, email, password, role, displayName };
}

export async function login(user: TestUser): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .set('X-Requested-With', 'XMLHttpRequest')
    .send({ email: user.email, password: user.password });
  if (res.status !== 201) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

export async function createSession(role: Role, label = 'user') {
  const user = await createUser(role, label);
  const cookie = await login(user);
  return { user, cookie };
}

/** Authenticated request helper (also satisfies the CSRF custom-header rule). */
export function req(cookie?: string) {
  const builder = request(app);
  const make = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => (path: string) => {
    const test = builder[method](path);
    if (cookie) test.set('Cookie', cookie);
    test.set('X-Requested-With', 'XMLHttpRequest');
    return test;
  };
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}

/** Files a lost report through the public API. */
export async function createReport(
  cookie: string,
  options: { title?: string; category?: string; location?: string; lostOn?: string; description?: string } = {}
) {
  const res = await req(cookie).post('/api/reports').send({
    title: options.title ?? `Report ${nextId('r')}`,
    description: options.description ?? 'A descriptive note about the lost possession.',
    category: options.category ?? 'keys',
    locationLastSeen: options.location ?? 'Platform 2',
    lostOn: options.lostOn ?? daysAgo(1)
  });
  if (res.status !== 201) throw new Error(`createReport failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; status: string; title: string };
}

/** Logs a found item through the public API. */
export async function createItem(
  cookie: string,
  options: { title?: string; category?: string; location?: string; foundOn?: string; description?: string } = {}
) {
  const res = await req(cookie).post('/api/items').send({
    title: options.title ?? `Item ${nextId('i')}`,
    description: options.description ?? 'Found property with distinctive markings inside.',
    category: options.category ?? 'wallet',
    locationFound: options.location ?? 'Lost property office',
    foundOn: options.foundOn ?? daysAgo(1)
  });
  if (res.status !== 201) throw new Error(`createItem failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; status: string; title: string };
}

/** Files a claim on an item as the given member. */
export async function createClaim(
  cookie: string,
  itemId: string,
  options: { message?: string; lostReportId?: string } = {}
) {
  const res = await req(cookie)
    .post(`/api/items/${itemId}/claims`)
    .send({
      message: options.message ?? 'Mine has the same scratch on the lid and my keys inside.',
      ...(options.lostReportId ? { lostReportId: options.lostReportId } : {})
    });
  if (res.status !== 201) throw new Error(`createClaim failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; status: string };
}

/** YYYY-MM-DD offset from today (negative = past). */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}
