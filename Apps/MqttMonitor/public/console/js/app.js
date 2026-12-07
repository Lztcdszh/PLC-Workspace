/* 综合场站大宗骨料智慧管控平台 · 控制台主程序
   五个视图共用 /api/overview 的数据；实时消息走 WebSocket，其余 2 秒轮询。 */
(function () {
  'use strict';

  var S = {
    view: 'overview',
    overview: null,
    live: [],              // 实时消息流水（新的在后）
    project: null,         // 当前查看的项目名
    detail: null,          // /api/project 的结果
    alarmFilter: { project: '', level: '', unacked: false },
    query: { project: '', topic: '', windowMin: 60, points: [], rows: [] },
    conn: 'connecting',
    lastTrend: null,
    hoverChart: null,
  };

  var POLL_MS = 2000;
  var LIVE_MAX = 120;

  // ---------------------------------------------------------- 小工具

  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function hhmmss(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function ymd(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fullTime(ts) { return ts ? ymd(ts) + ' ' + hhmmss(ts) : '—'; }

  function fmtNum(v, digits) {
    if (v === null || v === undefined || v === '' || !isFinite(v)) return '—';
    var n = Number(v);
    if (digits !== undefined) return n.toFixed(digits);
    var abs = Math.abs(n);
    if (abs >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
    if (abs >= 100) return n.toFixed(0);
    if (abs >= 10) return n.toFixed(1);
    return n.toFixed(2);
  }

  function fmtBytes(n) {
    if (!n) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return v.toFixed(i ? 1 : 0) + ' ' + u[i];
  }

  function fmtDur(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return '—';
    if (ms > 0 && ms < 1000) return (ms / 1000).toFixed(1) + ' 秒';   // 亚秒节拍保留一位小数
    var s = Math.round(ms / 1000);
    if (s < 60) return s + ' 秒';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' 分 ' + (s % 60) + ' 秒';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时 ' + (m % 60) + ' 分';
    return Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时';
  }

  function fmtAgo(ts) {
    if (!ts) return '—';
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 5) return '刚刚';
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }

  var LEVEL = {
    ok: { text: '正常', cls: 'lv-ok', tag: 'tag--ok' },
    warn: { text: '预警', cls: 'lv-warn', tag: 'tag--warn' },
    alarm: { text: '告警', cls: 'lv-alarm', tag: 'tag--danger' },
    offline: { text: '离线', cls: 'lv-offline', tag: 'tag--mute' },
  };
  function lv(level) { return LEVEL[level] || LEVEL.ok; }

  var KIND = { threshold: '阈值', offline: '离线', online: '恢复', recover: '恢复' };

  function toast(msg, kind) {
    var box = $('toasts');
    var el = document.createElement('div');
    el.className = 'toast' + (kind ? ' toast--' + kind : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 300); }, 2600);
  }

  function fail(err) {
    console.error(err);
    toast((err && err.message) || String(err), 'error');
  }

  // ---------------------------------------------------------- 弹窗

  function openModal(title, html) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modal').classList.add('is-open');
  }
  function closeModal() {
    $('modal').classList.remove('is-open');
    $('modalBody').innerHTML = '';
    S.hoverChart = null;
  }

  function confirmModal(title, text, yesText, onYes) {
    openModal(title,
      '<div class="set-note">' + esc(text) + '</div>' +
      '<div class="set-actions" style="justify-content:flex-end">' +
      '<button class="btn btn--ghost" data-act="cancel">取消</button>' +
      '<button class="btn btn--danger" data-act="yes">' + esc(yesText) + '</button></div>');
    $('modalBody').onclick = function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      $('modalBody').onclick = null;
      closeModal();
      if (b.getAttribute('data-act') === 'yes') onYes();
    };
  }

  // ---------------------------------------------------------- 时钟 / 路由

  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  function tickClock() {
    var d = new Date();
    $('clockDate').textContent = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' 星期' + WEEK[d.getDay()];
    $('clockTime').textContent = hhmmss(d.getTime());
  }

  function go(view) {
    if (!$('view-' + view)) return;
    S.view = view;
    $$('.view').forEach(function (v) { v.classList.toggle('is-active', v.id === 'view-' + view); });
    $$('.nav__tab').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-view') === view); });
    if (view === 'projects') { if (!S.project && S.overview) pickProject(firstProject()); else if (S.project) loadProject(S.project); }
    if (view === 'alarms') loadAlarms();
    if (view === 'query') syncQuerySelectors();
    if (view === 'settings') { S.connFilled = false; renderSettings(); }
    if (view === 'overview') { drawTrend(); }
  }

  function firstProject() {
    var ps = (S.overview && S.overview.projects) || [];
    return ps.length ? ps[0].name : '';
  }

  // ---------------------------------------------------------- 总览

  function refreshOverview() {
    return Api.get('/api/overview').then(function (data) {
      S.overview = data;
      renderTopbar();
      renderOverview();
      if (S.view === 'projects') renderProjectList();
    }).catch(function (err) {
      console.error('[overview]', err);
      setConn('bad', '接口异常');
    });
  }

  function setConn(state, text) {
    var el = $('connState');
    el.className = 'conn' + (state === 'ok' ? ' is-ok' : state === 'bad' ? ' is-bad' : '');
    $('connText').textContent = text;
  }

  function renderTopbar() {
    var ov = S.overview;
    if (!ov) return;
    var b = ov.bridge || {};
    if (b.status === 'connected') setConn('ok', '已连接 ' + (b.clientId ? '' : '') + 'broker');
    else if (b.status === 'connecting' || b.status === 'reconnecting') setConn('mid', b.status === 'reconnecting' ? '重连中' : '连接中');
    else setConn('bad', b.status === 'error' ? '连接出错' : '未连接');

    var n = ov.alarms ? ov.alarms.unacked : 0;
    var badge = $('navAlarmBadge');
    badge.hidden = n <= 0;
    badge.textContent = n > 99 ? '99+' : String(n);

    var k = ov.kpi || {};
    var rate = k.topics ? Math.round((k.online / k.topics) * 1000) / 10 : 0;
    $('onlineRate').textContent = k.topics ? rate + '%' : '—';
    $('updateTime').textContent = hhmmss(ov.generatedAt);
    $('stageTime').textContent = hhmmss(ov.generatedAt);
  }

  var KPI_ICONS = {
    projects: '<path d="M4 26V15a12 12 0 0 1 24 0v11"/><path d="M10 26V16a6 6 0 0 1 12 0v10" stroke-opacity=".55"/>',
    topics: '<circle cx="16" cy="16" r="11"/><path d="M16 9v7l5 3" stroke-opacity=".7"/>',
    online: '<path d="M5 17l5 5L27 9"/>',
    offline: '<path d="M8 8l16 16M24 8L8 24"/>',
    alarm: '<path d="M16 5l12 21H4z"/><path d="M16 13v7M16 23v.6" stroke-opacity=".8"/>',
    warn: '<circle cx="16" cy="16" r="11"/><path d="M16 10v8M16 21v.6" stroke-opacity=".8"/>',
  };

  function renderOverview() {
    var ov = S.overview;
    if (!ov) return;
    var k = ov.kpi || {};

    // ---- KPI ----
    var kpis = [
      ['projects', k.projects, '个', '接入项目', ''],
      ['topics', k.topics, '个', '监测点位', ''],
      ['online', k.online, '个', '在线', ''],
      ['offline', k.offline, '个', '离线', k.offline ? ' kpi--mute' : ''],
      ['alarm', k.alarm, '个', '告警', k.alarm ? ' kpi--alarm' : ''],
      ['warn', k.warn, '个', '预警', k.warn ? ' kpi--warn' : ''],
    ];
    $('kpiGrid').innerHTML = kpis.map(function (it) {
      return '<div class="kpi' + it[4] + '">' +
        '<svg class="kpi__ico" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + KPI_ICONS[it[0]] + '</svg>' +
        '<div><div class="kpi__v">' + fmtNum(it[1], 0) + '<small>' + it[2] + '</small></div><div class="kpi__l">' + it[3] + '</div></div></div>';
    }).join('');

    // ---- 项目列表（左栏）----
    $('projCount').textContent = (ov.projects || []).length + ' 个项目';
    $('projList').innerHTML = (ov.projects || []).map(function (p) {
      var L = lv(p.level);
      return '<li class="proj-row" data-project="' + esc(p.name) + '">' +
        '<span class="dot" style="color:var(--c-' + (p.level === 'alarm' ? 'red' : p.level === 'warn' ? 'yellow' : p.level === 'offline' ? 'text-3' : 'green') + ')"></span>' +
        '<div><div class="proj-row__name">' + esc(p.name) + '</div>' +
        '<div class="proj-row__meta">在线 ' + p.online + '/' + p.topics + ' · 告警 ' + p.alarm + ' · 预警 ' + p.warn + '</div></div>' +
        '<div class="proj-row__right"><span class="' + L.cls + '">' + L.text + '</span><span style="color:var(--c-text-3)">' + fmtAgo(p.lastTs) + '</span></div></li>';
    }).join('') || '<li class="empty">暂无数据</li>';

    // ---- chips ----
    $('ovChips').innerHTML =
      '<div class="chip"><span>在线点位</span><b>' + k.online + '</b><span style="color:var(--c-text-3)">/' + k.topics + '</span></div>' +
      '<div class="chip"><span>接入项目</span><b>' + k.projects + '</b></div>' +
      '<div class="chip"><span>告警</span><b style="color:' + (k.alarm ? 'var(--c-red)' : 'inherit') + '">' + k.alarm + '</b></div>' +
      '<div class="chip"><span>预警</span><b style="color:' + (k.warn ? 'var(--c-yellow)' : 'inherit') + '">' + k.warn + '</b></div>' +
      '<div class="chip"><span>离线</span><b style="color:' + (k.offline ? 'var(--c-text-2)' : 'inherit') + '">' + k.offline + '</b></div>' +
      '<div class="chip"><span>累计报文</span><b>' + fmtNum(k.messages, 0) + '</b></div>';

    // ---- 项目矩阵 ----
    $('matrix').innerHTML = (ov.projects || []).map(function (p) {
      var L = lv(p.level);
      var shown = p.members.slice(0, 4);
      var rows = shown.map(function (m) {
        var ml = lv(m.level);
        var pct = meterPct(m);
        return '<div class="pt-row">' +
          '<span class="pt-row__name" title="' + esc(m.topic) + '">' + esc(m.name) + '</span>' +
          '<span class="meter"><span class="meter__fill' + (m.level === 'alarm' ? ' meter__fill--danger' : m.level === 'warn' ? ' meter__fill--warn' : m.level === 'offline' ? ' meter__fill--mute' : '') + '" style="width:' + pct + '%"></span></span>' +
          '<span class="pt-row__val ' + (m.level === 'ok' ? '' : ml.cls) + '">' + (m.value === null ? '—' : fmtNum(m.value)) + (m.unit ? '<small>' + esc(m.unit) + '</small>' : '') + '</span>' +
          '</div>';
      }).join('');
      return '<div class="pcard lv-' + p.level + (p.level === 'offline' ? ' is-off' : '') + '" data-project="' + esc(p.name) + '">' +
        '<div class="pcard__hd"><div class="pcard__name">' + esc(p.name) + '</div>' +
        '<span class="tag ' + L.tag + '"><span class="dot"></span>' + L.text + '</span></div>' +
        '<div class="pcard__sub"><span>点位 <b>' + p.topics + '</b></span><span>在线 <b>' + p.online + '</b></span><span>报文 <b>' + fmtNum(p.messages, 0) + '</b></span></div>' +
        '<div class="pcard__pts">' + rows + (p.members.length > shown.length ? '<div class="pt-row"><span class="pt-row__name" style="color:var(--c-text-3)">… 另有 ' + (p.members.length - shown.length) + ' 个点位</span><span></span><span></span></div>' : '') + '</div>' +
        '<div class="pcard__ft"><span>最后上报 ' + fmtAgo(p.lastTs) + '</span><span style="color:var(--c-blue-2)">进入项目 →</span></div></div>';
    }).join('') || '<div class="empty">暂无数据。设备接入后在此显示；也可在系统设置中开启数据模拟器。</div>';

    // ---- 告警统计 ----
    $('warnChips').innerHTML =
      '<div class="warn-chip warn-chip--danger"><b>' + k.alarm + '</b><span>告警点位</span></div>' +
      '<div class="warn-chip warn-chip--warn"><b>' + k.warn + '</b><span>预警点位</span></div>' +
      '<div class="warn-chip warn-chip--mute"><b>' + k.offline + '</b><span>离线点位</span></div>' +
      '<div class="warn-chip warn-chip--ok"><b>' + (ov.alarms ? ov.alarms.unacked : 0) + '</b><span>未确认事件</span></div>';

    var recent = (ov.alarms && ov.alarms.recent) || [];
    $('eventList').innerHTML = recent.map(function (e) {
      return '<li class="event-item lv-' + e.level + (e.acked ? ' is-acked' : '') + '">' +
        '<time>' + hhmmss(e.ts) + '</time>' +
        '<span class="txt"><b>' + esc(e.project) + '</b> · ' + esc(e.name) + ' ' + esc(e.text) + '</span>' +
        '<span class="' + lv(e.level).cls + '">' + (e.value === null || e.value === undefined ? '' : fmtNum(e.value) + (e.unit || '')) + '</span></li>';
    }).join('') || '<li class="empty">暂无事件</li>';

    // ---- 系统状态 ----
    var b = ov.bridge || {};
    var br = ov.broker || {};
    var h = ov.history || {};
    var rows = [
      ['内置 Broker', br.running ? '<span class="lv-ok">运行中</span>' : '<span class="lv-offline">未启动</span>', br.running ? '端口 ' + br.port : ''],
      ['Broker 客户端', fmtNum(br.clientCount || 0, 0), '个在线'],
      ['平台连接', b.status === 'connected' ? '<span class="lv-ok">已连接</span>' : '<span class="lv-alarm">' + esc(b.status || '—') + '</span>', ''],
      ['消息速率', fmtNum(b.rate || 0, 1), '条/秒'],
      ['累计报文', fmtNum(b.totalMessages || 0, 0), '条'],
      ['累计流量', fmtBytes(b.bytesReceived || 0), ''],
      ['在线时长', fmtDur(b.uptimeMs || 0), ''],
      ['历史库', h.available ? fmtNum(h.rows || 0, 0) : '<span class="lv-offline">未启用</span>', h.available ? '条 · ' + fmtBytes(h.bytes || 0) : esc(h.reason || '')],
      ['历史保留', h.keepDays ? h.keepDays + ' 天' : '—', ''],
    ];
    $('sysList').innerHTML = rows.map(function (r) {
      return '<li class="sys-row"><span class="k">' + r[0] + '</span><span class="v">' + r[1] + (r[2] ? '<small>' + esc(r[2]) + '</small>' : '') + '</span></li>';
    }).join('');

    drawTrend();
    renderTicker(recent);
  }

  function meterPct(m) {
    if (m.level === 'offline') return 100;
    if (m.value === null || m.value === undefined) return 0;
    var v = Number(m.value);
    var hi = m.high, lo = m.low;
    if (hi !== null && hi !== undefined && lo !== null && lo !== undefined && hi > lo) {
      return clamp(((v - lo) / (hi - lo)) * 100, 3, 100);
    }
    if (hi !== null && hi !== undefined && Number(hi) !== 0) return clamp((v / Number(hi)) * 100, 3, 100);
    return 55;
  }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function drawTrend() {
    if (!S.overview || S.view !== 'overview') return;
    var t = S.overview.trend;
    if (!t) return;
    window.Chart.bars($('chartTrend'), { labels: t.labels, values: t.values, from: '#14507f', to: '#2f8dff' });
  }

  // ---------------------------------------------------------- 底部滚动

  var tickerOffset = 0, tickerHalf = 0, tickerPaused = false, tickerKey = '';

  function renderTicker(events) {
    var key = events.map(function (e) { return e.id; }).join(',');
    if (key === tickerKey) return;
    tickerKey = key;
    var track = $('tickerTrack');
    if (!events.length) {
      track.innerHTML = '<span class="ticker__item">当前没有告警事件</span>';
      tickerHalf = 0;
      return;
    }
    var html = events.map(function (e) {
      return '<span class="ticker__item"><time>' + hhmmss(e.ts) + '</time>' +
        '<span class="' + lv(e.level).cls + '">' + esc(e.project) + ' · ' + esc(e.name) + '</span>' +
        '<span>' + esc(e.text) + (e.value === null || e.value === undefined ? '' : ' ' + fmtNum(e.value) + (e.unit || '')) + '</span></span>';
    }).join('');
    track.innerHTML = html + html;
    tickerOffset = 0;
    requestAnimationFrame(function () { tickerHalf = track.scrollWidth / 2; });
  }

  function loopTicker() {
    var track = $('tickerTrack');
    if (!tickerPaused && tickerHalf > 0) {
      tickerOffset -= 0.4;
      if (-tickerOffset >= tickerHalf) tickerOffset += tickerHalf;
      track.style.transform = 'translateX(' + tickerOffset.toFixed(1) + 'px)';
    }
    requestAnimationFrame(loopTicker);
  }

  // ---------------------------------------------------------- 实时流水

  function pushLive(items) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      S.live.push({ ts: it.ts || Date.now(), topic: it.topic, payload: it.payload || '' });
    }
    if (S.live.length > LIVE_MAX) S.live.splice(0, S.live.length - LIVE_MAX);
    if (S.view === 'overview') renderLive();
  }

  function renderLive() {
    var rows = S.live.slice(-40).reverse();
    $('msgFlow').innerHTML = rows.map(function (m) {
      return '<div class="msg-row"><time>' + hhmmss(m.ts) + '</time>' +
        '<span class="t" title="' + esc(m.topic) + '">' + esc(m.topic) + '</span>' +
        '<span class="p" title="' + esc(m.payload) + '">' + esc(m.payload) + '</span></div>';
    }).join('') || '<div class="empty">等待数据</div>';
  }

  // ---------------------------------------------------------- 项目管理

  function renderProjectList() {
    var ov = S.overview;
    if (!ov) return;
    var kw = ($('projSearch').value || '').trim().toLowerCase();
    var list = (ov.projects || []).filter(function (p) {
      if (!kw) return true;
      if (p.name.toLowerCase().indexOf(kw) >= 0) return true;
      return p.members.some(function (m) {
        return m.topic.toLowerCase().indexOf(kw) >= 0 || (m.name || '').toLowerCase().indexOf(kw) >= 0;
      });
    });
    $('pListCount').textContent = list.length + ' / ' + (ov.projects || []).length;
    $('projPick').innerHTML = list.map(function (p) {
      var L = lv(p.level);
      return '<li class="proj-row' + (p.name === S.project ? ' is-active' : '') + '" data-project="' + esc(p.name) + '">' +
        '<span class="dot" style="color:var(--c-' + (p.level === 'alarm' ? 'red' : p.level === 'warn' ? 'yellow' : p.level === 'offline' ? 'text-3' : 'green') + ')"></span>' +
        '<div><div class="proj-row__name">' + esc(p.name) + '</div>' +
        '<div class="proj-row__meta">' + p.topics + ' 个点位 · 在线 ' + p.online + '</div></div>' +
        '<div class="proj-row__right"><span class="' + L.cls + '">' + L.text + '</span></div></li>';
    }).join('') || '<li class="empty">没有匹配的项目</li>';
  }

  function pickProject(name) {
    if (!name) return;
    S.project = name;
    renderProjectList();
    loadProject(name);
  }

  function loadProject(name) {
    return Api.get('/api/project?name=' + encodeURIComponent(name)).then(function (d) {
      S.detail = d;
      renderProjectDetail();
    }).catch(fail);
  }

  function renderProjectDetail() {
    var d = S.detail;
    if (!d) { $('pDetail').innerHTML = '<div class="empty">在左侧选择项目</div>'; return; }
    var L = lv(d.level);
    $('pDetailTitle').innerHTML = esc(d.name) + ' <i class="en">Project Detail</i>';
    $('pDetailExtra').innerHTML = '<span class="tag ' + L.tag + '"><span class="dot"></span>' + L.text + '</span>' +
      '<span>最后上报 ' + fmtAgo(d.lastTs) + '</span>';

    var head = '<div class="detail__head">' +
      stat('点位', d.topics, '个') + stat('在线', d.online, '个') + stat('离线', d.offline, '个') +
      stat('告警 / 预警', d.alarm + ' / ' + d.warn, '个') + '</div>';

    var rows = d.members.map(function (m) {
      var ml = lv(m.level);
      var th = (m.low !== null && m.low !== undefined ? fmtNum(m.low) : '—') + ' ~ ' + (m.high !== null && m.high !== undefined ? fmtNum(m.high) : '—');
      return '<tr>' +
        '<td><div class="pt-cell"><b>' + esc(m.name) + '</b><small>' + esc(m.topic) + '</small></div></td>' +
        '<td class="num">' + (m.value === null ? '—' : fmtNum(m.value)) + (m.unit ? ' <small style="color:var(--c-text-3)">' + esc(m.unit) + '</small>' : '') + '</td>' +
        '<td class="num">' + (m.cadenceMs ? fmtDur(m.cadenceMs) : '<span style="color:var(--c-text-3)">估不出</span>') + '</td>' +
        '<td class="num">' + (m.silenceMs === null ? '—' : fmtDur(m.silenceMs)) + '</td>' +
        '<td class="num">' + th + '</td>' +
        '<td><span class="tag ' + ml.tag + '"><span class="dot"></span>' + ml.text + '</span></td>' +
        '<td><button class="btn btn--ghost btn--xs" data-act="curve" data-topic="' + esc(m.topic) + '">曲线</button>' +
        '<button class="btn btn--ghost btn--xs" data-act="point" data-topic="' + esc(m.topic) + '">配置</button></td></tr>';
    }).join('');

    var table = '<div class="sub-title">点位台账 <span class="cnt">' + d.members.length + ' 个</span></div>' +
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th class="num" style="width:110px">最新值</th><th class="num" style="width:110px">上报节拍</th>' +
      '<th class="num" style="width:110px">已静默</th><th class="num" style="width:170px">阈值（下限 ~ 上限）</th>' +
      '<th style="width:90px">状态</th><th style="width:150px">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>';

    var evs = (d.events || []).map(function (e) {
      return '<tr class="' + (e.acked ? 'is-acked' : '') + '"><td class="mono">' + fullTime(e.ts) + '</td>' +
        '<td>' + esc(e.name) + '</td><td class="' + lv(e.level).cls + '">' + (KIND[e.kind] || e.kind) + '</td>' +
        '<td class="num">' + (e.value === null || e.value === undefined ? '—' : fmtNum(e.value)) + '</td>' +
        '<td>' + esc(e.text) + '</td></tr>';
    }).join('');
    var evTable = '<div class="sub-title">该项目事件 <span class="cnt">' + (d.events || []).length + ' 条</span></div>' +
      (evs ? '<div class="table-wrap"><table class="table table--compact"><thead><tr><th style="width:170px">时间</th><th>点位</th><th style="width:80px">类型</th><th class="num" style="width:90px">数值</th><th>说明</th></tr></thead><tbody>' + evs + '</tbody></table></div>'
        : '<div class="empty" style="height:60px">暂无事件</div>');

    $('pDetail').innerHTML = head + table + evTable;
  }

  function stat(k, v, u) {
    return '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + (u ? '<small>' + u + '</small>' : '') + '</div></div>';
  }

  /** 点位配置：显示名、单位、上下限、所属项目 */
  function openPointModal(topic) {
    var m = ((S.detail && S.detail.members) || []).find(function (x) { return x.topic === topic; }) || {};
    openModal('点位配置 · ' + topic,
      '<div class="form-grid">' +
      '<label>显示名称<input type="text" id="fName" value="' + esc(m.name || '') + '" placeholder="留空取报文 tag"></label>' +
      '<label>单位<input type="text" id="fUnit" value="' + esc(m.unit || '') + '" placeholder="如 ℃ / MPa / %"></label>' +
      '<label>下限<input type="text" id="fLow" value="' + (m.low === null || m.low === undefined ? '' : esc(m.low)) + '" placeholder="留空不判"></label>' +
      '<label>上限<input type="text" id="fHigh" value="' + (m.high === null || m.high === undefined ? '' : esc(m.high)) + '" placeholder="留空不判"></label>' +
      '<label>所属项目<input type="text" id="fProject" value="' + esc(m.project || '') + '" placeholder="留空按主题前缀"></label>' +
      '</div>' +
      '<div class="set-note">超出限值判告警，进入限值 10% 范围内判预警。保存后立即按新阈值重判当前值。</div>' +
      '<div class="set-actions" style="justify-content:flex-end">' +
      '<button class="btn btn--ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存</button></div>');

    $('modalBody').onclick = function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var act = b.getAttribute('data-act');
      $('modalBody').onclick = null;
      if (act === 'cancel') { closeModal(); return; }
      var body = {
        topic: topic,
        name: $('fName').value.trim(),
        unit: $('fUnit').value.trim(),
        project: $('fProject').value.trim(),
        low: $('fLow').value.trim(),
        high: $('fHigh').value.trim(),
      };
      Api.post('/api/points', body).then(function () {
        closeModal();
        toast('已保存', 'ok');
        loadProject(S.project);
        refreshOverview();
      }).catch(fail);
    };
  }

  /** 点位曲线（近 1 小时） */
  function openCurveModal(topic) {
    openModal('点位曲线 · ' + topic, '<div class="chart"><canvas id="modalChart"></canvas></div><div class="set-note" id="modalChartNote">加载中…</div>');
    var member = ((S.detail && S.detail.members) || []).find(function (x) { return x.topic === topic; }) || {};
    Api.get('/api/history?topic=' + encodeURIComponent(topic) + '&windowMin=60&sample=1&limit=600').then(function (rows) {
      var pts = (rows || []).filter(function (r) { return r.num !== null && r.num !== undefined; })
        .map(function (r) { return { ts: r.ts, v: Number(r.num) }; });
      var cv = $('modalChart');
      if (!cv) return;
      var now = Date.now();
      S.hoverChart = window.Chart.timeseries(cv, {
        points: pts, from: now - 3600000, to: now,
        high: member.high, low: member.low, color: '#38e1ff',
      });
      var rangeNote = '';
      if (S.hoverChart && S.hoverChart.range && S.hoverChart.range.fitted) {
        rangeNote = ' · 数据起于 ' + hhmmss(S.hoverChart.range.from);
      }
      $('modalChartNote').textContent = pts.length
        ? '近 1 小时 ' + pts.length + ' 个点（抽样） · 最新 ' + fmtNum(pts[pts.length - 1].v) + (member.unit || '') + rangeNote
        : '近 1 小时无数值型报文';
    }).catch(fail);
  }

  // ---------------------------------------------------------- 告警中心

  function loadAlarms() {
    var f = S.alarmFilter;
    var qs = ['limit=200'];
    if (f.project) qs.push('project=' + encodeURIComponent(f.project));
    if (f.level) qs.push('level=' + encodeURIComponent(f.level));
    if (f.unacked) qs.push('unacked=1');
    return Api.get('/api/alarms?' + qs.join('&')).then(function (d) {
      S.alarms = d.items || [];
      renderAlarms();
    }).catch(fail);
  }

  function renderAlarms() {
    var items = S.alarms || [];
    var ov = S.overview;
    if (ov) {
      var sel = $('fProject');
      var cur = sel.value;
      var names = (ov.projects || []).map(function (p) { return p.name; });
      sel.innerHTML = '<option value="">全部项目</option>' + names.map(function (n) {
        return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>';
      }).join('');
    }
    $('alarmTable').tBodies[0].innerHTML = items.map(function (e) {
      var L = lv(e.level);
      return '<tr class="' + (e.acked ? 'is-acked' : '') + '">' +
        '<td class="mono">' + fullTime(e.ts) + '</td>' +
        '<td>' + esc(e.project) + '</td>' +
        '<td><div class="pt-cell"><b>' + esc(e.name) + '</b><small>' + esc(e.topic) + '</small></div></td>' +
        '<td>' + esc(KIND[e.kind] || e.kind) + '</td>' +
        '<td><span class="tag ' + L.tag + '"><span class="dot"></span>' + L.text + '</span></td>' +
        '<td class="num">' + (e.value === null || e.value === undefined ? '—' : fmtNum(e.value) + (e.unit ? ' ' + esc(e.unit) : '')) + '</td>' +
        '<td>' + esc(e.text) + '</td>' +
        '<td>' + (e.acked ? '<span style="color:var(--c-text-3)">已确认</span>' : '<span class="lv-warn">未确认</span>') + '</td>' +
        '<td>' + (e.acked ? '' : '<button class="btn btn--ghost btn--xs" data-act="ack" data-id="' + esc(e.id) + '">确认</button>') + '</td></tr>';
    }).join('') || '<tr><td colspan="9"><div class="empty">没有符合条件的告警事件</div></td></tr>';
  }

  function ackEvent(id) {
    Api.post('/api/alarms/ack', id ? { id: id } : { all: true }).then(function (r) {
      toast('已确认 ' + r.acked + ' 条', 'ok');
      loadAlarms();
      refreshOverview();
    }).catch(fail);
  }

  // ---------------------------------------------------------- 数据查询

  function syncQuerySelectors() {
    var ov = S.overview;
    if (!ov) return;
    var ps = ov.projects || [];
    var pSel = $('qProject');
    var curP = S.query.project || pSel.value || (ps[0] && ps[0].name) || '';
    pSel.innerHTML = ps.map(function (p) {
      return '<option value="' + esc(p.name) + '"' + (p.name === curP ? ' selected' : '') + '>' + esc(p.name) + '</option>';
    }).join('');
    S.query.project = curP;
    syncTopicSelector();
  }

  function syncTopicSelector() {
    var ov = S.overview;
    var p = ((ov && ov.projects) || []).find(function (x) { return x.name === S.query.project; });
    var ms = (p && p.members) || [];
    var tSel = $('qTopic');
    var curT = S.query.topic && ms.some(function (m) { return m.topic === S.query.topic; }) ? S.query.topic : (ms[0] && ms[0].topic) || '';
    tSel.innerHTML = ms.map(function (m) {
      return '<option value="' + esc(m.topic) + '"' + (m.topic === curT ? ' selected' : '') + '>' + esc(m.name) + '（' + esc(m.topic) + '）</option>';
    }).join('');
    S.query.topic = curT;
  }

  function runQuery() {
    var q = S.query;
    if (!q.topic) { toast('请先选择点位', 'error'); return Promise.resolve(); }
    $('qMeta').textContent = '查询中…';
    return Api.get('/api/history?topic=' + encodeURIComponent(q.topic) + '&windowMin=' + q.windowMin + '&sample=1&limit=800')
      .then(function (rows) {
        var list = rows || [];
        q.rows = list;
        q.points = list.filter(function (r) { return r.num !== null && r.num !== undefined; })
          .map(function (r) { return { ts: r.ts, v: Number(r.num) }; });
        var member = findMember(q.topic);
        var now = Date.now();
        S.hoverChart = window.Chart.timeseries($('chartQuery'), {
          points: q.points, from: now - q.windowMin * 60000, to: now,
          high: member ? member.high : null, low: member ? member.low : null, color: '#38e1ff',
        });
        var vals = q.points.map(function (p) { return p.v; });
        var stat = vals.length
          ? '点数 ' + vals.length + ' · 最大 ' + fmtNum(Math.max.apply(null, vals)) + ' · 最小 ' + fmtNum(Math.min.apply(null, vals)) +
            ' · 平均 ' + fmtNum(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length)
          : '没有数值型报文';
        $('qStat').textContent = stat;
        var qRange = '';
        if (S.hoverChart && S.hoverChart.range && S.hoverChart.range.fitted) {
          qRange = ' · 数据范围 ' + hhmmss(S.hoverChart.range.from) + ' ~ ' + hhmmss(S.hoverChart.range.to);
        }
        $('qMeta').textContent = q.topic + ' · ' + $('qWindow').selectedOptions[0].textContent + ' · 共 ' + list.length + ' 条（抽样）' + qRange;
        $('qRows').textContent = list.length + ' 条';
        $('qTable').tBodies[0].innerHTML = list.slice(-200).reverse().map(function (r) {
          return '<tr><td class="mono">' + fullTime(r.ts) + '</td>' +
            '<td class="num">' + (r.num === null || r.num === undefined ? '—' : fmtNum(r.num)) + '</td>' +
            '<td class="ell" title="' + esc(r.payload) + '">' + esc(r.payload) + '</td></tr>';
        }).join('') || '<tr><td colspan="3"><div class="empty">这个时间窗内没有数据</div></td></tr>';
      }).catch(function (err) {
        $('qMeta').textContent = '';
        fail(err);
      });
  }

  function findMember(topic) {
    var ov = S.overview;
    if (!ov) return null;
    for (var i = 0; i < (ov.projects || []).length; i++) {
      var p = ov.projects[i];
      for (var j = 0; j < p.members.length; j++) if (p.members[j].topic === topic) return p.members[j];
    }
    return null;
  }

  // ---------------------------------------------------------- 系统设置

  function renderSettings() {
    var ov = S.overview;
    if (!ov) return;
    var br = ov.broker || {};
    var b = ov.bridge || {};
    var h = ov.history || {};

    // ---- 内置 Broker ----
    $('sBrokerTag').innerHTML = br.running
      ? '<span class="tag tag--ok"><span class="dot"></span>运行中</span>'
      : '<span class="tag tag--mute"><span class="dot"></span>未启动</span>';
    var clients = (br.clients || []).slice(0, 8).map(function (c) {
      return '<div class="set-row"><span class="k" title="' + esc(c.id) + '">' + esc(c.id) + ' <small style="color:var(--c-text-3)">' + esc(c.ip || '') + '</small></span>' +
        '<span class="v">' + fmtNum(c.msgIn || 0, 0) + ' 条 · ' + fmtDur(c.uptimeMs || 0) +
        ' <button class="btn btn--ghost btn--xs" data-act="kick" data-id="' + esc(c.id) + '">踢下线</button></span></div>';
    }).join('');
    $('sBroker').innerHTML =
      row('监听端口', br.running ? br.port : '—') +
      row('鉴权', br.authEnabled ? '已启用（' + esc(br.username || '') + '）' : '匿名接入') +
      row('在线客户端', fmtNum(br.clientCount || 0, 0) + ' 个') +
      row('数据模拟器', br.sim && br.sim.running ? '运行中（每 ' + br.sim.intervalMs + ' ms）' : '已停止') +
      (clients ? '<div class="sub-title" style="margin-top:4px">客户端</div>' + clients : '') +
      '<div class="set-form"><label>端口<input type="number" id="sBrokerPort" value="' + esc(br.port || 1883) + '"></label>' +
      '<label>账号（可空）<input type="text" id="sBrokerUser" value="' + esc(br.username || '') + '"></label>' +
      '<label>密码（可空）<input type="password" id="sBrokerPass" value=""></label>' +
      '<button class="btn" data-act="broker-start">' + (br.running ? '重启' : '启动') + '</button>' +
      (br.running ? '<button class="btn btn--ghost" data-act="broker-stop">停止</button>' : '') +
      '<button class="btn btn--ghost" data-act="sim-toggle">' + (br.sim && br.sim.running ? '关模拟器' : '开模拟器') + '</button></div>' +
      '<div class="set-note">设备接入地址：' + ((br.addresses || []).map(function (a) { return 'tcp://' + esc(a); }).join('　') || '—') + '</div>';

    // ---- 平台连接 ----
    $('sConnTag').innerHTML = b.status === 'connected'
      ? '<span class="tag tag--ok"><span class="dot"></span>已连接</span>'
      : '<span class="tag tag--danger"><span class="dot"></span>' + esc(b.status || '未连接') + '</span>';
    $('sConn').innerHTML =
      row('当前状态', b.status || '—') +
      row('客户端 ID', b.clientId || '自动生成') +
      row('订阅', (b.subscriptions || []).map(function (s) { return esc(s.topic) + ' (QoS ' + (s.qos || 0) + ')'; }).join('、') || '—') +
      row('累计报文', fmtNum(b.totalMessages || 0, 0) + ' 条') +
      (b.lastError ? row('最近错误', '<span class="lv-alarm">' + esc(b.lastError) + '</span>') : '') +
      '<div class="set-form">' +
      '<label>协议<select id="sConnProto"><option value="mqtt">mqtt</option><option value="mqtts">mqtts</option><option value="ws">ws</option><option value="wss">wss</option></select></label>' +
      '<label>主机<input type="text" id="sConnHost" value="127.0.0.1"></label>' +
      '<label>端口<input type="number" id="sConnPort" value="1883"></label>' +
      '<label>账号<input type="text" id="sConnUser" value=""></label>' +
      '<label>密码<input type="password" id="sConnPass" value=""></label>' +
      '<button class="btn" data-act="conn-connect">连接</button>' +
      '<button class="btn btn--ghost" data-act="conn-disconnect">断开</button></div>' +
      '<div class="set-note">内置 Broker：主机 127.0.0.1，端口同上。外部 broker 填其地址。</div>';
    // 连接表单只在刚进入设置页时回填一次，避免轮询重绘时冲掉正在修改的值
    if (!S.connFilled) {
      S.connFilled = true;
      Api.get('/api/state').then(function (st) {
        var c = (st && st.connection) || {};
        if ($('sConnProto')) $('sConnProto').value = c.protocol || 'mqtt';
        if ($('sConnHost')) $('sConnHost').value = c.host || '127.0.0.1';
        if ($('sConnPort')) $('sConnPort').value = c.port || 1883;
        if ($('sConnUser')) $('sConnUser').value = c.username || '';
      }).catch(function () { /* 表单回填失败不影响其它操作 */ });
    }

    // ---- 历史落盘 ----
    $('sHistTag').innerHTML = h.available
      ? '<span class="tag tag--ok"><span class="dot"></span>已落盘</span>'
      : '<span class="tag tag--mute"><span class="dot"></span>未启用</span>';
    var opts = (h.keepDaysOptions || [1, 3, 7, 15, 30, 90, 365]).map(function (d) {
      return '<option value="' + d + '"' + (d === h.keepDays ? ' selected' : '') + '>' + d + ' 天</option>';
    }).join('');
    $('sHist').innerHTML = h.available
      ? row('库文件', esc(h.dbPath || '')) +
        row('已存数据', fmtNum(h.rows || 0, 0) + ' 条 / ' + (h.topics || 0) + ' 个主题') +
        row('占用空间', fmtBytes(h.bytes || 0)) +
        row('数据范围', (h.oldest ? fullTime(h.oldest) : '—') + ' → ' + (h.newest ? fullTime(h.newest) : '—')) +
        row('行数上限', fmtNum(h.maxRows || 0, 0) + ' 条') +
        '<div class="set-form"><label>保留天数<select id="sKeepDays">' + opts + '</select></label>' +
        '<button class="btn" data-act="keep-days">应用</button>' +
        '<button class="btn btn--ghost" data-act="hist-clear">清空历史</button></div>' +
        '<div class="set-note">超期数据自动清理。</div>'
      : '<div class="set-note">未落盘：' + esc(h.reason || '未知') + '。重启后历史清空。</div>';

    // ---- 维护 ----
    $('sMaint').innerHTML =
      '<div class="set-note">以下操作不可恢复，执行前会二次确认。</div>' +
      '<div class="set-actions">' +
      '<button class="btn btn--danger" data-act="reset-all">清空统计与历史</button>' +
      '<button class="btn btn--ghost" data-act="ack-all">确认全部告警</button></div>';
  }

  function row(k, v) {
    return '<div class="set-row"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
  }

  function onSettingsClick(e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    var post = function (p, body, okMsg) {
      return Api.post(p, body).then(function () {
        if (okMsg) toast(okMsg, 'ok');
        refreshOverview().then(function () { if (S.view === 'settings') { S.connFilled = false; renderSettings(); } });
      }).catch(fail);
    };

    if (act === 'broker-start') {
      post('/api/broker/start', {
        port: Number($('sBrokerPort').value) || 1883,
        username: $('sBrokerUser').value.trim(),
        password: $('sBrokerPass').value,
      }, 'Broker 已启动');
    } else if (act === 'broker-stop') {
      post('/api/broker/stop', {}, 'Broker 已停止');
    } else if (act === 'sim-toggle') {
      var running = S.overview && S.overview.broker && S.overview.broker.sim && S.overview.broker.sim.running;
      post('/api/broker/sim', { action: running ? 'stop' : 'start', intervalMs: 1000 }, running ? '模拟器已关闭' : '模拟器已开启');
    } else if (act === 'kick') {
      post('/api/broker/disconnect', { clientId: b.getAttribute('data-id') }, '已踢下线');
    } else if (act === 'conn-connect') {
      post('/api/connect', {
        connection: {
          protocol: $('sConnProto').value,
          host: $('sConnHost').value.trim(),
          port: Number($('sConnPort').value) || 1883,
          username: $('sConnUser').value.trim(),
          password: $('sConnPass').value,
        },
      }, '正在连接…');
    } else if (act === 'conn-disconnect') {
      post('/api/disconnect', {}, '已断开');
    } else if (act === 'keep-days') {
      post('/api/history/keep-days', { keepDays: Number($('sKeepDays').value) }, '保留天数已更新');
    } else if (act === 'hist-clear') {
      confirmModal('清空历史数据', '删除落盘库中的全部历史记录，看板曲线同步复位。', '确认清空', function () {
        post('/api/history/clear', {}, '历史已清空');
      });
    } else if (act === 'reset-all') {
      confirmModal('清空统计与历史', '清空内存统计、实时流水与落盘历史。', '确认清空', function () {
        post('/api/reset', {}, '已清空');
      });
    } else if (act === 'ack-all') {
      ackEvent(null);
    }
  }

  // ---------------------------------------------------------- 事件绑定

  function bind() {
    $('nav').addEventListener('click', function (e) {
      var b = e.target.closest('.nav__tab');
      if (b) go(b.getAttribute('data-view'));
    });

    document.addEventListener('click', function (e) {
      var goto = e.target.closest('[data-goto]');
      if (goto) { go(goto.getAttribute('data-goto')); return; }
      var row = e.target.closest('[data-project]');
      if (row && (row.closest('#projList') || row.closest('#matrix') || row.closest('#projPick'))) {
        go('projects');
        pickProject(row.getAttribute('data-project'));
        return;
      }
      var act = e.target.closest('button[data-act]');
      if (!act) return;
      var a = act.getAttribute('data-act');
      if (a === 'ack') ackEvent(act.getAttribute('data-id'));
      else if (a === 'curve') openCurveModal(act.getAttribute('data-topic'));
      else if (a === 'point') openPointModal(act.getAttribute('data-topic'));
    });

    $('view-settings').addEventListener('click', onSettingsClick);
    $('projSearch').addEventListener('input', renderProjectList);

    $('fProject').addEventListener('change', function () { S.alarmFilter.project = this.value; loadAlarms(); });
    $('fLevel').addEventListener('change', function () { S.alarmFilter.level = this.value; loadAlarms(); });
    $('fUnacked').addEventListener('change', function () { S.alarmFilter.unacked = this.checked; loadAlarms(); });
    $('btnRefreshAlarms').addEventListener('click', loadAlarms);
    $('btnAckAll').addEventListener('click', function () {
      confirmModal('确认全部告警', '将所有未确认事件标记为已确认，事件本身保留。', '全部确认', function () { ackEvent(null); });
    });

    $('qProject').addEventListener('change', function () { S.query.project = this.value; S.query.topic = ''; syncTopicSelector(); });
    $('qTopic').addEventListener('change', function () { S.query.topic = this.value; });
    $('qWindow').addEventListener('change', function () { S.query.windowMin = Number(this.value); runQuery(); });
    $('btnQuery').addEventListener('click', runQuery);
    $('btnExport').addEventListener('click', function () {
      if (!S.query.topic) { toast('请先选择点位', 'error'); return; }
      var days = Math.max(1, Math.ceil(S.query.windowMin / 1440));
      window.open('/api/history/export?topic=' + encodeURIComponent(S.query.topic) + '&days=' + days, '_blank');
    });

    $('modalClose').addEventListener('click', closeModal);
    $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

    $('btnFull').addEventListener('click', function () {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      else document.exitFullscreen && document.exitFullscreen();
    });

    // 曲线悬停读数
    var tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;z-index:70;display:none;padding:5px 9px;font-size:12px;color:#eaf6ff;' +
      'background:rgba(6,26,58,.95);border:1px solid rgba(92,182,255,.6);border-radius:3px;pointer-events:none;white-space:nowrap';
    document.body.appendChild(tip);
    function hover(cv) {
      return function (e) {
        if (!S.hoverChart || !S.hoverChart.hit) { tip.style.display = 'none'; return; }
        var r = cv.getBoundingClientRect();
        var h = S.hoverChart.hit(e.clientX - r.left);
        if (!h || h.dist > 40) { tip.style.display = 'none'; return; }
        tip.textContent = fullTime(h.ts) + '　' + fmtNum(h.v);
        tip.style.display = 'block';
        tip.style.left = Math.min(window.innerWidth - 200, e.clientX + 14) + 'px';
        tip.style.top = Math.max(8, e.clientY - 34) + 'px';
      };
    }
    $('chartQuery').addEventListener('mousemove', hover($('chartQuery')));
    $('chartQuery').addEventListener('mouseleave', function () { tip.style.display = 'none'; });

    var rz = null;
    window.addEventListener('resize', function () {
      clearTimeout(rz);
      rz = setTimeout(function () {
        drawTrend();
        if (S.view === 'query' && S.query.points.length) runQuery();
      }, 160);
    });

    var track = $('tickerTrack');
    track.addEventListener('mouseenter', function () { tickerPaused = true; });
    track.addEventListener('mouseleave', function () { tickerPaused = false; });
  }

  // ---------------------------------------------------------- 启动

  function start() {
    bind();
    tickClock();
    setInterval(tickClock, 1000);

    Api.connect(function (frame) {
      if (frame.type === 'messages') pushLive(frame.items || []);
      else if (frame.type === 'status' || frame.type === 'stats' || frame.type === 'broker') scheduleRefresh();
      else if (frame.type === 'reset') { S.live = []; renderLive(); scheduleRefresh(); }
    }, function (state) {
      S.conn = state;
      if (state === 'closed') setConn('bad', '实时通道断开');
    });

    var timer = null;
    function scheduleRefresh() {
      if (timer) return;
      timer = setTimeout(function () { timer = null; refreshOverview(); }, 800);
    }

    refreshOverview();
    setInterval(function () {
      refreshOverview();
      if (S.view === 'alarms') loadAlarms();
      if (S.view === 'projects' && S.project) loadProject(S.project);
      // 光标在设置页表单里时不重绘
      var typing = document.activeElement && document.activeElement.closest &&
        document.activeElement.closest('#view-settings');
      if (S.view === 'settings' && !typing) renderSettings();
    }, POLL_MS);

    requestAnimationFrame(loopTicker);
    window.Console = { state: S, refresh: refreshOverview, go: go };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
