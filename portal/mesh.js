/* Login background: a live mesh network (laptops and phones passing pulses), with power-electronics scenes on top:
   a reversing-rectifier wireframe, SCADA-style screens, current reversal and an earth-fault trip. Illustrative only. */
(function () {
  var cv = document.getElementById("mesh"); if (!cv) return;
  var ctx = cv.getContext("2d"), W = 0, H = 0, DPR = 1, T = 0, last = 0, raf = 0;
  var nodes = [], pulses = [], wide = false, colW = 0;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var MONO = "11px ui-monospace,Menlo,Consolas,monospace";
  var rnd = function (a, b) { return a + Math.random() * (b - a); };
  var ss = function (x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  // polarity: +1 forward, -1 reverse, flips in about 0.4 s every 3.5 s
  function pol(t) { var c = ((t % 8) + 8) % 8; if (c < 3.5) return 1; if (c < 3.9) return 1 - 2 * ss((c - 3.5) / 0.4); if (c < 7.5) return -1; if (c < 7.9) return -1 + 2 * ss((c - 7.5) / 0.4); return 1; }
  // earth fault: imbalance builds from 9 s, trip at 12.2 s, reset at 15 s, every 19 s
  function fault(t) { var u = ((t % 19) + 19) % 19; return { imb: u < 9 ? 0 : u < 12.2 ? ss((u - 9) / 3.2) : 0, tripped: u >= 12.2 && u < 15 }; }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); cv.style.width = W + "px"; cv.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    colW = Math.min(310, (W - 470) / 2 - 16); wide = colW >= 190 && H >= 520;
    var n = Math.round(Math.min(90, Math.max(30, W * H / 15000))); nodes = []; pulses = [];
    for (var i = 0; i < n; i++) nodes.push({ x: rnd(0, W), y: rnd(0, H), vx: rnd(-0.14, 0.14), vy: rnd(-0.14, 0.14), hub: i % 9 === 0, ph: rnd(0, 6.28) });
    if (reduce) frame(0, true);
  }
  function mesh(dt) {
    var L = Math.min(175, Math.max(W / 5, 115)), i, j, a, b, d;
    for (i = 0; i < nodes.length; i++) { a = nodes[i]; a.x += a.vx * dt * 60; a.y += a.vy * dt * 60; if (a.x < -20) a.x = W + 20; if (a.x > W + 20) a.x = -20; if (a.y < -20) a.y = H + 20; if (a.y > H + 20) a.y = -20; }
    ctx.lineWidth = 1;
    var links = [];
    for (i = 0; i < nodes.length; i++) for (j = i + 1; j < nodes.length; j++) {
      a = nodes[i]; b = nodes[j]; d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < L) { links.push([i, j, d]); ctx.strokeStyle = "rgba(255,208,212," + (0.45 * (1 - d / L)).toFixed(3) + ")"; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    if (!reduce && links.length && pulses.length < 26 && Math.random() < dt * 9) { var l = links[(Math.random() * links.length) | 0]; pulses.push({ a: l[0], b: l[1], t: 0, s: rnd(0.5, 1.1), c: Math.random() < 0.7 ? "255,180,84" : "56,212,255" }); }
    for (i = pulses.length - 1; i >= 0; i--) {
      var p = pulses[i]; p.t += p.s * dt; a = nodes[p.a]; b = nodes[p.b];
      if (p.t >= 1 || Math.hypot(a.x - b.x, a.y - b.y) > L * 1.15) { pulses.splice(i, 1); continue; }
      var x = a.x + (b.x - a.x) * p.t, y = a.y + (b.y - a.y) * p.t;
      var g = ctx.createRadialGradient(x, y, 0, x, y, 9); g.addColorStop(0, "rgba(" + p.c + ",.95)"); g.addColorStop(1, "rgba(" + p.c + ",0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9, 0, 6.3); ctx.fill();
    }
    for (i = 0; i < nodes.length; i++) {
      a = nodes[i]; var tw = 0.55 + 0.45 * Math.sin(T * 1.6 + a.ph);
      if (a.hub) { ctx.strokeStyle = "rgba(255,236,238," + (0.5 + 0.3 * tw).toFixed(2) + ")"; ctx.strokeRect(a.x - 4, a.y - 4, 8, 8); ctx.beginPath(); ctx.arc(a.x, a.y, 9 + 2 * tw, 0, 6.3); ctx.strokeStyle = "rgba(255,208,212,.18)"; ctx.stroke(); }
      else { ctx.fillStyle = "rgba(255,236,238," + (0.45 + 0.35 * tw).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(a.x, a.y, 2.2, 0, 6.3); ctx.fill(); }
    }
  }
  function panel(x, y, w, h, title, led) {
    ctx.fillStyle = "rgba(14,2,5,.62)"; ctx.strokeStyle = "rgba(255,208,212,.38)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "rgba(255,208,212,.14)"; ctx.fillRect(x, y, w, 18);
    ctx.font = MONO; ctx.textAlign = "left"; ctx.fillStyle = "#ffe9eb"; ctx.fillText(title, x + 8, y + 13);
    ctx.fillStyle = led; ctx.beginPath(); ctx.arc(x + w - 11, y + 9, 4, 0, 6.3); ctx.fill();
  }
  function trend(x, y, w, h, fn, col, lw) {
    ctx.strokeStyle = col; ctx.lineWidth = lw || 1.6; ctx.beginPath();
    for (var i = 0; i <= w; i += 2) { var v = fn(T - (1 - i / w) * 10); var yy = y + h / 2 - v * (h / 2 - 3); i ? ctx.lineTo(x + i, yy) : ctx.moveTo(x, yy); }
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,208,212,.18)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y + h / 2); ctx.lineTo(x + w, y + h / 2); ctx.stroke();
  }
  function scadaRectifier(x, y, w) {
    var h = 132, s = pol(T); panel(x, y, w, h, "RECTIFIER 8 kA  4Q", s > 0 ? "#4be08a" : "#ffb454");
    ctx.fillStyle = "#fff"; ctx.font = "bold 20px ui-monospace,Menlo,Consolas,monospace"; ctx.fillText((s >= 0 ? "+" : "-") + Math.abs(8 * s).toFixed(2) + " kA", x + 10, y + 44);
    ctx.font = MONO; ctx.fillStyle = "#ffd0d4"; ctx.fillText(Math.abs(s) < 0.9 ? "REVERSING" : s > 0 ? "FORWARD" : "REVERSE", x + w - 82, y + 40);
    trend(x + 8, y + 54, w - 16, 52, function (t) { return pol(t) * 0.85; }, "#ffb454");
    ctx.fillStyle = "#ffd0d4"; ctx.fillText("V  +/-40 V DC", x + 10, y + 123);
    var bw = w * 0.4, bx = x + w - bw - 10; ctx.strokeStyle = "rgba(255,208,212,.4)"; ctx.strokeRect(bx, y + 114, bw, 8);
    ctx.fillStyle = "#38d4ff"; ctx.fillRect(bx + bw / 2, y + 115, (bw / 2) * s, 6);
  }
  function scadaEarth(x, y, w) {
    var h = 132, f = fault(T); panel(x, y, w, h, "EARTH-FAULT MONITOR", f.tripped ? (Math.floor(T * 4) % 2 ? "#ff3b3b" : "#7a1a1a") : f.imb > 0.2 ? "#ffb454" : "#4be08a");
    trend(x + 8, y + 24, w - 16, 54, function (t) { var ff = fault(t); var k = ff.tripped ? 0 : 1; return pol(t) * 0.8 * k; }, "#ffb454");
    trend(x + 8, y + 24, w - 16, 54, function (t) { var ff = fault(t); var k = ff.tripped ? 0 : 1; return (pol(t) * 0.8 - 0.06 - ff.imb * 0.3 * Math.sign(pol(t) || 1)) * k; }, "#38d4ff", 1.4);
    ctx.font = MONO; ctx.fillStyle = "#ffd0d4"; ctx.fillText("GO (amber)  RETURN (cyan)", x + 10, y + 92);
    ctx.fillStyle = f.tripped ? "#ff9aa2" : "#ffe9eb"; ctx.fillText(f.tripped ? "TRIPPED: EARTH FAULT" : f.imb > 0.05 ? "IMBALANCE RISING" : "BALANCED", x + 10, y + 108);
    ctx.strokeStyle = "rgba(255,208,212,.4)"; ctx.strokeRect(x + 10, y + 114, w - 20, 8); ctx.fillStyle = f.tripped ? "#ff3b3b" : "#ffb454"; ctx.fillRect(x + 11, y + 115, (w - 22) * (f.tripped ? 1 : f.imb), 6);
  }
  function scadaMesh(x, y, w) {
    var h = 118; panel(x, y, w, h, "MESHNET STATUS", "#4be08a"); ctx.font = MONO;
    for (var i = 0; i < 4; i++) {
      var yy = y + 34 + i * 20, on = Math.sin(T * 1.3 + i * 2.1 + 3) > -0.8;
      ctx.fillStyle = on ? "#4be08a" : "#ff9aa2"; ctx.beginPath(); ctx.arc(x + 14, yy - 4, 4, 0, 6.3); ctx.fill();
      ctx.fillStyle = "#ffe9eb"; ctx.fillText("NODE-0" + (i + 1), x + 26, yy);
      var bw = (w - 110) * (0.4 + 0.5 * Math.abs(Math.sin(T * 0.7 + i * 1.7))); ctx.fillStyle = "rgba(56,212,255,.7)"; ctx.fillRect(x + 90, yy - 9, bw, 8);
    }
  }
  var P = function (x, y, z, ay) { // tiny 3D: rotate about Y, tilt, perspective
    var c = Math.cos(ay), s = Math.sin(ay), X = x * c + z * s, Z = -x * s + z * c, ty = 0.32, Y = y * Math.cos(ty) - Z * Math.sin(ty); Z = y * Math.sin(ty) + Z * Math.cos(ty);
    var k = 10 / (10 + Z); return [X * k, Y * k];
  };
  function box(cx, cy, sc, ay, w, h, d, ox, oy, oz, col, lw) {
    var v = [], i, a = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
    for (i = 0; i < 8; i++) { var q = P(ox + a[i][0] * w / 2, oy + a[i][1] * h / 2, oz + a[i][2] * d / 2, ay); v.push([cx + q[0] * sc, cy - q[1] * sc]); }
    var e = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    ctx.strokeStyle = col; ctx.lineWidth = lw || 1; ctx.beginPath(); e.forEach(function (k) { ctx.moveTo(v[k[0]][0], v[k[0]][1]); ctx.lineTo(v[k[1]][0], v[k[1]][1]); }); ctx.stroke(); return v;
  }
  function wireRectifier(cx, cy, sc) {
    var ay = T * 0.35, s = pol(T);
    box(cx, cy, sc, ay, 2.0, 2.1, 1.4, 0, 0, 0, "rgba(255,236,238,.55)", 1.2);
    box(cx, cy, sc, ay, 1.5, 0.7, 1.0, 0, 0.5, 0, "rgba(75,224,138," + (0.2 + 0.7 * (1 + s) / 2).toFixed(2) + ")", 1.6);
    box(cx, cy, sc, ay, 1.5, 0.7, 1.0, 0, -0.5, 0, "rgba(255,180,84," + (0.2 + 0.7 * (1 - s) / 2).toFixed(2) + ")", 1.6);
    var a = P(-1.4, 0, 0, ay), b = P(-2.4, 0, 0, ay); ctx.strokeStyle = "rgba(255,236,238,.5)"; ctx.beginPath(); ctx.moveTo(cx + a[0] * sc, cy - a[1] * sc); ctx.lineTo(cx + b[0] * sc, cy - b[1] * sc); ctx.stroke();
    var c = P(1.0, 0, 0, ay), dd = P(2.4, 0, 0, ay); ctx.beginPath(); ctx.moveTo(cx + c[0] * sc, cy - c[1] * sc); ctx.lineTo(cx + dd[0] * sc, cy - dd[1] * sc); ctx.stroke();
    for (var i = 0; i < 6; i++) { var u = ((T * 0.8 + i / 6) % 1), x = 1.0 + 1.4 * (s >= 0 ? u : 1 - u), q = P(x, 0, 0, ay); ctx.fillStyle = "rgba(255,180,84,.95)"; ctx.beginPath(); ctx.arc(cx + q[0] * sc, cy - q[1] * sc, 3, 0, 6.3); ctx.fill(); }
    ctx.font = MONO; ctx.fillStyle = "#ffd0d4"; ctx.textAlign = "center"; ctx.fillText("4Q REVERSING PANEL  2.0 x 1.4 x 2.1 m", cx, cy + sc * 2.3); ctx.textAlign = "left";
  }
  function wireTransformer(cx, cy, sc) {
    var ay = -T * 0.3; box(cx, cy, sc, ay, 2.2, 1.8, 1.2, 0, 0, 0, "rgba(255,236,238,.5)", 1.2);
    for (var k = -1; k <= 1; k++) { ctx.strokeStyle = "rgba(255,180,84,.55)"; ctx.beginPath(); for (var i = 0; i <= 24; i++) { var th = i / 24 * 6.2832, q = P(k * 0.62 + 0.28 * Math.cos(th), -0.7 + 1.4 * (i / 24), 0.28 * Math.sin(th), ay); i ? ctx.lineTo(cx + q[0] * sc, cy - q[1] * sc) : ctx.moveTo(cx + q[0] * sc, cy - q[1] * sc); } ctx.stroke(); }
    ctx.font = MONO; ctx.fillStyle = "#ffd0d4"; ctx.textAlign = "center"; ctx.fillText("TRANSFORMER", cx, cy + sc * 1.9); ctx.textAlign = "left";
  }
  function strip() {
    var h = 46, y = H - h - 10, x = 12, w = W - 24; ctx.fillStyle = "rgba(14,2,5,.45)"; ctx.fillRect(x, y, w, h);
    trend(x, y, w, h, function (t) { return pol(t) * 0.8; }, "rgba(255,180,84,.85)", 1.8);
    ctx.font = MONO; ctx.fillStyle = "rgba(255,208,212,.8)"; ctx.fillText("CURRENT REVERSAL (illustrative)", x + 8, y + 12);
  }
  function frame(now, once) {
    var dt = once ? 0.016 : Math.min(0.05, (now - last) / 1000 || 0.016); last = now; if (!once) T += dt; else T = 2;
    ctx.clearRect(0, 0, W, H);
    mesh(dt);
    if (wide) {
      var lx = 14, rx = W - colW - 14;
      scadaRectifier(lx, H * 0.07, colW); wireRectifier(lx + colW / 2, H * 0.55, Math.min(colW / 5.2, H / 9));
      scadaEarth(rx, H * 0.07, colW); scadaMesh(rx, H * 0.07 + 142, colW); wireTransformer(rx + colW / 2, H * 0.74, Math.min(colW / 5.6, H / 11));
    }
    strip();
    if (!once && !reduce && !document.hidden) raf = requestAnimationFrame(frame);
  }
  window.addEventListener("resize", function () { resize(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && !reduce) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); } });
  resize(); if (!reduce) raf = requestAnimationFrame(frame);
})();
