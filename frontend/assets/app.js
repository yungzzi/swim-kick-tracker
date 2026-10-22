'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const appBase = new URL('./', document.baseURI);
  const state = { csrf: null, data: null, group: 'all', tab: 'records', busy: false,
    editId: null, formRevision: 0, confirm: null, pending: null, loadSerial: 0,
    refreshQueued: false, resumeForm: false };
  let toastTimer;
  const desktop = window.matchMedia('(min-width: 900px)');
  const fmt = value => Number(value).toFixed(2);
  const localNow = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const newId = () => crypto.randomUUID ? crypto.randomUUID() :
    Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const kindLabel = kind => ({ balance: '初始累计', adjustment: '里程调整', training: '' })[kind] || '';

  function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 4000);
  }

  function status(message = '', error = true) {
    $('status').hidden = !message;
    $('status').classList.toggle('error', error);
    $('statusText').textContent = message;
  }

  function showLogin() {
    state.csrf = null;
    state.data = null;
    state.loadSerial++;
    if ($('recordDialog').open) {
      state.resumeForm = true;
      $('recordDialog').close();
    }
    $('confirmDialog').close();
    $('recordsList').replaceChildren();
    $('tableMonth').replaceChildren();
    $('tableWeek').replaceChildren();
    ['statTotal', 'statCount', 'statMonth', 'statWeek'].forEach(id => $(id).textContent = '—');
    $('headerSub').textContent = '';
    $('appView').hidden = true;
    $('loginView').hidden = false;
  }

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const headers = {};
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.csrf) headers['X-CSRF-Token'] = state.csrf;
    try {
      const response = await fetch(new URL(path.replace(/^\//, ''), appBase), { credentials: 'same-origin', cache: 'no-store',
        ...options, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal });
      let result;
      try { result = await response.json(); } catch { result = { detail: '响应无法识别，请稍后刷新核对' }; }
      if (!response.ok) {
        const error = new Error(typeof result.detail === 'string' ? result.detail : '请求未完成，请检查输入');
        error.status = response.status;
        if (response.status === 401 && path !== '/api/login') showLogin();
        throw error;
      }
      return result;
    } catch (error) {
      if (!error.status) throw new Error('连接中断或请求未确认。输入已保留，请刷新核对是否已保存后再重试。');
      throw error;
    } finally { clearTimeout(timer); }
  }

  async function refresh(silent = false) {
    if (!state.csrf) return;
    if (state.busy) { state.refreshQueued = true; return; }
    const serial = ++state.loadSerial;
    const group = state.group;
    try {
      const data = await api('/api/state?group_by=' + encodeURIComponent(group));
      if (serial !== state.loadSerial || !state.csrf) return;
      state.data = data;
      render();
      status();
      if (!silent) toast('已读取最新记录');
    } catch (error) { status(error.message); }
  }

  function groupLabel(key) {
    if (/^\d{4}-W\d+$/.test(key)) return key.slice(0, 4) + ' 年第 ' + Number(key.slice(6)) + ' 周';
    if (/^\d{4}-\d{2}$/.test(key)) return key.slice(0, 4) + ' 年 ' + Number(key.slice(5)) + ' 月';
    return /^\d{4}$/.test(key) ? key + ' 年' : key;
  }

  function row(record) {
    return `<div class="record-row" data-id="${escape(record.id)}"><div class="record-main">
      <div class="record-time">${escape(record.datetime.replace('T', ' '))}</div>
      <div class="record-dist">${fmt(record.distance)} <small>米</small>
      ${kindLabel(record.kind) ? `<span class="record-note">${kindLabel(record.kind)}</span>` : ''}</div>
      ${record.note ? `<div class="hint">${escape(record.note)}</div>` : ''}</div>
      <div class="row-actions"><button data-act="edit" aria-label="编辑记录">✏️</button>
      <button data-act="delete" aria-label="删除记录" class="del">🗑</button></div></div>`;
  }

  function recordList(records) {
    if (!desktop.matches) return records.map(row).join('');
    return `<div class="records-table-wrap"><table class="records-table">
      <caption class="sr-only">训练记录，时间统一为北京时间</caption>
      <thead><tr><th scope="col">日期时间</th><th scope="col">距离 / 米</th>
      <th scope="col">类型</th><th scope="col">备注</th><th scope="col">操作</th></tr></thead>
      <tbody>${records.map(record => `<tr data-id="${escape(record.id)}">
        <td><time datetime="${escape(record.datetime)}">${escape(record.datetime.slice(0, 10))}<br><span class="muted">${escape(record.datetime.slice(11))}</span></time></td>
        <td class="distance-cell">${fmt(record.distance)}</td>
        <td><span class="kind-badge${record.kind === 'training' ? ' training' : ''}">${kindLabel(record.kind) || '训练'}</span></td>
        <td class="note-cell">${record.note ? escape(record.note) : '<span class="muted">—</span>'}</td>
        <td><div class="row-actions"><button data-act="edit" aria-label="编辑记录" title="编辑记录">✏️</button>
        <button data-act="delete" aria-label="删除记录" title="删除记录" class="del">🗑</button></div></td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function render() {
    if (!state.data) return;
    const data = state.data, total = data.summary;
    $('headerSub').textContent = `累计 ${fmt(total.distance)} 米 · ${total.training_count} 次训练`;
    $('statTotal').textContent = fmt(total.distance);
    $('statCount').textContent = total.training_count;
    $('recordCount').textContent = `共 ${total.record_count} 条记录`;
    $('recordSummary').textContent = `${total.record_count} 条记录 · 按时间倒序排列`;
    $('statMonth').textContent = fmt(total.month.distance);
    $('statWeek').textContent = fmt(total.week.distance);
    $('undoBtn').hidden = !data.undo;
    $('undoBtn').title = data.undo ? '撤销：' + data.undo.description : '暂无可撤销操作';
    document.querySelectorAll('[data-group]').forEach(button =>
      button.classList.toggle('active', button.dataset.group === state.group));
    if (!data.records.length) $('recordsList').innerHTML = '<div class="empty">还没有记录<br>点右下角 ＋ 开始记录，或在「数据」页导入历史备份。</div>';
    else if (state.group === 'all') $('recordsList').innerHTML = recordList(data.records);
    else $('recordsList').innerHTML = data.groups.map(group =>
      `<details class="group-card" open><summary class="group-head"><span class="group-title">${escape(groupLabel(group.key))}</span>
      <span class="group-meta">${group.training_count} 次训练 · ${group.record_count} 条<br><b>${fmt(group.distance)}</b> 米 <span class="group-chevron" aria-hidden="true">▾</span></span></summary>
      <div>${recordList(group.records)}</div></details>`).join('');
    if (state.tab === 'stats') renderStats();
  }

  function table(id, rows, week = false) {
    $(id).innerHTML = rows.length ? '<table class="sm"><thead><tr><th>时间</th><th>训练次数</th><th>距离 / 米</th></tr></thead><tbody>' +
      rows.slice().reverse().map(item => `<tr><td>${escape(groupLabel(item.key))}${week ? `<br><small>${item.start} 至 ${item.end}</small>` : ''}</td>
      <td>${item.training_count}</td><td>${fmt(item.distance)}</td></tr>`).join('') + '</tbody></table>' : '<p class="hint">暂无记录</p>';
  }

  function chart(id, items, cumulative = false) {
    const canvas = $(id), width = Math.max(1, canvas.getBoundingClientRect().width);
    const height = 200, ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio; canvas.height = height * ratio;
    const context = canvas.getContext('2d');
    context.scale(ratio, ratio);
    if (!items.length) {
      context.fillStyle = '#67748a'; context.textAlign = 'center';
      context.fillText('暂无数据', width / 2, height / 2); return;
    }
    const values = items.map(item => Number(item.distance));
    const max = Math.max(1, ...values), min = Math.min(0, ...values);
    const left = 45, right = width - 10, top = 18, bottom = height - 30;
    const y = value => bottom - (value - min) / (max - min) * (bottom - top);
    context.font = '10px sans-serif'; context.textAlign = 'right';
    for (let i = 0; i <= 3; i++) {
      const value = min + (max - min) * i / 3;
      context.strokeStyle = '#e2e8f2'; context.beginPath();
      context.moveTo(left, y(value)); context.lineTo(right, y(value)); context.stroke();
      context.fillStyle = '#67748a'; context.fillText(Math.round(value).toLocaleString(), left - 5, y(value) + 3);
    }
    context.fillStyle = '#155df0'; context.strokeStyle = '#155df0'; context.lineWidth = 2;
    if (cumulative) {
      const stamps = items.map(item => new Date(item.datetime + '+08:00').getTime());
      const duration = stamps[stamps.length - 1] - stamps[0];
      const x = index => duration ? left + (stamps[index] - stamps[0]) / duration * (right - left) : (left + right) / 2;
      context.beginPath();
      values.forEach((value, index) => index ? context.lineTo(x(index), y(value)) : context.moveTo(x(index), y(value)));
      context.stroke();
      [0, items.length - 1].forEach(index => {
        context.beginPath(); context.arc(x(index), y(values[index]), 3, 0, 2 * Math.PI); context.fill();
      });
      context.fillStyle = '#67748a'; context.textAlign = 'left';
      context.fillText(items[0].datetime.slice(0, 10), left, height - 8);
      context.textAlign = 'right'; context.fillText(items[items.length - 1].datetime.slice(0, 10), right, height - 8);
    } else {
      const space = (right - left) / items.length, barWidth = Math.min(28, space * .65);
      values.forEach((value, index) => {
        const x = left + index * space + (space - barWidth) / 2;
        context.fillStyle = '#155df0';
        context.fillRect(x, Math.min(y(value), y(0)), barWidth, Math.max(value ? 1 : 0, Math.abs(y(value) - y(0))));
        context.fillStyle = '#67748a'; context.textAlign = 'center';
        if (index % 2 === 0 || index === items.length - 1) context.fillText(items[index].key.slice(-2), x + barWidth / 2, height - 8);
      });
    }
  }

  function renderStats() {
    const totals = state.data.summary;
    chart('chartMonth', totals.months);
    chart('chartWeek', totals.weeks);
    chart('chartCum', totals.cumulative, true);
    table('tableMonth', totals.all_months);
    table('tableWeek', totals.weeks, true);
  }

  function switchTab(tab) {
    state.tab = tab;
    ['records', 'stats', 'data'].forEach(name => $('page-' + name).hidden = name !== tab);
    document.querySelectorAll('[data-tab]').forEach(button => {
      const active = button.dataset.tab === tab;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (tab === 'stats' && state.data) requestAnimationFrame(renderStats);
  }

  function openRecord(record = null) {
    if (!state.data || state.busy) return;
    state.editId = record ? record.id : null;
    state.formRevision = state.data.revision;
    state.pending = null;
    $('formTitle').textContent = record ? '编辑记录' : '新增训练记录';
    $('inpDistance').value = record ? record.distance : '';
    $('inpDatetime').value = record ? record.datetime : localNow();
    $('inpNote').value = record ? record.note : '';
    $('inpKind').value = record ? record.kind : 'training';
    updateDistanceControls();
    $('formError').textContent = '';
    $('formSave').disabled = false;
    $('recordDialog').showModal();
    if (desktop.matches) $('inpDistance').focus();
  }

  function updateDistanceControls() {
    $('inpDistance').min = $('inpKind').value === 'training' ? '0.01' : '-1000000000';
    $('distancePresets').hidden = $('inpKind').value !== 'training';
    document.querySelectorAll('[data-distance]').forEach(button => {
      const selected = $('inpDistance').value !== '' && Number($('inpDistance').value) === Number(button.dataset.distance);
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  async function perform(path, method, payload = {}, revision = state.data?.revision) {
    if (state.busy) return null;
    state.busy = true;
    state.loadSerial++;
    const key = JSON.stringify([path, method, revision, payload]);
    if (!state.pending || state.pending.key !== key) state.pending = { key, id: newId() };
    try {
      const data = await api(path, { method, body: { ...payload, revision, request_id: state.pending.id } });
      state.pending = null;
      state.data = data;
      status();
      // Mutations return the default grouping. Fetch the selected grouping afterwards.
      if (state.group !== 'all') state.refreshQueued = true;
      render();
      return data;
    } catch (error) {
      if (error.status === 409) {
        state.pending = null;
        state.refreshQueued = true;
        if ($('recordDialog').open) {
          $('formSave').disabled = true;
          error.message += '\n请保留需要的输入，取消后重新打开记录核对。';
        }
      }
      throw error;
    } finally {
      state.busy = false;
      if (state.refreshQueued) { state.refreshQueued = false; refresh(true); }
    }
  }

  function confirmAction(title, message, action, type = '') {
    state.confirm = action;
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = message;
    $('confirmError').textContent = '';
    $('confirmationLabel').hidden = $('confirmation').hidden = type !== 'clear';
    $('confirmation').value = '';
    $('importCheckLabel').hidden = type !== 'import';
    $('importCheck').checked = false;
    $('confirmOk').disabled = false;
    $('confirmDialog').dataset.type = type;
    $('confirmDialog').showModal();
  }

  $('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('loginBtn').disabled = true; $('loginError').textContent = '';
    try {
      const result = await api('/api/login', { method: 'POST', body: {
        username: $('username').value.trim(), password: $('password').value } });
      state.csrf = result.csrf_token;
      $('password').value = '';
      $('loginView').hidden = true; $('appView').hidden = false;
      await refresh(true);
      if (state.resumeForm) { state.resumeForm = false; $('recordDialog').showModal(); }
    } catch (error) { $('loginError').textContent = error.message; }
    finally { $('loginBtn').disabled = false; }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST', body: {} }); showLogin(); status(); }
    catch (error) { status(error.message); }
  });
  $('refreshBtn').addEventListener('click', () => refresh());
  $('fabAdd').addEventListener('click', () => openRecord());
  $('headerAdd').addEventListener('click', () => openRecord());
  $('formCancel').addEventListener('click', () => { if (!state.busy) $('recordDialog').close(); });
  $('inpKind').addEventListener('change', updateDistanceControls);
  $('inpDistance').addEventListener('input', updateDistanceControls);
  $('distancePresets').addEventListener('click', event => {
    const button = event.target.closest('[data-distance]');
    if (!button) return;
    $('inpDistance').value = button.dataset.distance;
    updateDistanceControls();
  });
  $('recordDialog').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
  $('confirmDialog').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
  $('recordForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.busy) return;
    $('formError').textContent = ''; $('formSave').disabled = true;
    const record = { distance: $('inpDistance').value, datetime: $('inpDatetime').value,
      note: $('inpNote').value, kind: $('inpKind').value };
    if (state.editId) record.id = state.editId;
    try {
      await perform(state.editId ? '/api/records/' + encodeURIComponent(state.editId) : '/api/records',
        state.editId ? 'PUT' : 'POST', { record }, state.formRevision);
      $('recordDialog').close(); toast('已保存');
    } catch (error) {
      $('formError').textContent = error.message;
      if (error.status !== 409) $('formSave').disabled = false;
    }
  });
  $('recordsList').addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (!button || state.busy) return;
    const record = state.data.records.find(item => item.id === button.closest('[data-id]').dataset.id);
    if (!record) return;
    if (button.dataset.act === 'edit') return openRecord(record);
    const revision = state.data.revision;
    confirmAction('删除记录', `删除 ${record.datetime.replace('T', ' ')} 的 ${fmt(record.distance)} 米记录？`,
      () => perform('/api/records/' + encodeURIComponent(record.id), 'DELETE', {}, revision));
  });
  $('undoBtn').addEventListener('click', () => {
    if (!state.data?.undo || state.busy) return;
    const revision = state.data.revision;
    confirmAction('撤销最近操作', `将撤销：${state.data.undo.description}\n会恢复到这次操作之前的记录。`,
      () => perform('/api/undo', 'POST', {}, revision));
  });
  $('clearBtn').addEventListener('click', () => {
    const revision = state.data.revision;
    confirmAction('清空所有记录', `将清空 ${state.data.summary.record_count} 条记录。请输入确认文字后继续。`,
      () => perform('/api/clear', 'POST', { confirmation: $('confirmation').value }, revision), 'clear');
  });
  $('confirmCancel').addEventListener('click', () => { if (!state.busy) $('confirmDialog').close(); });
  $('confirmForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.busy || !state.confirm) return;
    const type = $('confirmDialog').dataset.type;
    if (type === 'clear' && $('confirmation').value !== '确认清空') {
      $('confirmError').textContent = '请输入“确认清空”'; return;
    }
    if (type === 'import' && !$('importCheck').checked) {
      $('confirmError').textContent = '请核对预览并勾选确认'; return;
    }
    $('confirmOk').disabled = true; $('confirmError').textContent = '';
    try { await state.confirm(); $('confirmDialog').close(); toast('操作已完成'); }
    catch (error) { $('confirmError').textContent = error.message; }
    finally { $('confirmOk').disabled = false; }
  });
  $('groupSeg').addEventListener('click', event => {
    const button = event.target.closest('[data-group]');
    if (!button || state.busy) return;
    state.group = button.dataset.group;
    refresh(true);
  });
  document.querySelectorAll('[data-tab]').forEach(button =>
    button.addEventListener('click', () => switchTab(button.dataset.tab)));
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async event => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file || state.busy) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('文件过大，最大 2 MB');
      let document;
      try { document = JSON.parse(await file.text()); } catch { throw new Error('无法读取 JSON，请选择导出的原始备份文件'); }
      const preview = await api('/api/import/preview', { method: 'POST', body: { document } });
      confirmAction('导入预览', `来源：${preview.source}\n导入 ${preview.record_count} 条记录，累计 ${fmt(preview.distance)} 米\n`
        + `${preview.training_count} 次训练，${preview.balance_count} 条初始累计，${preview.adjustment_count} 条调整\n`
        + `时间：${preview.first || '无'} 至 ${preview.last || '无'}\n`
        + `将替换现有 ${preview.current.record_count} 条、${fmt(preview.current.distance)} 米记录。`,
        () => perform('/api/import', 'POST', { document, preview_hash: preview.preview_hash }, preview.revision), 'import');
    } catch (error) { status('导入未完成：' + error.message); }
  });
  $('exportBtn').addEventListener('click', async () => {
    $('exportBtn').disabled = true;
    try {
      const document = await api('/api/export');
      const filename = 'swim-data-backup-' + document.exportedAt.slice(0, 10) + '.json';
      const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
      const anchor = window.document.createElement('a');
      anchor.href = url; anchor.download = filename;
      window.document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      try { await navigator.clipboard.writeText(filename); } catch { /* Download works without clipboard. */ }
      toast('已生成备份，请确认下载完成：' + filename);
    } catch (error) { status(error.message); }
    finally { $('exportBtn').disabled = false; }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.csrf) refresh(true);
  });
  window.addEventListener('online', () => { if (state.csrf) refresh(true); });
  window.addEventListener('offline', () => status('当前已断网，新操作尚不能保存。请保留输入，联网后刷新核对。'));
  window.addEventListener('resize', () => { if (state.tab === 'stats' && state.data) renderStats(); });
  if (desktop.addEventListener) desktop.addEventListener('change', render);
  else desktop.addListener(render);
  (async () => {
    try {
      const session = await api('/api/session');
      state.csrf = session.csrf_token;
      $('appView').hidden = false;
      await refresh(true);
    } catch (error) { showLogin(); if (error.status !== 401) status(error.message); }
  })();
})();
