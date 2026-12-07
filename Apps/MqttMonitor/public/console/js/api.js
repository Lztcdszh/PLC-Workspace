/* 接口与实时通道：统一拆解 { ok, data } 响应，失败抛错；WebSocket 断线自动重连。 */
window.Api = (function () {
  'use strict';

  async function request(path, opt) {
    const res = await fetch(path, Object.assign({ headers: { Accept: 'application/json' } }, opt));
    let json;
    try { json = await res.json(); } catch (err) { throw new Error(`接口 ${path} 返回的不是 JSON`); }
    if (!json || json.ok !== true) throw new Error((json && json.error) || `接口 ${path} 失败（HTTP ${res.status}）`);
    return json.data;
  }

  function get(path) { return request(path); }

  function post(path, body) {
    return request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body || {}),
    });
  }

  /**
   * 连接实时通道，断线按 1.5s → 10s 退避重连。
   * @param {(frame:object)=>void} onFrame
   * @param {(state:'open'|'closed'|'connecting')=>void} onState
   */
  function connect(onFrame, onState) {
    let ws = null;
    let retry = 1500;
    let timer = null;
    let closed = false;

    function open() {
      if (closed) return;
      onState && onState('connecting');
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try { ws = new WebSocket(`${proto}//${location.host}/ws`); } catch (err) { schedule(); return; }

      ws.onopen = () => { retry = 1500; onState && onState('open'); };
      ws.onmessage = (ev) => {
        let frame;
        try { frame = JSON.parse(ev.data); } catch (err) { return; }
        try { onFrame(frame); } catch (err) { console.error('[ws] 处理帧失败', err); }
      };
      ws.onclose = () => { onState && onState('closed'); schedule(); };
      ws.onerror = () => { try { ws.close(); } catch (err) { /* ignore */ } };
    }

    function schedule() {
      if (closed || timer) return;
      timer = setTimeout(() => { timer = null; open(); }, retry);
      retry = Math.min(retry * 1.6, 10000);
    }

    open();
    return { close() { closed = true; if (timer) clearTimeout(timer); try { ws && ws.close(); } catch (err) { /* ignore */ } } };
  }

  return { get, post, connect };
})();
