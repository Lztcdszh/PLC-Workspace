/* =========================================================
   WHEP 播放器骨架（零依赖）
   服务端：MediaMTX / SRS 等支持 WHEP 的 WebRTC 网关
   用法见 video/README.md
   ========================================================= */
(function (global) {
  "use strict";

  var DEFAULT_OPTS = {
    retry: 5,            // 最大重连次数
    retryDelay: 1200,    // 首次重连间隔，之后指数退避
    pausedWhenHidden: true,
    muted: true          // 大屏必须静音，否则浏览器自动播放策略会拦截
  };

  /**
   * @param {string} whepUrl  例 http://192.168.7.103:8889/cam01/whep
   * @param {HTMLVideoElement} video
   * @param {object} opts
   */
  function createWhepPlayer(whepUrl, video, opts) {
    opts = Object.assign({}, DEFAULT_OPTS, opts || {});

    var pc = null;
    var sessionUrl = null;      // WHEP 返回的 Location，用于 DELETE 释放会话
    var retries = 0;
    var destroyed = false;
    var retryTimer = null;
    var stateHandler = opts.onState || function () {};

    function setState(state, detail) {
      try { stateHandler(state, detail); } catch (e) { /* 忽略回调异常 */ }
    }

    /* 等 ICE 收集完成再发 SDP：MediaMTX 默认接受 trickle，
       但一次性带全 candidate 更稳，代价是最多 1.5s */
    function waitIceComplete(peer) {
      return new Promise(function (resolve) {
        if (peer.iceGatheringState === "complete") return resolve();
        var done = false;
        function finish() {
          if (done) return;
          done = true;
          peer.removeEventListener("icegatheringstatechange", onChange);
          clearTimeout(timer);
          resolve();
        }
        function onChange() {
          if (peer.iceGatheringState === "complete") finish();
        }
        var timer = setTimeout(finish, 1500);
        peer.addEventListener("icegatheringstatechange", onChange);
      });
    }

    async function connect() {
      if (destroyed) return;
      setState("connecting");

      pc = new RTCPeerConnection({ iceServers: opts.iceServers || [] });

      /* 只收不发 */
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      pc.ontrack = function (ev) {
        if (!video) return;
        video.srcObject = ev.streams[0];
        var p = video.play();
        if (p && p.catch) p.catch(function () { /* 自动播放被拦截时等用户手势 */ });
      };

      pc.onconnectionstatechange = function () {
        var st = pc.connectionState;
        if (st === "connected") {
          retries = 0;
          setState("playing");
        } else if (st === "failed" || st === "disconnected") {
          setState("lost", st);
          scheduleRetry();
        }
      };

      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIceComplete(pc);

      var res = await fetch(whepUrl, {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: pc.localDescription.sdp
      });

      if (!res.ok) throw new Error("WHEP 握手失败 HTTP " + res.status + " " + (await res.text()).slice(0, 120));

      sessionUrl = res.headers.get("Location") || null;
      var answer = await res.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answer });
    }

    function scheduleRetry() {
      if (destroyed || retries >= opts.retry) {
        setState("error", "重连次数已达上限");
        return;
      }
      retries += 1;
      var delay = opts.retryDelay * Math.pow(1.6, retries - 1);
      setState("retrying", retries);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(function () {
        closePeer();
        connect().catch(function (e) {
          setState("error", e.message);
          scheduleRetry();
        });
      }, delay);
    }

    function closePeer() {
      clearTimeout(retryTimer);
      if (pc) {
        try { pc.close(); } catch (e) { /* 忽略 */ }
        pc = null;
      }
    }

    /* 释放服务端会话，避免 path 一直被占用 */
    function destroy() {
      destroyed = true;
      closePeer();
      if (video) video.srcObject = null;
      if (sessionUrl) {
        fetch(sessionUrl, { method: "DELETE" }).catch(function () { /* 忽略 */ });
        sessionUrl = null;
      }
      setState("closed");
    }

    /* 页面切走时断开，回来重连：大屏 9 路视频很吃带宽 */
    var onVisibility = function () {
      if (!opts.pausedWhenHidden) return;
      if (document.hidden) {
        closePeer();
        setState("paused");
      } else if (!destroyed) {
        connect().catch(function (e) { setState("error", e.message); });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    connect().catch(function (e) {
      setState("error", e.message);
      scheduleRetry();
    });

    return {
      destroy: function () {
        document.removeEventListener("visibilitychange", onVisibility);
        destroy();
      },
      get connection() { return pc ? pc.connectionState : "closed"; }
    };
  }

  /* ---------------- 与现有大屏的桥接 ----------------
     把 index.html 里的 .cam 装饰层换成 <video>，再调这里即可。
  ------------------------------------------------ */
  function mountOnCam(camEl, whepUrl, opts) {
    var wrap = document.createElement("div");
    wrap.className = "cam__player";
    var video = document.createElement("video");
    video.autoplay = true;
    video.muted = true;                 // 必须静音，否则 Chrome 拒绝自动播放
    video.playsInline = true;           // iOS 必须
    video.setAttribute("playsinline", "");
    wrap.appendChild(video);
    camEl.appendChild(wrap);

    var dot = camEl.querySelector(".cam__rec .dot");
    var player = createWhepPlayer(whepUrl, video, Object.assign({
      onState: function (state) {
        if (dot) {
          var color = state === "playing" ? "#2ee08a" : state === "error" ? "#ff4d5e" : "#ffc845";
          dot.style.color = color;
        }
        camEl.setAttribute("data-state", state);
      }
    }, opts || {}));

    return player;
  }

  global.Whep = { create: createWhepPlayer, mountOnCam: mountOnCam };
})(window);
