/* =========================================================
   Canvas 图表（无依赖）
   ------------------------------------------------------------
   · Chart.bars       分钟级柱状图
   · Chart.spark      小倍数趋势
   · Chart.timeseries 时间轴折线，按时间戳定位，停发区间保留空档
   ========================================================= */
window.Chart = (function () {
  'use strict';

  var FONT = '10px "Bahnschrift","Microsoft YaHei",sans-serif';
  var FONT_V = '11px "Bahnschrift","Microsoft YaHei",sans-serif';

  function setup(canvas) {
    var w = Math.max(canvas.clientWidth || 0, 20);
    var h = Math.max(canvas.clientHeight || 0, 20);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function hexA(hex, a) {
    var c = String(hex || '#38e1ff').replace('#', '');
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    return 'rgba(' + parseInt(c.slice(0, 2), 16) + ',' + parseInt(c.slice(2, 4), 16) + ',' + parseInt(c.slice(4, 6), 16) + ',' + a + ')';
  }

  function nice(v) {
    if (!isFinite(v)) return '—';
    var abs = Math.abs(v);
    if (abs >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (abs >= 100) return v.toFixed(0);
    if (abs >= 10) return v.toFixed(1);
    return v.toFixed(2);
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function hhmm(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function hhmmss(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }

  function roundRect(ctx, x, y, w, h, r) {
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

  function grid(ctx, x0, y0, iw, ih, rows) {
    ctx.strokeStyle = 'rgba(90,150,220,.13)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    for (var g = 0; g <= rows; g++) {
      var gy = Math.round(y0 + (ih / rows) * g) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x0, gy);
      ctx.lineTo(x0 + iw, gy);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /* ---------------- 柱状图 ---------------- */
  function bars(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var pad = { l: 8, r: 8, t: 16, b: 18 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var vals = o.values || [];
    var n = vals.length;
    if (!n) { ctx.clearRect(0, 0, w, h); return; }
    var max = Math.max.apply(null, vals.concat([1])) * 1.16;
    var slot = iw / n;
    var bw = Math.min(o.barWidth || 14, Math.max(slot * 0.6, 1.5));
    var from = o.from || '#1a5fb0';
    var to = o.to || '#38e1ff';
    var labels = o.labels || [];
    var every = n > 14 ? Math.ceil(n / 7) : 1;

    ctx.clearRect(0, 0, w, h);
    grid(ctx, pad.l, pad.t, iw, ih, 2);

    for (var i = 0; i < n; i++) {
      var cx = pad.l + slot * i + slot / 2;
      var bh = (vals[i] / max) * ih;
      var x = cx - bw / 2;
      var y = pad.t + ih - bh;
      var grad = ctx.createLinearGradient(0, pad.t + ih, 0, y);
      grad.addColorStop(0, from);
      grad.addColorStop(1, to);
      ctx.fillStyle = grad;
      roundRect(ctx, x, y, bw, Math.max(bh, 1), 2);
      ctx.fill();
      if (bh > 1) {
        ctx.fillStyle = 'rgba(230,248,255,.8)';
        ctx.fillRect(x, y, bw, 1.4);
      }
      if (labels[i] && i % every === 0) {
        ctx.font = FONT;
        ctx.fillStyle = 'rgba(126,164,206,.85)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(labels[i], cx, pad.t + ih + 4);
      }
    }
  }

  /* ---------------- 小倍数趋势 ---------------- */
  function spark(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var pad = { l: 3, r: 6, t: 8, b: 6 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var data = o.data || [];
    var n = data.length;
    ctx.clearRect(0, 0, w, h);
    if (n < 2) return;
    var max = o.max !== undefined ? o.max : Math.max.apply(null, data) * 1.1;
    var min = o.min !== undefined ? o.min : Math.min.apply(null, data) * 0.9;
    if (max - min < 1e-9) { max = min + 1; }
    var stepX = iw / (n - 1);
    function px(i) { return pad.l + stepX * i; }
    function py(v) { return pad.t + ih - ((v - min) / (max - min)) * ih; }

    ctx.strokeStyle = 'rgba(90,150,220,.16)';
    ctx.lineWidth = 1;
    [0, 0.5, 1].forEach(function (r) {
      var gy = Math.round(pad.t + ih * r) + 0.5;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + iw, gy); ctx.stroke();
    });

    if (o.threshold !== undefined && o.threshold <= max && o.threshold >= min) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(255,200,69,.6)';
      ctx.beginPath();
      ctx.moveTo(pad.l, py(o.threshold));
      ctx.lineTo(pad.l + iw, py(o.threshold));
      ctx.stroke();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.moveTo(px(0), py(data[0]));
    for (var i = 1; i < n; i++) ctx.lineTo(px(i), py(data[i]));
    ctx.lineTo(px(n - 1), pad.t + ih);
    ctx.lineTo(px(0), pad.t + ih);
    ctx.closePath();
    var ag = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
    ag.addColorStop(0, hexA(o.color, 0.3));
    ag.addColorStop(1, hexA(o.color, 0));
    ctx.fillStyle = ag;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(px(0), py(data[0]));
    for (var j = 1; j < n; j++) ctx.lineTo(px(j), py(data[j]));
    ctx.strokeStyle = o.color || '#38e1ff';
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.stroke();

    var lx = px(n - 1), ly = py(data[n - 1]);
    ctx.beginPath(); ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = o.color || '#38e1ff'; ctx.fill();
  }

  /* ---------------- 时间轴折线（带悬停读数） ---------------- */
  function timeseries(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var pad = { l: 46, r: 16, t: 16, b: 22 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var pts = (o.points || []).filter(function (p) { return p && isFinite(p.v); });

    ctx.clearRect(0, 0, w, h);
    if (pts.length < 2) {
      ctx.font = '12px "Microsoft YaHei",sans-serif';
      ctx.fillStyle = 'rgba(143,178,217,.8)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pts.length ? '只有一个数据点，画不出曲线' : '这个时间窗内没有数据', w / 2, h / 2);
      return null;
    }

    var t0 = o.from || pts[0].ts;
    var t1 = o.to || pts[pts.length - 1].ts;
    if (t1 - t0 < 1000) t1 = t0 + 1000;

    // 数据仅覆盖时间窗一小段时，按数据范围绘制，避免曲线挤成一条竖线；
    // 实际范围一并返回，供调用方写入说明文字。
    var fitted = false;
    var dataSpan = pts[pts.length - 1].ts - pts[0].ts;
    if (o.fit !== false && dataSpan > 0 && dataSpan < (t1 - t0) * 0.6) {
      var padMs = Math.max(dataSpan * 0.04, 2000);
      t0 = pts[0].ts - padMs;
      t1 = pts[pts.length - 1].ts + padMs;
      fitted = true;
    }

    var all = pts.map(function (p) { return p.v; });
    var max = Math.max.apply(null, all);
    var min = Math.min.apply(null, all);
    [o.high, o.low].forEach(function (v) {
      if (v === null || v === undefined || v === '') return;
      var n = Number(v);
      if (isFinite(n)) { max = Math.max(max, n); min = Math.min(min, n); }
    });
    var span = max - min || Math.abs(max) * 0.1 || 1;
    max += span * 0.12;
    min -= span * 0.12;

    function px(ts) { return pad.l + ((ts - t0) / (t1 - t0)) * iw; }
    function py(v) { return pad.t + ih - ((v - min) / (max - min)) * ih; }

    grid(ctx, pad.l, pad.t, iw, ih, 3);

    // Y 轴刻度
    ctx.font = FONT;
    ctx.fillStyle = 'rgba(110,150,194,.85)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var g = 0; g <= 3; g++) {
      var v = max - ((max - min) / 3) * g;
      ctx.fillText(nice(v), pad.l - 6, pad.t + (ih / 3) * g);
    }

    // X 轴刻度
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(126,164,206,.85)';
    var seg = 6;
    var longSpan = t1 - t0 > 36 * 3600000;
    for (var k = 0; k <= seg; k++) {
      var ts = t0 + ((t1 - t0) / seg) * k;
      var d = new Date(ts);
      var label = longSpan
        ? (pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + hhmm(ts))
        : hhmm(ts);
      ctx.fillText(label, pad.l + (iw / seg) * k, pad.t + ih + 5);
    }

    // 阈值线
    [['high', 'rgba(255,77,94,.7)'], ['low', 'rgba(255,200,69,.7)']].forEach(function (pair) {
      var v = o[pair[0]];
      if (v === null || v === undefined || v === '') return;
      var n = Number(v);
      if (!isFinite(n) || n > max || n < min) return;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = pair[1];
      ctx.beginPath();
      ctx.moveTo(pad.l, py(n));
      ctx.lineTo(pad.l + iw, py(n));
      ctx.stroke();
      ctx.restore();
      ctx.font = FONT;
      ctx.fillStyle = pair[1];
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText((pair[0] === 'high' ? '上限 ' : '下限 ') + nice(n), pad.l + 4, py(n) - 2);
    });

    // 面积 + 折线
    var color = o.color || '#38e1ff';
    ctx.beginPath();
    ctx.moveTo(px(pts[0].ts), py(pts[0].v));
    for (var i = 1; i < pts.length; i++) ctx.lineTo(px(pts[i].ts), py(pts[i].v));
    ctx.lineTo(px(pts[pts.length - 1].ts), pad.t + ih);
    ctx.lineTo(px(pts[0].ts), pad.t + ih);
    ctx.closePath();
    var ag = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
    ag.addColorStop(0, hexA(color, 0.26));
    ag.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = ag;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(px(pts[0].ts), py(pts[0].v));
    for (var j = 1; j < pts.length; j++) ctx.lineTo(px(pts[j].ts), py(pts[j].v));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // 悬停：返回最近点，交给调用方画提示框
    return {
      hit: function (mx) {
        var best = null;
        var bd = Infinity;
        for (var q = 0; q < pts.length; q++) {
          var dx = Math.abs(px(pts[q].ts) - mx);
          if (dx < bd) { bd = dx; best = pts[q]; }
        }
        if (!best) return null;
        return { x: px(best.ts), y: py(best.v), ts: best.ts, v: best.v, dist: bd };
      },
      plot: { l: pad.l, t: pad.t, iw: iw, ih: ih },
      range: { from: t0, to: t1, fitted: fitted },
    };
  }

  return { bars: bars, spark: spark, timeseries: timeseries, nice: nice, hhmm: hhmm, hhmmss: hhmmss };
})();
