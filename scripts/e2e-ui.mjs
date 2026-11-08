/**
 * Interactive browser E2E against the production build (port 3009).
 *
 * Lifecycle exercised through the real UI, end to end:
 *   member files a lost report -> edits it while open -> links it when claiming
 *   a found item -> closes it (trail shows both moves) -> member2 logs the find
 *   -> a rival member is refused while the claim is pending -> staff approves
 *   with a decision note (item flips to claimed) -> staff hands it over
 *   (returned) -> admin creates an account and deactivates it -> the deactivated
 *   account is refused at login -> member is route-guarded off /users.
 *
 * Every artefact carries a unique marker, and cleanup deletes only marker rows,
 * so a re-run never collides with (or destroys) the seeded dataset.
 *
 * Usage: node scripts/e2e-ui.mjs <baseURL>
 */
import { chromium } from 'playwright';

const baseURL = process.argv[2];
if (!baseURL) {
  console.error('Usage: node scripts/e2e-ui.mjs <baseURL>');
  process.exit(2);
}

const PASS = process.env.E2E_PASSWORD ?? 'LocalDemo!2026';
const NEW_PASS = 'E2EPassword!23';
const marker = `E2E${String(Date.now()).slice(-9)}`;
const newUserEmail = `${marker.toLowerCase()}@e2e.local`;
const reportTitle = `${marker} lost keys`;
const itemTitle = `${marker} found wallet`;

const report = { checks: [], consoleErrors: [], pageErrors: [], failedRequests: [], marker };
const failures = [];
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
    report.consoleErrors.push(m.text().slice(0, 200));
  }
});
page.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 200)));
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().includes('/api/auth/me')) {
    report.failedRequests.push(`${r.status()} ${r.url().replace(baseURL, '')}`);
  }
});

async function login(email, pass = PASS) {
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', email);
  await page.fill('#password', pass);
  await page.click('button[type="submit"]');
  try {
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  } catch {
    const banner = await page.locator('.alert-error').first().textContent().catch(() => '');
    throw new Error(`login as ${email} did not navigate: ${(banner ?? '').trim() || 'no error banner shown'}`);
  }
}
async function logout() {
  await page.click('button:has-text("Sign out")');
  await page.waitForURL(/\/login/, { timeout: 15000 });
}
/** Waits for a locator to appear; returns whether it did. */
async function eventually(locator, timeout = 10000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}
const today = new Date().toISOString().slice(0, 10);

try {
  /* ---------------- 0. admin: create the rival/observer account ---------- */
  await login('admin@lost.local');
  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  check('users page lists seeded accounts', await eventually(page.locator('tbody tr', { hasText: 'admin@lost.local' })));
  await page.click('#btn-new-user');
  await page.fill('.modal #displayName', `${marker} member`);
  await page.fill('.modal #email', newUserEmail);
  await page.fill('.modal #password', NEW_PASS);
  await page.selectOption('.modal #role', 'member');
  await page.click('.modal #btn-save-user');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  const createdRow = page.locator('tbody tr', { hasText: newUserEmail });
  check('created account appears in the list', await eventually(createdRow));
  await page.screenshot({ path: 'docs/screenshots/admin-users.png', fullPage: true });
  await logout();

  /* ---------------- 1. member: dashboard + file a lost report ------------- */
  await login('member@lost.local');
  check('member login lands on the personal dashboard', (await page.textContent('h1')).includes('My lost & found'));
  const mNav = await page.locator('.nav-link').allTextContents();
  check('member nav hides Users', !mNav.some((t) => t.includes('Users')), JSON.stringify(mNav));
  check('dashboard renders stat cards', (await page.locator('.stat-card').count()) >= 4);
  check('dashboard donut charts render', (await page.locator('.donut-wrap').count()) >= 1);
  await page.screenshot({ path: 'docs/screenshots/member-dashboard.png', fullPage: true });

  await page.goto(`${baseURL}/reports`, { waitUntil: 'networkidle' });
  await page.click('#btn-new-report');
  await page.fill('.modal #title', reportTitle);
  await page.fill('.modal #description', `${marker}: a keyring with three keys and a small red flashlight.`);
  await page.selectOption('.modal #category', 'keys');
  await page.fill('.modal #locationLastSeen', `${marker} bench near gate B`);
  await page.fill('.modal #lostOn', today);
  await page.click('.modal #btn-save-report');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  const reportRow = page.locator('tbody tr', { hasText: reportTitle });
  check('new report appears in the list', await eventually(reportRow));
  check('report row shows the open badge', (await reportRow.textContent()).includes('open'));
  await page.screenshot({ path: 'docs/screenshots/member-report-created.png', fullPage: true });

  /* ---------------- 2. member: detail + edit while open ------------------- */
  await reportRow.locator('a').first().click();
  await page.waitForSelector('.page-header h1', { timeout: 10000 });
  check('report detail shows the filed text', await eventually(page.locator('.detail-list', { hasText: marker })));
  check('owner sees Edit while open', await eventually(page.locator('#btn-edit-report')));
  check('trail records the created event', await eventually(page.locator('#event-trail li', { hasText: 'Created' })));
  await page.click('#btn-edit-report');
  await page.waitForSelector('.modal #form-edit-report', { timeout: 10000 });
  await page.fill('.modal #locationLastSeen', `${marker} bench near gate C`);
  await page.click('.modal #btn-save-edit');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('editing an open report confirms', await eventually(page.locator('.detail-list', { hasText: 'gate C' })));
  await page.screenshot({ path: 'docs/screenshots/member-report-detail.png', fullPage: true });

  /* ---------------- 3. member2: log the found item ------------------------ */
  await logout();
  await login('member2@lost.local');
  check('member2 lands on their dashboard', (await page.textContent('h1')).includes('My lost & found'));
  await page.goto(`${baseURL}/items`, { waitUntil: 'networkidle' });
  await page.click('#btn-new-item');
  await page.fill('.modal #title', itemTitle);
  await page.fill('.modal #description', `${marker}: brown leather wallet, bus pass visible in the flap.`);
  await page.selectOption('.modal #category', 'wallet');
  await page.fill('.modal #locationFound', `${marker} shelf by the counter`);
  await page.fill('.modal #foundOn', today);
  await page.click('.modal #btn-save-item');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  const itemRow = page.locator('tbody tr', { hasText: itemTitle });
  check('found item appears on the board', await eventually(itemRow));
  check('board row shows available', (await itemRow.textContent()).includes('available'));
  await page.screenshot({ path: 'docs/screenshots/member2-item-logged.png', fullPage: true });

  /* ---------------- 4. member: claim, linking the lost report ------------- */
  await logout();
  await login('member@lost.local');
  await page.goto(`${baseURL}/items?q=${marker}`, { waitUntil: 'networkidle' });
  await page.locator('tbody tr', { hasText: itemTitle }).locator('a').first().click();
  await page.waitForSelector('.page-header h1', { timeout: 10000 });
  check('member sees the claim button on an available find', await eventually(page.locator('#btn-claim')));
  await page.click('#btn-claim');
  await page.waitForSelector('.modal #form-claim', { timeout: 10000 });
  await page.fill('.modal #message', `${marker}: mine has the bus pass with my initials in the flap.`);
  // Link the open lost report as evidence (pick the option carrying the marker).
  const options = await page.locator('.modal #lostReportId option').allTextContents();
  const linked = options.find((t) => t.includes(marker));
  check('claim modal offers the open lost report', Boolean(linked), JSON.stringify(options));
  if (linked) await page.selectOption('.modal #lostReportId', { label: linked });
  await page.click('.modal #btn-file-claim');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('claim confirmation is shown', (await page.textContent('.alert-success')).includes('Claim filed'));

  await page.goto(`${baseURL}/claims`, { waitUntil: 'networkidle' });
  const claimRow = page.locator('tbody tr', { hasText: itemTitle });
  check('claims list shows the pending claim', await eventually(claimRow));
  check('claim row carries the pending badge', (await claimRow.textContent()).includes('pending'));
  check('claimant can withdraw while pending', await eventually(claimRow.locator('button', { hasText: 'Withdraw' })));
  await page.screenshot({ path: 'docs/screenshots/member-claims.png', fullPage: true });

  /* ---------------- 5. member: close the report --------------------------- */
  await page.goto(`${baseURL}/reports?q=${marker}`, { waitUntil: 'networkidle' });
  await page.locator('tbody tr', { hasText: reportTitle }).locator('a').first().click();
  await page.waitForSelector('#btn-close-report', { timeout: 10000 });
  await page.click('#btn-close-report');
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.click('.modal button:has-text("Close report")');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('report reaches closed', (await page.textContent('.page-header')).includes('closed'));
  check(
    'trail records both moves',
    (await page.locator('#event-trail li').count()) >= 2 &&
      (await page.locator('#event-trail li', { hasText: 'Status open → closed' }).count()) === 1
  );
  check('closed report hides Edit', !(await page.locator('#btn-edit-report').count()));
  await page.screenshot({ path: 'docs/screenshots/member-report-closed.png', fullPage: true });

  /* ---------------- 6. rival member: refused while pending ---------------- */
  await logout();
  await login(newUserEmail, NEW_PASS);
  check('new member is route-guarded off /users', await (async () => {
    await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    return (await page.textContent('h1')).includes('My lost & found');
  })(), page.url().replace(baseURL, ''));
  await page.goto(`${baseURL}/items?q=${marker}`, { waitUntil: 'networkidle' });
  await page.locator('tbody tr', { hasText: itemTitle }).locator('a').first().click();
  await page.waitForSelector('#btn-claim', { timeout: 10000 });
  await page.click('#btn-claim');
  await page.waitForSelector('.modal #form-claim', { timeout: 10000 });
  await page.fill('.modal #message', `${marker}: this is a rival claim that must be refused while pending.`);
  await page.click('.modal #btn-file-claim');
  await page.waitForSelector('.modal .alert-error', { timeout: 10000 });
  check(
    'rival claim is refused with a visible error inside the modal',
    (await page.textContent('.modal .alert-error')).toLowerCase().includes('claiming'),
    (await page.textContent('.modal .alert-error')).trim()
  );
  await page.screenshot({ path: 'docs/screenshots/rival-claim-refused.png', fullPage: true });
  await page.keyboard.press('Escape');

  /* ---------------- 7. staff: approve at the desk ------------------------- */
  await logout();
  await login('staff@lost.local');
  check('staff lands on the desk overview', (await page.textContent('h1')).includes('Desk overview'));
  check('staff sees the pending claim queue', await eventually(page.locator('tbody tr', { hasText: itemTitle })));
  await page.screenshot({ path: 'docs/screenshots/staff-dashboard.png', fullPage: true });

  await page.goto(`${baseURL}/items?q=${marker}`, { waitUntil: 'networkidle' });
  const staffItemRow = page.locator('tbody tr', { hasText: itemTitle });
  check('staff board row shows the pending claim counter', (await eventually(staffItemRow)) && (await staffItemRow.textContent()).includes('pending'));
  await staffItemRow.locator('a').first().click();
  await page.waitForSelector('.page-header h1', { timeout: 10000 });
  const decideBtn = page.locator('button', { hasText: 'Decide' }).first();
  check('staff gets a Decide action on the pending claim', await eventually(decideBtn));
  await decideBtn.click();
  await page.waitForSelector('.modal #form-decide', { timeout: 10000 });
  check('Approve is disabled until a decision note is written', await page.locator('#btn-approve-claim').isDisabled());
  await page.fill('.modal #decisionNote', `${marker}: bus pass initials matched the claimant's id.`);
  check('Approve enables once the note exists', !(await page.locator('#btn-approve-claim').isDisabled()));
  await page.click('#btn-approve-claim');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('approval confirmation is shown', (await page.textContent('.alert-success')).includes('approved'));
  check('item badge flips to claimed', await eventually(page.locator('.page-header .badge:has-text("claimed")')));
  check(
    'trail shows the atomic flip and the approval',
    (await page.locator('#event-trail li', { hasText: 'available → claimed' }).count()) === 1 &&
      (await page.locator('#event-trail li', { hasText: 'Claim approved' }).count()) === 1
  );
  await page.screenshot({ path: 'docs/screenshots/staff-approved.png', fullPage: true });

  /* ---------------- 8. staff: handover (claimed -> returned) -------------- */
  check('handover button appears once claimed', await eventually(page.locator('#btn-handover')));
  await page.click('#btn-handover');
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.click('.modal button:has-text("Mark returned")');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('item reaches returned', await eventually(page.locator('.page-header .badge:has-text("returned")')));
  check('returned item offers no further actions', !(await page.locator('#btn-handover').count()));
  await page.screenshot({ path: 'docs/screenshots/staff-returned.png', fullPage: true });

  // Filters on the board reflect the final state.
  await page.goto(`${baseURL}/items?status=returned&q=${marker}`, { waitUntil: 'networkidle' });
  check('returned filter keeps the item', await eventually(page.locator('tbody tr', { hasText: itemTitle })));
  await page.goto(`${baseURL}/items?status=available&q=${marker}`, { waitUntil: 'networkidle' });
  check('available filter excludes it', !(await eventually(page.locator('tbody tr', { hasText: itemTitle }), 4000)));

  // Claim desk list: the decided claim carries the note and badge.
  await page.goto(`${baseURL}/claims?scope=all`, { waitUntil: 'networkidle' });
  const decidedRow = page.locator('tbody tr', { hasText: itemTitle }).first();
  check('claim desk shows the decided claim with its note', await eventually(decidedRow) && (await decidedRow.textContent()).includes(marker));

  /* ---------------- 9. finder: content frozen after approval -------------- */
  await logout();
  await login('member2@lost.local');
  await page.goto(`${baseURL}/items?q=${marker}`, { waitUntil: 'networkidle' });
  await page.locator('tbody tr', { hasText: itemTitle }).locator('a').first().click();
  await page.waitForSelector('.page-header h1', { timeout: 10000 });
  check('edit button disappears once the item is claimed', !(await page.locator('#btn-edit-item').count()));
  await page.screenshot({ path: 'docs/screenshots/finder-item-claimed.png', fullPage: true });

  /* ---------------- 10. admin: deactivate, prove the refusal ------------- */
  await logout();
  await login('admin@lost.local');
  check('admin nav includes Users', (await page.locator('.nav-link').allTextContents()).some((t) => t.includes('Users')));
  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  const targetRow = page.locator('tbody tr', { hasText: newUserEmail });
  await eventually(targetRow);
  await targetRow.locator('button', { hasText: 'Edit' }).click();
  await page.waitForSelector('.modal #form-edit-user', { timeout: 10000 });
  await page.uncheck('.modal input[name="isActive"]');
  await page.click('.modal #btn-save-user-edit');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  const disabledBadge = page.locator('tbody tr', { hasText: newUserEmail }).locator('.badge', { hasText: 'disabled' });
  check('deactivation flips the row badge', await eventually(disabledBadge));

  await logout();
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', newUserEmail);
  await page.fill('#password', NEW_PASS);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.alert-error', { timeout: 10000 });
  check('deactivated account is refused at login', (await page.textContent('.alert-error')).toLowerCase().includes('deactivated'));
  await page.screenshot({ path: 'docs/screenshots/login-refused.png', fullPage: true });

  /* ---------------- 11. mobile: off-canvas nav ---------------------------- */
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mobile.newPage();
  mp.on('pageerror', (e) => report.pageErrors.push(`mobile: ${String(e).slice(0, 200)}`));
  await mp.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await mp.fill('#email', 'member@lost.local');
  await mp.fill('#password', PASS);
  await mp.click('button[type="submit"]');
  await mp.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  check('mobile dashboard has no horizontal overflow', !(await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  check('mobile hides the sidebar until toggled', !(await mp.locator('.sidebar.open').count()));
  await mp.click('.menu-toggle');
  check('menu toggle opens the off-canvas nav', await eventually(mp.locator('.sidebar.open'), 4000));
  // Wait out the 0.2s slide, then assert the drawer is fully laid out (the
  // screenshot must not catch it mid-transition — that looks like a broken nav).
  await mp.waitForTimeout(400);
  const sidebarBox = await mp.locator('.sidebar.open').boundingBox();
  check('open drawer is full-width (216px) and usable', (sidebarBox?.width ?? 0) >= 200, `width=${sidebarBox?.width}`);
  check('drawer shows its nav links', (await mp.locator('.sidebar.open .nav-link').count()) >= 4);
  await mp.screenshot({ path: 'docs/screenshots/mobile-dashboard.png', fullPage: true });
  await mobile.close();
} catch (err) {
  failures.push(`execution aborted: ${err.message}`);
  console.log(`FAIL | execution aborted | ${err.message}`);
  await page.screenshot({ path: 'docs/screenshots/aborted.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

/* ---------------- cleanup: delete only this run's marker rows ------------ */
try {
  const { Pool } = await import('pg');
  process.loadEnvFile('.env');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    // Children go first: claims/events -> items/reports -> users.
    const claims = await client.query(
      `DELETE FROM claims c USING found_items i
        WHERE c.item_id = i.id AND i.title LIKE $1 RETURNING c.id`,
      [`${marker}%`]
    );
    const items = await client.query(`DELETE FROM found_items WHERE title LIKE $1 RETURNING id`, [`${marker}%`]);
    const reports = await client.query(`DELETE FROM lost_reports WHERE title LIKE $1 RETURNING id`, [`${marker}%`]);
    const users = await client.query(`DELETE FROM users WHERE email = $1 OR display_name LIKE $2 RETURNING id`, [newUserEmail, `${marker}%`]);
    console.log(
      `cleanup: ${claims.rowCount} claim(s), ${items.rowCount} item(s), ${reports.rowCount} report(s), ${users.rowCount} user(s) removed`
    );
  } finally {
    client.release();
    await pool.end();
  }
} catch (err) {
  console.log(`cleanup failed: ${err.message}`);
  failures.push(`cleanup failed: ${err.message}`);
}

// Expected HTTP failures: the deliberate negative probes above.
const expectedFailure = (line) =>
  /409 .*\/api\/items\/[0-9a-f-]+\/claims/.test(line) || // rival claim refused
  /403 .*\/api\/auth\/login/.test(line) || // deactivated account refused
  /401 .*\/api\/auth\/me/.test(line); // signed-out session probe
const unexpectedFailures = report.failedRequests.filter((line) => !expectedFailure(line));

console.log('\n--- report ---');
const summary = {
  ...report,
  failures,
  unexpectedFailures,
  passed: report.checks.filter((c) => c.ok).length,
  total: report.checks.length
};
console.log(JSON.stringify(summary, null, 2));
if (failures.length > 0 || report.pageErrors.length > 0 || report.consoleErrors.length > 0 || unexpectedFailures.length > 0) {
  process.exitCode = 1;
}
