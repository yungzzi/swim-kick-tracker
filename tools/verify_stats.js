#!/usr/bin/env node
/* 旧静态网页版 - 分组统计纯函数单测（不覆盖服务器版）
 * 运行：node tools/verify_stats.js（可用 Codex 自带 node）
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require(path.join(__dirname, '..', 'app.js'));

// 读取 seed_data.js（浏览器脚本：通过注入 window 参数取 SEED_DATA）
const seedSrc = fs.readFileSync(path.join(__dirname, '..', 'seed_data.js'), 'utf8');
const sandbox = {};
new Function('window', seedSrc)(sandbox);
const records = sandbox.SEED_DATA.records;

let passed = 0;
function t(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

console.log('自由泳打腿计数器 - 统计单测\n');

t('seed：14 条记录，累计 6450 米，首条标注初始累计', function () {
  assert.strictEqual(records.length, 14);
  assert.strictEqual(A.totalDistance(records), 6450);
  assert.strictEqual(records[0].datetime, '2026-05-06T22:57:11');
  assert.strictEqual(records[13].datetime, '2026-07-11T10:01:42');
  assert.strictEqual(records[0].note, '初始累计');
});

t('旧 CLI 格式转换与 seed 等价', function () {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'backup', 'swim_data.json'), 'utf8'));
  const conv = A.fromLegacyCLI(raw);
  assert.strictEqual(conv.length, 14);
  assert.strictEqual(A.totalDistance(conv), 6450);
  assert.strictEqual(conv[0].datetime, '2026-05-06T22:57:11');
  assert.strictEqual(conv[0].distance, 2600);
});

t('按月分组：5月 4 次 3500 / 6月 9 次 2750 / 7月 1 次 200', function () {
  const g = A.groupRecords(records, 'month');
  assert.strictEqual(g.length, 3);
  const byKey = {};
  g.forEach(function (x) { byKey[x.key] = x; });
  assert.strictEqual(byKey['2026-05'].count, 4);
  assert.strictEqual(byKey['2026-05'].subtotal, 3500);
  assert.strictEqual(byKey['2026-06'].count, 9);
  assert.strictEqual(byKey['2026-06'].subtotal, 2750);
  assert.strictEqual(byKey['2026-07'].count, 1);
  assert.strictEqual(byKey['2026-07'].subtotal, 200);
  const ms = A.monthlySummary(records);
  assert.deepStrictEqual(ms.map(function (m) { return m.key; }), ['2026-05', '2026-06', '2026-07']);
});

t('按年分组：2026 年 14 次 6450', function () {
  const g = A.groupRecords(records, 'year');
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].key, '2026');
  assert.strictEqual(g[0].count, 14);
  assert.strictEqual(g[0].subtotal, 6450);
});

t('按日分组：05-06 初始累计 2600；07-11 为 200', function () {
  const byKey = {};
  A.groupRecords(records, 'day').forEach(function (x) { byKey[x.key] = x; });
  assert.strictEqual(byKey['2026-05-06'].count, 1);
  assert.strictEqual(byKey['2026-05-06'].subtotal, 2600);
  assert.strictEqual(byKey['2026-07-11'].count, 1);
  assert.strictEqual(byKey['2026-07-11'].subtotal, 200);
});

t('ISO 周：2026-05-18 为第 21 周周一；该周合计 600 米', function () {
  const w = A.isoWeekOf(new Date('2026-05-18T00:00:00'));
  assert.strictEqual(w.year, 2026);
  assert.strictEqual(w.week, 21);
  assert.strictEqual(
    w.monday.getFullYear() + '-' + String(w.monday.getMonth() + 1).padStart(2, '0') + '-' + String(w.monday.getDate()).padStart(2, '0'),
    '2026-05-18'
  );
  const byKey = {};
  A.groupRecords(records, 'week').forEach(function (x) { byKey[x.key] = x; });
  assert.strictEqual(byKey['2026-W21'].count, 2);
  assert.strictEqual(byKey['2026-W21'].subtotal, 600);
});

t('累计趋势：起点 2600，终点 6450，共 14 点', function () {
  const c = A.cumulativeSeries(records);
  assert.strictEqual(c[0].total, 2600);
  assert.strictEqual(c[c.length - 1].total, 6450);
  assert.strictEqual(c.length, 14);
});

t('周汇总：固定 12 周，包含当前周（不依赖历史测试日期）', function () {
  const today = A.formatDateTimeLocal(new Date());
  const sample = [{ id: 'today', datetime: today, distance: 123.45 }];
  const ws = A.weeklySummary(sample, 12);
  assert.strictEqual(ws.length, 12);
  const target = ws[ws.length - 1];
  const current = A.isoWeekOf(new Date());
  assert.strictEqual(target.key, current.year + '-W' + String(current.week).padStart(2, '0'));
  assert.strictEqual(target.count, 1);
  assert.strictEqual(target.total, 123.45);
  assert.ok(ws.slice(0, -1).every(function (x) { return x.total === 0 && x.count === 0; }));
});

t('编辑后统计自动重算，撤销后恢复', function () {
  const d = { version: 1, records: A.clone(records), undoStack: [] };
  const id = d.records[13].id; // 200 米那条
  const edited = A.editRecord(d, id, { distance: 500, datetime: '2026-07-11T10:01:42' });
  assert.strictEqual(A.totalDistance(edited.records), 6750);
  const jul = A.groupRecords(edited.records, 'month').find(function (x) { return x.key === '2026-07'; });
  assert.strictEqual(jul.subtotal, 500);
  const undone = A.performUndo(edited);
  assert.strictEqual(undone.undone, true);
  assert.strictEqual(A.totalDistance(undone.data.records), 6450);
});

t('导出 → 导入往返一致', function () {
  const d = { version: 1, records: A.clone(records), undoStack: [] };
  const exp = A.buildExportObject(d);
  const imp = A.parseImportText(JSON.stringify(exp));
  assert.strictEqual(imp.length, 14);
  assert.strictEqual(A.totalDistance(imp), 6450);
  assert.strictEqual(imp[0].id, records[0].id);
});

t('旧 CLI 格式可直接导入；非法内容明确报错', function () {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'backup', 'swim_data.json'), 'utf8');
  const imp = A.parseImportText(raw);
  assert.strictEqual(imp.length, 14);
  assert.throws(function () { A.parseImportText('{bad json'); }, /JSON 解析失败/);
  assert.throws(function () { A.parseImportText(JSON.stringify({ foo: 1 })); }, /未能识别/);
});

console.log('\n全部通过：' + passed + ' 项断言');
