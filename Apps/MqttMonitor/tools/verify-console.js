'use strict';

/**
 * 管理平台（public/console.html）端到端自检。
 *
 * 1. 起隔离实例：临时配置、临时数据目录、独立端口；
 * 2. 仿真 7 个项目的报文，覆盖超限告警、限值带内预警、停发离线；
 * 3. 无头 Edge 逐视图截图并走一遍阈值配置、告警确认、数据查询；
 * 4. 断言接口口径、KPI、矩阵卡片数、事件与阈值重判，检查页面 JS 异常。
 *
 * 用法： node tools/verify-console.js
 * 产物： tools/_console_*.png
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mqtt = require('mqtt');
const WebSocket = require('ws');

const _emitWarning = process.emitWarning;
process.emitWarning = function patched(w) {
  if (String(w).includes('SQLite is an experimental feature')) return;
  return _emitWarning.call(w);
};

const ROOT = path.join(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const WEB_PORT = 8097;
const BROKER_PORT = 18837;
const CDP_PORT = 9338;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const VIEW = {
  width: Number(process.env.MQTT_VERIFY_WIDTH) || 1920,
  height: Number(process.env.MQTT_VERIFY_HEIGHT) || 1080,
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mqttmon-console-'));
const cfgPath = path.join(tmp, 'config.json');
const dataDir = path.join(tmp, 'data');
const profileDir = path.join(tmp, 'edgeprofile');
const shotSuffix = VIEW.width === 1920 ? '' : `-${VIEW.width}`;
const shot = (name) => path.join(ROOT, 'tools', `_console_${name}${shotSuffix}.png`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- 仿真设备：7 个项目，跟现场一致的主题形态 ----------------
const SITES = [
  { site: '滨州交发', pts: [
    ['滨州交发/DB1.DBW290', '电池电量', 78, 6, 0, '%'],
    ['滨州交发/DB1.DBW292', '电池电流', 43, 9, 1, 'A'],
  ] },
  { site: '硒莱华中公司', pts: [['硒莱华中公司/DB1.DBW290', '出口压力', 1.62, 0.14, 2, 'MPa']] },
  { site: '日兰一标', pts: [
    ['日兰一标/DB1.DBW290', '筒体温度', 58, 5.5, 1, '℃'],
    ['日兰一标/DB1.DBW292', '出料温度', 61.5, 1.7, 1, '℃'],
  ] },
  { site: '济枣4标', pts: [['济枣4标/DB1.DBW290', '转速', 1480, 26, 0, 'r/min']] },
  { site: '硒莱三公司', pts: [['硒莱三公司/DB1.DBW400', '料位', 862, 12, 0, 'mm']] },
  { site: '硒莱1A', pts: [['硒莱1A/DB1.DBW290', '母线电压', 221, 3.4, 1, 'V']] },
  { site: '硒莱中铁隆', pts: [['硒莱中铁隆/DB1.DBW290', '主轴温度', 47, 3, 1, '℃']] },
];
const TOPICS = SITES.flatMap((s) => s.pts);
const ALL_TOPICS = TOPICS.map((t) => t[0]);
const STOP_TOPIC = '济枣4标/DB1.DBW290';      // 灌一半就停 → 应判离线
const ALARM_TOPIC = '日兰一标/DB1.DBW292';     // 配上限 60，实测 61.5 上下 → 告警
const WARN_TOPIC = '硒莱三公司/DB1.DBW400';    // 配上限 900，实测 862 → 预警

function writeConfig() {
  const cfg = {
    connection: {
      protocol: 'mqtt', host: '127.0.0.1', port: BROKER_PORT,
      clientId: '', username: '', password: '', keepalive: 60,
      cleanSession: true, rejectUnauthorized: false,
    },
    subscriptions: [{ topic: '#', qos: 0 }],
    broker: {
      enabled: true, port: BROKER_PORT, username: '', password: '',
      autoConnect: true, simEnabled: false, simIntervalMs: 1000,
    },
    cards: [],
    points: {},
    history: { enabled: true, keepDays: 7, maxRows: 2000000, dir: dataDir },
    ui: { maxLogRows: 300, chartPoints: 120, chartWindowMin: 10080, autoGroup: true, theme: 'light' },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
}

function startPlatform() {
  return spawn(process.execPath, [
    'server.js', '--port', String(WEB_PORT), '--broker-port', String(BROKER_PORT),
    '--no-sim', '--no-open',
  ], {
    cwd: ROOT,
    env: { ...process.env, MQTT_MONITOR_CONFIG: cfgPath, MQTT_MONITOR_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

async function fetchOk(url, timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error(`等待超时：${url}`);
}

function connectDevice() {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(`mqtt://127.0.0.1:${BROKER_PORT}`, {
      clientId: `console-verify-${Date.now()}`, clean: true, reconnectPeriod: 0, connectTimeout: 5000,
    });
    const t = setTimeout(() => reject(new Error('连接 broker 超时')), 6000);
    client.once('connect', () => { clearTimeout(t); resolve(client); });
    client.once('error', (e) => { clearTimeout(e); reject(e); });
  });
}

function payloadFor(topic, i, total) {
  const def = TOPICS.find((t) => t[0] === topic);
  if (!def) return null;
  const [, tag, base, amp, dec, unit] = def;
  const ph = (i / total) * Math.PI * 2;
  const v = base + Math.sin(ph) * amp + Math.sin(ph * 3.1) * amp * 0.16;
  return JSON.stringify({
    tag,
    address: topic.split('/')[1],
    description: '',
    dataType: dec > 0 ? 'Float' : 'Int16',
    value: v.toFixed(dec),
    unit,
    ts: new Date().toISOString(),
  });
}

// ---------------- CDP ----------------
function cdpConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { maxPayload: 128 * 1024 * 1024 });
    let msgId = 0;
    const pending = new Map();
    const exceptions = [];
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.id !== undefined && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
        return;
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params?.exceptionDetails || {};
        exceptions.push(d.exception?.description || d.text || '未知异常');
      }
    });
    ws.on('error', reject);
    ws.on('open', () => {
      const send = (method, params, sessionId) => new Promise((res, rej) => {
        const id = ++msgId;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) }));
      });
      const evaluate = async (sessionId, expression) => {
        const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || '页面内求值失败');
        return r.result?.value;
      };
      resolve({ send, evaluate, exceptions, close: () => ws.close() });
    });
  });
}

function killTree(child) {
  if (!child || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
    }
  } catch { /* ignore */ }
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
}

// ---------------- 断言 ----------------
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`   ${ok ? '✔' : '✘'} ${name}${detail ? '  ' + detail : ''}`);
}

async function main() {
  console.log('');
  console.log(`══ 管理平台自检 ══  ${tmp}`);
  writeConfig();

  const app = startPlatform();
  app.stderr.on('data', (d) => {
    const s = String(d);
    if (!s.includes('SQLite')) process.stdout.write(`  [server] ${s}`);
  });

  let edge; let cdp; let dev; let publishing = true; let pump;
  try {
    await fetchOk(`${BASE}/api/state`);
    console.log(`   平台就绪 ${BASE}`);

    // ── 先把阈值配好（管理平台的"配置"能力），再灌数据 ──
    for (const [topic, body] of [
      [ALARM_TOPIC, { name: '出料温度', unit: '℃', high: 60 }],
      [WARN_TOPIC, { name: '料位', unit: 'mm', high: 900 }],
    ]) {
      const r = await fetch(`${BASE}/api/points`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, ...body }),
      });
      const j = await r.json();
      check(`阈值写入 ${topic}`, j.ok === true, JSON.stringify(j.data || j.error));
    }

    // ── 灌数据：每个点位 40 拍，之后持续上报（停发的那个到第 40 拍就收手）──
    dev = await connectDevice();
    const N = 40;
    let beat = 0;
    pump = (async () => {
      while (publishing) {
        for (const t of ALL_TOPICS) {
          if (t === STOP_TOPIC && beat >= N) continue;
          const pl = payloadFor(t, beat % N, N);
          if (pl) dev.publish(t, pl, { qos: 0 });
        }
        beat++;
        await sleep(300);
      }
    })();
    await sleep(N * 300 + 400);
    console.log(`   已灌入 ${ALL_TOPICS.length} 个主题 × ${N} 拍（${STOP_TOPIC} 已停止上报）`);

    // ── 离线要靠巡检判定，等它判出来 ──
    const ov0 = await (await fetch(`${BASE}/api/overview`)).json();
    const k0 = ov0.data.kpi;
    console.log(`   总览 KPI ${JSON.stringify(k0)}`);
    check('项目数 = 7', k0.projects === 7, `实际 ${k0.projects}`);
    check('点位数 = 9', k0.topics === 9, `实际 ${k0.topics}`);
    check('有告警点位', k0.alarm >= 1, `alarm=${k0.alarm}`);
    check('有预警点位', k0.warn >= 1, `warn=${k0.warn}`);
    check('有告警事件落库', k0.events >= 2, `events=${k0.events}`);

    // 等离线判定（节拍 300ms → 阈值夹到 15s 下限）
    let offlineOk = false;
    for (let i = 0; i < 40 && !offlineOk; i++) {
      await sleep(1000);
      const ov = await (await fetch(`${BASE}/api/overview`)).json();
      offlineOk = ov.data.kpi.offline >= 1;
      if (offlineOk) {
        const st = ov.data.projects.flatMap((p) => p.members).find((m) => m.topic === STOP_TOPIC);
        check('停发点位判为离线', st && st.level === 'offline', st ? `${st.name} level=${st.level} stale=${st.staleMs}ms` : '');
        const ev = ov.data.alarms.recent.find((e) => e.topic === STOP_TOPIC && e.kind === 'offline');
        check('离线事件已记录', !!ev, ev ? `${ev.project} · ${ev.name} · ${ev.text}` : '');
      }
    }
    check('离线判定生效', offlineOk);

    // ── 无头 Edge ──
    fs.mkdirSync(profileDir, { recursive: true });
    edge = spawn(EDGE, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--no-first-run',
      `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`,
      `--window-size=${VIEW.width},${VIEW.height}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });

    const ver = await (await fetchOk(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
    cdp = await cdpConnect(ver.webSocketDebuggerUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', null, sessionId);
    await cdp.send('Runtime.enable', null, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await cdp.send('Page.navigate', { url: `${BASE}/console.html` }, sessionId);

    for (let i = 0; i < 80; i++) {
      await sleep(250);
      if (await cdp.evaluate(sessionId, '!!window.Console && !!window.Console.state.overview')) break;
    }
    await sleep(1800);

    const shoot = async (name) => {
      const r = await cdp.send('Page.captureScreenshot', {}, sessionId);
      const f = shot(name);
      fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
      console.log(`   截图 ${path.basename(f)}  ${Math.round(fs.statSync(f).size / 1024)} KB`);
    };

    // ── 总览 ──
    const ovUi = await cdp.evaluate(sessionId, `(() => {
      const S = window.Console.state;
      const q = (s) => document.querySelectorAll(s).length;
      return {
        view: S.view,
        projects: S.overview.projects.length,
        kpiCards: q('#kpiGrid .kpi'),
        matrixCards: q('#matrix .pcard'),
        projRows: q('#projList .proj-row'),
        events: q('#eventList .event-item'),
        live: q('#msgFlow .msg-row'),
        sysRows: q('#sysList .sys-row'),
        badge: document.getElementById('navAlarmBadge').textContent,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    })()`);
    console.log(`   总览 DOM ${JSON.stringify(ovUi)}`);
    check('总览：项目矩阵 7 张卡', ovUi.matrixCards === 7, `实际 ${ovUi.matrixCards}`);
    check('总览：KPI 6 格', ovUi.kpiCards === 6, `实际 ${ovUi.kpiCards}`);
    check('总览：项目列表 7 行', ovUi.projRows === 7, `实际 ${ovUi.projRows}`);
    check('总览：有事件条目', ovUi.events >= 1, `实际 ${ovUi.events}`);
    check('总览：消息流水有内容', ovUi.live >= 1, `实际 ${ovUi.live}`);
    check('总览：系统状态 9 行', ovUi.sysRows === 9, `实际 ${ovUi.sysRows}`);
    check('总览：未确认角标 > 0', Number(ovUi.badge) > 0, `badge=${ovUi.badge}`);
    check('总览：无横向溢出', ovUi.overflowX === false);
    await shoot('01-overview');

    // ── 项目管理 ──
    await cdp.evaluate(sessionId, `window.Console.go('projects')`);
    await sleep(1500);
    const pj = await cdp.evaluate(sessionId, `(() => {
      const q = (s) => document.querySelectorAll(s).length;
      return {
        rows: q('#pDetail tbody tr'),
        pick: q('#projPick .proj-row'),
        title: document.getElementById('pDetailTitle').textContent.trim(),
        hasBtn: q('#pDetail button[data-act="point"]'),
      };
    })()`);
    console.log(`   项目管理 DOM ${JSON.stringify(pj)}`);
    check('项目管理：左侧 7 个项目', pj.pick === 7, `实际 ${pj.pick}`);
    check('项目管理：详情有点位行', pj.rows >= 1, `实际 ${pj.rows}`);
    check('项目管理：有点位配置按钮', pj.hasBtn >= 1);
    await shoot('02-projects');

    // 打开点位配置弹窗并保存一个阈值（走一遍真实交互）
    await cdp.evaluate(sessionId, `document.querySelector('#pDetail button[data-act="point"]').click()`);
    await sleep(500);
    const modalOpen = await cdp.evaluate(sessionId, `document.getElementById('modal').classList.contains('is-open')`);
    check('点位配置弹窗能打开', modalOpen === true);
    await shoot('03-point-modal');
    await cdp.evaluate(sessionId, `(() => {
      document.getElementById('fHigh').value = '95';
      document.querySelector('#modalBody button[data-act="save"]').click();
    })()`);
    await sleep(1200);
    const saved = await (await fetch(`${BASE}/api/points`)).json();
    const anySaved = Object.keys(saved.data || {}).length >= 1;
    check('阈值保存后能读回', anySaved, JSON.stringify(saved.data));

    // 点位曲线弹窗
    await cdp.evaluate(sessionId, `document.querySelector('#pDetail button[data-act="curve"]').click()`);
    await sleep(1500);
    const curveNote = await cdp.evaluate(sessionId, `document.getElementById('modalChartNote').textContent`);
    check('点位曲线有数据', /个点/.test(curveNote), curveNote);
    check('点位曲线按数据起止绘制', /数据起于/.test(curveNote), curveNote);
    await shoot('04-curve-modal');
    await cdp.evaluate(sessionId, `document.getElementById('modalClose').click()`);

    // ── 告警中心 ──
    await cdp.evaluate(sessionId, `window.Console.go('alarms')`);
    await sleep(1200);
    const al = await cdp.evaluate(sessionId, `(() => {
      const rows = document.querySelectorAll('#alarmTable tbody tr');
      return {
        rows: rows.length,
        hasAck: document.querySelectorAll('#alarmTable button[data-act="ack"]').length,
        options: document.querySelectorAll('#fProject option').length,
      };
    })()`);
    console.log(`   告警中心 DOM ${JSON.stringify(al)}`);
    check('告警中心：有事件行', al.rows >= 2, `实际 ${al.rows}`);
    check('告警中心：项目下拉 8 项（全部 + 7）', al.options === 8, `实际 ${al.options}`);
    await shoot('05-alarms');

    // 确认一条
    await cdp.evaluate(sessionId, `(() => {
      const b = document.querySelector('#alarmTable button[data-act="ack"]');
      if (b) b.click();
    })()`);
    await sleep(1000);
    const afterAck = await (await fetch(`${BASE}/api/alarms?unacked=1`)).json();
    check('确认后未确认数减少', afterAck.data.items.length < al.rows, `剩 ${afterAck.data.items.length}`);

    // ── 数据查询 ──
    await cdp.evaluate(sessionId, `window.Console.go('query')`);
    await sleep(800);
    await cdp.evaluate(sessionId, `document.getElementById('btnQuery').click()`);
    await sleep(1800);
    const q = await cdp.evaluate(sessionId, `(() => ({
      stat: document.getElementById('qStat').textContent,
      meta: document.getElementById('qMeta').textContent,
      rows: document.querySelectorAll('#qTable tbody tr').length,
      topics: document.querySelectorAll('#qTopic option').length,
    }))()`);
    console.log(`   数据查询 DOM ${JSON.stringify(q)}`);
    check('数据查询：有点位可选', q.topics >= 1, `实际 ${q.topics}`);
    check('数据查询：曲线有统计', /点数/.test(q.stat), q.stat);
    check('数据查询：原始数据有行', q.rows >= 1, `实际 ${q.rows}`);
    check('数据查询：曲线标注数据范围', /数据范围/.test(q.meta), q.meta);
    await shoot('06-query');

    // ── 系统设置 ──
    await cdp.evaluate(sessionId, `window.Console.go('settings')`);
    await sleep(1500);
    const st = await cdp.evaluate(sessionId, `(() => ({
      brokerRows: document.querySelectorAll('#sBroker .set-row').length,
      connRows: document.querySelectorAll('#sConn .set-row').length,
      histRows: document.querySelectorAll('#sHist .set-row').length,
      hasBrokerBtn: !!document.querySelector('#sBroker button[data-act="broker-start"]'),
      hasKeep: !!document.getElementById('sKeepDays'),
    }))()`);
    console.log(`   系统设置 DOM ${JSON.stringify(st)}`);
    check('系统设置：Broker 面板', st.brokerRows >= 3 && st.hasBrokerBtn, `rows=${st.brokerRows}`);
    check('系统设置：连接面板', st.connRows >= 3, `rows=${st.connRows}`);
    check('系统设置：历史面板可改保留天数', st.hasKeep === true, `rows=${st.histRows}`);
    await shoot('07-settings');

    check('页面无 JS 异常', cdp.exceptions.length === 0, cdp.exceptions.slice(0, 3).join(' | '));

    const bad = results.filter((r) => !r.ok);
    console.log('');
    console.log(`══ 结果：${results.length - bad.length}/${results.length} 通过 ══`);
    if (bad.length) {
      console.log('   未通过：');
      bad.forEach((b) => console.log(`     ✘ ${b.name}  ${b.detail}`));
      process.exitCode = 1;
    }
  } finally {
    publishing = false;
    try { await sleep(200); } catch { /* ignore */ }
    try { dev && dev.end(true); } catch { /* ignore */ }
    try { cdp && cdp.close(); } catch { /* ignore */ }
    killTree(edge);
    killTree(app);
  }
}

main().catch((err) => {
  console.error('\n自检中断：', err);
  process.exit(1);
});
