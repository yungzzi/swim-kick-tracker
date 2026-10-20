/* 自由泳打腿里程计数器 - 旧静态网页版（仅供历史参考和数据恢复）
 * 当前服务器版入口：frontend/ + backend/，见 README.md。
 * 纯静态单页应用：localStorage 存储，无后端、无账号。
 * 纯函数部分可在 Node 中直接 require 做单元测试。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = api;
  } else {
    root.SwimApp = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { api.init(); });
      } else {
        api.init();
      }
    }
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- 兼容旧浏览器/WebView 的最小补齐 ---------- */
  if (!String.prototype.padStart) {
    String.prototype.padStart = function (len, ch) {
      var s = String(this);
      var fill = ch === undefined ? ' ' : String(ch);
      while (s.length < len) { s = fill + s; }
      return s;
    };
  }
  if (!Array.prototype.find) {
    Array.prototype.find = function (fn) {
      for (var i = 0; i < this.length; i++) {
        if (fn(this[i], i, this)) return this[i];
      }
      return undefined;
    };
  }
  if (!Array.prototype.findIndex) {
    Array.prototype.findIndex = function (fn) {
      for (var i = 0; i < this.length; i++) {
        if (fn(this[i], i, this)) return i;
      }
      return -1;
    };
  }
  if (typeof Element !== 'undefined' && !Element.prototype.matches) {
    Element.prototype.matches = Element.prototype.msMatchesSelector ||
      Element.prototype.webkitMatchesSelector ||
      function (sel) {
        var all = document.querySelectorAll(sel);
        for (var i = 0; i < all.length; i++) {
          if (all[i] === this) return true;
        }
        return false;
      };
  }
  if (typeof Element !== 'undefined' && !Element.prototype.closest) {
    Element.prototype.closest = function (sel) {
      var el = this;
      while (el && el.nodeType === 1) {
        if (el.matches(sel)) return el;
        el = el.parentNode || null;
      }
      return null;
    };
  }
  var EPS = Number.EPSILON || 1e-9;

  var STORAGE_KEY = 'swim_counter_v1';
  var DATA_VERSION = 1;
  var MAX_UNDO = 50;

  /* ---------- 纯函数：格式化 / 解析 ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }

  function round2(n) { return Math.round((Number(n) + EPS) * 100) / 100; }

  function formatDistance(n) { return round2(n).toFixed(2); }

  /* "YYYY-MM-DDTHH:mm:ss"（本地时间）或 "YYYY-MM-DD HH:mm:ss"（CLI 格式）→ Date */
  function parseDateTime(s) {
    if (!s) return null;
    var t = String(s).replace(' ', 'T');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(t)) return null;
    var d = new Date(t);
    return isNaN(d.getTime()) ? null : d;
  }

  function formatDateTimeLocal(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function nowDateTimeString() { return formatDateTimeLocal(new Date()); }

  function fmtDisplay(s) {
    var d = parseDateTime(s);
    if (!d) return String(s || '');
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtWeekday(s) {
    var d = parseDateTime(s);
    if (!d) return '';
    return '周' + '日一二三四五六'.charAt(d.getDay());
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 纯函数：数据模型 ---------- */
  function emptyData() {
    return {
      version: DATA_VERSION,
      records: [],
      undoStack: [],
      lastBackupAt: null,
      reminderDismissed: null
    };
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  function createId() {
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function normalizeRecord(rec) {
    var d = parseDateTime(rec && rec.datetime);
    if (!d) throw new Error('记录时间无效：' + (rec && rec.datetime));
    var dist = Number(rec && rec.distance);
    if (!isFinite(dist) || dist <= 0) throw new Error('距离必须为正数');
    return {
      id: rec.id ? String(rec.id) : createId(),
      distance: round2(dist),
      datetime: formatDateTimeLocal(d),
      note: rec.note ? String(rec.note).slice(0, 30) : ''
    };
  }

  function normalizeRecords(arr) {
    if (!Array.isArray(arr)) throw new Error('记录数据格式不正确');
    return arr.map(normalizeRecord);
  }

  /* 旧命令行版 swim_data.json（logs 日志流）→ 记录数组 */
  function fromLegacyCLI(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.logs)) return null;
    var records = obj.logs.map(function (log, i) {
      if (!log || log.change_value === undefined) throw new Error('第 ' + (i + 1) + ' 条日志缺少 change_value');
      var op = String(log.operation || '');
      var note = op === '首次设置初始距离' ? '初始累计' : (op && op !== '录入本次打腿距离' ? op : '');
      return {
        id: 'legacy' + pad2(i + 1),
        distance: Number(log.change_value),
        datetime: String(log.time).replace(' ', 'T'),
        note: note
      };
    });
    return normalizeRecords(records);
  }

  /* 本 App 导出格式 → 记录数组 */
  function fromAppExport(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.records)) return null;
    return normalizeRecords(obj.records);
  }

  function totalDistance(records) {
    return round2(records.reduce(function (s, r) { return s + Number(r.distance); }, 0));
  }

  function totalCount(records) { return records.length; }

  function sortedDesc(records) {
    return records.slice().sort(function (a, b) {
      return a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : 0;
    });
  }

  /* ---------- 纯函数：数据变更（均先压撤销快照，返回新数据对象） ---------- */
  function pushUndo(data, desc) {
    var d = clone(data);
    d.undoStack = (data.undoStack || []).slice();
    d.undoStack.push({ desc: desc, records: clone(data.records) });
    if (d.undoStack.length > MAX_UNDO) {
      d.undoStack = d.undoStack.slice(d.undoStack.length - MAX_UNDO);
    }
    return d;
  }

  function addRecord(data, input) {
    var d = pushUndo(data, '新增记录');
    d.records = d.records.slice();
    d.records.push(normalizeRecord(input));
    return d;
  }

  function editRecord(data, id, input) {
    var d = pushUndo(data, '编辑记录');
    var idx = d.records.findIndex(function (r) { return r.id === id; });
    if (idx < 0) throw new Error('记录不存在');
    var rec = normalizeRecord(input);
    rec.id = String(id);
    if (d.records[idx].note) rec.note = d.records[idx].note;
    d.records = d.records.slice();
    d.records[idx] = rec;
    return d;
  }

  function deleteRecord(data, id) {
    var d = pushUndo(data, '删除记录');
    d.records = d.records.filter(function (r) { return r.id !== id; });
    return d;
  }

  function clearAll(data) {
    var d = pushUndo(data, '清空所有数据');
    d.records = [];
    return d;
  }

  function performUndo(data) {
    var stack = (data.undoStack || []).slice();
    if (!stack.length) return { data: clone(data), undone: false, desc: '' };
    var snap = stack.pop();
    var d = clone(data);
    d.records = clone(snap.records);
    d.undoStack = stack;
    return { data: d, undone: true, desc: snap.desc };
  }

  /* ---------- 纯函数：分组与统计（周以周一为一周开始） ---------- */
  function isoWeekOf(date) {
    var d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var day = (d.getDay() + 6) % 7; // 周一=0
    d.setDate(d.getDate() - day);   // 本周周一
    var thursday = new Date(d);
    thursday.setDate(thursday.getDate() + 3);
    var year = thursday.getFullYear(); // ISO 周年
    var firstThursday = new Date(year, 0, 4);
    var firstMonday = new Date(firstThursday.getFullYear(), firstThursday.getMonth(),
      firstThursday.getDate() - ((firstThursday.getDay() + 6) % 7));
    var week = Math.floor((d - firstMonday) / 604800000) + 1;
    return { year: year, week: week, monday: d };
  }

  function weekRangeLabel(monday) {
    var sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);
    function md(dt) { return pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()); }
    return monday.getFullYear() + '-' + md(monday) + ' ~ ' + md(sunday);
  }

  function groupRecords(records, mode) {
    var groups = [];
    var map = {};
    records.forEach(function (r) {
      var d = parseDateTime(r.datetime);
      if (!d) return;
      var key, label;
      if (mode === 'year') {
        key = String(d.getFullYear());
        label = d.getFullYear() + ' 年';
      } else if (mode === 'month') {
        key = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
        label = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月';
      } else if (mode === 'week') {
        var w = isoWeekOf(d);
        key = w.year + '-W' + pad2(w.week);
        label = w.year + ' 年第 ' + w.week + ' 周 · ' + weekRangeLabel(w.monday);
      } else if (mode === 'day') {
        key = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
        label = key + ' ' + fmtWeekday(r.datetime);
      } else {
        key = 'all';
        label = '全部记录';
      }
      if (!map[key]) {
        map[key] = { key: key, label: label, records: [] };
        groups.push(map[key]);
      }
      map[key].records.push(r);
    });
    groups.forEach(function (g) {
      g.subtotal = totalDistance(g.records);
      g.count = g.records.length;
      g.records = sortedDesc(g.records);
    });
    groups.sort(function (a, b) { return a.key < b.key ? 1 : a.key > b.key ? -1 : 0; });
    return groups;
  }

  /* 按月汇总，时间升序 */
  function monthlySummary(records) {
    return groupRecords(records, 'month').slice().reverse().map(function (g) {
      return { key: g.key, label: g.label, total: g.subtotal, count: g.count };
    });
  }

  /* 近 N 个自然周（含当前周）汇总，时间升序 */
  function weeklySummary(records, weeks) {
    weeks = weeks || 12;
    var cur = isoWeekOf(new Date());
    var byWeek = {};
    groupRecords(records, 'week').forEach(function (g) { byWeek[g.key] = g; });
    var list = [];
    for (var i = weeks - 1; i >= 0; i--) {
      var d0 = new Date(cur.monday);
      d0.setDate(d0.getDate() - i * 7);
      var w = isoWeekOf(d0);
      var key = w.year + '-W' + pad2(w.week);
      var g = byWeek[key];
      list.push({
        key: key,
        label: w.year + ' 年第 ' + w.week + ' 周',
        range: weekRangeLabel(w.monday),
        total: g ? g.subtotal : 0,
        count: g ? g.count : 0
      });
    }
    return list;
  }

  function currentTotals(records) {
    var now = new Date();
    var mk = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
    var w = isoWeekOf(now);
    var wk = w.year + '-W' + pad2(w.week);
    var mt = 0, mc = 0, wt = 0, wc = 0;
    records.forEach(function (r) {
      var d = parseDateTime(r.datetime);
      if (!d) return;
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        mt += Number(r.distance); mc++;
      }
      var rw = isoWeekOf(d);
      if (rw.year + '-W' + pad2(rw.week) === wk) {
        wt += Number(r.distance); wc++;
      }
    });
    return {
      monthTotal: round2(mt), monthCount: mc,
      weekTotal: round2(wt), weekCount: wc
    };
  }

  /* 累计趋势：按时间升序的 {datetime, total} 序列 */
  function cumulativeSeries(records) {
    var arr = records.slice().sort(function (a, b) {
      return a.datetime < b.datetime ? -1 : a.datetime > b.datetime ? 1 : 0;
    });
    var sum = 0;
    return arr.map(function (r) {
      sum = round2(sum + Number(r.distance));
      return { datetime: r.datetime, total: sum };
    });
  }

  /* ---------- 纯函数：导入 / 导出 ---------- */
  function parseImportText(text) {
    var obj;
    try {
      obj = JSON.parse(text);
    } catch (e) {
      throw new Error('JSON 解析失败：' + e.message);
    }
    var records = fromAppExport(obj) || fromLegacyCLI(obj);
    if (!records) throw new Error('未能识别记录：需要本 App 导出格式或旧版 swim_data.json 格式');
    return records;
  }

  function buildExportObject(data) {
    return {
      app: 'swim_kick_counter',
      version: DATA_VERSION,
      exportedAt: nowDateTimeString(),
      records: clone(data.records)
    };
  }

  function replaceAll(data, records, desc) {
    var d = pushUndo(data, desc || '导入数据');
    d.records = normalizeRecords(records);
    return d;
  }

  /* ---------- DOM 层 ---------- */
  var els = null;
  var state = {
    data: emptyData(), storageOk: true, tab: 'records', editingId: null,
    toastTimer: null, groupMode: 'all', collapsed: {}
  };

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    if (!els || !els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.classList.add('hidden'); }, 2600);
  }

  function saveData() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      if (!state.storageOk) { state.storageOk = true; toast('本地存储已恢复可用'); }
    } catch (e) {
      state.storageOk = false;
      toast('⚠ 无法写入 localStorage：数据仅保留在内存，刷新后会丢失！');
    }
  }

  function trySeedImport() {
    var seed = (typeof window !== 'undefined' && window.SEED_DATA) ? window.SEED_DATA : null;
    if (!seed) return null;
    try {
      var records = fromAppExport(seed) || fromLegacyCLI(seed);
      if (!records) return null;
      var data = emptyData();
      data.records = records;
      state.data = data;
      saveData();
      setTimeout(function () {
        toast('✅ 已自动导入历史数据：' + records.length + ' 条 · 累计 ' + formatDistance(totalDistance(records)) + ' 米');
      }, 0);
      return data;
    } catch (e) {
      setTimeout(function () { toast('⚠ 种子数据导入失败：' + e.message); }, 0);
      return null;
    }
  }

  function loadData() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { state.storageOk = false; }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.records)) {
          return {
            version: DATA_VERSION,
            records: normalizeRecords(parsed.records),
            undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack : [],
            lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
            reminderDismissed: typeof parsed.reminderDismissed === 'string' ? parsed.reminderDismissed : null
          };
        }
      } catch (e) { /* 数据损坏则走 seed/空数据 */ }
    }
    var seeded = trySeedImport();
    if (seeded) return seeded;
    return emptyData();
  }

  function updateSummary() {
    var total = totalDistance(state.data.records);
    var count = totalCount(state.data.records);
    var ct = currentTotals(state.data.records);
    $('headerSub').textContent = '累计 ' + formatDistance(total) + ' 米 · ' + count + ' 次';
    $('statTotal').textContent = formatDistance(total);
    $('statCount').textContent = String(count);
    $('statMonth').textContent = formatDistance(ct.monthTotal);
    $('statWeek').textContent = formatDistance(ct.weekTotal);
  }

  function renderRecords() {
    var container = $('recordsList');
    var records = state.data.records;
    if (!records.length) {
      container.innerHTML = '<div class="empty">🏊 暂无记录<br>点右下角 ＋ 录入第一条打腿距离吧<br>' +
        '<span class="empty-hint">没有历史数据？可在「数据」页导入 JSON 备份，或改用含初始数据的「手机版/index.html」。</span></div>';
      return;
    }
    function rowHtml(r) {
      return '<div class="record-row" data-id="' + esc(r.id) + '">' +
          '<div class="record-main">' +
            '<div class="record-time">' + esc(fmtDisplay(r.datetime)) + ' ' + esc(fmtWeekday(r.datetime)) + '</div>' +
            '<div class="record-dist">' + formatDistance(r.distance) + ' <small>米</small>' +
              (r.note ? '<span class="record-note">' + esc(r.note) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="row-actions">' +
            '<button data-act="edit" title="编辑" aria-label="编辑">✏️</button>' +
            '<button data-act="del" class="del" title="删除" aria-label="删除">🗑</button>' +
          '</div>' +
        '</div>';
    }
    if (state.groupMode === 'all') {
      container.innerHTML = sortedDesc(records).map(rowHtml).join('');
      return;
    }
    var groups = groupRecords(records, state.groupMode);
    var html = '';
    groups.forEach(function (g) {
      var collapsed = !!state.collapsed[g.key];
      html += '<div class="group-card' + (collapsed ? ' collapsed' : '') + '" data-gkey="' + esc(g.key) + '">' +
        '<div class="group-head">' +
          '<span class="group-title">' + esc(g.label) + '</span>' +
          '<span class="group-meta">' + g.count + ' 次 · <b>' + formatDistance(g.subtotal) + '</b> 米</span>' +
          '<span class="group-chev">▾</span>' +
        '</div>' +
        '<div class="group-body">' + g.records.map(rowHtml).join('') + '</div>' +
      '</div>';
    });
    container.innerHTML = html;
  }

  function renderStatsPage() {
    var records = state.data.records;
    var ph = $('statsPlaceholder');
    if (ph) ph.hidden = true;
    var months = monthlySummary(records);
    drawBarChart($('chartMonth'), months.slice(-12).map(function (m) {
      return { label: parseInt(m.key.slice(5), 10) + '月', value: m.total, valueLabel: Math.round(m.total) };
    }), '#155df0');
    var weeks = weeklySummary(records, 12);
    drawBarChart($('chartWeek'), weeks.map(function (w) {
      return { label: w.key.slice(w.key.indexOf('W') + 1), value: w.total, valueLabel: Math.round(w.total) };
    }), '#0891b2');
    drawLineChart($('chartCum'), cumulativeSeries(records));
    renderMonthTable(months);
    renderWeekTable(weeks);
  }

  function setupCanvas(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(240, canvas.parentElement.clientWidth || 300);
    var h = 180;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawBarChart(canvas, items, color) {
    var s = setupCanvas(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    if (!items.length) {
      ctx.fillStyle = '#67748a';
      ctx.textAlign = 'center';
      ctx.font = '13px sans-serif';
      ctx.fillText('暂无数据', w / 2, h / 2);
      return;
    }
    var padL = 6, padR = 6, padT = 20, padB = 24;
    var maxV = 1;
    items.forEach(function (it) { if (it.value > maxV) maxV = it.value; });
    var bw = (w - padL - padR) / items.length;
    var barW = Math.min(28, bw * 0.62);
    items.forEach(function (it, i) {
      var x = padL + i * bw + (bw - barW) / 2;
      var bh = ((h - padT - padB) * it.value) / maxV;
      var y = h - padB - bh;
      if (bh > 0.5) {
        ctx.fillStyle = color;
        roundRectPath(ctx, x, y, barW, bh, Math.min(6, barW / 2));
        ctx.fill();
      }
      ctx.fillStyle = '#67748a';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      if (bh > 20) ctx.fillText(String(it.valueLabel === undefined ? it.value : it.valueLabel), x + barW / 2, y - 4);
      ctx.fillText(it.label, x + barW / 2, h - 8);
    });
  }

  function drawLineChart(canvas, points) {
    var s = setupCanvas(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    if (!points.length) {
      ctx.fillStyle = '#67748a';
      ctx.textAlign = 'center';
      ctx.font = '13px sans-serif';
      ctx.fillText('暂无数据', w / 2, h / 2);
      return;
    }
    var padL = 10, padR = 10, padT = 18, padB = 24;
    var plotW = w - padL - padR, plotH = h - padT - padB;
    var maxV = Math.max(1, points[points.length - 1].total);
    function px(i) { return points.length === 1 ? padL + plotW / 2 : padL + (plotW * i) / (points.length - 1); }
    function py(v) { return padT + plotH - (plotH * v) / maxV; }
    ctx.strokeStyle = '#e6ebf4';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 3; g++) {
      var gy = padT + (plotH * g) / 3;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
    }
    ctx.strokeStyle = '#155df0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach(function (p, i) {
      var x = px(i), y = py(p.total);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = '#155df0';
    points.forEach(function (p, i) {
      if (points.length > 30 && i % 3 !== 0 && i !== points.length - 1) return;
      ctx.beginPath(); ctx.arc(px(i), py(p.total), 2.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#67748a';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('0', padL, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText(formatDistance(points[points.length - 1].total) + ' 米', w - padR, h - 8);
    ctx.textAlign = 'left';
    ctx.fillText(fmtDisplay(points[0].datetime), padL, 12);
  }

  function renderMonthTable(months) {
    var el = $('tableMonth');
    if (!months.length) { el.innerHTML = '<p class="hint">暂无记录</p>'; return; }
    var rows = months.slice().reverse().map(function (m) {
      return '<tr><td>' + esc(m.label) + '</td><td>' + m.count + '</td><td>' + formatDistance(m.total) + '</td></tr>';
    }).join('');
    el.innerHTML = '<table class="sm"><thead><tr><th>月份</th><th>次数</th><th>距离（米）</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderWeekTable(weeks) {
    var el = $('tableWeek');
    var rows = weeks.map(function (w) {
      return '<tr><td>' + esc(w.label) + '</td><td>' + esc(w.range) + '</td><td>' + w.count + '</td><td>' + formatDistance(w.total) + '</td></tr>';
    }).join('');
    el.innerHTML = '<table class="sm"><thead><tr><th>周</th><th>日期范围</th><th>次数</th><th>距离（米）</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderDataPage() {
    /* 数据页按钮在后续分支接线 */
  }

  function render() {
    els.undoBtn.hidden = !(state.data.undoStack && state.data.undoStack.length);
    updateSummary();
    renderRecords();
    if (state.tab === 'stats') renderStatsPage();
  }

  function switchTab(tab) {
    state.tab = tab;
    ['records', 'stats', 'data'].forEach(function (t) {
      $('page-' + t).hidden = (t !== tab);
    });
    var navs = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < navs.length; i++) {
      if (navs[i].getAttribute('data-tab') === tab) {
        navs[i].classList.add('active');
      } else {
        navs[i].classList.remove('active');
      }
    }
    if (tab === 'stats') renderStatsPage();
    if (tab === 'data') renderDataPage();
  }

  function openAddModal() {
    state.editingId = null;
    $('formTitle').textContent = '新增打腿记录';
    $('inpDistance').value = '';
    var now = new Date();
    $('inpDatetime').value = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) +
      'T' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    $('formModal').classList.remove('hidden');
    setTimeout(function () { $('inpDistance').focus(); }, 60);
  }

  function openEditModal(id) {
    var rec = state.data.records.find(function (r) { return r.id === id; });
    if (!rec) return;
    state.editingId = id;
    $('formTitle').textContent = '编辑打腿记录';
    $('inpDistance').value = String(rec.distance);
    $('inpDatetime').value = rec.datetime.slice(0, 16);
    $('formModal').classList.remove('hidden');
    setTimeout(function () { $('inpDistance').focus(); }, 60);
  }

  function closeFormModal() { $('formModal').classList.add('hidden'); }

  function submitForm() {
    var distVal = $('inpDistance').value.trim();
    var dtVal = $('inpDatetime').value;
    var dist = Number(distVal);
    if (!distVal || !isFinite(dist) || dist <= 0) { toast('请输入大于 0 的距离'); return; }
    var d = parseDateTime(dtVal);
    if (!d) { toast('请选择有效的日期时间'); return; }
    try {
      var input = { distance: dist, datetime: formatDateTimeLocal(d) };
      if (state.editingId) {
        var orig = state.data.records.find(function (r) { return r.id === state.editingId; });
        // 只改了距离、未改时间时保留原秒数
        if (orig && orig.datetime.slice(0, 16) === input.datetime.slice(0, 16)) {
          input.datetime = orig.datetime;
        }
        state.data = editRecord(state.data, state.editingId, input);
      } else {
        state.data = addRecord(state.data, input);
      }
      saveData();
      render();
      closeFormModal();
      toast(state.editingId ? '✅ 已保存修改' : '✅ 已录入 ' + formatDistance(dist) + ' 米');
      state.editingId = null;
    } catch (e) {
      toast('保存失败：' + e.message);
    }
  }

  function askConfirm(title, msg, okLabel, cb) {
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmOk').textContent = okLabel || '确认';
    state.confirmCb = cb;
    $('confirmModal').classList.remove('hidden');
  }

  function closeConfirm() {
    $('confirmModal').classList.add('hidden');
    state.confirmCb = null;
  }

  function onRecordsAction(e) {
    var head = e.target.closest('.group-head');
    if (head) {
      var card = head.closest('.group-card');
      var gkey = card.getAttribute('data-gkey');
      card.classList.toggle('collapsed');
      if (gkey) state.collapsed[gkey] = card.classList.contains('collapsed');
      return;
    }
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var row = btn.closest('.record-row');
    if (!row) return;
    var id = row.getAttribute('data-id');
    if (btn.getAttribute('data-act') === 'edit') {
      openEditModal(id);
    } else if (btn.getAttribute('data-act') === 'del') {
      askConfirm('删除记录', '确定删除这条打腿记录吗？（可用"撤销"恢复）', '删除', function () {
        state.data = deleteRecord(state.data, id);
        saveData();
        render();
        toast('🗑 已删除记录');
      });
    }
  }

  function onUndo() {
    var res = performUndo(state.data);
    if (!res.undone) { toast('暂无可以撤销的操作'); return; }
    state.data = res.data;
    saveData();
    render();
    toast('↶ 已撤销：' + res.desc);
  }

  function onClear() {
    askConfirm('清空所有数据', '此操作将删除全部记录，确定继续吗？', '继续', function () {
      askConfirm('再次确认', '真的要清空所有数据吗？（仍可用"撤销"恢复）', '确认清空', function () {
        state.data = clearAll(state.data);
        saveData();
        render();
        toast('🗑 所有数据已清空');
      });
    });
  }

  function reimportSeed() {
    var seed = (typeof window !== 'undefined' && window.SEED_DATA) ? window.SEED_DATA : null;
    if (!seed) {
      toast('未找到初始数据（seed_data.js），可在「数据」页导入 JSON 备份');
      return;
    }
    var records;
    try {
      records = fromAppExport(seed) || fromLegacyCLI(seed);
    } catch (e) {
      toast('初始数据解析失败：' + e.message);
      return;
    }
    if (!records) { toast('初始数据格式无法识别'); return; }
    askConfirm('重新导入初始数据',
      '将导入 ' + records.length + ' 条初始记录，并整体替换当前 ' + state.data.records.length + ' 条（可用"撤销"恢复）。确定继续？',
      '导入', function () {
        state.data = replaceAll(state.data, records, '重新导入初始数据');
        saveData();
        render();
        toast('✅ 已重新导入 ' + records.length + ' 条记录');
      });
  }

  function todayStr() {
    var n = new Date();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
  }

  function daysSinceDateStr(s) {
    var d = parseDateTime(s + 'T00:00:00');
    if (!d) return null;
    var now = new Date();
    now.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    return Math.round((now - d) / 86400000);
  }

  function markBackedUp() {
    state.data.lastBackupAt = todayStr();
    state.data.reminderDismissed = todayStr();
    saveData();
    if (els && els.remindBanner) els.remindBanner.classList.add('hidden');
  }

  function copyTextToClipboard(text, okCb, failCb) {
    var fallback = function () {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) { if (okCb) okCb(); } else if (failCb) failCb();
      } catch (e) {
        if (failCb) failCb();
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { if (okCb) okCb(); }, fallback);
    } else {
      fallback();
    }
  }

  function onExport() {
    try {
      var obj = buildExportObject(state.data);
      var stamp = todayStr();
      var filename = 'swim-data-backup-' + stamp + '.json';
      var text = JSON.stringify(obj, null, 2);
      var afterSave = function () {
        markBackedUp();
        copyTextToClipboard(filename, function () {
          toast('⬇ 已导出 ' + state.data.records.length + ' 条记录，文件名已复制到剪贴板：' + filename);
        }, function () {
          toast('⬇ 已导出 ' + state.data.records.length + ' 条记录，文件名：' + filename +
            '（若浏览器存成随机名可手动改名，导入只认内容不认文件名）');
        });
      };
      // 电脑浏览器（localhost/HTTPS 环境）支持：弹出"保存位置"对话框，可自选文件夹
      // file:// 直接打开时用普通下载，避免弹原生保存框
      if (window.showSaveFilePicker && typeof location !== 'undefined' && location.protocol !== 'file:') {
        window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'JSON 备份', accept: { 'application/json': ['.json'] } }]
        }).then(function (handle) {
          return handle.createWritable().then(function (w) {
            return w.write(text).then(function () { return w.close(); });
          });
        }).then(afterSave, function (e) {
          if (e && e.name === 'AbortError') return; // 用户取消
          toast('导出失败：' + (e && e.message ? e.message : String(e)));
        });
        return;
      }
      var blob = new Blob([text], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      afterSave();
    } catch (e) {
      toast('导出失败：' + e.message);
    }
  }

  function copyBackup() {
    var text;
    try {
      text = JSON.stringify(buildExportObject(state.data), null, 2);
    } catch (e) {
      toast('复制失败：' + e.message);
      return;
    }
    copyTextToClipboard(text, function () {
      markBackedUp();
      toast('✅ 备份内容已复制，可直接粘贴到备忘录/文件保存');
    }, function () {
      toast('复制失败：请手动复制');
    });
  }

  function checkBackupReminder() {
    if (!els || !els.remindBanner) return;
    var d = state.data;
    if (d.reminderDismissed === todayStr()) return;
    var days = d.lastBackupAt ? daysSinceDateStr(d.lastBackupAt) : null;
    if (days !== null && days < 7) return;
    els.remindText.textContent = days === null
      ? '⏰ 还没有导出过备份，建议每周在「数据」页导出一次。'
      : '⏰ 已 ' + days + ' 天没有备份了，建议每周导出一次。';
    els.remindBanner.classList.remove('hidden');
  }

  function onImportFile(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = ''; // 允许重复选择同一文件
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var records;
      try {
        records = parseImportText(String(reader.result));
      } catch (err) {
        toast('❌ 导入失败：' + err.message);
        return;
      }
      askConfirm('导入数据',
        '将导入 ' + records.length + ' 条记录，并整体替换当前 ' + state.data.records.length + ' 条（可用"撤销"恢复）。确定继续？',
        '导入', function () {
          state.data = replaceAll(state.data, records, '导入数据');
          saveData();
          render();
          toast('✅ 已导入 ' + records.length + ' 条记录');
        });
    };
    reader.onerror = function () { toast('❌ 读取文件失败'); };
    reader.readAsText(file);
  }

  function init() {
    window.onerror = function (msg) { showError(msg); };
    try {
      els = {
        toast: $('toast'),
        undoBtn: $('undoBtn'),
        errBanner: $('errBanner'),
        fabAdd: $('fabAdd'),
        formModal: $('formModal'),
        formTitle: $('formTitle'),
        inpDistance: $('inpDistance'),
        inpDatetime: $('inpDatetime'),
        formCancel: $('formCancel'),
        formSave: $('formSave'),
        confirmModal: $('confirmModal'),
        confirmTitle: $('confirmTitle'),
        confirmMsg: $('confirmMsg'),
        confirmCancel: $('confirmCancel'),
        confirmOk: $('confirmOk'),
        importFile: $('importFile'),
        exportBtn: $('exportBtn'),
        importBtn: $('importBtn'),
        seedImportBtn: $('seedImportBtn'),
        copyBackupBtn: $('copyBackupBtn'),
        remindBanner: $('remindBanner'),
        remindText: $('remindText'),
        remindGo: $('remindGo'),
        remindClose: $('remindClose')
      };
      state.data = loadData();

      els.fabAdd.addEventListener('click', openAddModal);
      els.formCancel.addEventListener('click', closeFormModal);
      els.formSave.addEventListener('click', submitForm);
      els.undoBtn.addEventListener('click', onUndo);
      els.confirmCancel.addEventListener('click', closeConfirm);
      els.confirmOk.addEventListener('click', function () {
        var cb = state.confirmCb;
        closeConfirm();
        if (cb) cb();
      });
      $('recordsList').addEventListener('click', onRecordsAction);
      $('clearBtn').addEventListener('click', onClear);
      els.exportBtn.addEventListener('click', onExport);
      els.importBtn.addEventListener('click', function () { els.importFile.click(); });
      els.importFile.addEventListener('change', onImportFile);
      els.seedImportBtn.addEventListener('click', reimportSeed);
      els.copyBackupBtn.addEventListener('click', copyBackup);
      els.remindGo.addEventListener('click', function () {
        els.remindBanner.classList.add('hidden');
        switchTab('data');
      });
      els.remindClose.addEventListener('click', function () {
        els.remindBanner.classList.add('hidden');
        state.data.reminderDismissed = todayStr();
        saveData();
      });

      var navs = document.querySelectorAll('.nav-btn');
      for (var i = 0; i < navs.length; i++) {
        navs[i].addEventListener('click', function () { switchTab(this.getAttribute('data-tab')); });
      }
      var seg = $('groupSeg');
      var segBtns = seg.querySelectorAll('button');
      for (var j = 0; j < segBtns.length; j++) {
        segBtns[j].addEventListener('click', function () {
          state.groupMode = this.getAttribute('data-group');
          for (var k = 0; k < segBtns.length; k++) {
            if (segBtns[k] === this) {
              segBtns[k].classList.add('active');
            } else {
              segBtns[k].classList.remove('active');
            }
          }
          renderRecords();
        });
      }
      var resizeTimer = null;
      window.addEventListener('resize', function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          if (state.tab === 'stats') renderStatsPage();
        }, 200);
      });

      render();
      checkBackupReminder();
    } catch (e) {
      showError(e && e.message ? e.message : String(e));
    }
  }

  function showError(msg) {
    if (typeof document === 'undefined') return;
    var banner = document.getElementById('errBanner');
    if (!banner) return;
    banner.textContent = '⚠ 页面出错：' + msg;
    banner.style.display = 'block';
  }

  return {
    /* 供 Node 单测使用 */
    STORAGE_KEY: STORAGE_KEY,
    pad2: pad2,
    round2: round2,
    formatDistance: formatDistance,
    parseDateTime: parseDateTime,
    formatDateTimeLocal: formatDateTimeLocal,
    nowDateTimeString: nowDateTimeString,
    fmtDisplay: fmtDisplay,
    fmtWeekday: fmtWeekday,
    esc: esc,
    emptyData: emptyData,
    clone: clone,
    pushUndo: pushUndo,
    addRecord: addRecord,
    editRecord: editRecord,
    deleteRecord: deleteRecord,
    clearAll: clearAll,
    performUndo: performUndo,
    isoWeekOf: isoWeekOf,
    weekRangeLabel: weekRangeLabel,
    groupRecords: groupRecords,
    monthlySummary: monthlySummary,
    weeklySummary: weeklySummary,
    currentTotals: currentTotals,
    cumulativeSeries: cumulativeSeries,
    parseImportText: parseImportText,
    buildExportObject: buildExportObject,
    replaceAll: replaceAll,
    normalizeRecord: normalizeRecord,
    normalizeRecords: normalizeRecords,
    fromLegacyCLI: fromLegacyCLI,
    fromAppExport: fromAppExport,
    totalDistance: totalDistance,
    totalCount: totalCount,
    sortedDesc: sortedDesc,
    init: init
  };
});
