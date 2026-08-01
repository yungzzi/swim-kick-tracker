/* 自由泳打腿里程计数器 - 网页版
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

  var STORAGE_KEY = 'swim_counter_v1';
  var DATA_VERSION = 1;
  var MAX_UNDO = 50;

  /* ---------- 纯函数：格式化 / 解析 ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }

  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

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
    return { version: DATA_VERSION, records: [], undoStack: [] };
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

  /* ---------- DOM 层 ---------- */
  var els = null;
  var state = { data: emptyData(), storageOk: true, tab: 'records', editingId: null, toastTimer: null };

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
            undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack : []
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
    $('headerSub').textContent = '累计 ' + formatDistance(total) + ' 米 · ' + count + ' 次';
    $('statTotal').textContent = formatDistance(total);
    $('statCount').textContent = String(count);
    $('statMonth').textContent = '—';
    $('statWeek').textContent = '—';
  }

  function renderRecords() {
    var container = $('recordsList');
    var records = sortedDesc(state.data.records);
    if (!records.length) {
      container.innerHTML = '<div class="empty">🏊 暂无记录<br>点右下角 ＋ 录入第一条打腿距离吧</div>';
      return;
    }
    var html = '';
    records.forEach(function (r) {
      html +=
        '<div class="record-row" data-id="' + esc(r.id) + '">' +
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
    });
    container.innerHTML = html;
  }

  function renderStatsPage() {
    /* 统计页在 feature/statistics 分支实现 */
  }

  function renderDataPage() {
    /* 数据页按钮在后续分支接线 */
  }

  function render() {
    els.undoBtn.hidden = !(state.data.undoStack && state.data.undoStack.length);
    updateSummary();
    renderRecords();
  }

  function switchTab(tab) {
    state.tab = tab;
    ['records', 'stats', 'data'].forEach(function (t) {
      $('page-' + t).hidden = (t !== tab);
    });
    var navs = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < navs.length; i++) {
      navs[i].classList.toggle('active', navs[i].getAttribute('data-tab') === tab);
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

  function init() {
    els = {
      toast: $('toast'),
      undoBtn: $('undoBtn'),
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
      importFile: $('importFile')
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

    var navs = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < navs.length; i++) {
      navs[i].addEventListener('click', function () { switchTab(this.getAttribute('data-tab')); });
    }

    render();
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
