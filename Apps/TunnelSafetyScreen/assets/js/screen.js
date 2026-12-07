/* =========================================================
   隧道施工安全管理平台 · 大屏交互
   ========================================================= */
(function () {
  "use strict";

  var D = window.MOCK;
  var charts = []; // { canvas, type, opts }

  /* ---------------------------------------------------------
     1. 大屏等比缩放（设计稿 1920 × 1080）
     --------------------------------------------------------- */
  var screenEl = document.getElementById("screen");

  function fit() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    screenEl.style.transform =
      "translate(" +
      Math.round((window.innerWidth - 1920 * s) / 2) +
      "px," +
      Math.round((window.innerHeight - 1080 * s) / 2) +
      "px) scale(" +
      s +
      ")";
  }

  screenEl.style.top = "0";
  screenEl.style.left = "0";
  screenEl.style.transformOrigin = "0 0";
  fit();
  window.addEventListener("resize", fit);

  /* ---------------------------------------------------------
     2. 时钟
     --------------------------------------------------------- */
  var WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  var clockDate = document.getElementById("clockDate");
  var clockTime = document.getElementById("clockTime");
  var stageTime = document.getElementById("stageTime");
  var updateTime = document.getElementById("updateTime");

  function pad(n) {
    return n < 10 ? "0" + n : "" + n;
  }

  function tickClock() {
    var d = new Date();
    var hhmmss = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
    clockDate.textContent =
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " 星期" + WEEK[d.getDay()];
    clockTime.textContent = hhmmss;
    stageTime.textContent = hhmmss;
  }

  tickClock();
  setInterval(tickClock, 1000);

  /* ---------------------------------------------------------
     3. KPI 数字滚动
     --------------------------------------------------------- */
  function countUp(el, target, dur) {
    var t0 = performance.now();
    (function step(now) {
      var p = Math.min(1, (now - t0) / (dur || 900));
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * e).toLocaleString("en-US");
      if (p < 1) requestAnimationFrame(step);
    })(performance.now());
  }

  document.querySelectorAll(".kpi__v [data-count]").forEach(function (el) {
    countUp(el, parseInt(el.getAttribute("data-count"), 10) || 0, 1100);
  });

  /* ---------------------------------------------------------
     4. 人员考勤环形
     --------------------------------------------------------- */
  var R = 52;
  var CIRC = 2 * Math.PI * R; // ≈ 326.7
  var donutArc = document.getElementById("donutArc");
  var inTunnelNum = document.getElementById("inTunnelNum");

  function setDonut(inTunnel, total) {
    donutArc.setAttribute("stroke-dasharray", CIRC.toFixed(1));
    donutArc.style.strokeDashoffset = (CIRC * (1 - inTunnel / total)).toFixed(1);
    inTunnelNum.textContent = inTunnel;
  }

  setDonut(D.attendance.inTunnel, D.attendance.today);

  /* ---------------------------------------------------------
     5. 图表
     --------------------------------------------------------- */
  function reg(canvas, type, opts) {
    if (!canvas) return;
    charts.push({ canvas: canvas, type: type, opts: opts });
    drawOne(charts[charts.length - 1]);
  }

  function drawOne(c) {
    if (!c.canvas.clientWidth || !c.canvas.clientHeight) return;
    window.Chart[c.type](c.canvas, c.opts);
  }

  var attendanceChart = {
    labels: D.attendance.week.map(function (w) { return w.label; }),
    values: D.attendance.week.map(function (w) { return w.value; }),
    from: "#1a5fb0",
    to: "#38e1ff"
  };
  reg(document.getElementById("chartAtt"), "bars", attendanceChart);

  var carChart = {
    labels: D.car.week.map(function (w) { return w.label; }),
    values: D.car.week.map(function (w) { return w.value; }),
    from: "#14507f",
    to: "#2f8dff"
  };
  reg(document.getElementById("chartCar"), "bars", carChart);

  reg(document.getElementById("chartWarn"), "lines", {
    labels: D.warnWeek.labels,
    series: D.warnWeek.series.map(function (s) {
      return { name: s.name, color: s.color, data: s.data, width: 1.8 };
    }),
    labelEvery: 1
  });

  /* 气体小倍数图（每项独立量程，避免不同单位挤在一根轴上） */
  var GAS_COLORS = {
    O2: "#38e1ff",
    CO: "#ff7a2f",
    EX: "#ffc845",
    H2S: "#2ee08a",
    NO2: "#9b7bff",
    CO2: "#5fb2ff"
  };

  var gasGrid = document.getElementById("gasGrid");
  var gasDrawn = false;
  var gasCells = [];

  /* 由当前值生成 12 点当日趋势（确定性抖动，非随机） */
  function gasSpark(g) {
    var raw = [];
    var amp = g.amp || g.value * 0.1;
    for (var i = 0; i < 12; i++) {
      raw.push(g.value + amp * Math.sin(i * 0.82 + g.high) + amp * 0.35 * Math.cos(i * 1.75));
    }
    /* 线性校正，使末点严格等于当前值，避免曲线尾部跳变 */
    var delta = g.value - raw[11];
    return raw.map(function (v, i) {
      var x = v + (delta * i) / 11;
      return g.unit === "ppm" && g.value > 100 ? Math.round(x) : +Math.max(0, x).toFixed(2);
    });
  }

  function buildGasGrid() {
    gasGrid.innerHTML = D.gas
      .map(function (g) {
        var st = gasState(g);
        var limit = g.low ? g.low + " ~ " + g.high : "≤ " + g.high;
        return (
          '<div class="gas-cell">' +
          '<div class="gas-cell__hd">' +
          '<span class="gas-cell__name"><i class="dot" style="color:' + st.color + '"></i>' + g.name + "</span>" +
          '<span class="gas-cell__val num">' + g.value + "<small>" + g.unit + "</small></span>" +
          "</div>" +
          '<div class="gas-cell__chart"><canvas data-gas="' + g.key + '"></canvas></div>' +
          '<div class="gas-cell__ft"><span>限值 ' + limit + " " + g.unit + "</span>" +
          '<span style="color:' + st.color + '">' + st.text + "</span></div>" +
          "</div>"
        );
      })
      .join("");

    gasCells = D.gas.map(function (g) {
      return { canvas: gasGrid.querySelector('canvas[data-gas="' + g.key + '"]'), gas: g };
    });
  }

  function drawGasCharts() {
    gasCells.forEach(function (cell) {
      if (!cell.canvas || !cell.canvas.clientWidth) return;
      var g = cell.gas;
      var d = gasSpark(g);
      var mn = Math.min.apply(null, d);
      var mx = Math.max.apply(null, d);
      var pad = Math.max((mx - mn) * 0.22, mx * 0.02, 0.005);
      window.Chart.spark(cell.canvas, {
        data: d,
        color: GAS_COLORS[g.key] || "#38e1ff",
        min: Math.max(0, mn - pad),
        max: mx + pad,
        threshold: g.high
      });
    });
  }

  function drawGas() {
    if (!gasDrawn) {
      buildGasGrid();
      gasDrawn = true;
    }
    drawGasCharts();
  }

  /* 窗口尺寸变化后重绘 */
  var rzTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () {
      charts.forEach(drawOne);
      if (gasDrawn) drawGasCharts();
    }, 160);
  });

  /* ---------------------------------------------------------
     6. 环境监测列表
     --------------------------------------------------------- */
  var gasList = document.getElementById("gasList");

  function gasState(g) {
    /* 氧气属于"区间安全"型：过高过低都不正常 */
    if (g.low) {
      if (g.value <= g.low || g.value >= g.high) return { color: "var(--c-red)", text: "超限", cls: "danger" };
      if (g.value <= g.low + 0.3 || g.value >= g.high - 0.6) return { color: "var(--c-yellow)", text: "注意", cls: "warn" };
      return { color: "var(--c-green)", text: "正常", cls: "" };
    }
    if (g.value >= g.high) return { color: "var(--c-red)", text: "超限", cls: "danger" };
    if (g.value >= g.high * 0.85) return { color: "var(--c-yellow)", text: "注意", cls: "warn" };
    return { color: "var(--c-green)", text: "正常", cls: "" };
  }

  function gasPct(g) {
    var p = g.low ? ((g.value - g.low) / (g.high - g.low)) * 100 : (g.value / g.high) * 100;
    return Math.min(100, Math.max(3, p));
  }

  function renderGas() {
    gasList.innerHTML = D.gas
      .map(function (g) {
        var st = gasState(g);
        var pct = gasPct(g);
        var fillCls = st.cls === "danger" ? " meter__fill--danger" : st.cls === "warn" ? " meter__fill--warn" : "";
        return (
          '<div class="gas-row">' +
          '<span class="gas-row__name"><i class="dot" style="color:' + st.color + '"></i>' + g.name + "</span>" +
          '<div class="meter"><div class="meter__fill' + fillCls + '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
          '<span class="gas-row__val">' + g.value + "<small>" + g.unit + "</small></span>" +
          '<span class="gas-row__st" style="color:' + st.color + '">' + st.text + "</span>" +
          "</div>"
        );
      })
      .join("");
  }

  renderGas();

  /* ---------------------------------------------------------
     7. 洞内人员工种
     --------------------------------------------------------- */
  var rolesEl = document.getElementById("personRoles");
  var roleMax = Math.max.apply(null, D.roles.map(function (r) { return r.n; }));

  rolesEl.innerHTML = D.roles
    .map(function (r) {
      return (
        "<li><span>" + r.name + '</span><span class="bar"><i style="width:' +
        ((r.n / roleMax) * 100).toFixed(0) + "%;background:" + r.color + '"></i></span><b>' + r.n + "</b></li>"
      );
    })
    .join("");

  /* ---------------------------------------------------------
     8. 平面示意标记
     --------------------------------------------------------- */
  function buildPlanMarkers() {
    var g = document.getElementById("planMarkers");
    if (!g) return;

    /* 固定分布的作业人员点位 */
    var persons = [
      [196, 200], [258, 194], [318, 208], [372, 199], [500, 205], [548, 194],
      [584, 206], [706, 196], [742, 208], [792, 200], [846, 194], [886, 203],
      [212, 320], [276, 328], [336, 314], [396, 324], [508, 314], [556, 328],
      [600, 316], [712, 322], [756, 312], [806, 326], [864, 318], [922, 312]
    ];

    var html = "";
    persons.forEach(function (p, i) {
      html +=
        '<g><circle class="pm-ring" cx="' + p[0] + '" cy="' + p[1] + '" r="6" style="animation-delay:' +
        ((i % 8) * 0.3).toFixed(1) + 's"/><circle class="pm-dot" cx="' + p[0] + '" cy="' + p[1] + '" r="2.6"/></g>';
    });

    /* 洞内行驶车辆 */
    var trucks = [
      { x: 176, y: 200, dx: 680, dur: 26, delay: 0 },
      { x: 190, y: 320, dx: 700, dur: 31, delay: -8 },
      { x: 205, y: 318, dx: 600, dur: 24, delay: -15 }
    ];
    trucks.forEach(function (t) {
      html +=
        '<rect class="pm-truck" x="' + t.x + '" y="' + (t.y - 5) + '" width="16" height="10" rx="2" ' +
        'style="--dx:' + t.dx + 'px;animation-duration:' + t.dur + "s;animation-delay:" + t.delay + 's"/>';
    });

    g.innerHTML = html;
  }

  buildPlanMarkers();

  /* ---------------------------------------------------------
     9. 视图切换
     --------------------------------------------------------- */
  var TITLES = {
    plan: ["隧道施工平面示意", "Tunnel Plan View"],
    person: ["洞内人员定位", "Personnel Positioning"],
    gas: ["洞内气体监测 · 24 小时", "Gas Monitoring 24H"],
    step: ["安全步距纵剖面", "Safe Step Section"]
  };

  var viewMap = { plan: "viewPlan", person: "viewPlan", gas: "viewGas", step: "viewStep" };
  var stageBody = document.getElementById("stageBody");
  var stageTitle = document.getElementById("stageTitle");
  var nav = document.getElementById("nav");

  function switchView(name) {
    var targetId = viewMap[name] || "viewPlan";

    document.querySelectorAll(".view").forEach(function (v) {
      v.classList.toggle("is-active", v.id === targetId);
    });
    document.querySelectorAll(".nav__tab").forEach(function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-view") === name);
    });

    stageBody.classList.toggle("show-person", name === "person");
    stageBody.classList.toggle("is-gas", name === "gas");
    stageBody.classList.toggle("is-step", name === "step");

    var t = TITLES[name] || TITLES.plan;
    stageTitle.innerHTML = t[0] + ' <i class="en">' + t[1] + "</i>";

    /* 隐藏时 canvas 尺寸为 0，显示后补绘 */
    if (name === "gas") {
      requestAnimationFrame(drawGas);
    }
  }

  nav.addEventListener("click", function (e) {
    var btn = e.target.closest(".nav__tab");
    if (!btn) return;
    switchView(btn.getAttribute("data-view"));
  });

  /* ---------------------------------------------------------
     10. 底部预警滚动
     --------------------------------------------------------- */
  var track = document.getElementById("tickerTrack");
  var tickerHtml = D.warnings
    .map(function (w) {
      return (
        '<span class="ticker__item"><time>' + w.t + "</time>" +
        '<span class="lv" style="color:' + w.color + '">' + w.type + "</span>" +
        "<span>" + w.txt + "</span></span>"
      );
    })
    .join("");

  track.innerHTML = tickerHtml + tickerHtml; // 首尾衔接

  var offset = 0;
  var halfW = 0;
  var paused = false;

  function measureTicker() {
    halfW = track.scrollWidth / 2;
  }

  function loopTicker() {
    if (!paused && halfW > 0) {
      offset -= 0.42;
      if (-offset >= halfW) offset += halfW;
      track.style.transform = "translateX(" + offset.toFixed(1) + "px)";
    }
    requestAnimationFrame(loopTicker);
  }

  measureTicker();
  requestAnimationFrame(function () {
    measureTicker();
    loopTicker();
  });

  track.addEventListener("mouseenter", function () { paused = true; });
  track.addEventListener("mouseleave", function () { paused = false; });

  /* ---------------------------------------------------------
     11. 视频监控弹窗
     --------------------------------------------------------- */
  var CAMS = [
    { no: "CAM-01", name: "左洞 掌子面" },
    { no: "CAM-02", name: "右洞 掌子面" },
    { no: "CAM-03", name: "左洞 二衬台车" },
    { no: "CAM-04", name: "右洞 通风机" },
    { no: "CAM-05", name: "进口 人车门禁" },
    { no: "CAM-06", name: "洞口 车辆冲洗" }
  ];

  var modal = document.getElementById("modalVideo");
  var modalGrid = document.getElementById("modalGrid");

  modalGrid.innerHTML = CAMS.map(function (c) {
    return (
      '<div class="cam">' +
      '<div class="cam__noise"></div><div class="cam__scan"></div>' +
      '<div class="cam__meta cam__meta--top"><span>' + c.name + '</span>' +
      '<span class="cam__rec"><span class="dot dot--pulse" style="color:#ff4d5e"></span>REC</span></div>' +
      '<div class="cam__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3">' +
      '<rect x="2.5" y="6.5" width="13" height="11" rx="2"/><path d="M15.5 11l6-3.4v8.8l-6-3.4"/></svg></div>' +
      '<div class="cam__meta cam__meta--bottom"><span>' + c.no + "</span><span>" +
      "2026-10-21 " + new Date().toTimeString().slice(0, 8) + "</span></div>" +
      "</div>"
    );
  }).join("");

  document.getElementById("btnVideo").addEventListener("click", function () {
    modal.classList.add("is-open");
  });
  document.getElementById("modalClose").addEventListener("click", function () {
    modal.classList.remove("is-open");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) modal.classList.remove("is-open");
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") modal.classList.remove("is-open");
  });

  /* ---------------------------------------------------------
     12. 全屏
     --------------------------------------------------------- */
  document.getElementById("btnFull").addEventListener("click", function () {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    } else {
      document.exitFullscreen && document.exitFullscreen();
    }
  });

  /* ---------------------------------------------------------
     13. 数据轻微波动（模拟实时上报）
     --------------------------------------------------------- */
  var chipIn = document.getElementById("chipIn");
  var chipToday = document.getElementById("chipToday");
  var chipDev = document.getElementById("chipDev");
  var chipWarn = document.getElementById("chipWarn");
  var todayFlow = D.car.today;
  var inTunnelNow = D.attendance.inTunnel;

  chipIn.textContent = inTunnelNow;
  chipToday.textContent = D.car.today;
  chipDev.textContent = D.kpi.device - 1;
  chipWarn.textContent = D.warnToday.step;

  setInterval(function () {
    /* 洞内人数 ±1 */
    if (Math.random() > 0.55) {
      inTunnelNow = Math.min(D.attendance.today, Math.max(40, inTunnelNow + (Math.random() > 0.5 ? 1 : -1)));
      chipIn.textContent = inTunnelNow;
      setDonut(inTunnelNow, D.attendance.today);
    }
    /* 今日进洞车次递增 */
    if (Math.random() > 0.7) {
      todayFlow += 1;
      chipToday.textContent = todayFlow;
    }
    /* 气体数值微动 */
    D.gas[1].value = +(7.6 + Math.random() * 1.6).toFixed(1);
    D.gas[3].value = +(0.6 + Math.random() * 0.5).toFixed(1);
    renderGas();

    var d = new Date();
    updateTime.textContent = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }, 4200);

  /* ---------------------------------------------------------
     14. 登录信息
     --------------------------------------------------------- */
  try {
    var u = localStorage.getItem("ts_user");
    if (u) {
      var title = document.querySelector(".brand__sub");
      title.setAttribute("title", "当前登录：" + u);
    }
  } catch (err) { /* 忽略隐私模式异常 */ }
})();
