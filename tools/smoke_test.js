#!/usr/bin/env node
/* 旧静态网页冒烟测试；服务器版请用 tools/browser_smoke.js。
 * Playwright + 系统 Chrome/Edge，移动端视口模拟。
 * 运行：node tools/smoke_test.js
 * 说明：需要本机安装 Chrome 或 Edge；Playwright 优先从 Codex 自带运行时解析。
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

/* ---------- 解析 Playwright ---------- */
function resolvePlaywright() {
  const candidates = [
    function () { return require('playwright'); },
    function () { return require('playwright-core'); },
    function () {
      const bundled = 'C:/Users/Lenovo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core';
      return require(bundled);
    }
  ];
  for (const c of candidates) {
    try { return c(); } catch (e) { /* 尝试下一个 */ }
  }
  throw new Error('未找到 playwright，请先安装或设置 NODE_PATH');
}

function findBrowser() {
  const cands = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ];
  const hit = cands.find(function (p) { return fs.existsSync(p); });
  if (!hit) throw new Error('未找到 Chrome/Edge');
  return hit;
}

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;

let passed = 0;
function ok(cond, name, extra) {
  if (!cond) throw new Error('断言失败：' + name + (extra ? ' | ' + extra : ''));
  passed++;
  console.log('  ✓ ' + name);
}

async function statTotal(page) {
  return page.$eval('#statTotal', function (el) { return el.textContent; });
}

async function statCount(page) {
  return page.$eval('#statCount', function (el) { return el.textContent; });
}

async function toastText(page) {
  return page.$eval('#toast', function (el) { return el.textContent; });
}

async function main() {
  const pw = resolvePlaywright();
  const browser = await pw.chromium.launch({ executablePath: findBrowser(), headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    acceptDownloads: true
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  page.on('pageerror', function (err) { throw new Error('页面 JS 错误：' + err.message); });

  console.log('自由泳打腿计数器 - 浏览器冒烟测试\n');

  /* ---------- A. 首次打开与 seed 迁移 ---------- */
  await page.goto(URL);
  await page.waitForTimeout(400);
  const seeded = await page.evaluate(function () {
    const d = JSON.parse(localStorage.getItem('swim_counter_v1'));
    return {
      n: d.records.length,
      total: d.records.reduce(function (s, r) { return s + r.distance; }, 0),
      first: d.records[0].datetime,
      last: d.records[d.records.length - 1].datetime,
      note: d.records[0].note
    };
  });
  ok(seeded.n === 14, '首次打开自动导入 14 条记录', JSON.stringify(seeded));
  ok(seeded.total === 6450, '迁移累计 = 6450 米');
  ok(seeded.first === '2026-05-06T22:57:11' && seeded.last === '2026-07-11T10:01:42', '首末时间与源数据一致');
  ok(seeded.note === '初始累计', '第一条标注"初始累计"');
  ok(await statTotal(page) === '6450.00', '总距离显示 6450.00 米');
  ok(await statCount(page) === '14', '总次数显示 14 次');
  ok((await page.$eval('#headerSub', function (el) { return el.textContent; })).indexOf('6450.00') >= 0, '顶栏显示累计 6450.00 米');
  const rows = await page.$$eval('.record-row', function (els) { return els.length; });
  ok(rows === 14, '记录列表渲染 14 行');
  const badge = await page.$$eval('.record-row', function (els) {
    return els.some(function (r) { return r.textContent.indexOf('初始累计') >= 0; });
  });
  ok(badge, '列表中存在"初始累计"徽标');
  const remindVisible = await page.$eval('#remindBanner', function (el) { return !el.classList.contains('hidden'); });
  ok(remindVisible, '首次打开（无备份记录）显示每周备份提醒');
  await page.click('#remindGo');
  ok(await page.$eval('#page-data', function (el) { return !el.hidden; }), '"去备份"跳转到数据页');
  await page.click('.nav-btn[data-tab="records"]');
  const undoHidden = await page.$eval('#undoBtn', function (el) { return el.hidden; });
  ok(undoHidden, '无操作时撤销按钮隐藏');

  /* ---------- B. 分组切换 ---------- */
  await page.click('[data-group="month"]');
  let groupTexts = await page.$$eval('.group-card', function (els) { return els.map(function (c) { return c.textContent; }); });
  ok(groupTexts.length === 3, '按月分组：3 组');
  ok(groupTexts.some(function (t) { return t.indexOf('2026 年 6 月') >= 0 && t.indexOf('9 次') >= 0 && t.indexOf('2750.00') >= 0; }), '6 月组：9 次 / 2750.00 米');
  ok(groupTexts.some(function (t) { return t.indexOf('2026 年 5 月') >= 0 && t.indexOf('4 次') >= 0 && t.indexOf('3500.00') >= 0; }), '5 月组：4 次 / 3500.00 米');

  await page.click('[data-group="day"]');
  groupTexts = await page.$$eval('.group-card', function (els) { return els.length; });
  ok(groupTexts === 14, '按日分组：14 组');

  await page.click('[data-group="week"]');
  groupTexts = await page.$$eval('.group-card', function (els) { return els.length; });
  ok(groupTexts === 8, '按周分组：8 组（W19/W21/W22/W23/W24/W25/W26/W28）');

  await page.click('[data-group="year"]');
  groupTexts = await page.$$eval('.group-card', function (els) { return els.map(function (c) { return c.textContent; }); });
  ok(groupTexts.length === 1 && groupTexts[0].indexOf('2026 年') >= 0 && groupTexts[0].indexOf('14 次') >= 0 && groupTexts[0].indexOf('6450.00') >= 0, '按年分组：2026 年 14 次 / 6450.00 米');

  await page.click('.group-head');
  const collapsed1 = await page.$$eval('.group-card', function (els) { return els[0].className.indexOf('collapsed') >= 0; });
  ok(collapsed1, '点击组头可折叠');
  await page.click('.group-head');
  const collapsed2 = await page.$$eval('.group-card', function (els) { return els[0].className.indexOf('collapsed') >= 0; });
  ok(!collapsed2, '再次点击可展开');

  await page.click('[data-group="all"]');
  ok((await page.$$eval('.record-row', function (els) { return els.length; })) === 14, '切回"全部"恢复平铺 14 行');

  /* ---------- C. 统计页 ---------- */
  await page.click('.nav-btn[data-tab="stats"]');
  await page.waitForTimeout(200);
  const chartInfo = await page.evaluate(function () {
    return ['chartMonth', 'chartWeek', 'chartCum'].map(function (id) {
      const c = document.getElementById(id);
      return { id: id, w: c.width, h: c.height, len: c.toDataURL().length };
    });
  });
  chartInfo.forEach(function (ci) {
    ok(ci.w > 200 && ci.h > 100 && ci.len > 3000, '图表已绘制：' + ci.id, JSON.stringify(ci));
  });
  const monthRows = await page.$$eval('#tableMonth tbody tr', function (els) { return els.length; });
  ok(monthRows === 3, '按月汇总表 3 行');
  const weekRows = await page.$$eval('#tableWeek tbody tr', function (els) { return els.length; });
  ok(weekRows === 12, '按周汇总表 12 行');
  ok((await statTotal(page)) === '6450.00', '统计页卡片总距离 6450.00 米');

  /* ---------- D. 新增 / 编辑 / 删除 / 撤销 ---------- */
  await page.click('.nav-btn[data-tab="records"]');
  await page.click('#fabAdd');
  await page.fill('#inpDistance', '300');
  await page.fill('#inpDatetime', '2026-08-01T10:00');
  await page.click('#formSave');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6750.00', '新增 300 米后累计 = 6750.00');
  ok(await statCount(page) === '15', '新增后次数 = 15');
  ok((await toastText(page)).indexOf('已录入 300.00 米') >= 0, '新增成功提示');

  await page.click('.record-row [data-act="edit"]');
  await page.fill('#inpDistance', '500');
  await page.click('#formSave');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6950.00', '编辑为 500 米后累计 = 6950.00');

  await page.click('.record-row [data-act="del"]');
  await page.click('#confirmOk');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '删除后回到 14 条 / 6450.00');

  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok(await statTotal(page) === '6950.00' && (await statCount(page)) === '15', '撤销删除后恢复 6950.00 / 15');
  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok(await statTotal(page) === '6750.00', '再撤销恢复编辑前 6750.00');
  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '三次撤销回到初始 6450.00 / 14');
  const undoHiddenNow = await page.$eval('#undoBtn', function (el) { return el.hidden; });
  ok(undoHiddenNow, '撤销栈耗尽后撤销按钮自动隐藏');

  /* ---------- E. 清空（双重确认）与撤销 ---------- */
  await page.click('.nav-btn[data-tab="data"]');
  await page.click('#clearBtn');
  await page.click('#confirmOk'); // 第一次确认
  await page.click('#confirmOk'); // 第二次确认
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '0.00' && (await statCount(page)) === '0', '清空后累计 0.00 / 0 次');
  ok((await page.$$eval('.empty', function (els) { return els.length; })) === 1, '清空后显示空状态');
  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '撤销清空恢复全部记录');

  /* ---------- F. 导出 / 导入 ---------- */
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#exportBtn')
  ]);
  ok(download.suggestedFilename().indexOf('swim-data-backup-') === 0, '导出文件名 swim-data-backup-*.json', download.suggestedFilename());
  const dlPath = await download.path();
  const exportObj = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
  ok(exportObj.records.length === 14 && exportObj.app === 'swim_kick_counter', '导出文件含 14 条记录（App 格式）');
  ok(await page.$eval('#remindBanner', function (el) { return el.classList.contains('hidden'); }), '导出后提醒条隐藏');
  const clipName = await page.evaluate(function () {
    return navigator.clipboard.readText().then(function (t) { return t; }, function () { return ''; });
  });
  const dNow = new Date();
  const expectedName = 'swim-data-backup-' + dNow.getFullYear() + '-' +
    String(dNow.getMonth() + 1).padStart(2, '0') + '-' + String(dNow.getDate()).padStart(2, '0') + '.json';
  ok(clipName === expectedName, '导出后文件名已自动复制到剪贴板（' + expectedName + '）', 'clip=' + clipName);
  await page.click('#copyBackupBtn');
  await page.waitForTimeout(150);

  // 导入旧 CLI 格式（backup/swim_data.json）
  await page.setInputFiles('#importFile', path.join(ROOT, 'backup', 'swim_data.json'));
  await page.waitForTimeout(120);
  await page.click('#confirmOk');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '导入旧 CLI swim_data.json 后仍为 14 条 / 6450.00');

  // 导入非法 JSON：报错且数据不变
  const badPath = path.join(os.tmpdir(), 'swim-bad-' + Date.now() + '.json');
  fs.writeFileSync(badPath, '{bad json', 'utf8');
  await page.setInputFiles('#importFile', badPath);
  await page.waitForTimeout(120);
  ok((await toastText(page)).indexOf('导入失败') >= 0, '非法 JSON 导入报错');
  ok(await statTotal(page) === '6450.00', '导入失败后数据不变');

  // 导入本 App 导出格式（导出的文件）后数据一致
  await page.setInputFiles('#importFile', dlPath);
  await page.waitForTimeout(120);
  await page.click('#confirmOk');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '导入 App 导出格式后数据一致');

  /* ---------- G. 刷新后数据持久化、seed 不重复导入 ---------- */
  await page.reload();
  await page.waitForTimeout(300);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '刷新后数据持久化（localStorage）');
  ok((await page.$$eval('.record-row', function (els) { return els.length; })) === 14, '刷新后记录列表仍为 14 行');
  ok(await page.$eval('#remindBanner', function (el) { return el.classList.contains('hidden'); }), '刷新后（今日已备份）提醒条保持隐藏');

  await page.click('.nav-btn[data-tab="data"]');
  await page.click('#seedImportBtn');
  await page.waitForTimeout(120);
  await page.click('#confirmOk');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6450.00' && (await statCount(page)) === '14', '重新导入初始数据（seed）按钮可用');

  return browser;
}

/* 单文件（手机版）场景：把手机版/index.html 单独拷到一个空目录，不带任何同目录文件，
 * 模拟手机"只打开一个 HTML 文件"的受限环境。 */
async function runSingleFile(browser, phoneFile) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swim-phone-'));
  const copy = path.join(tmp, 'index.html');
  fs.copyFileSync(phoneFile, copy);
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  const page = await ctx.newPage();
  page.on('pageerror', function (err) { throw new Error('单文件页面 JS 错误：' + err.message); });
  console.log('\n单文件（手机版）场景：' + path.basename(phoneFile) + '（无同目录文件）');
  await page.goto(pathToFileURL(copy).href);
  await page.waitForTimeout(400);
  ok(await statTotal(page) === '6450.00', '单文件：打开即有历史数据 6450.00（无需同目录文件）');
  ok(await statCount(page) === '14', '单文件：总次数 14');
  ok((await page.$eval('#statMonth', function (el) { return el.textContent; })) === '0.00', '单文件：本月卡片已计算（非占位符 —）');
  ok((await page.$$eval('.record-row', function (els) { return els.length; })) === 14, '单文件：记录列表 14 行');
  await page.click('#fabAdd');
  await page.fill('#inpDistance', '100');
  await page.click('#formSave');
  await page.waitForTimeout(120);
  ok(await statTotal(page) === '6550.00', '单文件：新增按钮可用（累计 6550.00）');
  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok(await statTotal(page) === '6450.00', '单文件：撤销按钮可用');
  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().then(async function (browser) {
  const phoneFile = process.argv[2];
  if (phoneFile && fs.existsSync(phoneFile)) {
    await runSingleFile(browser, phoneFile);
  } else if (phoneFile) {
    throw new Error('找不到单文件：' + phoneFile);
  }
  await browser.close();
  console.log('\n全部场景通过，共 ' + passed + ' 项断言');
}).catch(function (err) {
  console.error('\n冒烟测试失败：' + err.message);
  process.exit(1);
});
