'use strict';

/**
 * 洞察层：把 MQTT 报文整理为点位台账、项目聚合、告警事件与消息量趋势，供管理平台使用。
 * 判定口径与看板（public/app.js）一致：等级按限值与回差计算，离线按实测节拍判定。
 * 事件在状态变化时生成，写入 alarms.jsonl；项目默认按主题前缀归并，也可由点位配置指定。
 */

const fs = require('fs');
const path = require('path');

// 判定常量，与 public/app.js 保持一致
const STALE_MS = 15 * 1000;         // 离线阈值下限
const STALE_MAX_MS = 5 * 60 * 1000; // 离线阈值上限
const STALE_FACTOR = 3;             // 节拍倍数
const STALE_SAMPLE = 12;            // 节拍采样间隔数
const HYSTERESIS = 0.03;            // 回差

const GAP_KEEP = STALE_SAMPLE + 4;  // 每个主题保留多少个间隔
const EVENT_CAP = 800;              // 内存事件上限
const EVENT_FILE_CAP = 20000;       // 落盘文件行数上限
const TREND_MINUTES = 60;           // 趋势统计时长（分钟）

function projectOf(topic) {
  const i = String(topic || '').indexOf('/');
  return i > 0 ? topic.slice(0, i) : String(topic || '未分组');
}

function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] || null;
}

function pickName(json, topic) {
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    for (const k of ['tag', 'name', 'label', 'title', 'address']) {
      const v = json[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  const tail = String(topic).split('/').pop() || String(topic);
  return tail;
}

function pickUnit(json) {
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    for (const k of ['unit', 'u', 'unitName']) {
      const v = json[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return '';
}

class Insight {
  /**
   * @param {object} opt
   * @param {object} opt.config  配置模块（load/save）
   * @param {string} opt.dir     数据目录，事件写入 alarms.jsonl
   */
  constructor({ config, dir }) {
    this.config = config;
    // 数据目录：环境变量优先，其次配置值
    this.dir = process.env.MQTT_MONITOR_DATA_DIR || dir;
    this.file = path.join(this.dir, 'alarms.jsonl');
    this.topics = new Map();     // topic -> state
    this.events = [];            // 新 → 旧
    this.seq = 0;
    this.buckets = new Map();    // minuteTs -> count
    this._timer = null;
    this._writeQueue = [];
    this._flushing = false;
    this._loadEvents();
  }

  // ------------------------------------------------------------------ 点位台账

  _state(topic) {
    let st = this.topics.get(topic);
    if (!st) {
      st = {
        topic,
        project: projectOf(topic),
        count: 0,
        firstTs: 0,
        lastTs: 0,
        lastNum: null,
        lastPayload: '',
        name: '',
        unit: '',
        gaps: [],
        cadenceMs: null,
        staleMs: null,
        offline: false,
        level: 'ok',        // ok | warn | alarm（不含离线，离线单列）
        since: 0,           // 当前等级从什么时候开始
      };
      this.topics.set(topic, st);
    }
    return st;
  }

  /** 阈值与显示名：配置优先，报文兜底 */
  _meta(st, json) {
    const pts = this.config.load().points || {};
    const def = pts[st.topic] || {};
    const name = def.name || st.name || pickName(json, st.topic);
    const unit = def.unit !== undefined && def.unit !== '' ? def.unit : (st.unit || pickUnit(json));
    const low = def.low === null || def.low === undefined || def.low === '' ? null : Number(def.low);
    const high = def.high === null || def.high === undefined || def.high === '' ? null : Number(def.high);
    const project = def.project || st.project;
    return {
      name, unit,
      low: Number.isFinite(low) ? low : null,
      high: Number.isFinite(high) ? high : null,
      project,
    };
  }

  /**
   * 等级判定：超限为 alarm，限值 10% 带内为 warn，带 3% 回差。
   * 与 public/app.js 的 computeLevel 一致。
   */
  static levelOf(meta, num, wasAlarm) {
    if (num === null || !Number.isFinite(num)) return 'ok';
    let level = 'ok';
    if (meta.high !== null) {
      const band = Math.abs(meta.high) > 0 ? Math.abs(meta.high) * 0.1 : 1;
      if (num > meta.high) level = 'alarm';
      else if (num > meta.high * (1 - HYSTERESIS) && wasAlarm) level = 'alarm';
      else if (num > meta.high - band) level = 'warn';
      else level = 'ok';
    }
    if (level !== 'alarm' && meta.low !== null) {
      const band = Math.abs(meta.low) > 0 ? Math.abs(meta.low) * 0.1 : 1;
      if (num < meta.low) level = 'alarm';
      else if (num < meta.low * (1 + HYSTERESIS) && wasAlarm) level = 'alarm';
      else if (num < meta.low + band) level = level === 'alarm' ? 'alarm' : 'warn';
    }
    return level;
  }

  /** 处理一条报文 */
  onMessage(rec) {
    if (!rec || !rec.topic) return;
    const st = this._state(rec.topic);
    const ts = rec.ts || Date.now();

    if (st.lastTs) {
      const gap = ts - st.lastTs;
      if (gap > 0) {
        st.gaps.push(gap);
        if (st.gaps.length > GAP_KEEP) st.gaps.shift();
        const iv = median(st.gaps.slice(-STALE_SAMPLE));
        st.cadenceMs = iv;
        st.staleMs = iv ? Math.min(Math.max(iv * STALE_FACTOR, STALE_MS), STALE_MAX_MS) : null;
      }
    }
    if (!st.firstTs) st.firstTs = ts;
    st.lastTs = ts;
    st.count += 1;
    st.lastNum = rec.num ?? null;
    st.lastPayload = rec.payload || '';
    if (rec.json) { st.name = st.name || pickName(rec.json, st.topic); st.unit = st.unit || pickUnit(rec.json); }

    const meta = this._meta(st, rec.json);
    st.name = meta.name;
    st.unit = meta.unit;
    st.project = meta.project;

    // 离线 → 在线
    if (st.offline) {
      st.offline = false;
      this._emit(st, 'online', 'ok', '恢复上报');
    }

    // 仅在等级变化时记事件
    const prev = st.level;
    const next = Insight.levelOf(meta, st.lastNum, prev === 'alarm');
    if (next !== prev) {
      st.level = next;
      st.since = ts;
      if (next === 'alarm') this._emit(st, 'threshold', 'alarm', '超出限值');
      else if (next === 'warn') this._emit(st, 'threshold', 'warn', '接近限值');
      else if (prev !== 'ok') this._emit(st, 'recover', 'ok', '回到正常范围');
    }

    // 分钟桶
    const m = Math.floor(ts / 60000) * 60000;
    this.buckets.set(m, (this.buckets.get(m) || 0) + 1);
  }

  // ------------------------------------------------------------------ 离线巡检

  start() {
    if (this._timer) return;
    this._timer = setInterval(() => this.tick(), 1000);
    this._timer.unref?.();
  }

  stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }

  tick() {
    const now = Date.now();
    for (const st of this.topics.values()) {
      if (st.offline || !st.staleMs || !st.lastTs) continue;
      if (now - st.lastTs > st.staleMs) {
        st.offline = true;
        st.since = now;
        this._emit(st, 'offline', 'offline', '停止上报');
      }
    }
    this._trimBuckets(now);
  }

  // ------------------------------------------------------------------ 事件

  _emit(st, kind, level, text) {
    const ev = {
      id: `${Date.now().toString(36)}-${(++this.seq).toString(36)}`,
      ts: Date.now(),
      topic: st.topic,
      project: st.project,
      name: st.name || st.topic,
      unit: st.unit || '',
      value: st.lastNum,
      kind,          // threshold | offline | online | recover
      level,         // alarm | warn | offline | ok
      text,
      acked: false,
    };
    this.events.unshift(ev);
    if (this.events.length > EVENT_CAP) this.events.length = EVENT_CAP;
    this._writeQueue.push(ev);
    this._flushSoon();
    return ev;
  }

  _flushSoon() {
    if (this._flushing) return;
    this._flushing = true;
    setTimeout(() => {
      this._flushing = false;
      const batch = this._writeQueue.splice(0);
      if (!batch.length) return;
      try {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.appendFileSync(this.file, batch.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
      } catch (err) {
        console.error('[insight] 事件落盘失败:', err.message);
      }
    }, 300).unref?.();
  }

  _loadEvents() {
    try {
      if (!fs.existsSync(this.file)) return;
      const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
      const tail = lines.slice(-EVENT_CAP);
      for (const line of tail) {
        try { this.events.push(JSON.parse(line)); } catch { /* 坏行跳过 */ }
      }
      this.events.sort((a, b) => b.ts - a.ts);
      this.events.length = Math.min(this.events.length, EVENT_CAP);
    } catch (err) {
      console.error('[insight] 读取事件失败:', err.message);
    }
  }

  /** 确认事件：{ id } 或 { all: true } */
  ack(body = {}) {
    let n = 0;
    const now = Date.now();
    for (const ev of this.events) {
      if (ev.acked) continue;
      if (body.all || ev.id === body.id) { ev.acked = true; ev.ackedAt = now; n += 1; }
    }
    if (n) this._rewriteEvents();
    return { acked: n };
  }

  /** 确认事件后整份重写，保持落盘与内存一致 */
  _rewriteEvents() {
    try {
      const rows = [...this.events].reverse().slice(-EVENT_FILE_CAP);
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, rows.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[insight] 重写事件文件失败:', err.message);
    }
  }

  listEvents({ limit = 100, project = '', level = '', unacked = false } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), EVENT_CAP);
    let out = this.events;
    if (project) out = out.filter((e) => e.project === project);
    if (level) out = out.filter((e) => e.level === level);
    if (unacked) out = out.filter((e) => !e.acked);
    return out.slice(0, lim);
  }

  // ------------------------------------------------------------------ 趋势

  _trimBuckets(now) {
    const floor = Math.floor(now / 60000) * 60000 - (TREND_MINUTES + 2) * 60000;
    for (const k of this.buckets.keys()) if (k < floor) this.buckets.delete(k);
  }

  trend() {
    const now = Date.now();
    const end = Math.floor(now / 60000) * 60000;
    const labels = [];
    const values = [];
    for (let i = TREND_MINUTES - 1; i >= 0; i -= 1) {
      const m = end - i * 60000;
      const d = new Date(m);
      labels.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
      values.push(this.buckets.get(m) || 0);
    }
    return { labels, values, unit: '条/分钟' };
  }

  // ------------------------------------------------------------------ 查询

  /** 输出前端使用的成员对象 */
  member(st, now = Date.now()) {
    const meta = this._meta(st, null);
    const level = st.offline ? 'offline' : st.level;
    return {
      topic: st.topic,
      project: meta.project,
      name: meta.name,
      unit: meta.unit,
      value: st.lastNum,
      text: st.lastPayload,
      level,                      // ok | warn | alarm | offline
      rawLevel: st.level,
      offline: st.offline,
      count: st.count,
      firstTs: st.firstTs,
      lastTs: st.lastTs,
      silenceMs: st.lastTs ? now - st.lastTs : null,
      cadenceMs: st.cadenceMs,
      staleMs: st.staleMs,
      low: meta.low,
      high: meta.high,
      since: st.since,
    };
  }

  projects(now = Date.now()) {
    const map = new Map();
    for (const st of this.topics.values()) {
      const m = this.member(st, now);
      let p = map.get(m.project);
      if (!p) {
        p = { name: m.project, topics: 0, online: 0, offline: 0, warn: 0, alarm: 0, lastTs: 0, messages: 0, members: [] };
        map.set(m.project, p);
      }
      p.topics += 1;
      p.messages += st.count;
      if (m.level === 'offline') p.offline += 1; else p.online += 1;
      if (m.level === 'warn') p.warn += 1;
      if (m.level === 'alarm') p.alarm += 1;
      if (m.lastTs > p.lastTs) p.lastTs = m.lastTs;
      p.members.push(m);
    }
    const out = [...map.values()];
    for (const p of out) {
      p.level = p.alarm ? 'alarm' : p.offline ? 'offline' : p.warn ? 'warn' : 'ok';
      p.members.sort((a, b) => a.topic.localeCompare(b.topic, 'zh-CN'));
    }
    // 异常优先，其次按名称
    const rank = { alarm: 0, offline: 1, warn: 2, ok: 3 };
    out.sort((a, b) => (rank[a.level] - rank[b.level]) || a.name.localeCompare(b.name, 'zh-CN'));
    return out;
  }

  kpi(now = Date.now()) {
    let online = 0, offline = 0, warn = 0, alarm = 0, messages = 0;
    const proj = new Set();
    for (const st of this.topics.values()) {
      proj.add(this._meta(st, null).project);
      messages += st.count;
      if (st.offline) offline += 1; else online += 1;
      if (st.level === 'warn') warn += 1;
      if (st.level === 'alarm') alarm += 1;
    }
    return {
      projects: proj.size,
      topics: this.topics.size,
      online, offline, warn, alarm,
      messages,
      unacked: this.events.filter((e) => !e.acked).length,
      events: this.events.length,
      now,
    };
  }

  overview(extra = {}) {
    const now = Date.now();
    return {
      generatedAt: now,
      kpi: this.kpi(now),
      projects: this.projects(now),
      alarms: {
        unacked: this.events.filter((e) => !e.acked).length,
        recent: this.listEvents({ limit: 12 }),
      },
      trend: this.trend(),
      ...extra,
    };
  }

  projectDetail(name) {
    const now = Date.now();
    const p = this.projects(now).find((x) => x.name === name);
    if (!p) return null;
    return {
      ...p,
      events: this.listEvents({ limit: 40, project: name }),
    };
  }

  /** 点位定义（阈值/显示名/单位）读写 */
  points() {
    return this.config.load().points || {};
  }

  setPoint(topic, def = {}) {
    if (!topic) throw new Error('缺少 topic');
    const cfg = this.config.load();
    const points = { ...(cfg.points || {}) };
    const cur = { ...(points[topic] || {}) };
    for (const k of ['name', 'unit', 'project']) {
      if (def[k] !== undefined) cur[k] = String(def[k] ?? '').trim();
    }
    for (const k of ['low', 'high']) {
      if (def[k] !== undefined) {
        const v = def[k];
        cur[k] = (v === null || v === '' || v === undefined) ? null : Number(v);
        if (cur[k] !== null && !Number.isFinite(cur[k])) throw new Error(`${k} 不是数字`);
      }
    }
    if (!cur.name && !cur.unit && !cur.project && cur.low === null && cur.high === null
      && cur.low === undefined && cur.high === undefined) {
      delete points[topic];
    } else {
      points[topic] = cur;
    }
    this.config.save({ points });
    // 阈值变更后立即重判当前值
    const st = this.topics.get(topic);
    if (st) {
      const meta = this._meta(st, null);
      const next = Insight.levelOf(meta, st.lastNum, st.level === 'alarm');
      if (next !== st.level) {
        const prev = st.level;
        st.level = next;
        st.since = Date.now();
        if (next === 'alarm') this._emit(st, 'threshold', 'alarm', '超出限值');
        else if (next === 'warn') this._emit(st, 'threshold', 'warn', '接近限值');
        else if (prev !== 'ok') this._emit(st, 'recover', 'ok', '回到正常范围');
      }
    }
    return { topic, point: points[topic] || null };
  }
}

module.exports = { Insight, projectOf };
