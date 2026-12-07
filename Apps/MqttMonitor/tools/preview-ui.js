'use strict';

/**
 * UI 预览截图 —— 改样式后用它自检，不靠"我觉得应该没问题"
 *
 * 干三件事：
 *   1. 起一个完全隔离的平台实例（临时目录 + 8095/18835 独立端口，不碰正式 config/data）；
 *   2. 灌一批仿真实设备的报文（PLC 网关那种 {tag,address,value,ts} 形态，正弦走势）；
 *   3. 无头 Edge 打开页面，浅色/深色各截一张全屏 + 一张卡片 2 倍特写，
 *      顺带做一遍**布局体检**（脚注有没有被切、曲线区够不够高、图例是不是整行）。
 *
 * 用法：
 *   node tools/preview-ui.js 工业风        # → 预览-工业风-浅色.png / -深色.png / -卡片-*.png
 *
 * 注意：首次加载时"多成员分组卡"的历史回填会漏（已知问题，见 README 的"已知问题"），
 *      所以这里在截图前会刷新一次页面 —— 那是现场最常见的动作，也让曲线是满的。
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
const WEB_PORT = 8095;
const BROKER_PORT = 18835;
const CDP_PORT = 9337;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const VIEW = { width: 1680, height: 980 };

const TAG = process.argv[2] || '预览';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mqttmon-preview-'));
const cfgPath = path.join(tmp, 'config.json');
const dataDir = path.join(tmp, 'data');
const profileDir = path.join(tmp, 'edgeprofile');
const shotLight = path.join(ROOT, `预览-${TAG}-浅色.png`);
const shotDark = path.join(ROOT, `预览-${TAG}-深色.png`);
const shotCard = path.join(ROOT, `预览-${TAG}-卡片-深色.png`);
const shotCardLight = path.join(ROOT, `预览-${TAG}-卡片-浅色.png`);
const shotCardDark = path.join(ROOT, `预览-${TAG}-卡片-深色.png`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- 站点 / 测点模型 ----------------
const SITES = [
  {
    site: '滨州交发', name: '滨州交发 · 骨料线', unit: '',
    picked: ['滨州交发/DB1.DBW290', '滨州交发/DB1.DBW292'],
    pts: {
      '滨州交发/DB1.DBW290': { tag: '电池电量', base: 78, amp: 6, dec: 0, unit: '%' },
      '滨州交发/DB1.DBW292': { tag: '电池电流', base: 43, amp: 9, dec: 1, unit: 'A' },
    },
  },
  {
    site: '硒莱华中公司', name: '硒莱华中 · 破碎机', unit: 'MPa',
    picked: ['硒莱华中公司/DB1.DBW290'],
    pts: { '硒莱华中公司/DB1.DBW290': { tag: '出口压力', base: 1.62, amp: 0.14, dec: 2 } },
  },
  {
    site: '日兰一标', name: '日兰一标 · 烘干筒', unit: '℃',
    picked: ['日兰一标/DB1.DBW290', '日兰一标/DB1.DBW292'],
    // 上限 60，实测跑到 63 → 触发告警态
    high: 60,
    pts: {
      '日兰一标/DB1.DBW290': { tag: '筒体温度', base: 58, amp: 5.5, dec: 1 },
      '日兰一标/DB1.DBW292': { tag: '出料温度', base: 61.5, amp: 1.7, dec: 1 },
    },
  },
  {
    site: '济枣4标', name: '济枣4标 · 输送电机', unit: 'r/min',
    picked: ['济枣4标/DB1.DBW290'],
    pts: { '济枣4标/DB1.DBW290': { tag: '转速', base: 1480, amp: 26, dec: 0 } },
  },
  {
    site: '硒莱三公司', name: '硒莱三公司 · 水泥仓', unit: 'mm',
    picked: ['硒莱三公司/DB1.DBW400'],
    // 上限 900，实测 860 左右 → 进入内侧 10%，显示预警
    high: 900,
    pts: { '硒莱三公司/DB1.DBW400': { tag: '料位', base: 862, amp: 12, dec: 0 } },
  },
  {
    site: '硒莱1A', name: '硒莱1A · 配电柜', unit: 'V',
    picked: ['硒莱1A/DB1.DBW290'],
    pts: { '硒莱1A/DB1.DBW290': { tag: '母线电压', base: 221, amp: 3.4, dec: 1 } },
  },
];

function writeConfig() {
  const cards = SITES.map((s) => ({
    topic: s.site,
    name: s.name,
    unit: s.unit,
    fields: [],
    items: [],
    groupBy: '',
    group: true,
    picks: {},
    picked: s.picked.slice(),
    removed: [],
    low: s.low ?? null,
    high: s.high ?? null,
    points: 0,
    windowMin: null,
  }));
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
    cards,
    history: { enabled: true, keepDays: 7, maxRows: 2000000, dir: '' },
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
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error(`等待超时：${url}`);
}

function connectDevice() {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(`mqtt://127.0.0.1:${BROKER_PORT}`, {
      clientId: `preview-${Date.now()}`, clean: true, reconnectPeriod: 0, connectTimeout: 5000,
    });
    const t = setTimeout(() => reject(new Error('连接 broker 超时')), 6000);
    client.once('connect', () => { clearTimeout(t); resolve(client); });
    client.once('error', (e) => { clearTimeout(t); reject(e); });
  });
}

/** 网关报文形态：tag / address / dataType / value / ts */
function payloadFor(topic, i, total) {
  for (const s of SITES) {
    const p = s.pts[topic];
    if (!p) continue;
    const ph = (i / total) * Math.PI * 2;
    const v = p.base + Math.sin(ph) * p.amp + Math.sin(ph * 3.1) * p.amp * 0.16;
    return JSON.stringify({
      tag: p.tag,
      address: topic.split('/')[1],
      description: '',
      dataType: p.dec > 0 ? 'Float' : 'Int16',
      value: v.toFixed(p.dec),
      ts: new Date().toISOString(),
    });
  }
  return null;
}

/** 极简 CDP 客户端 */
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

/** 第一张卡的 2 倍特写 */
async function shootCard(cdp, sessionId, file) {
  const clip = await cdp.evaluate(sessionId, `(() => {
    const c = document.querySelector('.card');
    if (!c) return null;
    const b = c.getBoundingClientRect();
    return { x: b.left, y: b.top, width: b.width, height: b.height };
  })()`);
  if (!clip) return;
  const r = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 2 },
  }, sessionId);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  console.log(`   截图 ${path.basename(file)}  ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

async function shoot(cdp, sessionId, file) {
  const r = await cdp.send('Page.captureScreenshot', {}, sessionId);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`   截图 ${path.basename(file)}  ${kb} KB`);
}

async function main() {
  console.log('');
  console.log(`══ UI 预览（${TAG}）══  ${tmp}`);
  writeConfig();

  const app = startPlatform();
  app.stderr.on('data', (d) => {
    const s = String(d);
    if (!s.includes('SQLite')) process.stdout.write(`  [server] ${s}`);
  });

  let edge; let cdp;
  let publishing = false;
  let pump = null;
  let dev = null;
  try {
    await fetchOk(`${BASE}/api/state`);
    console.log('   平台就绪 ' + BASE);

    // ── 灌数据：设备一直在发（先攒一段历史，页面打开后继续发，跟现场一致）──
    const devClient = await connectDevice();
    dev = devClient;
    const topics = SITES.flatMap((s) => s.picked);
    const N = 48;
    let beat = 0;
    publishing = true;
    pump = (async () => {
      while (publishing) {
        for (const t of topics) {
          const pl = payloadFor(t, beat % N, N);
          if (pl) dev.publish(t, pl, { qos: 0 });
        }
        beat++;
        await sleep(320);
      }
    })();
    for (let i = 0; i < N; i++) await sleep(320);
    console.log(`   已灌入 ${topics.length} 个主题 × ${N} 拍（之后持续上报）`);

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
    await cdp.send('Page.navigate', { url: BASE }, sessionId);

    for (let i = 0; i < 80; i++) {
      await sleep(250);
      if (await cdp.evaluate(sessionId, '!!window.MQTTMonitor')) break;
    }
    // 等卡片把历史回填完
    await sleep(3500);
    const seriesInfo = () => cdp.evaluate(sessionId, `(() => window.MQTTMonitor.state.cards
      .map(c => c.name + ':' + (c.series || []).map(x => x.data.length).join('+')))()`);
    console.log('   首次加载  ' + JSON.stringify(await seriesInfo()));
    // 再刷一次页面：这时历史已经落盘，回填应该把曲线补满
    await cdp.send('Page.reload', {}, sessionId);
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      if (await cdp.evaluate(sessionId, '!!window.MQTTMonitor')) break;
    }
    await sleep(3500);
    console.log('   刷新后    ' + JSON.stringify(await seriesInfo()));
    const info = await cdp.evaluate(sessionId, `(() => {
      const M = window.MQTTMonitor;
      return {
        cards: M.state.cards.length,
        topics: M.state.topics.size,
        series: M.state.cards.map(c => (c.series || []).length),
      };
    })()`);
    console.log('   看板状态 ' + JSON.stringify(info));

    await cdp.evaluate(sessionId, `document.body.classList.remove('theme-dark')`);
    await sleep(700);

    // 布局体检：不靠眼看 —— 脚注有没有被卡片切、曲线区够不够高、图例是不是整行
    const layout = await cdp.evaluate(sessionId, `(() => {
      const g = document.getElementById('cardGrid');
      const gcs = getComputedStyle(g);
      const out = { grid: { h: g.clientHeight, rows: gcs.gridTemplateRows, autoRows: gcs.gridAutoRows, alignContent: gcs.alignContent }, cards: [] };
      for (const el of document.querySelectorAll('.card')) {
        const cr = el.getBoundingClientRect();
        const foot = el.querySelector('.card-foot');
        const fr = foot ? foot.getBoundingClientRect() : null;
        const plot = el.querySelector('.card-plot');
        const pr = plot ? plot.getBoundingClientRect() : null;
        const lg = el.querySelector('.card-legend');
        const lgr = lg ? lg.getBoundingClientRect() : null;
        const lh = lg ? parseFloat(getComputedStyle(lg).lineHeight) : 0;
        const val = el.querySelector('.card-value .v');
        out.cards.push({
          name: (el.querySelector('.card-name') || {}).textContent,
          h: Math.round(cr.height),
          footOverflow: fr ? Math.round(cr.bottom - fr.bottom) : null,   // 应为正数（脚注在卡片内）
          plotH: pr ? Math.round(pr.height) : null,
          legendRows: lgr ? +(lgr.height / lh).toFixed(2) : null,        // 应接近整数
          valueClipped: val ? val.scrollWidth > val.clientWidth + 1 : null,
          textVal: val ? val.textContent : null,
        });
      }
      return out;
    })()`);
    console.log('   布局体检：grid ' + JSON.stringify(layout.grid));
    let bad = 0;
    for (const c of layout.cards) {
      const okFoot = c.footOverflow !== null && c.footOverflow >= 4 && c.footOverflow <= 20;
      const okPlot = c.plotH === null || c.plotH >= 44;
      const okLg = c.legendRows === null || Math.abs(c.legendRows - Math.round(c.legendRows)) < 0.05;
      if (!okFoot || !okPlot || !okLg || c.valueClipped) bad++;
      console.log(`     ${c.name}  h=${c.h} 脚注余量=${c.footOverflow} 曲线区=${c.plotH} 图例行=${c.legendRows}`
        + `${c.valueClipped ? '  ⚠ 大字被截' : ''}${(!okFoot || !okPlot || !okLg) ? '  ⚠ 布局异常' : ''}`);
    }
    console.log(bad ? `     ⚠ ${bad} 张卡片布局有问题` : '     ✓ 卡片布局全部合规');

    await shoot(cdp, sessionId, shotLight);
    await shootCard(cdp, sessionId, shotCardLight);

    await cdp.evaluate(sessionId, `document.getElementById('btnTheme').click()`);
    await sleep(900);
    await shoot(cdp, sessionId, shotDark);

    // 单卡特写（第一张卡，放大 2 倍看细节）：深色一张（浅色那张在切换主题前已经拍过）
    await shootCard(cdp, sessionId, shotCard);
    if (cdp.exceptions.length) console.log('   ⚠ 页面异常：' + cdp.exceptions.join(' | '));
    console.log('   完成');
  } catch (e) {
    console.log('   ✗ ' + e.message);
    process.exitCode = 1;
  } finally {
    publishing = false;
    try { if (pump) await pump; } catch { /* ignore */ }
    try { if (dev) dev.end(true); } catch { /* ignore */ }
    try { cdp && cdp.close(); } catch { /* ignore */ }
    killTree(edge);
    killTree(app);
    await sleep(1200);
    fs.rm(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }, () => {});
  }
}

main();
