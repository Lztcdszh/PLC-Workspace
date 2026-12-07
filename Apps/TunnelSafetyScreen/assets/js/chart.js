/* =========================================================
   极简 Canvas 图表库（无依赖）
   - Chart.bars(canvas, opts)   柱状图
   - Chart.lines(canvas, opts)  多序列折线图
   ========================================================= */
window.Chart = (function () {
  var FONT = '10px "Bahnschrift","Microsoft YaHei",sans-serif';
  var FONT_V = '11px "Bahnschrift","Microsoft YaHei",sans-serif';

  function setup(canvas) {
    var w = Math.max(canvas.clientWidth || 0, 20);
    var h = Math.max(canvas.clientHeight || 0, 20);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function ease(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function animate(draw) {
    var t0 = performance.now();
    var D = 640;
    function step(now) {
      var p = Math.min(1, (now - t0) / D);
      draw(ease(p));
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /* ---------------- 柱状图 ---------------- */
  function bars(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var pad = { l: 8, r: 8, t: 20, b: 20 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var vals = o.values || [];
    var max = o.max || Math.max.apply(null, vals.concat([1])) * 1.16;
    var n = vals.length;
    var slot = iw / n;
    var bw = Math.min(o.barWidth || 18, slot * 0.52);
    var from = o.from || "#1a5fb0";
    var to = o.to || "#38e1ff";

    function frame(p) {
      ctx.clearRect(0, 0, w, h);

      /* 网格 */
      ctx.strokeStyle = "rgba(90,150,220,.13)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (var g = 0; g <= 2; g++) {
        var gy = Math.round(pad.t + (ih / 2) * g) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(pad.l + iw, gy);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (var i = 0; i < n; i++) {
        var cx = pad.l + slot * i + slot / 2;
        var bh = (vals[i] / max) * ih * p;
        var x = cx - bw / 2;
        var y = pad.t + ih - bh;

        var grad = ctx.createLinearGradient(0, pad.t + ih, 0, y);
        grad.addColorStop(0, from);
        grad.addColorStop(1, to);
        ctx.fillStyle = grad;
        roundRect(ctx, x, y, bw, Math.max(bh, 1), 3);
        ctx.fill();

        /* 顶部高光 */
        ctx.fillStyle = "rgba(230,248,255,.85)";
        ctx.fillRect(x, y, bw, 1.6);

        /* 数值 */
        if (p > 0.85 && slot > 22) {
          ctx.font = FONT_V;
          ctx.fillStyle = "rgba(224,240,255,.92)";
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(String(vals[i]), cx, y - 4);
        }

        /* X 轴标签 */
        if (o.labels && o.labels[i]) {
          ctx.font = FONT;
          ctx.fillStyle = "rgba(126,164,206,.85)";
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText(o.labels[i], cx, pad.t + ih + 5);
        }
      }
    }

    animate(frame);
  }

  /* ---------------- 折线图 ---------------- */
  function lines(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var series = o.series || [];
    var labels = o.labels || [];
    var pad = { l: 32, r: 22, t: 16, b: 22 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var all = [];
    series.forEach(function (se) {
      all = all.concat(se.data);
    });
    var max = o.yMax || Math.max.apply(null, all.concat([1])) * 1.2;
    var min = o.yMin !== undefined ? o.yMin : 0;
    var n = labels.length || 1;
    var stepX = n > 1 ? iw / (n - 1) : iw;
    var showY = o.showY !== false;

    function px(i) {
      return pad.l + stepX * i;
    }
    function py(v) {
      return pad.t + ih - ((v - min) / (max - min)) * ih;
    }

    function frame(p) {
      ctx.clearRect(0, 0, w, h);

      /* 网格 + Y 轴刻度 */
      ctx.strokeStyle = "rgba(90,150,220,.13)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (var g = 0; g <= 3; g++) {
        var gy = Math.round(pad.t + (ih / 3) * g) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(pad.l + iw, gy);
        ctx.stroke();
        if (showY) {
          ctx.setLineDash([]);
          ctx.font = FONT;
          ctx.fillStyle = "rgba(110,150,194,.8)";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          ctx.fillText(String(Math.round(max - ((max - min) / 3) * g)), pad.l - 6, gy);
          ctx.setLineDash([3, 4]);
        }
      }
      ctx.setLineDash([]);

      /* X 轴标签 */
      ctx.font = FONT;
      ctx.fillStyle = "rgba(126,164,206,.85)";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      var every = o.labelEvery || (n > 8 ? 2 : 1);
      labels.forEach(function (lb, i) {
        if (i % every !== 0 && i !== n - 1) return;
        ctx.fillText(lb, px(i), pad.t + ih + 5);
      });

      /* 序列 */
      series.forEach(function (se) {
        var pts = se.data;
        var clip = Math.max(1, Math.ceil(pts.length * p));

        /* 面积 */
        if (se.area !== false) {
          ctx.beginPath();
          ctx.moveTo(px(0), py(pts[0]));
          for (var i = 1; i < clip; i++) ctx.lineTo(px(i), py(pts[i]));
          ctx.lineTo(px(clip - 1), pad.t + ih);
          ctx.lineTo(px(0), pad.t + ih);
          ctx.closePath();
          var ag = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
          ag.addColorStop(0, hexA(se.color, 0.26));
          ag.addColorStop(1, hexA(se.color, 0));
          ctx.fillStyle = ag;
          ctx.fill();
        }

        /* 折线 */
        ctx.beginPath();
        ctx.moveTo(px(0), py(pts[0]));
        for (var j = 1; j < clip; j++) ctx.lineTo(px(j), py(pts[j]));
        ctx.strokeStyle = se.color;
        ctx.lineWidth = se.width || 1.8;
        ctx.lineJoin = "round";
        ctx.stroke();

        /* 数据点 */
        for (var k = 0; k < clip; k++) {
          ctx.beginPath();
          ctx.arc(px(k), py(pts[k]), 2.4, 0, Math.PI * 2);
          ctx.fillStyle = "#04122e";
          ctx.fill();
          ctx.strokeStyle = se.color;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      });
    }

    animate(frame);
  }

  function hexA(hex, a) {
    var c = hex.replace("#", "");
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    var r = parseInt(c.slice(0, 2), 16),
      g = parseInt(c.slice(2, 4), 16),
      b = parseInt(c.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  /* ---------------- 迷你趋势线（小倍数图） ---------------- */
  function spark(canvas, o) {
    var s = setup(canvas);
    var ctx = s.ctx, w = s.w, h = s.h;
    var pad = { l: 4, r: 9, t: 12, b: 10 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;
    var data = o.data || [];
    var n = data.length;
    var max = o.max !== undefined ? o.max : Math.max.apply(null, data.concat([1])) * 1.1;
    var min = o.min !== undefined ? o.min : 0;
    if (max - min < 1e-6) max = min + 1;
    var stepX = n > 1 ? iw / (n - 1) : iw;

    function px(i) {
      return pad.l + stepX * i;
    }
    function py(v) {
      return pad.t + ih - ((v - min) / (max - min)) * ih;
    }

    animate(function (p) {
      ctx.clearRect(0, 0, w, h);

      /* 上下基线 */
      ctx.strokeStyle = "rgba(90,150,220,.16)";
      ctx.lineWidth = 1;
      [0, 0.5, 1].forEach(function (r) {
        var gy = Math.round(pad.t + ih * r) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(pad.l + iw, gy);
        ctx.stroke();
      });

      /* 阈值线 */
      if (o.threshold !== undefined && o.threshold <= max) {
        var ty = py(o.threshold);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(255,200,69,.6)";
        ctx.beginPath();
        ctx.moveTo(pad.l, ty);
        ctx.lineTo(pad.l + iw, ty);
        ctx.stroke();
        ctx.restore();
      }

      var clip = Math.max(1, Math.ceil(n * p));

      /* 面积 */
      ctx.beginPath();
      ctx.moveTo(px(0), py(data[0]));
      for (var i = 1; i < clip; i++) ctx.lineTo(px(i), py(data[i]));
      ctx.lineTo(px(clip - 1), pad.t + ih);
      ctx.lineTo(px(0), pad.t + ih);
      ctx.closePath();
      var ag = ctx.createLinearGradient(0, pad.t, 0, pad.t + ih);
      ag.addColorStop(0, hexA(o.color, 0.3));
      ag.addColorStop(1, hexA(o.color, 0));
      ctx.fillStyle = ag;
      ctx.fill();

      /* 折线 */
      ctx.beginPath();
      ctx.moveTo(px(0), py(data[0]));
      for (var j = 1; j < clip; j++) ctx.lineTo(px(j), py(data[j]));
      ctx.strokeStyle = o.color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      ctx.stroke();

      /* 末端点 */
      var lx = px(clip - 1), ly = py(data[clip - 1]);
      ctx.beginPath();
      ctx.arc(lx, ly, 3, 0, Math.PI * 2);
      ctx.fillStyle = o.color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(lx, ly, 6, 0, Math.PI * 2);
      ctx.strokeStyle = hexA(o.color, 0.4);
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  return { bars: bars, lines: lines, spark: spark };
})();
