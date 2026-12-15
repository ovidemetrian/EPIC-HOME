// Shared with Make It Wave (ovidemetrian/MAKE---IT---WAVE): the same picture, used by EPIC HOME's ON MY PHONE player.
// Make It Wave — the picture. One drawing for the live preview and for the video, so what you see is what you get.
// No words on screen: a warm-to-cool lava-lamp field, slow rays, twinkling sparks, and dancing waves in red, yellow and blue.
(function (root) {
  const TAU = Math.PI * 2;
  // palette: amber glow on the left, navy going to almost-black on the right (Ovi's "two hands meeting at a spark")
  const WAVES = [[255, 45, 61], [255, 210, 63], [58, 123, 255]];
  const rnd = s => { const x = Math.sin(s * 127.1) * 43758.5453; return x - Math.floor(x); };
  const SPARKS = Array.from({ length: 70 }, (_, i) => ({ x: rnd(i + 1), y: rnd(i + 99), p: rnd(i + 7) * TAU, s: .6 + rnd(i + 3) * 1.6, v: .3 + rnd(i + 11) * 1.4 }));

  // smoothed audio state lives here so preview and render move the same way
  function makeState() { return { host: .5, hv: .5, lo: 125, hi: 205, hostsOn: true, bass: 0, mid: 0, high: 0, level: 0, kick: 0, wave: new Float32Array(160), bands: new Float32Array(40), peaks: new Float32Array(40), pv: new Float32Array(40) }; }

  // feed one frame of audio: mono samples (any length ≥ 512) and a magnitude spectrum (bins 0..n)
  function feed(st, samples, spec, rate) {
    let b = 0, m = 0, h = 0; const n = spec.length;
    const e1 = Math.max(2, n * .02 | 0), e2 = Math.max(e1 + 1, n * .18 | 0);
    for (let i = 1; i < n; i++) { const v = spec[i]; if (i < e1) b += v; else if (i < e2) m += v; else h += v; }
    b /= e1; m /= (e2 - e1); h /= (n - e2);
    let rms = 0; for (let i = 0; i < samples.length; i++) rms += samples[i] * samples[i]; rms = Math.sqrt(rms / samples.length);
    const ease = (a, v, up, dn) => a + (v - a) * (v > a ? up : dn);
    const nb = Math.min(1, b * 6), nm = Math.min(1, m * 14), nh = Math.min(1, h * 40), nl = Math.min(1, rms * 4.5);
    st.kick = Math.max(st.kick * .86, nb - st.bass > .08 ? 1 : 0);
    st.bass = ease(st.bass, nb, .5, .08); st.mid = ease(st.mid, nm, .45, .1); st.high = ease(st.high, nh, .5, .12); st.level = ease(st.level, nl, .5, .08);
    // 40 log-spaced bands for the bars and the ring; peaks rise instantly and fall with gravity (the bounce)
    const B = st.bands, NB = B.length, lo = 2, hi = Math.min(n - 1, n * .7 | 0);
    for (let k = 0; k < NB; k++) {
      const a = Math.floor(lo * Math.pow(hi / lo, k / NB)), z = Math.max(a + 1, Math.floor(lo * Math.pow(hi / lo, (k + 1) / NB)));
      let v = 0; for (let i = a; i < z; i++) v = Math.max(v, spec[i]);
      v = Math.min(1, Math.pow(v * (1.1 + k * .22), .6) * .9);
      B[k] = v > B[k] ? B[k] + (v - B[k]) * .6 : B[k] * .86;
      if (B[k] >= st.peaks[k]) { st.peaks[k] = B[k]; st.pv[k] = 0; } else { st.pv[k] += .0022; st.peaks[k] = Math.max(0, st.peaks[k] - st.pv[k]); }
    }
    if (st.hostsOn && rate) hosts(st, samples, rate, rms);
    // waveform: 160 points across, smoothed so the line dances instead of buzzing
    const W = st.wave, step = samples.length / W.length;
    const raw = st.raw || (st.raw = new Float32Array(W.length));
    for (let i = 0; i < W.length; i++) { let a = 0; const s0 = i * step | 0; for (let k = 0; k < step; k++) a += samples[s0 + k] || 0; raw[i] = a / step; }
    for (let i = 0; i < W.length; i++) { const v = (raw[Math.max(0, i - 2)] + 2 * raw[Math.max(0, i - 1)] + 3 * raw[i] + 2 * raw[Math.min(W.length - 1, i + 1)] + raw[Math.min(W.length - 1, i + 2)]) / 9; W[i] = W[i] * .5 + v * 1.4 * .5; }
    // auto-gain for the simple waves: quiet passages are lifted so the ribbons keep dancing, loud ones are held back
    // so they never slam into the top and bottom. Drops at once on a loud hit, climbs back over about a second.
    let pk = 0; for (let i = 0; i < W.length; i++) pk = Math.max(pk, Math.abs(W[i]));
    const want = rms < .004 ? 1 : Math.min(7, .85 / Math.max(.02, pk));
    st.wg = st.wg == null ? want : want < st.wg ? st.wg + (want - st.wg) * .5 : st.wg + (want - st.wg) * .035;
  }

  // TWO HOSTS: a NotebookLM podcast has two voices, usually one lower and one higher. Track the voice pitch,
  // learn the two voices as it goes, and lean the picture amber for one and blue for the other.
  // It works from pitch only, so it's approximate: close voices, music or overlap just make it drift gently.
  const dec = new Float32Array(256);
  function hosts(st, x, rate, rms) {
    if (rms < .012) return;                                   // silence: hold the last colour
    const D = 4, n = Math.min(dec.length, x.length / D | 0), r = rate / D;
    for (let i = 0; i < n; i++) dec[i] = (x[i * D] + x[i * D + 1] + x[i * D + 2] + x[i * D + 3]) * .25;
    const lmin = Math.max(2, r / 330 | 0), lmax = Math.min(n - 40, r / 70 | 0);
    let best = 0, bl = 0, e0 = 0;
    for (let i = 0; i < n; i++) e0 += dec[i] * dec[i];
    for (let l = lmin; l <= lmax; l++) {
      let c = 0, e1 = 0; for (let i = 0; i + l < n; i++) { c += dec[i] * dec[i + l]; e1 += dec[i + l] * dec[i + l]; }
      c /= Math.sqrt(e0 * e1) + 1e-9; if (c > best) { best = c; bl = l; }
    }
    if (best < .55 || !bl) return;                            // not a clear voice
    const f = r / bl, nearLo = Math.abs(f - st.lo) < Math.abs(f - st.hi);
    if (nearLo) st.lo += (f - st.lo) * .02; else st.hi += (f - st.hi) * .02;
    if (st.hi - st.lo < 35) { const m = (st.hi + st.lo) / 2; st.lo = m - 17.5; st.hi = m + 17.5; }
    st.hv += ((nearLo ? 0 : 1) - st.hv) * .12;              // vote, then glide
  }
  const AMBER = [255, 150, 30], BLUE = [70, 130, 255];
  function tint(c, h, k) {                                    // lean a colour toward the speaking host
    const tgt = h < .5 ? AMBER : BLUE, a = Math.abs(h - .5) * 2 * k;
    return [c[0] + (tgt[0] - c[0]) * a | 0, c[1] + (tgt[1] - c[1]) * a | 0, c[2] + (tgt[2] - c[2]) * a | 0];
  }

  // MADE BY OVI, small, in a corner of the video (optional)
  function mark(cx, w, h, solid) {
    const u = Math.min(w, h), fs = Math.max(10, u * .019);
    cx.save(); cx.font = "800 " + fs + "px Montserrat, 'Helvetica Neue', Arial, sans-serif"; cx.textAlign = "right"; cx.textBaseline = "alphabetic";
    if ("letterSpacing" in cx) cx.letterSpacing = (fs * .28) + "px";
    if (!solid) { cx.fillStyle = "rgba(0,0,0,.35)"; cx.fillText("MADE BY OVI", w - u * .035 + 1, h - u * .035 + 1); }
    cx.fillStyle = solid ? "#fff" : "rgba(255,255,255,.62)"; cx.fillText("MADE BY OVI", w - u * .035, h - u * .035);
    cx.restore();
  }

  function draw(cx, w, h, t, st, style) {
    st.host += (st.hv - st.host) * .05;                        // the colour change takes about a second
    const H = st.hostsOn ? st.host : .5;
    const u = Math.min(w, h), drift = t * .05;
    const bg = st.bg || "field", ox = w / 2, oy = h / 2;
    if (bg === "green") {
      // GREEN SCREEN: flat broadcast chroma green, nothing else behind the dancers, so it keys out cleanly
      cx.globalCompositeOperation = "source-over"; cx.fillStyle = "#00b140"; cx.fillRect(0, 0, w, h);
    } else if (bg === "picture" && st.pic) {
      // PICTURE: the person's own photo, filling the frame (cropped to fit, never stretched), dimmed a little so the waves stand out
      const p = st.pic, f = Math.max(w / p.width, h / p.height), dw = p.width * f, dh = p.height * f;
      cx.globalCompositeOperation = "source-over"; cx.drawImage(p, (w - dw) / 2, (h - dh) / 2, dw, dh);
      cx.fillStyle = `rgba(0,0,0,${.28 - st.bass * .08})`; cx.fillRect(0, 0, w, h);
    } else if (bg === "tricolor") {
      // TRICOLOR: Romania's red, yellow and blue as a lava lamp, melting into each other at random
      lava(cx, w, h, t, st);
      cx.globalCompositeOperation = "lighter";
      // 4. twinkling sparks
      for (const s of SPARKS) {
        const tw = .5 + .5 * Math.sin(t * s.v * 2 + s.p);
        const al = tw * tw * (.35 + st.high * .6);
        if (al < .03) continue;
        const x = ((s.x + t * .004 * s.v) % 1) * w, y = s.y * h, r = s.s * u / 540 * (1 + st.kick * .8);
        cx.fillStyle = `rgba(255,255,240,${al})`; cx.beginPath(); cx.arc(x, y, r, 0, TAU); cx.fill();
      }
      cx.globalCompositeOperation = "source-over";
    } else {
      // 1. the field: amber left → navy right, breathing with the bass
      const g = cx.createLinearGradient(0, 0, w, h * .3);
      const warm = 1 + st.bass * .25;
      g.addColorStop(0, `rgb(${Math.min(255, 235 * warm) | 0},${(120 + 30 * Math.sin(drift)) * warm | 0},${30 * warm | 0})`);
      g.addColorStop(.42, `rgb(${120 + 40 * Math.sin(drift * 1.3) | 0},${60 + 20 * st.mid | 0},${90 + 40 * Math.cos(drift) | 0})`);
      g.addColorStop(.72, "rgb(18,40,120)"); g.addColorStop(1, "rgb(3,7,22)");
      cx.globalCompositeOperation = "source-over"; cx.fillStyle = g; cx.fillRect(0, 0, w, h);
      // 2. lava-lamp blobs drifting slowly, colours ever-changing
      cx.globalCompositeOperation = "lighter";
      const blobs = [[255, 120, 20], [230, 40, 60], [40, 90, 255], [255, 200, 60]];
      for (let i = 0; i < 4; i++) {
        const a = drift * (.7 + i * .23) + i * 1.7;
        const x = w * (.5 + .38 * Math.sin(a) * (i % 2 ? 1 : -1)), y = h * (.5 + .32 * Math.cos(a * 1.31 + i));
        const r = u * (.38 + .1 * Math.sin(a * 2.1) + st.bass * .14);
        const c = blobs[((i + Math.floor(t / 47)) % 4 + 4) % 4], al = .16 + st.level * .14;
        const rg = cx.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${al})`); rg.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
        cx.fillStyle = rg; cx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // the speaking host lights their side: amber from the left, blue from the right
      if (st.hostsOn) {
        const L = Math.max(0, 1 - H * 2) * (.5 + st.level), R = Math.max(0, H * 2 - 1) * (.5 + st.level);
        for (const [gx, c, a] of [[w * .12, AMBER, L], [w * .88, BLUE, R]]) {
          if (a < .02) continue; const rr = Math.max(w, h) * .62, rg = cx.createRadialGradient(gx, h / 2, 0, gx, h / 2, rr);
          rg.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${.45 * a})`); rg.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
          cx.fillStyle = rg; cx.fillRect(0, 0, w, h);
        }
      }
      // 3. slow rotating rays from the centre
      const R = Math.hypot(w, h) * .6, rot = t * .04;
      cx.fillStyle = `rgba(255,236,200,${.035 + st.high * .05})`;
      for (let i = 0; i < 14; i++) {
        const a = rot + i * TAU / 14, sp = .045;
        cx.beginPath(); cx.moveTo(ox, oy); cx.lineTo(ox + Math.cos(a - sp) * R, oy + Math.sin(a - sp) * R); cx.lineTo(ox + Math.cos(a + sp) * R, oy + Math.sin(a + sp) * R); cx.closePath(); cx.fill();
      }
      // 4. twinkling sparks
      for (const s of SPARKS) {
        const tw = .5 + .5 * Math.sin(t * s.v * 2 + s.p);
        const al = tw * tw * (.35 + st.high * .6);
        if (al < .03) continue;
        const x = ((s.x + t * .004 * s.v) % 1) * w, y = s.y * h, r = s.s * u / 540 * (1 + st.kick * .8);
        cx.fillStyle = `rgba(255,255,240,${al})`; cx.beginPath(); cx.arc(x, y, r, 0, TAU); cx.fill();
      }
    }
    st.tintH = bg === "green" ? .5 : H;      // green screen keeps the pure red, yellow and blue
    if (st.rip && bg !== "green") ripples(cx, w, h, t, st, u);
    // WAVE PLACE: the line the waves dance on: the middle, or the top or bottom third, so a picture behind stays visible
    // (a number is a spot dragged by hand: a share of the height, kept between 20% and 80%)
    const pf = typeof st.place === "number" ? Math.min(.8, Math.max(.2, st.place)) : st.place === "top" ? 1 / 3 : st.place === "low" ? 2 / 3 : .5;
    const wy = h * pf;
    if (style === "bars") bars(cx, w, h, t, st, u, wy);
    else if (style === "ring") ring(cx, w, h, t, st, u, ox, oy);
    else if (style === "rainbow") rainbowWaves(cx, w, h, t, st, u, wy);
    else waves(cx, w, h, t, st, u, wy);
    cx.globalCompositeOperation = "source-over";
    if (bg === "green") return;
    // soft vignette so the edges sit back
    const vg = cx.createRadialGradient(ox, oy, u * .35, ox, oy, Math.hypot(w, h) * .62);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.45)");
    cx.fillStyle = vg; cx.fillRect(0, 0, w, h);
  }

  // The Romanian lava lamp: nine soft blobs (three red, three yellow, three blue) drifting on their own slow paths.
  // Where one colour's blobs crowd together it glows full; at the edges it sinks to dark, so red runs from deep
  // wine to bright flag red. Worked out on a small grid, then smoothed up to full size: soft, melting edges.
  const TRI = [[206, 17, 38], [252, 209, 22], [18, 64, 190]], DEEP = [[60, 0, 12], [90, 60, 0], [0, 12, 60]];
  const LB = Array.from({ length: 9 }, (_, i) => ({ c: i % 3, a: .07 + rnd(i + 31) * .09, b: .06 + rnd(i + 57) * .1, p: rnd(i + 5) * TAU, q: rnd(i + 77) * TAU, r: .2 + rnd(i + 13) * .12 }));
  function lava(cx, w, h, t, st) {
    const lw = Math.round(w >= h ? 192 : 192 * w / h), lh = Math.round(w >= h ? 192 * h / w : 192);
    let L = st.lava; if (!L || L.w !== lw || L.h !== lh) {
      const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(lw, lh) : Object.assign(document.createElement("canvas"), { width: lw, height: lh });
      L = st.lava = { w: lw, h: lh, c, x: c.getContext("2d"), img: null }; L.img = L.x.createImageData(lw, lh);
    }
    const d = L.img.data, asp = lw / lh, pulse = 1 + st.bass * .25, B = LB.map(o => ({ c: o.c,
      x: (.5 + .45 * Math.sin(t * o.a + o.p) * Math.cos(t * o.a * .37 + o.q)) * asp, y: .5 + .45 * Math.sin(t * o.b + o.q), rr: (o.r * pulse) ** 2 }));
    const F = [0, 0, 0];
    for (let y = 0, k = 0; y < lh; y++) for (let x = 0; x < lw; x++, k += 4) {
      const px = x / lh, py = y / lh; F[0] = F[1] = F[2] = 0;
      for (const o of B) { const dx = px - o.x, dy = py - o.y; F[o.c] += o.rr / (dx * dx + dy * dy + .002); }
      const p0 = F[0] ** 4, p1 = F[1] ** 4, p2 = F[2] ** 4, ps = p0 + p1 + p2 + 1e-9, m = Math.max(F[0], F[1], F[2]);
      const I = Math.min(1, Math.max(0, (m - .5) / 1.6)), e = I * I * (3 - 2 * I);
      let r = 0, g = 0, b = 0;
      for (let c = 0; c < 3; c++) { const wgt = (c === 0 ? p0 : c === 1 ? p1 : p2) / ps, T = TRI[c], D = DEEP[c];
        r += wgt * (D[0] + (T[0] - D[0]) * e); g += wgt * (D[1] + (T[1] - D[1]) * e); b += wgt * (D[2] + (T[2] - D[2]) * e); }
      const dark = .15 + .85 * Math.min(1, m / .9);
      d[k] = r * dark; d[k + 1] = g * dark; d[k + 2] = b * dark; d[k + 3] = 255;
    }
    L.x.putImageData(L.img, 0, 0);
    cx.globalCompositeOperation = "source-over"; cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high";
    cx.drawImage(L.c, 0, 0, w, h);
  }

  // colour along red → yellow → blue, t in 0..1
  function tri(t) { const A = WAVES; t = Math.max(0, Math.min(1, t)) * 2; const i = Math.min(1, t | 0), f = t - i, a = A[i], b = A[i + 1]; return [a[0] + (b[0] - a[0]) * f | 0, a[1] + (b[1] - a[1]) * f | 0, a[2] + (b[2] - a[2]) * f | 0]; }

  // COMPLEX WAVES: six ribbons edge to edge through the middle, a full rainbow led by red · yellow · blue;
  // each ribbon's colour flows into its neighbour's along its length, and the flow drifts with time
  const RAINBOW = [[255, 45, 61], [255, 130, 30], [255, 210, 63], [60, 220, 120], [58, 123, 255], [170, 80, 255]];
  // RIPPLES: thin rings spreading from the dead centre, like a drop in still water. Each kick drops one;
  // in a quiet stretch a slow sonar ping keeps it breathing. White, with a faint red, yellow or blue echo ring behind.
  function ripples(cx, w, h, t, st, u) {
    const R = st.rips || (st.rips = []), DUR = 2.6, cxp = w / 2, cyp = h / 2, max = Math.hypot(w, h) * .55;
    const last = R.length ? R[R.length - 1].t0 : -9;
    if (t < last) R.length = 0;                                     // time jumped back (a new song): start clean
    if ((st.kick > .99 && t - last > .3) || t - last > 2.4) R.push({ t0: t, k: (st.rc = ((st.rc || 0) + 1) % 3), s: .6 + Math.min(1, st.level * 2) * .4 });
    while (R.length && t - R[0].t0 > DUR) R.shift();
    if (R.length > 12) R.splice(0, R.length - 12);
    const lw = Math.max(1.5, u / 600), op = cx.globalCompositeOperation;
    cx.globalCompositeOperation = "source-over";
    for (const p of R) {
      const a = (t - p.t0) / DUR, e = 1 - (1 - a) * (1 - a), fade = Math.pow(1 - a, 1.4) * p.s;   // fast out, slowing down, fading, like water
      const r = max * e, c = WAVES[p.k];
      const ring = (rr, col, al) => { cx.strokeStyle = `rgba(${col},${al * .25})`; cx.lineWidth = lw * 4; cx.beginPath(); cx.arc(cxp, cyp, rr, 0, TAU); cx.stroke();   // soft halo
        cx.strokeStyle = `rgba(${col},${al})`; cx.lineWidth = lw; cx.stroke(); };                                                                          // the thin line
      if (r > u * .03) ring(r * .88, `${c[0]},${c[1]},${c[2]}`, fade * .9);
      ring(r, "255,255,255", Math.min(1, fade * 1.1));
      if (a < .12) { cx.fillStyle = `rgba(255,255,255,${(1 - a / .12) * .7 * p.s})`; cx.beginPath(); cx.arc(cxp, cyp, u * .006, 0, TAU); cx.fill(); }   // the drop itself
    }
    cx.globalCompositeOperation = op;
  }
  function rainbowWaves(cx, w, h, t, st, u, oy) {
    const ps = Math.min(oy, h - oy) / (h / 2), L = h * .42 * ps, soft = ps < 1 ? v => L * Math.tanh(v / L) : v => v;   // on a third: a soft limit keeps it on screen
    const W = st.wave, n = W.length, amp = h * (.24 + st.level * .5) * (.5 + .5 * ps), green = st.bg === "green";
    const set = green ? [0, 2, 4] : [0, 1, 2, 3, 4, 5];   // green screen: no green ribbon, or the key would cut it out
    const m = set.length, rib = [];
    for (let r = 0; r < m; r++) {
      const k = set[r], c = tint(RAINBOW[k], st.tintH, .35), c2 = tint(RAINBOW[(k + 1) % 6], st.tintH, .35);
      const ph = t * (1.2 + r * .35) + r * 1.4, sh = (r - (m - 1) / 2) * u * .014, path = new Path2D();
      for (let i = 0; i <= n; i++) {
        const x = i / n * w, j = Math.min(n - 1, i);
        const env = Math.pow(Math.sin(Math.PI * i / n), .35);       // alive almost to the edges, resting on the line only at the very ends
        const y = oy + sh + soft((W[(j + r * 7) % n] * (1.6 - r * .18) * amp + Math.sin(i * .09 + ph) * u * .02 * (1 + st.mid * 2)) * env);
        i ? path.lineTo(x, y) : path.moveTo(x, y);
      }
      rib.push({ path, c, c2, r });
    }
    cx.lineJoin = "round"; cx.lineCap = "round";
    if (green) {   // green screen: solid colour only, no see-through glow, so the key stays clean
      for (const q of rib) { cx.strokeStyle = `rgb(${q.c[0]},${q.c[1]},${q.c[2]})`; cx.lineWidth = u * (.016 + st.bass * .01); cx.stroke(q.path); }
      return;
    }
    const g = (q, a, lift) => { const gr = cx.createLinearGradient(0, 0, w, 0), d = (t * .07 + q.r * .17) % 1, c = q.c, c2 = q.c2;
      for (let s = 0; s <= 4; s++) { const f = (s / 4 + d) % 1, b = f < .5 ? f * 2 : 2 - f * 2,
        col = [c[0] + (c2[0] - c[0]) * b, c[1] + (c2[1] - c[1]) * b, c[2] + (c2[2] - c[2]) * b].map(v => Math.min(255, v + lift) | 0);
        gr.addColorStop(s / 4, `rgba(${col[0]},${col[1]},${col[2]},${a})`); }
      return gr; };
    const mode = cx.globalCompositeOperation, edge = st.bg === "tricolor" || st.bg === "picture", white = edge && st.accent === "white";
    // 0. CLASSIC: on the tricolour or a picture, a soft dark shadow under every ribbon keeps it readable
    if (edge && !white) { cx.globalCompositeOperation = "source-over"; cx.strokeStyle = "rgba(10,0,20,.38)"; for (const q of rib) { cx.lineWidth = u * (.045 + st.bass * .03); cx.stroke(q.path); } }
    // 1. the wide soft glow of every ribbon (added light)
    cx.globalCompositeOperation = "lighter";
    for (const q of rib) { cx.strokeStyle = g(q, (.3 + st.level * .2) * (white ? .6 : 1), 0); cx.lineWidth = u * (.036 + st.bass * .03); cx.stroke(q.path); }
    // 2. WHITE ACCENT: a thin bright white edge; 3. the core, painted so its colour stays true
    cx.globalCompositeOperation = "source-over";
    for (const q of rib) {
      if (white) { cx.strokeStyle = "rgba(255,255,250,.8)"; cx.lineWidth = u * (.013 + st.bass * .005); cx.stroke(q.path); }
      cx.strokeStyle = g(q, 1, 12); cx.lineWidth = u * (.008 + st.bass * .004); cx.stroke(q.path);
    }
    cx.globalCompositeOperation = mode;
  }

  // SIMPLE WAVES (the first one): three ribbons edge to edge through the middle, red · yellow · blue
  function waves(cx, w, h, t, st, u, oy) {
    const ps = Math.min(oy, h - oy) / (h / 2);                     // 1 in the middle, 2/3 on a third: less room to the edge
    const W = st.wave, n = W.length, g = st.wg || 1, L = h * .4 * ps;   // L: the ribbons never pass 40% of the room to the edge
    const amp = h * (.2 + st.level * .06) * (1 + st.kick * .35 + st.bass * .2) * (.5 + .5 * ps);
    const soft = v => L * Math.tanh(v / L), rib = [], edge = st.bg === "tricolor" || st.bg === "picture", white = edge && st.accent === "white";
    for (let k = 0; k < 3; k++) {
      const c = white || st.bg === "picture" ? WAVES[k] : tint(WAVES[k], st.tintH, .7), ph = t * (1.2 + k * .5) + k * 2.1, sh = (k - 1) * u * .018, path = new Path2D();
      for (let i = 0; i <= n; i++) {
        const x = i / n * w, j = Math.min(n - 1, i);
        const env = Math.pow(Math.sin(Math.PI * i / n), .35);       // alive almost to the edges, resting on the line only at the very ends
        const y = oy + sh + soft((W[(j + k * 9) % n] * g * (1.6 - k * .35) * amp + Math.sin(i * .09 + ph) * u * .014 * (1 + st.mid * 2)) * env);
        i ? path.lineTo(x, y) : path.moveTo(x, y);
      }
      rib.push([path, c]);
    }
    cx.lineJoin = "round"; cx.lineCap = "round";
    if (st.bg === "green") {   // green screen: solid colour only, no see-through glow, so the key stays clean
      for (const [p, c] of rib) { cx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; cx.lineWidth = u * (.009 + st.bass * .006); cx.stroke(p); }
      return;
    }
    // 0. CLASSIC: on the tricolour or a picture, a soft dark shadow under each ribbon
    if (edge && !white) { cx.strokeStyle = "rgba(10,0,20,.38)"; cx.lineWidth = u * (.03 + st.bass * .02); for (const [p] of rib) cx.stroke(p); }
    // 1. the soft coloured glow of all three
    for (const [p, c] of rib) { cx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${.18 + st.level * .15})`; cx.lineWidth = u * (.022 + st.bass * .02); cx.stroke(p); }
    if (!white && st.bg === "picture") {   // CLASSIC over a photo: the true red, yellow and blue painted on (added light would turn them white)
      const op = cx.globalCompositeOperation; cx.globalCompositeOperation = "source-over";
      for (const [p, c] of rib) { cx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; cx.lineWidth = u * .007; cx.stroke(p); }
      cx.globalCompositeOperation = op; return;
    }
    if (!white) {   // 2. bright cores added as light, as always
      for (const [p, c] of rib) { cx.strokeStyle = `rgba(${Math.min(255, c[0] + 60)},${Math.min(255, c[1] + 60)},${Math.min(255, c[2] + 60)},.95)`; cx.lineWidth = u * .0045; cx.stroke(p); }
      return;
    }
    // 2. WHITE ACCENT: a bright white edge, then the true red, yellow and blue painted on it
    const op = cx.globalCompositeOperation; cx.globalCompositeOperation = "source-over";
    for (const [p, c] of rib) {
      cx.strokeStyle = "rgba(255,255,250,.85)"; cx.lineWidth = u * (.011 + st.bass * .004); cx.stroke(p);
      cx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; cx.lineWidth = u * (.0055 + st.bass * .002); cx.stroke(p);
    }
    cx.globalCompositeOperation = op;
  }

  // BARS: a bouncing equalizer, mirrored up and down from the centre line, with falling peak caps
  function bars(cx, w, h, t, st, u, oy) {
    const B = st.bands, P = st.peaks, n = B.length * 2, gap = w / n, bw = gap * .62, x0 = 0, H = Math.min(h * .36, u * .42) * Math.min(oy, h - oy) / (h / 2);
    for (let i = 0; i < n; i++) {
      const k = i < n / 2 ? n / 2 - 1 - i : i - n / 2;          // bass in the middle, highs to the edges
      const v = B[k], c = tint(tri(i / (n - 1)), st.tintH, .5), x = x0 + i * gap + (gap - bw) / 2, bh = Math.max(u * .006, v * H);
      if (st.bg === "tricolor" || st.bg === "picture") { if (st.accent === "white") { cx.fillStyle = "rgba(255,255,250,.5)"; cx.fillRect(x - bw * .15, oy - bh - u * .005, bw * 1.3, bh * 2 + u * .01); }
        else { cx.fillStyle = "rgba(10,0,20,.4)"; cx.fillRect(x - bw * .3, oy - bh - u * .008, bw * 1.6, bh * 2 + u * .016); } }
      const gs = st.bg === "green";
      if (gs) { cx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; cx.fillRect(x, oy - bh, bw, bh * 2); const py = P[k] * H + u * .014;
        cx.fillStyle = "#fff"; cx.fillRect(x, oy - py - u * .006, bw, u * .006); cx.fillRect(x, oy + py, bw, u * .006); continue; }
      cx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},.22)`; cx.fillRect(x - bw * .35, oy - bh - u * .01, bw * 1.7, bh * 2 + u * .02);   // glow
      const g = cx.createLinearGradient(0, oy - bh, 0, oy + bh);
      g.addColorStop(0, `rgba(${Math.min(255, c[0] + 70)},${Math.min(255, c[1] + 70)},${Math.min(255, c[2] + 70)},.95)`); g.addColorStop(.5, `rgba(${c[0]},${c[1]},${c[2]},.9)`); g.addColorStop(1, `rgba(${Math.min(255, c[0] + 70)},${Math.min(255, c[1] + 70)},${Math.min(255, c[2] + 70)},.95)`);
      cx.fillStyle = g; cx.fillRect(x, oy - bh, bw, bh * 2);
      const py = P[k] * H + u * .014;                              // the bouncing caps
      cx.fillStyle = "rgba(255,255,245,.92)"; cx.fillRect(x, oy - py - u * .006, bw, u * .006); cx.fillRect(x, oy + py, bw, u * .006);
    }
  }

  // RING: a circle of bars that pulses with the bass and slowly turns
  function ring(cx, w, h, t, st, u, ox, oy) {
    const B = st.bands, P = st.peaks, NB = B.length, n = NB * 2, r0 = u * (.17 + st.bass * .05), L = u * .2, rot = t * .12;
    const gl = cx.createRadialGradient(ox, oy, 0, ox, oy, r0 * 1.25);
    gl.addColorStop(0, `rgba(255,220,150,${.18 + st.kick * .25})`); gl.addColorStop(1, "rgba(255,220,150,0)");
    if (st.bg !== "green") { cx.fillStyle = gl; cx.beginPath(); cx.arc(ox, oy, r0 * 1.25, 0, TAU); cx.fill(); }
    cx.lineCap = "round";
    for (let i = 0; i < n; i++) {
      const k = i < NB ? i : n - 1 - i, a = rot + i / n * TAU - Math.PI / 2, v = B[k], c = tint(tri((Math.sin(a - rot + t * .3) + 1) / 2), st.tintH, .5);
      const ca = Math.cos(a), sa = Math.sin(a), r1 = r0 + u * .012, r2 = r1 + u * .01 + v * L;
      if (st.bg === "tricolor" || st.bg === "picture") { const wa = st.accent === "white"; cx.strokeStyle = wa ? "rgba(255,255,250,.5)" : "rgba(10,0,20,.4)"; cx.lineWidth = u * (wa ? .016 : .022); cx.beginPath(); cx.moveTo(ox + ca * r1, oy + sa * r1); cx.lineTo(ox + ca * r2, oy + sa * r2); cx.stroke(); }
      if (st.bg === "green") { cx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; cx.lineWidth = u * .011; cx.beginPath(); cx.moveTo(ox + ca * r1, oy + sa * r1); cx.lineTo(ox + ca * r2, oy + sa * r2); cx.stroke(); }
      else {
      cx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},.28)`; cx.lineWidth = u * .02; cx.beginPath(); cx.moveTo(ox + ca * r1, oy + sa * r1); cx.lineTo(ox + ca * r2, oy + sa * r2); cx.stroke();
      cx.strokeStyle = `rgba(${Math.min(255, c[0] + 60)},${Math.min(255, c[1] + 60)},${Math.min(255, c[2] + 60)},.95)`; cx.lineWidth = u * .008; cx.stroke(); }
      const pr = r1 + u * .02 + P[k] * L;
      cx.fillStyle = "rgba(255,255,245,.9)"; cx.beginPath(); cx.arc(ox + ca * pr, oy + sa * pr, u * .004, 0, TAU); cx.fill();
    }
    cx.lineCap = "butt";
    cx.strokeStyle = st.bg === "green" ? "#fff" : `rgba(255,255,255,${.35 + st.level * .4})`; cx.lineWidth = u * .004; cx.beginPath(); cx.arc(ox, oy, r0, 0, TAU); cx.stroke();
  }

  // small radix-2 FFT → magnitude spectrum (used by the offline render; the live preview uses the browser's analyser)
  function spectrum(x, out) {
    const N = x.length, re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++) {
      re[j] = x[i] * (.5 - .5 * Math.cos(TAU * i / (N - 1)));
      let bit = N >> 1; while (j & bit) { j ^= bit; bit >>= 1; } j |= bit;
    }
    for (let len = 2; len <= N; len <<= 1) {
      const ang = -TAU / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < N; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.hypot(re[i], im[i]) / (N / 4);
    return out;
  }

  root.Scene = { makeState, feed, draw, spectrum, mark };
})(typeof self !== "undefined" ? self : window);
