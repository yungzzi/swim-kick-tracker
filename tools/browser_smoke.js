'use strict';
// Browser + real FastAPI tests. Uses an isolated temporary database and loopback only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let count = 0;
function check(value, name) { assert.ok(value, name); count++; console.log('PASS ' + name); }
function playwright() {
  const locations = ['playwright-core', 'playwright', process.env.PLAYWRIGHT_MODULE,
    path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core')];
  for (const location of locations.filter(Boolean)) {
    try { return require(location); } catch { /* Try the next installed runtime. */ }
  }
  throw new Error('Install playwright-core or set PLAYWRIGHT_MODULE');
}
function browserPath() {
  const choices = [process.env.BROWSER_EXECUTABLE, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'];
  return choices.find(value => value && fs.existsSync(value));
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitServer(url, child) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error('Test server exited with ' + child.exitCode);
    try { if ((await fetch(url + '/api/health')).ok) return; } catch { /* Starting. */ }
    await sleep(100);
  }
  throw new Error('Test server did not start');
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.stdin.write('stop\n');
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), sleep(5000)]);
  if (child.exitCode === null) { child.kill(); throw new Error('Test server did not stop gracefully'); }
}
async function total(page, expected) {
  await page.waitForFunction(value => document.getElementById('statTotal').textContent === value, expected);
}
async function login(page, url, password) {
  await page.goto(url);
  await page.locator('#loginView').waitFor({ state: 'visible' });
  await page.fill('#username', 'test-owner'); await page.fill('#password', password);
  await page.click('#loginBtn'); await page.locator('#appView').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('statTotal').textContent !== '—');
}
async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'swim-server-e2e-'));
  const screenshots = path.join(ROOT, 'test-results'); fs.mkdirSync(screenshots, { recursive: true });
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  const basePath = process.env.SWIM_TEST_BASE_PATH || '';
  const url = origin + basePath;
  const password = randomBytes(24).toString('hex');
  const python = process.env.SWIM_PYTHON || path.join(ROOT, process.platform === 'win32' ?
    '.venv/Scripts/python.exe' : '.venv/bin/python');
  const environment = { ...process.env, SWIM_DATA_DIR: path.join(temporary, 'data'), SWIM_PUBLIC_URL: origin,
    SWIM_BASE_PATH: basePath,
    SWIM_TEST_PORT: String(port), SWIM_TEST_PASSWORD: password, SWIM_BROWSER_TEST: '1', PYTHONIOENCODING: 'utf-8' };
  const launch = () => spawn(python, ['-m', 'tests.browser_server'], { cwd: ROOT, env: environment,
    stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  let server, browser;
  try {
    server = launch(); await waitServer(url, server);
    browser = await playwright().chromium.launch({ executablePath: browserPath(), headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 },
      isMobile: true, hasTouch: true, acceptDownloads: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const csp = [];
    page.on('console', message => { if (/Content Security Policy|violates.*directive/i.test(message.text())) csp.push(message.text()); });
    await login(page, url, password); await total(page, '0.00');
    check(true, 'login and empty database');
    const document = { version: 1, records: [
      { id: 'balance', distance: 2600, datetime: '2026-05-06T10:00:00', note: '初始累计' },
      { id: 'june-a', distance: 300, datetime: '2026-06-01T10:00:00' },
      { id: 'june-b', distance: 250, datetime: '2026-06-02T10:00:00' },
      { id: 'adjust', distance: -50, datetime: '2026-06-03T10:00:00' },
      { id: 'october', distance: 200, datetime: '2026-10-20T10:00:00', note: '晨练' }
    ] };
    const fixture = path.join(temporary, 'history.json'); fs.writeFileSync(fixture, JSON.stringify(document));
    await page.click('[data-tab=data]'); await page.setInputFiles('#importFile', fixture);
    await page.locator('#confirmDialog').waitFor({ state: 'visible' });
    check((await page.textContent('#confirmMsg')).includes('3300.00'), 'import preview has correct total');
    await total(page, '0.00'); check(true, 'preview does not write records');
    await page.click('#confirmOk'); check((await page.textContent('#confirmError')).length > 0, 'import requires explicit replacement confirmation');
    await page.check('#importCheck'); await page.click('#confirmOk');
    await total(page, '3300.00'); await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    check(await page.textContent('#statCount') === '3', 'initial balance and adjustments do not inflate training count');
    await page.click('[data-tab=records]');
    await page.click('[data-group=month]');
    await page.waitForFunction(() => document.querySelectorAll('.group-card').length === 3);
    check(true, 'server month grouping');
    await page.locator('.group-head').first().click();
    check(!await page.locator('.group-card').first().evaluate(element => element.open), 'group collapse');
    await page.click('[data-group=all]');
    await page.waitForFunction(() => !document.querySelector('.group-card'));
    await page.click('[data-tab=stats]');
    await page.waitForFunction(() => document.querySelectorAll('#tableMonth tbody tr').length === 3);
    check(await page.locator('#tableMonth tbody tr').count() === 3, 'all historical month totals');
    check(await page.locator('#tableWeek tbody tr').count() === 12, 'twelve rolling weeks');
    await page.click('[data-tab=records]');
    await page.click('#fabAdd'); await page.fill('#inpDistance', '100');
    await page.fill('#inpDatetime', '2026-10-20T22:00'); await page.fill('#inpNote', '新训练');
    await page.click('#formSave'); await total(page, '3400.00'); check(true, 'create saved to server');
    const created = page.locator('.record-row').filter({ hasText: '新训练' });
    await created.locator('[data-act=edit]').click(); await page.fill('#inpDistance', '125.25');
    await page.click('#formSave'); await total(page, '3425.25'); check(true, 'edit precision');
    await created.locator('[data-act=delete]').click(); await page.click('#confirmOk');
    await total(page, '3300.00'); check(true, 'delete');
    for (const expected of ['3425.25', '3400.00', '3300.00']) {
      await page.click('#undoBtn'); await page.click('#confirmOk'); await total(page, expected);
      await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    }
    check(true, 'server undo across delete edit and create');

    const otherContext = await browser.newContext(); const other = await otherContext.newPage();
    await login(other, url, password); await total(other, '3300.00');
    check(true, 'second device sees same records');
    await page.click('#fabAdd'); await page.fill('#inpDistance', '200');
    const session = await (await otherContext.request.get(url + '/api/session')).json();
    const before = await (await otherContext.request.get(url + '/api/state')).json();
    const changed = await otherContext.request.post(url + '/api/records', { headers: {
      Origin: origin, 'X-CSRF-Token': session.csrf_token }, data: { revision: before.revision,
      request_id: randomUUID(), record: { distance: '50', datetime: '2026-10-21T10:00:00' } } });
    check(changed.status() === 201, 'other device writes successfully');
    await page.click('#formSave'); await page.waitForFunction(() => document.getElementById('formError').textContent.includes('其他页面'));
    check(await page.inputValue('#inpDistance') === '200', 'conflict preserves input');
    check(await page.isDisabled('#formSave'), 'stale editor requires reopening to review');
    await page.click('#formCancel'); await total(page, '3350.00');
    await page.click('#fabAdd'); await page.fill('#inpDistance', '200'); await page.click('#formSave');
    await total(page, '3550.00'); check(true, 'fresh operation after conflict');

    await page.click('#fabAdd'); await page.fill('#inpDistance', '33');
    await context.setOffline(true); await page.click('#formSave');
    await page.waitForFunction(() => document.getElementById('formError').textContent.length > 0);
    check(await page.inputValue('#inpDistance') === '33', 'offline error preserves form');
    await total(page, '3550.00'); check(true, 'offline operation is not reported as saved');
    await context.setOffline(false); await page.click('#formSave'); await total(page, '3583.00');
    check(true, 'save after reconnect');

    let interrupted = false;
    const intercept = async route => {
      if (!interrupted && route.request().method() === 'POST') {
        interrupted = true; await route.fetch(); await route.abort('failed');
      } else await route.continue();
    };
    await page.route('**/api/records', intercept);
    await page.click('#fabAdd'); await page.fill('#inpDistance', '17'); await page.click('#formSave');
    await page.waitForFunction(() => document.getElementById('formError').textContent.length > 0);
    await page.unroute('**/api/records', intercept);
    await page.click('#formSave'); await total(page, '3600.00');
    check(true, 'retry after lost response does not duplicate a committed write');

    await page.click('#fabAdd'); await page.fill('#inpDistance', '1');
    const activeSession = await (await context.request.get(url + '/api/session')).json();
    await context.request.post(url + '/api/logout', { headers: { Origin: origin,
      'X-CSRF-Token': activeSession.csrf_token }, data: {} });
    await page.click('#formSave'); await page.locator('#loginView').waitFor({ state: 'visible' });
    check(await page.inputValue('#inpDistance') === '1', 'expired session preserves unsubmitted draft');
    await page.fill('#username', 'test-owner'); await page.fill('#password', password); await page.click('#loginBtn');
    await page.locator('#recordDialog').waitFor({ state: 'visible' });
    await page.click('#formSave'); await total(page, '3601.00');
    check(true, 'draft can be saved after reauthentication');
    await page.click('#undoBtn'); await page.click('#confirmOk'); await total(page, '3600.00');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });

    await page.click('[data-tab=data]');
    const downloadWait = page.waitForEvent('download'); await page.click('#exportBtn');
    const download = await downloadWait;
    check(/^swim-data-backup-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), 'standard export filename');
    const downloaded = path.join(temporary, 'download.json'); await download.saveAs(downloaded);
    const backup = JSON.parse(fs.readFileSync(downloaded, 'utf8'));
    check(backup.records.length === 9, 'export contains all nine records');
    check(!('undoStack' in backup) && !('sessions' in backup), 'business export excludes sessions');
    await page.click('#clearBtn'); await page.click('#confirmOk');
    check((await page.textContent('#confirmError')).includes('确认清空'), 'clear requires typed confirmation');
    await page.fill('#confirmation', '确认清空'); await page.click('#confirmOk'); await total(page, '0.00');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    await page.click('#undoBtn'); await page.click('#confirmOk'); await total(page, '3600.00');
    check(true, 'clear and undo preserve full dataset');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    fs.writeFileSync(fixture, '{bad json'); await page.setInputFiles('#importFile', fixture);
    await page.waitForFunction(() => !document.getElementById('status').hidden);
    await total(page, '3600.00'); check(true, 'invalid import leaves saved records unchanged');

    await stop(server); server = launch(); await waitServer(url, server);
    await page.reload(); await total(page, '3600.00');
    check(true, 'server restart preserves records and valid login session');
    await page.click('#logoutBtn'); await page.locator('#loginView').waitFor({ state: 'visible' });
    check((await context.request.get(url + '/api/state')).status() === 401, 'logout invalidates server session');
    await login(page, url, password); await total(page, '3600.00');
    check(true, 'logout does not delete business records');
    await page.click('[data-tab=records]');
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction(() => document.querySelectorAll('.record-row').length === 9);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'record page fits narrow and tablet width ' + width);
    }
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.waitForFunction(() => document.querySelectorAll('.records-table tbody tr').length === 9);
    check(await page.isVisible('#headerAdd') && !await page.isVisible('#fabAdd'), 'desktop provides header create action');
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.bottom-nav')).flexDirection === 'column'),
      'desktop uses side navigation');
    await page.click('[data-group=month]');
    await page.waitForFunction(() => document.querySelectorAll('.group-card .records-table').length === 3);
    check(await page.locator('.records-table tbody tr').count() === 9, 'grouped desktop tables preserve all records');
    await page.click('[data-group=all]');
    await page.waitForFunction(() => document.querySelectorAll('.records-table').length === 1);
    await page.locator('.records-table [data-id="october"] [data-act=edit]').click();
    check(await page.inputValue('#inpDistance') === '200.00', 'desktop table opens the correct editor');
    await page.fill('#inpDistance', '225.50'); await page.click('#formSave'); await total(page, '3625.50');
    check(true, 'desktop table editing saves through shared API');
    await page.click('#undoBtn'); await page.click('#confirmOk'); await total(page, '3600.00');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    await page.locator('.records-table [data-id="october"] [data-act=delete]').click();
    await page.click('#confirmOk'); await total(page, '3400.00');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    await page.click('#undoBtn'); await page.click('#confirmOk'); await total(page, '3600.00');
    await page.locator('#confirmDialog').waitFor({ state: 'hidden' });
    check(true, 'desktop table deletion and undo share the same records');
    await page.screenshot({ path: path.join(screenshots, 'server-desktop.png') });
    await page.click('[data-tab=stats]');
    await page.waitForFunction(() => {
      const month = document.getElementById('chartMonth').parentElement.getBoundingClientRect();
      const week = document.getElementById('chartWeek').parentElement.getBoundingClientRect();
      return week.x > month.x && Math.abs(week.y - month.y) < 2;
    });
    check(true, 'desktop charts are side by side');
    check(await page.evaluate(() => {
      const card = id => document.getElementById(id).parentElement.getBoundingClientRect();
      return card('chartCum').width > card('chartMonth').width * 1.8;
    }), 'cumulative chart uses the full content width');
    await page.screenshot({ path: path.join(screenshots, 'server-stats.png'), fullPage: true });
    await page.click('[data-tab=records]'); await page.click('#headerAdd');
    await page.click('[data-distance="300"]'); await page.fill('#inpNote', '切换布局保留草稿');
    check(await page.inputValue('#inpDistance') === '300', 'distance presets fill the form');
    const centered = await page.locator('#recordDialog').boundingBox();
    check(Math.abs(centered.x + centered.width / 2 - 720) < 2, 'desktop editor is centered');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelectorAll('.record-row').length === 9);
    check(await page.inputValue('#inpDistance') === '300' && await page.inputValue('#inpNote') === '切换布局保留草稿',
      'layout switch preserves the unsubmitted draft');
    const sheet = await page.locator('#recordDialog').boundingBox();
    check(Math.abs(sheet.y + sheet.height - 844) < 2, 'mobile editor is a bottom sheet');
    await page.selectOption('#inpKind', 'adjustment');
    check(!await page.isVisible('#distancePresets'), 'training presets stay out of adjustment entry');
    await page.selectOption('#inpKind', 'training');
    await page.setViewportSize({ width: 375, height: 568 });
    await page.locator('#formSave').scrollIntoViewIfNeeded();
    const save = await page.locator('#formSave').boundingBox();
    check(save.height >= 44 && save.y >= 0 && save.y + save.height <= 569, 'save action remains reachable on a short mobile viewport');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(screenshots, 'server-mobile-form.png') });
    await page.click('#formCancel');
    await total(page, '3600.00'); check(true, 'cancelled layout-switch draft does not write data');
    await page.screenshot({ path: path.join(screenshots, 'server-mobile.png') });
    await page.click('[data-tab=stats]');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile charts and tables do not overflow the page');
    const monthMobile = await page.locator('#chartMonth').boundingBox();
    const weekMobile = await page.locator('#chartWeek').boundingBox();
    check(weekMobile.y > monthMobile.y + monthMobile.height, 'mobile charts stack vertically');
    check(errors.length === 0, 'no browser JavaScript errors: ' + JSON.stringify(errors));
    check(csp.length === 0, 'no CSP violations: ' + JSON.stringify(csp));
    await otherContext.close(); await context.close();
    console.log(`Browser checks passed: ${count}`);
  } finally {
    if (browser) await browser.close();
    await stop(server);
    // Only the exact temp directory created by this process is removed.
    if (temporary.startsWith(path.join(os.tmpdir(), 'swim-server-e2e-'))) fs.rmSync(temporary, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
