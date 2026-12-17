/* JG.brawlArt: everything ORG-LAND BRAWL draws on its canvas (plan Stage 2 "Art"; DESIGN.md sections 2, 4 and 5):
 * the parallax ORG-LAND backdrop, Roo (sprite atlas or code-drawn fallback), the twelve monsters with names and
 * health bars, pickups, projectiles, telegraph zones, hit words and confetti, the HUD, banners, hints, the GO arrow,
 * the June assist flash and the title, coffee-break, pause and win cards. Classic IIFE; no DOM or THREE at load (the
 * offscreen canvases are made on the first draw). It only draws what a snapshot says (JG.brawlCore.snapshot()); it
 * never changes game state and never reads a clock (time is snapshot.t / snapshot.tick) and its visual noise is a
 * pure hash of (tick, id), so the same snapshot always draws the same picture.
 *
 * The interface below is FROZEN (INTERFACES.md section 3):
 *   JG.brawlArt.create({text}) -> art        text: (key) -> string, normally JG.text
 *   art.setImage(img | null)                 the Roo atlas (HTMLImageElement / ImageBitmap) laid out by
 *                                            JG.BRAWL_SPRITES; null (or no JG.BRAWL_SPRITES) -> the code-drawn Roo
 *   art.draw(ctx, snapshot, view)            one full frame for snapshot.phase ('title', 'play', 'win'), including the
 *                                            core's banners, hints and cards; overpaints the whole view
 *   art.drawCard(ctx, kind, data, view)      UI-owned layers: 'pause' {touch}, 'hud' (data = snapshot), 'loading' {},
 *                                            'error' {}. Unknown kinds draw nothing.
 *   art.release()                            drops the cached offscreen canvases and the image
 *   view = {w, h, scale, css, portrait, touch, quality}   (see INTERFACES.md)
 * #arcade (an addition): view.arcade and the pause card's data.arcade swap the title's "press" line, the win card's
 * continue line and the pause card's key line for controller wording (brawl.arcade.*).
 * Additions (allowed by INTERFACES.md: may add): art.stats() -> {drawImage, layers, textures, cachePx} counters of the
 * last draw() for the dev preview; art.debug.{foe, roo} draw one monster or one Roo pose at the current transform
 * (dev/brawl/art-preview.html only).
 *
 * Backdrop: six layers pre-rendered per stage at cachePx (2 px per u, 3 on big screens) into offscreen canvases the
 * first time a stage is drawn (during its banner): sky (fixed), clouds 0.08 + drift, crystal towers 0.25, canal and
 * arches 0.55, walkway 1.0, flower strip 1.25 over the actors; stage 1 adds the grey stone ORG-LAND arch at world
 * x 260 (the only sign text), stage 2 denser hedges, stage 3 four waterfalls and a mist band, stage 4 dusk (roots,
 * cracked paving, grey flowers) that crossfades back to bright when Technical Debt falls. About 12 drawImage per
 * frame plus live waterfall streaks and canal sparkles; quality 'low' skips cloud drift, streaks, sparkles and the
 * flower strip.
 *
 * Optional snapshot fields read defensively (listed in the brawl scratch INTERFACE-CHANGES.md): foe.half / foe.scale
 * (Duplicate Records halves), foe.shield === false (Red Tape's dropped shield), foe.block or act 'block' (NOPE!),
 * foe.phase, foe.exposed or act 'stuck' (boss core glow), fx.words [{x, z, y, word, t, big}], fx.bright (stage 4
 * crossfade 0..1). Zones: {kind, x, z, w, d, t} with x, z the centre, w the extent in x, d the extent in z.
 * Vendor Lock (added 2026-12-11): a brass padlock with a silver shackle, a keyhole mouth, stubby legs and a coiled chain;
 * the cast tell pops the shackle and whirls the chain overhead; shots of kind 'chain' (with `from`) are drawn as a chain
 * from its hand to the flying head; roo.act 'locked' (roo.lock {n, need, by}) holds Roo's hurt frame under chain wraps
 * and a small chest padlock that cracks with each mash, the chain run back to Vendor Lock, and a pulsing MASH! label
 * (brawl.mash) with one pip per press; its KO springs the shackle open and tips the padlock over. */
(function () {
  'use strict';
  var JG = window.JG = window.JG || {};
  var TAU = Math.PI * 2;
  var INK = '#111', PAPER = '#FFF8E7', BLUE = '#1F4FD8', YELLOW = '#FFD21F', MAGENTA = '#E0218A';
  var DISPLAY = 'Bangers, "Comic Neue", Impact, sans-serif', COMIC = '"Comic Neue", "Comic Sans MS", sans-serif';
  var SIZES = { oldFields: [40, 44], unusedAuto: [36, 50], messyReports: [46, 46], missingAuto: [48, 48], dupRecords: [38, 36],
    shadowSheets: [34, 48], slowProc: [62, 70], redTape: [40, 52], ghostUsers: [26, 30], quickFix: [18, 16], techDebt: [150, 120],
    vendorLock: [44, 54] };
  var STAGE_IDS = ['gate', 'gardens', 'falls', 'core'];
  // Roo palette (the film's hero): tan fur, blue suit, yellow gloves and boots, magenta cape
  var FUR = '#C98A4B', FUR_L = '#E8B983', FUR_D = '#9E6834', SUIT = '#2457E0', SUIT_D = '#173AA8', GLOVE = '#FFD21F',
    GLOVE_D = '#D9A90F', CAPE = '#E0218A', CAPE_D = '#A8136A';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  // name label spots (art labels()): offsets in label widths, straight up first, then a full label to a side
  var LABEL_OFFS = [[0, -0.5, 0.5], [-1.1, 1.1], [-1.8, 1.8]];
  // does the rect (x, y, w, h) overlap any rect in arr (plain rects, or {f, r} body entries other than own's; a boss body
  // never blocks a label)
  function rectsHit(x, y, w, h, arr, own) {
    for (var q = 0; q < arr.length; q++) {
      var e = arr[q], r = e.r || e;
      if (e.r && (e.f === own || r.boss)) continue;
      if (x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y) return true;
    }
    return false;
  }
  // does the segment (x1, y1)-(x2, y2) cross the rect (sampled every 1.5 u, the rect inset by 1 u)
  function segIn(x1, y1, x2, y2, rx, ry, rw, rh) {
    var n = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 1.5));
    for (var k = 0; k <= n; k++) {
      var px = x1 + (x2 - x1) * k / n, py = y1 + (y2 - y1) * k / n;
      if (px > rx + 1 && px < rx + rw - 1 && py > ry + 1 && py < ry + rh - 1) return true;
    }
    return false;
  }
  // does the segment cross any other monster's body
  function segHits(x1, y1, x2, y2, bodies, own) {
    for (var q = 0; q < bodies.length; q++) {
      var e = bodies[q], r = e.r;
      if (e.f !== own && !r.boss && segIn(x1, y1, x2, y2, r.x, r.y, r.w, r.h)) return true;
    }
    return false;
  }
  function mod(a, n) { return ((a % n) + n) % n; }
  function ease(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
  function lerp(a, b, k) { return a + (b - a) * k; }
  /** pure hash noise in [0, 1): the art's own visual "random", deterministic per (a, b) */
  function hash2(a, b) {
    var h = Math.imul((a | 0) ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul((b | 0) + 0x632BE5AB, 0xC2B2AE35);
    h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12; h = Math.imul(h, 0x297A2D39); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }
  function rng(seed) {
    if (JG.rng) return JG.rng(seed);
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0; var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function newCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    return null;
  }
  /** an offscreen texture covering [x0, x0 + w] x [y0, y0 + h] u, painted in u by fn(ctx) */
  function bake(x0, y0, w, h, px, fn) {
    var c = newCanvas(Math.max(1, Math.ceil(w * px)), Math.max(1, Math.ceil(h * px)));
    if (!c) return null;
    var g = c.getContext('2d');
    g.setTransform(px, 0, 0, px, -x0 * px, -y0 * px);
    g.lineJoin = 'round'; g.lineCap = 'round';
    fn(g);
    return { c: c, x0: x0, y0: y0, w: w, h: h, px: px };
  }
  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  /** closed smooth path through points (quadratic curves via the midpoints) */
  function smooth(ctx, pts) {
    var n = pts.length, a = pts[n - 1], b = pts[0];
    ctx.beginPath(); ctx.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    for (var i = 0; i < n; i++) { var p = pts[i], q = pts[(i + 1) % n]; ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); }
    ctx.closePath();
  }
  function blobPts(cx, cy, rx, ry, n, rnd, jit) {
    var pts = [];
    for (var i = 0; i < n; i++) { var a = i / n * TAU, k = 1 + (rnd() - 0.5) * jit; pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]); }
    return pts;
  }
  function inkIt(ctx, lw) { ctx.lineWidth = lw || 2; ctx.strokeStyle = INK; ctx.stroke(); }
  function fillInk(ctx, fill, lw) { ctx.fillStyle = fill; ctx.fill(); inkIt(ctx, lw); }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); }
  function ellipse(ctx, x, y, rx, ry, rot) { ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot || 0, 0, TAU); }
  function star4(ctx, x, y, r) {
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); ctx.closePath();
  }
  function star5(ctx, x, y, r, a) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) { var rr2 = i % 2 ? r * 0.45 : r, an = a + i * Math.PI / 5 - Math.PI / 2; ctx.lineTo(x + Math.cos(an) * rr2, y + Math.sin(an) * rr2); }
    ctx.closePath();
  }
  function gearPath(ctx, x, y, r, n, a) {
    var w = Math.PI / n;
    ctx.beginPath();
    for (var i = 0; i < n; i++) {
      var th = a + i * TAU / n;
      ctx.lineTo(x + Math.cos(th - w * 0.95) * r * 0.78, y + Math.sin(th - w * 0.95) * r * 0.78);
      ctx.lineTo(x + Math.cos(th - w * 0.45) * r, y + Math.sin(th - w * 0.45) * r);
      ctx.lineTo(x + Math.cos(th + w * 0.45) * r, y + Math.sin(th + w * 0.45) * r);
      ctx.lineTo(x + Math.cos(th + w * 0.95) * r * 0.78, y + Math.sin(th + w * 0.95) * r * 0.78);
    }
    ctx.closePath();
  }
  function gear(ctx, x, y, r, n, a, fill, hub) {
    gearPath(ctx, x, y, r, n, a); fillInk(ctx, fill, Math.max(0.9, r * 0.09));
    circle(ctx, x, y, r * 0.34); fillInk(ctx, hub || '#4A2A18', 0.9);
  }
  /** a limb as an ink-outlined thick stroke through points */
  function limb(ctx, pts, w, col) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineWidth = w + 2.4; ctx.strokeStyle = INK; ctx.stroke();
    ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke();
  }
  function shadow(ctx, x, y, rx, ry) { ctx.fillStyle = 'rgba(17,17,17,.25)'; ellipse(ctx, x, y, rx, ry); ctx.fill(); }

  /* ---------------- googly eyes ---------------- */
  // list: [[x, y, r, side]] (side -1 the left eye, +1 the right); mode open | angry | hurt | ko | dizzy | sleepy |
  // worried | smug | closed; look: unit vector toward Roo in local coordinates
  function eyes(ctx, list, mode, look, t) {
    for (var i = 0; i < list.length; i++) {
      var e = list[i], x = e[0], y = e[1], r = e[2], s = e[3] || (i ? 1 : -1);
      circle(ctx, x, y, r); ctx.fillStyle = '#fff'; ctx.fill(); inkIt(ctx, Math.max(0.8, r * 0.3));
      ctx.lineWidth = Math.max(0.9, r * 0.28); ctx.strokeStyle = INK;
      if (mode === 'hurt') {
        var d = s < 0 ? 1 : -1;
        ctx.beginPath(); ctx.moveTo(x - d * r * 0.5, y - r * 0.55); ctx.lineTo(x + d * r * 0.45, y); ctx.lineTo(x - d * r * 0.5, y + r * 0.55); ctx.stroke();
        continue;
      }
      if (mode === 'ko') {
        ctx.beginPath(); ctx.moveTo(x - r * 0.5, y - r * 0.5); ctx.lineTo(x + r * 0.5, y + r * 0.5);
        ctx.moveTo(x + r * 0.5, y - r * 0.5); ctx.lineTo(x - r * 0.5, y + r * 0.5); ctx.stroke();
        continue;
      }
      if (mode === 'dizzy') {
        ctx.beginPath();
        for (var k = 0; k <= 16; k++) { var a = k * 0.75 + t * 9 * s, rad = r * 0.72 * k / 16; ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad); }
        ctx.stroke();
        continue;
      }
      if (mode === 'closed') { ctx.beginPath(); ctx.moveTo(x - r * 0.7, y); ctx.lineTo(x + r * 0.7, y); ctx.stroke(); continue; }
      var pr = r * 0.46, lx = look ? look[0] : 0.3, ly = look ? look[1] : 0;
      circle(ctx, x + lx * (r - pr) * 0.75, y + ly * (r - pr) * 0.75, pr); ctx.fillStyle = INK; ctx.fill();
      circle(ctx, x + lx * (r - pr) * 0.75 - pr * 0.35, y + ly * (r - pr) * 0.75 - pr * 0.35, pr * 0.3); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.1, r * 0.32);
      if (mode === 'angry') {
        ctx.beginPath(); ctx.moveTo(x + s * r * 1.05, y - r * 1.45); ctx.lineTo(x - s * r * 0.75, y - r * 0.85); ctx.stroke();
      } else if (mode === 'worried') {
        ctx.beginPath(); ctx.moveTo(x + s * r * 1.0, y - r * 1.0); ctx.lineTo(x - s * r * 0.6, y - r * 1.5); ctx.stroke();
      } else if (mode === 'sleepy' || mode === 'smug') {
        var cover = mode === 'sleepy' ? 0.15 : -0.2;
        ctx.save(); circle(ctx, x, y, r - 0.2); ctx.clip();
        ctx.fillStyle = e[4] || '#9A8FC2'; ctx.fillRect(x - r, y - r, 2 * r, r * (1 + cover));
        ctx.restore();
        ctx.lineWidth = Math.max(0.9, r * 0.26);
        ctx.beginPath(); ctx.moveTo(x - r * 0.98, y + r * cover); ctx.lineTo(x + r * 0.98, y + r * cover); ctx.stroke();
      }
    }
  }

  /* ---------------- code-drawn Roo (fallback when no atlas is set) ---------------- */
  // Poses in local u, facing right, feet pivot at (0, 0), y up is negative. Upper-body points (neck, head, arms) are
  // rotated by `lean` around the hip when drawn.
  var POSE_KEYS = ['hip', 'neck', 'head', 'nh', 'nk', 'na', 'nheel', 'ntoe', 'fh', 'fk', 'fa', 'fheel', 'ftoe', 'ns', 'ne', 'nf', 'fs', 'fe', 'ff', 't0', 't1', 't2'];
  var STANCE = { hip: [-3, -27], neck: [2, -49], head: [6, -56],
    nh: [-1, -26], nk: [7, -15], na: [-3, -5], nheel: [-6, 0], ntoe: [13, 0],
    fh: [-5, -26], fk: [3, -15], fa: [-7, -5], fheel: [-10, 0], ftoe: [9, 0],
    ns: [3, -46], ne: [9, -39], nf: [16, -45], fs: [0, -46], fe: [6, -38], ff: [12, -48],
    t0: [-9, -22], t1: [-22, -12], t2: [-32, -1], lean: 0.06, tilt: 0 };
  function pose(over) {
    var p = {};
    for (var i = 0; i < POSE_KEYS.length; i++) { var k = POSE_KEYS[i]; p[k] = (over[k] || STANCE[k]).slice(); }
    p.lean = over.lean !== undefined ? over.lean : STANCE.lean; p.tilt = over.tilt !== undefined ? over.tilt : STANCE.tilt;
    if (over.upper) ['neck', 'head', 'ns', 'ne', 'nf', 'fs', 'fe', 'ff'].forEach(function (k) { if (!over[k]) p[k][1] += over.upper; });
    return p;
  }
  var P_JAB = pose({ ne: [18, -45], nf: [31, -46], ff: [11, -47], lean: 0.12 });
  var P_CROSS = pose({ hip: [-1, -27], fe: [17, -44], ff: [34, -45], ne: [8, -41], nf: [11, -48], lean: 0.2 });
  var P_KLOAD = pose({ hip: [-3, -23], nh: [-1, -22], fh: [-5, -22], nk: [8, -12], fk: [4, -12], upper: 4, lean: -0.15, t1: [-20, -8], t2: [-31, 0] });
  var P_KICK = pose({ hip: [-6, -28], nh: [-4, -27], nk: [8, -31], na: [20, -26], nheel: [19, -21], ntoe: [33, -27],
    fh: [-8, -27], fk: [5, -26], fa: [17, -20], fheel: [16, -16], ftoe: [30, -21], lean: -0.5, tilt: 0.3,
    ne: [-4, -42], nf: [-12, -47], fe: [-6, -40], ff: [-14, -42], t0: [-10, -24], t1: [-22, -8], t2: [-30, 0] });
  var P_HURT = pose({ hip: [-5, -27], lean: -0.32, tilt: -0.3, ne: [10, -52], nf: [14, -59], fe: [6, -53], ff: [8, -61] });
  var P_KNEEL = pose({ hip: [-4, -15], nh: [-2, -15], nk: [8, -2], na: [-6, -2], nheel: [-6, -1], ntoe: [-15, 0],
    fh: [-4, -15], fk: [10, -15], fa: [9, -4], fheel: [6, 0], ftoe: [20, 0], upper: 12, lean: 0.38, tilt: 0.35,
    ne: [9, -26], nf: [12, -18], fe: [4, -27], ff: [8, -20], t0: [-9, -12], t1: [-20, -5], t2: [-31, 0] });
  var P_FLEX = pose({ lean: -0.04, tilt: -0.12, ne: [12, -49], nf: [9, -60], fe: [-8, -48], ff: [-6, -59] });
  var P_HERO = pose({ lean: -0.1, tilt: -0.18, ne: [13, -37], nf: [3, -30], fe: [-9, -37], ff: [-3, -30] });
  function lerpPose(A, B, k) {
    var p = {};
    for (var i = 0; i < POSE_KEYS.length; i++) { var q = POSE_KEYS[i]; p[q] = [lerp(A[q][0], B[q][0], k), lerp(A[q][1], B[q][1], k)]; }
    p.lean = lerp(A.lean, B.lean, k); p.tilt = lerp(A.tilt, B.tilt, k);
    return p;
  }
  function phaseK(actT, s, a, r) { return actT < s ? actT / s : actT < s + a ? 1 : Math.max(0, 1 - (actT - s - a) / r); }
  function rooPose(act, actT, t) {
    var P, b = Math.sin(t * TAU * 0.8);
    actT = actT || 0;
    if (act === 'jab') P = lerpPose(STANCE, P_JAB, ease(phaseK(actT, 4, 3, 7)));
    else if (act === 'cross') P = lerpPose(STANCE, P_CROSS, ease(phaseK(actT, 6, 4, 12)));
    else if (act === 'kick') P = actT < 8 ? lerpPose(STANCE, P_KLOAD, ease(actT / 8)) : actT < 12 ? lerpPose(P_KLOAD, P_KICK, ease((actT - 8) / 3)) : lerpPose(P_KICK, STANCE, ease((actT - 14) / 14));
    else if (act === 'hurt') P = lerpPose(P_HURT, STANCE, ease((actT - 6) / 8));
    else if (act === 'ko') P = lerpPose(STANCE, P_KNEEL, ease(actT / 12));
    else if (act === 'getup') P = lerpPose(P_KNEEL, STANCE, ease(actT / 20));
    else if (act === 'victory') { P = lerpPose(STANCE, P_FLEX, ease(actT / 10)); b *= 0.5; }
    else if (act === 'hero') P = lerpPose(P_HERO, P_HERO, 0);
    else P = lerpPose(STANCE, STANCE, 0);
    if (act === 'walk') {
      var ph = t * TAU * 1.9, sn = Math.sin(ph), lift = Math.max(0, Math.cos(ph)) * 3.5, lift2 = Math.max(0, -Math.cos(ph)) * 3.5;
      [['na', 'nheel', 'ntoe', 'nk', sn, lift], ['fa', 'fheel', 'ftoe', 'fk', -sn, lift2]].forEach(function (L) {
        P[L[0]][0] += 5 * L[4]; P[L[1]][0] += 5 * L[4]; P[L[2]][0] += 5 * L[4]; P[L[3]][0] += 2.5 * L[4];
        P[L[0]][1] -= L[5]; P[L[1]][1] -= L[5]; P[L[2]][1] -= L[5]; P[L[3]][1] -= L[5] * 0.6;
      });
      b = Math.abs(Math.sin(ph)) * 1.4;
    }
    if (act !== 'ko' && act !== 'kick') ['neck', 'head', 'ns', 'ne', 'nf', 'fs', 'fe', 'ff'].forEach(function (k) { P[k][1] += b * 0.7; });
    P.face = act === 'hurt' || act === 'ko' ? 'worried' : act === 'victory' || act === 'hero' ? 'smile' : 'smirk';
    P.stars = act === 'ko';
    return P;
  }
  function rot(p, c, a) {
    var dx = p[0] - c[0], dy = p[1] - c[1], cs = Math.cos(a), sn = Math.sin(a);
    return [c[0] + dx * cs - dy * sn, c[1] + dx * sn + dy * cs];
  }
  /** draw the code Roo at the current transform (feet pivot at 0,0), facing `face` */
  function codeRoo(ctx, act, actT, t, face) {
    var P = rooPose(act, actT, t), L = P.lean, hip = P.hip;
    function U(k) { return rot(P[k], hip, L); }
    var neck = U('neck'), head = U('head'), ns = U('ns'), ne = U('ne'), nf = U('nf'), fs = U('fs'), fe = U('fe'), ff = U('ff');
    ctx.save();
    ctx.scale(face < 0 ? -1 : 1, 1);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // cape (behind everything)
    var fl = Math.sin(t * 5.2) * 2.5, back = act === 'kick' ? 6 : act === 'walk' ? 4 : 0;
    var c0 = rot([-3, -48 + (P.neck[1] - STANCE.neck[1])], hip, L), c1 = rot([5, -47 + (P.neck[1] - STANCE.neck[1])], hip, L);
    var hemA = [-24 - back + fl, act === 'ko' ? -6 : -12 + fl * 0.6], hemB = [-9 - back * 0.5, act === 'ko' ? -4 : -9];
    ctx.beginPath(); ctx.moveTo(c0[0], c0[1]);
    ctx.quadraticCurveTo(-18 - back, -38, hemA[0], hemA[1]);
    ctx.quadraticCurveTo(-16 - back * 0.7, hemA[1] + 4 + fl * 0.4, hemB[0], hemB[1]);
    ctx.quadraticCurveTo(-3, -28, c1[0], c1[1]); ctx.closePath();
    fillInk(ctx, CAPE, 1.6);
    ctx.beginPath(); ctx.moveTo(c0[0] - 1, c0[1] + 4); ctx.quadraticCurveTo(-14 - back, -30, hemA[0] + 6, hemA[1] + 1); ctx.lineWidth = 1.2; ctx.strokeStyle = CAPE_D; ctx.stroke();
    // tail (tapered)
    var t0 = P.t0, t1 = P.t1, t2 = P.t2, seg = [], i;
    for (i = 0; i <= 6; i++) { var s = i / 6; seg.push([(1 - s) * (1 - s) * t0[0] + 2 * (1 - s) * s * t1[0] + s * s * t2[0], (1 - s) * (1 - s) * t0[1] + 2 * (1 - s) * s * t1[1] + s * s * t2[1]]); }
    for (var pass = 0; pass < 2; pass++) for (i = 0; i < 6; i++) {
      ctx.beginPath(); ctx.moveTo(seg[i][0], seg[i][1]); ctx.lineTo(seg[i + 1][0], seg[i + 1][1]);
      var wdt = 7.5 - i * 0.95; ctx.lineWidth = pass ? wdt : wdt + 2.4; ctx.strokeStyle = pass ? FUR : INK; ctx.stroke();
    }
    // far arm and far leg
    limb(ctx, [fs, fe, ff], 4.2, SUIT_D); circle(ctx, ff[0], ff[1], 3.4); fillInk(ctx, GLOVE_D, 1.1);
    limb(ctx, [P.fh, P.fk, P.fa], 5, SUIT_D);
    boot(ctx, P.fa, P.fheel, P.ftoe, GLOVE_D);
    // torso
    var mx = (hip[0] + neck[0]) / 2, my = (hip[1] + neck[1]) / 2, ang = Math.atan2(neck[0] - hip[0], -(neck[1] - hip[1]));
    var len = Math.hypot(neck[0] - hip[0], neck[1] - hip[1]);
    ellipse(ctx, mx, my, 10, len / 2 + 4, ang); fillInk(ctx, SUIT, 1.8);
    // belt and emblem
    var belt = rot([hip[0] + 1, hip[1] - 3], hip, L);
    ctx.save(); ctx.translate(belt[0], belt[1]); ctx.rotate(ang); rr(ctx, -9.5, -1.4, 19, 2.8, 1); fillInk(ctx, GLOVE, 0.9); ctx.restore();
    // near leg: big thigh, shin, long boot
    var nh = P.nh, nk = P.nk;
    ellipse(ctx, (nh[0] + nk[0]) / 2, (nh[1] + nk[1]) / 2, 6.8, Math.hypot(nk[0] - nh[0], nk[1] - nh[1]) / 2 + 3.5, Math.atan2(nk[0] - nh[0], -(nk[1] - nh[1])));
    fillInk(ctx, SUIT, 1.6);
    limb(ctx, [nk, P.na], 4.6, SUIT);
    boot(ctx, P.na, P.nheel, P.ntoe, GLOVE);
    // head: ears, head, snout, face
    ctx.save(); ctx.translate(head[0], head[1]); ctx.rotate(L + P.tilt);
    ellipse(ctx, -4.5, -10, 2.6, 7.5, -0.42); fillInk(ctx, FUR_D, 1.3);
    ellipse(ctx, -1.5, -11, 2.9, 8, -0.22); fillInk(ctx, FUR, 1.3);
    ellipse(ctx, -1.3, -10.5, 1.3, 5.6, -0.22); ctx.fillStyle = '#E79A9A'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-6, -3); ctx.quadraticCurveTo(-5, -7.5, 1, -6.5); ctx.quadraticCurveTo(8, -5, 12.5, -0.8);
    ctx.quadraticCurveTo(13.5, 2.2, 10, 2.8); ctx.quadraticCurveTo(3, 4.5, -3, 4.5); ctx.quadraticCurveTo(-7.5, 2, -6, -3); ctx.closePath();
    fillInk(ctx, FUR, 1.5);
    ellipse(ctx, 7.5, 1.2, 4.5, 1.8, -0.1); ctx.fillStyle = FUR_L; ctx.fill();
    circle(ctx, 12.3, -0.4, 1.1); ctx.fillStyle = INK; ctx.fill();
    circle(ctx, 2.6, -2.6, 1.8); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 0.7; ctx.strokeStyle = INK; ctx.stroke();
    circle(ctx, 3.2, -2.5, 0.95); ctx.fillStyle = INK; ctx.fill();
    ctx.lineWidth = 1.1; ctx.beginPath();
    if (P.face === 'worried') { ctx.moveTo(0.5, -6); ctx.lineTo(4.5, -5.2); ctx.moveTo(7, 3.4); ctx.quadraticCurveTo(8.5, 2.4, 10, 3.4); }
    else if (P.face === 'smile') { ctx.moveTo(0.2, -5.4); ctx.lineTo(4.8, -6); ctx.moveTo(5.5, 2.6); ctx.quadraticCurveTo(8, 4.6, 10.5, 2.6); }
    else { ctx.moveTo(0.2, -5); ctx.lineTo(5, -4.4); ctx.moveTo(6, 3); ctx.quadraticCurveTo(8.5, 3.8, 10.5, 2.2); }
    ctx.stroke();
    ctx.restore();
    // near arm and glove
    limb(ctx, [ns, ne, nf], 4.4, SUIT); circle(ctx, nf[0], nf[1], 3.8); fillInk(ctx, GLOVE, 1.2);
    // chest emblem (yellow disc, J drawn unmirrored)
    var em = rot([hip[0] + 6, hip[1] - 15], hip, L);
    circle(ctx, em[0], em[1], 3.6); fillInk(ctx, GLOVE, 1.1);
    ctx.save(); ctx.translate(em[0], em[1]); ctx.scale(face < 0 ? -1 : 1, 1);
    ctx.beginPath(); ctx.moveTo(-0.6, -2.1); ctx.lineTo(1.4, -2.1); ctx.moveTo(0.8, -2.1); ctx.lineTo(0.8, 0.9); ctx.quadraticCurveTo(0.8, 2.3, -0.6, 2.2); ctx.quadraticCurveTo(-1.7, 2.1, -1.7, 1);
    ctx.lineWidth = 1.05; ctx.strokeStyle = INK; ctx.stroke(); ctx.restore();
    // dizzy stars over the kneeling head
    if (P.stars) for (i = 0; i < 3; i++) {
      var a = t * 4 + i * TAU / 3;
      star5(ctx, head[0] + Math.cos(a) * 9, head[1] - 16 + Math.sin(a) * 2.5, 2.4, t * 3); fillInk(ctx, YELLOW, 0.8);
    }
    ctx.restore();
  }
  function boot(ctx, ankle, heel, toe, col) {
    var nx = toe[0] - heel[0], ny = toe[1] - heel[1], l = Math.hypot(nx, ny) || 1, ux = nx / l, uy = ny / l, vx = uy, vy = -ux;
    ctx.beginPath();
    ctx.moveTo(heel[0], heel[1]);
    ctx.lineTo(toe[0] - ux * 2, toe[1] - uy * 2);
    ctx.quadraticCurveTo(toe[0] + ux * 1.5 + vx * 2, toe[1] + uy * 1.5 + vy * 2, toe[0] - ux * 2 + vx * 4.2, toe[1] - uy * 2 + vy * 4.2);
    ctx.lineTo(ankle[0] + ux * 3 + vx * 1, ankle[1] + uy * 3 + vy * 1);
    ctx.lineTo(ankle[0] - ux * 2.5, ankle[1] - uy * 2.5);
    ctx.quadraticCurveTo(heel[0] - ux * 2, heel[1] - uy * 2 + vy * 1, heel[0], heel[1]);
    ctx.closePath(); fillInk(ctx, col, 1.3);
  }

  /* ---------------- monster textures (static parts; eyes, limbs and wobble stay live) ---------------- */
  var ROWY = function (i) { return -43.5 + i * 7.2; };
  var TEX = {
    oldFields: [-20, -46, 40, 46, function (c, R) {
      var chips = ['#23C9E8', '#E0218A', '#FFD21F', '#3FCB6A', '#23C9E8', '#FFD21F'];
      for (var i = 0; i < 6; i++) {
        var y = ROWY(i);
        rr(c, -18, y, 36, 6, 2.2); fillInk(c, '#2A2440', 1.4);
        c.globalAlpha = 0.7; rr(c, -15.6, y + 1.3, 7, 3.4, 1.2); c.fillStyle = chips[i]; c.fill(); c.globalAlpha = 1;
        c.strokeStyle = '#8A86B0'; c.lineWidth = 1.1;
        var x = -5.5;
        for (var k = 0; k < 3; k++) { var l = 4 + R() * 6; c.beginPath(); c.moveTo(x, y + 3); c.lineTo(Math.min(15.5, x + l), y + 3); c.stroke(); x += l + 2.2; if (x > 14) break; }
        if (i === 3) { c.strokeStyle = MAGENTA; c.lineWidth = 1.1; c.beginPath(); c.moveTo(-17, y + 3.2); c.lineTo(17, y + 2.6); c.stroke(); }
        c.fillStyle = 'rgba(255,255,255,.18)'; for (k = 0; k < 4; k++) { circle(c, -16 + R() * 32, y + 1 + R() * 4, 0.35); c.fill(); }
      }
      // cobweb tucked in row 0's corner
      var y0 = ROWY(0);
      c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 0.4;
      c.beginPath(); c.moveTo(13.5, y0 + 0.6); c.lineTo(17.3, y0 + 5); c.moveTo(15, y0 + 0.6); c.lineTo(17.3, y0 + 3);
      c.moveTo(12, y0 + 0.6); c.quadraticCurveTo(15, y0 + 2.6, 17.3, y0 + 5.6); c.stroke();
    }],
    unusedAuto: [-17, -47, 34, 33, function (c, R) {
      rr(c, -14, -42, 28, 26, 4.5); c.save(); c.clip();
      c.fillStyle = '#B5532A'; c.fillRect(-14, -42, 28, 26); c.fillStyle = '#7A3416'; c.fillRect(-14, -24.7, 28, 9);
      c.fillStyle = 'rgba(80,25,8,.35)'; for (var k = 0; k < 5; k++) { ellipse(c, -11 + R() * 22, -40 + R() * 14, 1.5 + R() * 2.5, 1 + R() * 1.5); c.fill(); }
      c.restore();
      rr(c, -14, -42, 28, 26, 4.5); inkIt(c, 2);
      c.beginPath(); c.moveTo(-13.5, -24.7); c.lineTo(13.5, -24.7); c.lineWidth = 0.9; c.stroke();
      rr(c, -10.5, -39, 21, 11, 3.5); fillInk(c, '#D9783F', 1.2);
      [[-11, -39.2], [11, -39.2], [-11, -18.6], [11, -18.6]].forEach(function (p) { circle(c, p[0], p[1], 1.05); fillInk(c, '#E8A27A', 0.6); });
      rr(c, -2.2, -45.5, 4.4, 3.8, 1); fillInk(c, '#8E97A6', 0.9);
    }],
    messyReports: [-28, -28, 56, 56, function (c, R) {
      var cols = ['#23C9E8', '#E0218A', '#FFD21F', '#3FCB6A', '#FF7A3D', '#B46BFF'], i, a;
      for (i = 0; i < 7; i++) {
        a = R() * TAU; c.beginPath(); c.moveTo(Math.cos(a) * 18, Math.sin(a) * 18);
        var r2 = 23 + R() * 3.5;
        c.bezierCurveTo(Math.cos(a + 0.3) * 24, Math.sin(a + 0.3) * 24, Math.cos(a - 0.25) * r2, Math.sin(a - 0.25) * r2, Math.cos(a + 0.12) * (r2 + 1.5), Math.sin(a + 0.12) * (r2 + 1.5));
        c.lineWidth = 2.6; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.3; c.strokeStyle = cols[i % cols.length]; c.stroke();
      }
      for (i = 0; i < 3; i++) {
        a = 0.6 + i * 2.1 + R() * 0.5;
        c.save(); c.translate(Math.cos(a) * 17.5, Math.sin(a) * 17.5); c.rotate(a + 0.6);
        rr(c, -4.5, -3.5, 9, 7, 0.6); fillInk(c, '#FFF8E7', 0.9);
        if (i === 0) { c.fillStyle = BLUE; c.fillRect(-3, 0, 1.6, 2.2); c.fillStyle = MAGENTA; c.fillRect(-0.8, -1.6, 1.6, 3.8); c.fillStyle = '#3FCB6A'; c.fillRect(1.4, -0.6, 1.6, 2.8); }
        else if (i === 1) { c.beginPath(); c.moveTo(-3.2, 2); c.lineTo(-1, -0.5); c.lineTo(0.8, 1); c.lineTo(3.2, -2.2); c.lineWidth = 0.9; c.strokeStyle = MAGENTA; c.stroke(); }
        else { c.strokeStyle = '#8A86B0'; c.lineWidth = 0.7; c.beginPath(); c.moveTo(-3, -1.5); c.lineTo(3, -1.5); c.moveTo(-3, 0.5); c.lineTo(2, 0.5); c.stroke(); }
        c.restore();
      }
      circle(c, 0, 0, 20); c.fillStyle = '#1B1418'; c.fill();
      c.save(); circle(c, 0, 0, 19.5); c.clip();
      for (i = 0; i < 14; i++) {
        var x = (R() - 0.5) * 30, y = (R() - 0.5) * 30, r = 3 + R() * 6;
        c.beginPath(); c.moveTo(x - r, y);
        c.bezierCurveTo(x - r, y - r * 1.3, x + r * 1.2, y - r, x + r * 0.6, y + r * 0.3);
        c.bezierCurveTo(x, y + r * 1.2, x - r * 1.1, y + r * 0.5, x - r * 0.2, y - r * 0.4);
        c.lineWidth = 0.7 + R() * 0.7; c.strokeStyle = R() < 0.5 ? '#4A3A44' : '#6A5662'; c.stroke();
      }
      for (i = 0; i < 9; i++) { circle(c, (R() - 0.5) * 32, (R() - 0.5) * 32, 0.6 + R() * 0.8); c.fillStyle = '#FF7A3D'; c.fill(); }
      c.restore();
      circle(c, 0, 0, 20); inkIt(c, 2);
    }],
    missingAuto: [-31, -31, 62, 62, function (c) {
      var g = c.createRadialGradient(0, 0, 3, 0, 0, 30);
      g.addColorStop(0, '#05010C'); g.addColorStop(0.24, '#2A0B4F'); g.addColorStop(0.5, '#7A2FD0'); g.addColorStop(0.74, 'rgba(180,107,255,.75)'); g.addColorStop(1, 'rgba(180,107,255,0)');
      c.fillStyle = g; circle(c, 0, 0, 30); c.fill();
    }],
    dupRecords: [-21, -37, 42, 38, function (c) {
      var pts = [[-17, -18], [-15, -29], [-8, -33], [-1, -30.5], [6, -33.5], [14, -30], [18, -19], [16, -7], [8, -2], [-6, -2], [-14, -6]];
      smooth(c, pts);
      var g = c.createLinearGradient(0, -34, 0, -2); g.addColorStop(0, '#23C9E8'); g.addColorStop(1, '#1596D6');
      fillInk(c, g, 2);
      ellipse(c, -8, -25, 4.5, 2.6, -0.5); c.fillStyle = 'rgba(255,255,255,.5)'; c.fill();
      rr(c, -6, -15.5, 12, 7.5, 1.4); fillInk(c, '#fff', 0.9);
      rr(c, -6, -15.5, 12, 2.6, 1.2); c.fillStyle = MAGENTA; c.fill(); rr(c, -6, -15.5, 12, 7.5, 1.4); inkIt(c, 0.9);
      c.strokeStyle = '#8A86B0'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(-3.5, -10.5); c.lineTo(3.5, -10.5); c.stroke();
    }],
    shadowSheets: [-18, -51, 36, 52, function (c) {
      function tomb() { c.beginPath(); c.moveTo(-15, -5); c.lineTo(-15, -34); c.arc(0, -34, 15, Math.PI, 0); c.lineTo(15, -5); c.closePath(); }
      tomb(); var g = c.createLinearGradient(0, -49, 0, -5); g.addColorStop(0, '#6BE38A'); g.addColorStop(1, '#2FA36B'); c.fillStyle = g; c.fill();
      c.save(); tomb(); c.clip();
      c.fillStyle = 'rgba(47,163,107,.55)'; c.fillRect(-15, -41, 30, 6);
      c.fillStyle = '#B8F5C6'; c.fillRect(-7.5, -24.5, 7.5, 5.5); c.fillRect(7.5, -13.5, 7.5, 5.5);
      c.strokeStyle = 'rgba(17,17,17,.3)'; c.lineWidth = 0.75; c.beginPath();
      for (var y = -35; y < -4; y += 5.5) { c.moveTo(-15, y); c.lineTo(15, y); }
      for (var x = -7.5; x < 15; x += 7.5) { c.moveTo(x, -41); c.lineTo(x, -5); }
      c.stroke(); c.restore();
      tomb(); inkIt(c, 2);
      rr(c, -17.5, -6, 35, 6, 1.6); fillInk(c, '#2A8A5A', 1.6);
    }],
    slowProc: [-33, -72, 66, 73, function (c) {
      var pts = [[-30, -10], [-31.5, -24], [-25, -40], [-17, -56], [-9, -66], [0, -69], [9, -66], [17, -56], [25, -40], [31.5, -24], [30, -10], [20, -2], [0, -1], [-20, -2]];
      ellipse(c, -14, -1.5, 8, 3.2); fillInk(c, '#5A5090', 1.4); ellipse(c, 14, -1.5, 8, 3.2); fillInk(c, '#5A5090', 1.4);
      smooth(c, pts); var g = c.createLinearGradient(0, -69, 0, -1); g.addColorStop(0, '#9A8FC2'); g.addColorStop(1, '#6E63A0'); fillInk(c, g, 2);
      ellipse(c, 0, -21, 16, 13); c.fillStyle = 'rgba(205,198,236,.55)'; c.fill();
      ellipse(c, -29, -26, 4.5, 7, 0.3); fillInk(c, '#8A7FB8', 1.3); ellipse(c, 29, -26, 4.5, 7, -0.3); fillInk(c, '#8A7FB8', 1.3);
      c.beginPath(); c.moveTo(-5, -30); c.lineTo(5, -30); c.lineTo(0.8, -22); c.lineTo(5, -14); c.lineTo(-5, -14); c.lineTo(-0.8, -22); c.closePath(); fillInk(c, '#EAE6FA', 1);
      rr(c, -6.5, -32, 13, 2.4, 0.8); fillInk(c, '#5A4A30', 0.9); rr(c, -6.5, -14, 13, 2.4, 0.8); fillInk(c, '#5A4A30', 0.9);
      ellipse(c, -9, -60, 5, 2.4, -0.4); c.fillStyle = 'rgba(255,255,255,.3)'; c.fill();
    }],
    redTape: [-20, -43, 36, 44, function (c) {
      ellipse(c, -9, -1.5, 5.5, 2.4); fillInk(c, '#141C44', 1.2); ellipse(c, 4, -1.5, 5.5, 2.4); fillInk(c, '#141C44', 1.2);
      var pts = [[-17, -18], [-15, -31], [-6, -38], [4, -36], [11, -27], [12, -12], [6, -3], [-8, -3], [-15, -8]];
      smooth(c, pts); var g = c.createLinearGradient(0, -38, 0, -3); g.addColorStop(0, '#3A4A9A'); g.addColorStop(1, '#1E2A66'); c.fillStyle = g; c.fill();
      c.save(); smooth(c, pts); c.clip();
      c.beginPath(); c.moveTo(-20, -30); c.lineTo(14, -10); c.lineWidth = 6.2; c.strokeStyle = INK; c.stroke(); c.lineWidth = 4; c.strokeStyle = '#E0302A'; c.stroke();
      c.restore();
      smooth(c, pts); inkIt(c, 2);
      ellipse(c, -6, -40.5, 3.6, 2.4, -0.5); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.8; c.strokeStyle = '#E0302A'; c.stroke();
      ellipse(c, 0.5, -40.5, 3.6, 2.4, 0.5); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.8; c.strokeStyle = '#E0302A'; c.stroke();
    }],
    redTapeShield: [-17, -17, 34, 34, function (c) {
      function oct(r) { c.beginPath(); for (var i = 0; i < 8; i++) { var a = Math.PI / 8 + i * Math.PI / 4; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); }
      oct(15); fillInk(c, '#F0503C', 2);
      oct(11.5); c.lineWidth = 1.8; c.strokeStyle = '#fff'; c.stroke();
      rr(c, -1.7, -8, 3.4, 10, 1.4); fillInk(c, '#fff', 0.8); circle(c, 0, 5.6, 1.9); fillInk(c, '#fff', 0.8);
    }],
    quickFix: [-11, -15, 22, 15, function (c) {
      function strip() {
        c.beginPath(); c.moveTo(-9, -12.5);
        for (var i = 0; i < 6; i++) c.lineTo(i % 2 ? -9 : -7.4, -12.5 + i * 1.3);
        c.lineTo(-9, -5); c.lineTo(7, -5); c.quadraticCurveTo(10.5, -6, 9.5, -9.5); c.quadraticCurveTo(9, -12.8, 6.5, -12.5); c.closePath();
      }
      strip(); c.fillStyle = '#B9C0CC'; c.fill();
      c.save(); strip(); c.clip(); c.strokeStyle = '#97A0AE'; c.lineWidth = 1.2; c.beginPath();
      for (var x = -14; x < 12; x += 3.2) { c.moveTo(x, -4); c.lineTo(x + 8, -14); } c.stroke(); c.restore();
      strip(); inkIt(c, 1.4);
      ellipse(c, 6.8, -9, 1.8, 2.2); c.lineWidth = 0.8; c.strokeStyle = INK; c.stroke();
    }],
    // Vendor Lock's padlock body (the shackle, eyes, legs and chain are live): brass, a blue key plate, a keyhole mouth
    vendorLock: [-21, -41, 42, 37, function (c) {
      rr(c, -18.5, -38.5, 37, 32, 7.5);
      var g = c.createLinearGradient(0, -38.5, 0, -6.5); g.addColorStop(0, '#FFE45C'); g.addColorStop(0.55, YELLOW); g.addColorStop(1, '#D9A90F');
      c.fillStyle = g; c.fill();
      c.save(); rr(c, -18.5, -38.5, 37, 32, 7.5); c.clip();
      c.fillStyle = 'rgba(160,110,10,.35)'; c.fillRect(-19, -12.5, 38, 7);
      c.fillStyle = 'rgba(255,255,255,.45)'; rr(c, -15.5, -35.5, 5, 18, 2.5); c.fill();
      c.restore();
      rr(c, -18.5, -38.5, 37, 32, 7.5); inkIt(c, 2.2);
      // the key plate and its rivets
      rr(c, -7.5, -25.5, 15, 17, 4); fillInk(c, BLUE, 1.3);
      [[-14.5, -34.5], [14.5, -34.5], [-14.5, -10.5], [14.5, -10.5]].forEach(function (p) { circle(c, p[0], p[1], 1.3); fillInk(c, '#E8B92A', 0.7); });
      // the keyhole (its mouth)
      circle(c, 0, -19.5, 3.6); c.fillStyle = INK; c.fill();
      c.beginPath(); c.moveTo(-1.9, -18); c.lineTo(1.9, -18); c.lineTo(3, -11.5); c.lineTo(-3, -11.5); c.closePath(); c.fill();
      circle(c, -1, -20.6, 0.9); c.fillStyle = 'rgba(255,255,255,.55)'; c.fill();
    }],
    techDebt: [-82, -126, 164, 128, function (c, R) {
      var i, k;
      for (i = 0; i < 9; i++) {
        var x0 = -60 + R() * 120, dir = x0 < 0 ? -1 : 1;
        c.beginPath(); c.moveTo(x0, -10); c.bezierCurveTo(x0 + dir * 10, -2, x0 + dir * 16, -4, x0 + dir * (18 + R() * 8), 0);
        c.lineWidth = 5.2; c.strokeStyle = INK; c.stroke(); c.lineWidth = 3; c.strokeStyle = R() < 0.5 ? '#5A3A22' : '#3B2614'; c.stroke();
      }
      var pts = [];
      for (i = 0; i <= 16; i++) { var a = Math.PI + i / 16 * Math.PI, rj = 1 + (R() - 0.5) * 0.12; pts.push([Math.cos(a) * 72 * rj, -6 + Math.sin(a) * 110 * rj]); }
      pts.push([66, -1]); pts.push([0, 0]); pts.push([-66, -1]);
      smooth(c, pts); c.fillStyle = '#2B1B1F'; c.fill();
      c.save(); smooth(c, pts); c.clip();
      var cols = ['#5A3A22', '#6B4A2E', '#3B2614', '#7A5233', '#111', '#555', '#4A3020', '#8A5B36'];
      for (i = 0; i < 24; i++) {
        var col = i === 7 ? '#8A2A66' : i === 15 ? '#1F7F8F' : cols[i % cols.length], x1 = -70 + R() * 140, y1 = -110 + R() * 110, x2 = -70 + R() * 140, y2 = -110 + R() * 110;
        c.beginPath(); c.moveTo(x1, y1); c.bezierCurveTo(x1 + (R() - 0.5) * 60, y1 + (R() - 0.5) * 60, x2 + (R() - 0.5) * 60, y2 + (R() - 0.5) * 60, x2, y2);
        var lw = col === '#111' || col === '#555' || i === 7 || i === 15 ? 1.6 : 2.6 + R() * 2.2;
        c.lineWidth = lw + 1.6; c.strokeStyle = 'rgba(17,17,17,.8)'; c.stroke(); c.lineWidth = lw; c.strokeStyle = col; c.stroke();
      }
      c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(-80, -30, 160, 30);
      c.restore();
      smooth(c, pts); inkIt(c, 2.6);
      // gear-teeth mouth
      rr(c, -27, -45, 54, 15, 4); fillInk(c, '#120A0C', 1.8);
      for (k = 0; k < 7; k++) { rr(c, -24 + k * 7, -45, 5, 4.2, 0.8); fillInk(c, '#C8C2B8', 0.8); rr(c, -21 + k * 7, -34.2, 5, 4.2, 0.8); if (k < 6) fillInk(c, '#A8A296', 0.8); }
      // root brow
      c.beginPath(); c.moveTo(-42, -74); c.quadraticCurveTo(-14, -90, 0, -80); c.quadraticCurveTo(16, -90, 40, -76);
      c.lineWidth = 9; c.strokeStyle = INK; c.stroke(); c.lineWidth = 6; c.strokeStyle = '#5A3A22'; c.stroke();
      c.lineWidth = 1; c.strokeStyle = '#7A5233'; c.stroke();
    }]
  };
  var BOSS_GEARS = [[0, -100, 18, 12, 1], [-52, -60, 11, 9, -1], [54, -64, 10, 8, -1], [-38, -16, 9, 8, 1], [44, -14, 8, 7, 1]];

  /* ---------------- backdrop layers ---------------- */
  function paintSky(c, dusk) {
    var g = c.createLinearGradient(0, 0, 0, 150);
    if (dusk) { g.addColorStop(0, '#3B2A7A'); g.addColorStop(0.55, '#8A5BD6'); g.addColorStop(1, '#FFB7DC'); }
    else { g.addColorStop(0, '#2E7BE6'); g.addColorStop(0.55, '#5FB4F2'); g.addColorStop(1, '#C9ECFF'); }
    c.fillStyle = g; c.fillRect(0, 0, 384, 150);
    var sx = 300, sy = dusk ? 112 : 30, rg = c.createRadialGradient(sx, sy, 2, sx, sy, 60);
    rg.addColorStop(0, dusk ? 'rgba(255,214,150,.9)' : 'rgba(255,255,255,.95)'); rg.addColorStop(0.25, dusk ? 'rgba(255,190,170,.45)' : 'rgba(255,255,255,.45)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = rg; c.fillRect(sx - 60, sy - 60, 120, 120);
    var R = rng(dusk ? 404 : 101);
    for (var i = 0; i < 5; i++) { star4(c, 20 + R() * 340, 8 + R() * 70, 2 + R() * 3); c.fillStyle = 'rgba(255,255,255,.55)'; c.fill(); }
    if (dusk) for (i = 0; i < 18; i++) { circle(c, R() * 384, R() * 60, 0.4 + R() * 0.5); c.fillStyle = 'rgba(255,255,255,.7)'; c.fill(); }
  }
  function paintClouds(c, dusk) {
    var R = rng(dusk ? 211 : 207);
    for (var i = 0; i < 7; i++) {
      var cx = 14 + i * 73 + R() * 28, cy = 16 + R() * 46, n = 4 + Math.floor(R() * 3), circ = [], top = 1e9, bot = -1e9;
      for (var j = 0; j < n; j++) {
        var r = 10 + R() * 12, x = cx + (j - (n - 1) / 2) * 13 + R() * 5, y = cy + (R() - 0.5) * 6 - (j > 0 && j < n - 1 ? 5 : 0) + (22 - r) * 0.45;
        circ.push([x, y, r]); top = Math.min(top, y - r); bot = Math.max(bot, y + r * 0.55);
      }
      [0, -512, 512].forEach(function (off) {
        var lo = cx - n * 9 - 24 + off, hi = cx + n * 9 + 24 + off;
        if (hi < 0 || lo > 512) return;
        function path() { c.beginPath(); circ.forEach(function (q) { c.moveTo(q[0] + off + q[2], q[1]); c.arc(q[0] + off, q[1], q[2], 0, TAU); }); }
        c.save(); c.beginPath(); c.rect(-40 + off, -10, 600, bot + 10); c.clip();
        path(); c.fillStyle = dusk ? '#D58CC4' : '#FFB7DC'; c.fill();
        c.save(); path(); c.clip(); c.fillStyle = dusk ? '#8E6CC8' : '#C9A7F5'; c.fillRect(off - 60, top + (bot - top) * 0.6, 700, 60); c.restore();
        c.lineWidth = 2.2; c.strokeStyle = dusk ? 'rgba(255,220,240,.8)' : '#FFF2FA';
        circ.forEach(function (q) { c.beginPath(); c.arc(q[0] + off, q[1], q[2] * 0.84, Math.PI * 1.18, Math.PI * 1.8); c.stroke(); });
        c.restore();
      });
    }
  }
  function tower(c, x, base, w, h, segs, R, dusk) {
    var sh = h / segs, ww, j, y0;
    for (j = 0; j < segs; j++) {
      ww = w * (1 - 0.09 * j); y0 = base - (j + 1) * sh;
      var g = c.createLinearGradient(x - ww / 2, 0, x + ww / 2, 0);
      g.addColorStop(0, dusk ? '#8FA3EE' : '#7FE6FA'); g.addColorStop(0.35, dusk ? '#6A7CD8' : '#3DD6F5'); g.addColorStop(1, dusk ? '#33408C' : '#1596D6');
      rr(c, x - ww / 2, y0, ww, sh + 1, 4); c.fillStyle = g; c.fill();
      c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(x - ww / 2 + ww * 0.18, y0 + 2, ww * 0.12, sh - 3);
      c.fillStyle = 'rgba(255,255,255,.28)'; for (var k = 0; k < 2; k++) c.fillRect(x - ww / 2 + 2, y0 + sh * (0.3 + 0.35 * k), ww - 4, 0.8);
      ellipse(c, x, y0 + sh, ww / 2 + 1.2, 2); c.fillStyle = dusk ? '#C2489A' : '#FF4FB3'; c.fill();
    }
    var top = base - h;
    ww = w * (1 - 0.09 * segs);
    if (R() < 0.5) { c.beginPath(); c.arc(x, top, ww / 2, Math.PI, 0); c.fillStyle = dusk ? '#6A7CD8' : '#3DD6F5'; c.fill(); top -= ww / 2; }
    else { c.beginPath(); c.moveTo(x - ww / 2.6, top); c.lineTo(x, top - 16); c.lineTo(x + ww / 2.6, top); c.closePath(); c.fillStyle = dusk ? '#C2489A' : '#FF4FB3'; c.fill(); top -= 16; }
    var og = c.createRadialGradient(x, top - 2, 0.5, x, top - 2, 7);
    og.addColorStop(0, 'rgba(255,255,255,1)'); og.addColorStop(0.35, dusk ? 'rgba(255,200,240,.6)' : 'rgba(200,250,255,.6)'); og.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = og; c.fillRect(x - 7, top - 9, 14, 14);
  }
  function paintTowers(c, dusk) {
    var R = rng(dusk ? 333 : 331), x = 0;
    c.fillStyle = dusk ? '#7E6EC0' : '#9FD3F7';
    while (x < 640) {
      var w = Math.min(640 - x, 14 + R() * 26), h = 16 + R() * 34;
      if (R() < 0.35) { c.beginPath(); c.arc(x + w / 2, 140 - h, w / 2, Math.PI, 0); c.fill(); }
      c.fillRect(x, 140 - h, w + 0.5, h); x += w;
    }
    for (var i = 0; i < 9; i++) {
      var tx = 24 + i * 70 + R() * 26, tw = 18 + R() * 16, th = 60 + R() * 70, segs = 3 + Math.floor(R() * 3), seed = R() * 1e6;
      [0, -640, 640].forEach(function (off) {
        if (tx + off + tw < -10 || tx + off - tw > 650) return;
        tower(c, tx + off, 140, tw, th, segs, rng(seed), dusk);
        if (dusk) {
          var Rr = rng(seed + 7);
          for (var k = 0; k < 3; k++) {
            var y = 140 - th * (0.2 + 0.25 * k);
            c.beginPath(); c.moveTo(tx + off - tw / 2 - 2, y); c.bezierCurveTo(tx + off - tw / 4, y + 8, tx + off + tw / 4, y - 8 + Rr() * 4, tx + off + tw / 2 + 2, y + 4);
            c.lineWidth = 2.2; c.strokeStyle = '#4A2E22'; c.stroke();
          }
        }
      });
    }
    c.fillStyle = dusk ? 'rgba(80,50,140,.32)' : 'rgba(191,233,255,.35)'; c.fillRect(0, 0, 640, 140);
  }
  function paintMid(c, n, dusk, MH, info) {
    var R = rng(500 + n * 17 + (dusk ? 3 : 0)), canalTop = MH - (n === 3 ? 34 : 22), quay = canalTop - 9, i;
    info.canalTop = canalTop; info.falls = []; info.sparkles = [];
    var flowers = dusk ? ['#9A9AA8', '#C0C0CC', '#7E7E8C'] : ['#E83BA6', '#FF8FCF', '#FFF2FA'];
    // terraces with waterfalls (behind the arches)
    var fallX = n === 3 ? [24, 120, 216, 312, 408, 504, 600, 696] : [250, 560];
    fallX.forEach(function (fx2) {
      var tw = 38, top = quay - 50;
      rr(c, fx2 - tw / 2, top, tw, 50, 3); c.fillStyle = dusk ? '#BFAFD0' : '#F2E6F5'; c.fill(); inkIt(c, 1.3);
      for (var k = 0; k < 3; k++) { c.fillStyle = dusk ? '#A86AA0' : '#FF8FCF'; c.fillRect(fx2 - tw / 2 + 0.6, top + 8 + k * 14, tw - 1.2, 3); }
      rr(c, fx2 - tw / 2 - 3, top - 4, tw + 6, 5, 2); c.fillStyle = dusk ? '#9A8AB8' : '#FFD9EE'; c.fill(); inkIt(c, 1.2);
      info.falls.push({ x: fx2, top: top + 2, bottom: canalTop + 6, w: 14 });
    });
    // pink arches with pennants and no sign
    [120, 384, 650].forEach(function (ax, idx) {
      var w = 66, h = 58, top = quay - h, r = w / 2;
      c.beginPath(); c.moveTo(ax - r, quay); c.lineTo(ax - r, top + r); c.arc(ax, top + r, r, Math.PI, 0); c.lineTo(ax + r, quay);
      c.lineTo(ax + r - 10, quay); c.lineTo(ax + r - 10, top + r); c.arc(ax, top + r, r - 10, 0, Math.PI, true); c.lineTo(ax - r + 10, quay); c.closePath();
      c.fillStyle = dusk ? '#B86AA8' : '#FF8FCF'; c.fill(); inkIt(c, 1.4);
      c.beginPath(); c.arc(ax, top + r, r - 12, Math.PI, 0); c.lineWidth = 1.6; c.strokeStyle = '#fff'; c.stroke();
      c.beginPath(); c.moveTo(ax - 4.5, top - 1); c.lineTo(ax + 4.5, top - 1); c.lineTo(ax + 3, top + 9); c.lineTo(ax - 3, top + 9); c.closePath(); fillInk(c, dusk ? '#8A1F66' : MAGENTA, 1.1);
      [ax - r + 5, ax + r - 5].forEach(function (px2, k) {
        c.beginPath(); c.moveTo(px2, top + r - 4); c.lineTo(px2, top + r - 26); c.lineWidth = 1; c.strokeStyle = INK; c.stroke();
        c.beginPath(); c.moveTo(px2, top + r - 26); c.lineTo(px2 + 11, top + r - 23 + (k + idx) % 2); c.lineTo(px2, top + r - 19); c.closePath(); fillInk(c, dusk ? '#8A1F66' : MAGENTA, 0.8);
      });
    });
    // hedges with flowers along the quay
    var dense = n === 2 ? 1.8 : 1, hy = quay - (n === 2 ? 15 : 12);
    for (var hx = -10; hx < 790; hx += 9 + R() * 7) {
      var r = (n === 2 ? 6 : 5) + R() * 3;
      circle(c, hx, hy + 6 - r * 0.4, r); c.fillStyle = dusk ? '#2E6B48' : '#3FA650'; c.fill();
    }
    c.fillStyle = dusk ? '#173D2A' : '#1F6B3A'; c.fillRect(-10, hy + 4, 790, quay - hy - 4);
    for (i = 0; i < 120 * dense; i++) { circle(c, R() * 768, hy - 3 + R() * (quay - hy), 0.9 + R() * 0.8); c.fillStyle = flowers[Math.floor(R() * 3)]; c.fill(); }
    if (n === 2) [190, 470, 720].forEach(function (bx) {
      rr(c, bx - 18, quay - 8, 36, 8, 2); fillInk(c, '#C9A487', 1.2);
      for (var k = 0; k < 14; k++) { circle(c, bx - 15 + R() * 30, quay - 9 - R() * 6, 1.6); c.fillStyle = flowers[k % 2]; c.fill(); }
    });
    // quay wall
    c.fillStyle = dusk ? '#8F8AA6' : '#B9C0CC'; c.fillRect(-10, quay, 790, 2.2);
    c.fillStyle = dusk ? '#6A6680' : '#8E97A6'; c.fillRect(-10, quay + 2.2, 790, canalTop - quay - 2.2);
    c.fillStyle = INK; c.fillRect(-10, quay + 1.6, 790, 1.2);
    c.strokeStyle = 'rgba(17,17,17,.35)'; c.lineWidth = 0.6; c.beginPath();
    for (i = 0; i < 768; i += 16) { c.moveTo(i, quay + 3); c.lineTo(i, canalTop); }
    c.stroke();
    // canal
    var g = c.createLinearGradient(0, canalTop, 0, MH);
    g.addColorStop(0, dusk ? '#5A6FD0' : '#23C9E8'); g.addColorStop(1, dusk ? '#2A3A8A' : '#1578C9');
    c.fillStyle = g; c.fillRect(-10, canalTop, 790, MH - canalTop);
    c.fillStyle = dusk ? 'rgba(255,170,220,.22)' : 'rgba(255,143,207,.25)'; c.fillRect(-10, canalTop, 790, 3);
    c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; c.beginPath();
    for (i = 0; i < 46; i++) { var wx = R() * 768, wy = canalTop + 4 + R() * (MH - canalTop - 6), wl = 4 + R() * 7; c.moveTo(wx, wy); c.lineTo(wx + wl, wy); }
    c.stroke();
    // waterfalls into the canal
    info.falls.forEach(function (f) {
      var fg = c.createLinearGradient(0, f.top, 0, f.bottom); fg.addColorStop(0, '#fff'); fg.addColorStop(1, dusk ? '#9FB0F0' : '#8FE9FF');
      rr(c, f.x - f.w / 2, f.top, f.w, f.bottom - f.top, 2); c.fillStyle = fg; c.fill();
      c.strokeStyle = 'rgba(21,120,201,.45)'; c.lineWidth = 0.8; c.beginPath();
      for (var k = -1; k <= 1; k++) { c.moveTo(f.x + k * 4, f.top + 3); c.lineTo(f.x + k * 4, f.bottom - 4); } c.stroke();
      for (k = 0; k < 6; k++) { circle(c, f.x - 9 + k * 3.6, f.bottom - 1 + (k % 2) * 1.5, 2 + (k % 3) * 0.9); c.fillStyle = '#fff'; c.fill(); }
    });
    if (n === 3) { var mg = c.createLinearGradient(0, canalTop - 26, 0, canalTop + 10); mg.addColorStop(0, 'rgba(255,255,255,0)'); mg.addColorStop(0.6, 'rgba(255,255,255,.15)'); mg.addColorStop(1, 'rgba(255,255,255,.04)'); c.fillStyle = mg; c.fillRect(-10, canalTop - 26, 790, 36); }
    if (dusk) for (i = 0; i < 10; i++) {
      var rx = R() * 768; c.beginPath(); c.moveTo(rx, quay + 1); c.bezierCurveTo(rx + 6, quay + 8, rx - 4, canalTop - 2, rx + 8, canalTop + 4);
      c.lineWidth = 2.4; c.strokeStyle = '#3B2614'; c.stroke();
    }
    for (i = 0; i < 6; i++) info.sparkles.push([R() * 768, canalTop + 4 + R() * (MH - canalTop - 8), R() * TAU]);
  }
  function paintGround(c, dusk, n) {
    var rows = [0, 8, 18, 30, 44, 60, 78, 90], sk = 0.35, r, j;
    c.fillStyle = dusk ? '#D9BFC4' : '#F3D9C9'; c.fillRect(0, 0, 512, 90);
    for (r = 0; r < rows.length - 1; r++) for (j = -3; j < 17; j++) {
      if ((r + j) % 2) continue;
      var y0 = rows[r], y1 = rows[r + 1], x0 = j * 32;
      c.beginPath(); c.moveTo(x0 + y0 * sk, y0); c.lineTo(x0 + 32 + y0 * sk, y0); c.lineTo(x0 + 32 + y1 * sk, y1); c.lineTo(x0 + y1 * sk, y1); c.closePath();
      c.fillStyle = dusk ? 'rgba(180,150,200,.45)' : '#E6D4F0'; c.fill();
    }
    c.strokeStyle = dusk ? '#B898A8' : '#D9B8C8'; c.lineWidth = 1; c.beginPath();
    for (r = 1; r < rows.length - 1; r++) { c.moveTo(0, rows[r]); c.lineTo(512, rows[r]); }
    for (j = -3; j < 17; j++) { c.moveTo(j * 32, 0); c.lineTo(j * 32 + 90 * sk, 90); }
    c.stroke();
    // a few soft inlaid tiles at uneven spots, a shade darker than the floor (no blue, no outline), shifted per stage
    // (the old row of four cyan diamonds every 128 u landed on the same screen spots at every wave lock, since the locks
    // are 384 u apart, and read as fixed markers)
    [[52, 24], [231, 50], [397, 35]].forEach(function (q) {
      var dx = mod(q[0] + (n || 0) * 149, 512) + q[1] * sk, dy = q[1];
      [0, -512].forEach(function (off) {
        c.beginPath(); c.moveTo(dx + off, dy - 3); c.lineTo(dx + off + 5.5, dy); c.lineTo(dx + off, dy + 3); c.lineTo(dx + off - 5.5, dy); c.closePath();
        c.fillStyle = dusk ? 'rgba(150,110,150,.35)' : 'rgba(205,170,190,.55)'; c.fill();
      });
    });
    if (dusk) {
      var R = rng(919); c.strokeStyle = 'rgba(17,17,17,.55)'; c.lineWidth = 0.8;
      for (j = 0; j < 9; j++) { var cx = R() * 512, cy = 6 + R() * 70; c.beginPath(); c.moveTo(cx, cy); for (var k = 0; k < 4; k++) { cx += 3 + R() * 6; cy += (R() - 0.5) * 6; c.lineTo(cx, cy); } c.stroke(); }
      c.fillStyle = 'rgba(59,42,122,.16)'; c.fillRect(0, 0, 512, 90);
    }
    c.fillStyle = '#FFF2FA'; c.fillRect(0, 0, 512, 3.2);
    c.fillStyle = 'rgba(17,17,17,.12)'; c.fillRect(0, 3.2, 512, 2);
    c.fillStyle = INK; c.fillRect(0, 0, 512, 1.5);
  }
  function paintFore(c, dusk) {
    var R = rng(dusk ? 77 : 71), i, x;
    function at(fn, x0, span) { fn(x0); if (x0 < span) fn(x0 + 512); if (x0 > 512 - span) fn(x0 - 512); }
    for (x = 0; x < 512; x += 22 + R() * 16) {
      var r = 8 + R() * 6, xx = x;
      at(function (q) { ellipse(c, q, 18 + r * 0.25, r, r * 0.8); fillInk(c, dusk ? '#4A4F5E' : '#5B6272', 1.5); }, xx, 20);
    }
    for (i = 0; i < 26; i++) {
      var lx = R() * 512, ly = 9 + R() * 7, a = (R() - 0.5) * 1.6;
      at(function (q) { ellipse(c, q, ly, 2.4, 6, a); fillInk(c, dusk ? '#2E6B48' : '#3FA650', 1.1); }, lx, 10);
    }
    var cols = dusk ? ['#9A9AA8', '#C0C0CC'] : ['#E83BA6', '#FF8FCF'];
    for (i = 0; i < 18; i++) {
      var fx2 = R() * 512, fy = 6 + R() * 8, col = cols[i % 2], s = 2.6 + R() * 1.2;
      at(function (q) {
        for (var p = 0; p < 5; p++) { var a2 = p * TAU / 5; circle(c, q + Math.cos(a2) * s * 0.75, fy + Math.sin(a2) * s * 0.75, s * 0.6); fillInk(c, col, 0.7); }
        circle(c, q, fy, s * 0.42); fillInk(c, dusk ? '#BBB07A' : YELLOW, 0.6);
      }, fx2, 8);
    }
  }
  function paintArch(c, sign) {
    [-46, 46].forEach(function (px2) {
      c.fillStyle = '#8E97A6'; c.fillRect(px2 - 8, -72, 16, 72); c.fillStyle = '#5E6675'; c.fillRect(px2 + 3, -72, 5, 72);
      c.strokeStyle = INK; c.lineWidth = 0.7; c.beginPath();
      for (var y = -62, k = 0; y < 0; y += 10, k++) { c.moveTo(px2 - 8, y); c.lineTo(px2 + 8, y); var vx = px2 + (k % 2 ? -2 : 3); c.moveTo(vx, y); c.lineTo(vx, y + 10); }
      c.stroke();
      c.beginPath(); c.rect(px2 - 8, -72, 16, 72); inkIt(c, 1.5);
      c.fillStyle = '#3FA650'; for (k = 0; k < 5; k++) { ellipse(c, px2 - 7 + (k % 2) * 3, -58 + k * 11, 2, 3.4, 0.5); c.fill(); }
      rr(c, px2 - 11, -4, 22, 4, 1); fillInk(c, '#7A8292', 1.2);
    });
    rr(c, -60, -94, 120, 24, 2); fillInk(c, '#9AA3B2', 1.8);
    c.fillStyle = '#6E7686'; c.fillRect(-59, -75, 118, 4);
    rr(c, -64, -98, 128, 6, 2); fillInk(c, '#B9C0CC', 1.5);
    c.font = '400 15px ' + DISPLAY; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 2.6; c.strokeStyle = INK; c.strokeText(sign, 0, -82.5); c.fillStyle = '#FFF8E7'; c.fillText(sign, 0, -82.5);
  }

  /* ---------------- the art object ---------------- */
  function create(opts) {
    opts = opts || {};
    var text = typeof opts.text === 'function' ? opts.text : function (k) { return JG.text ? JG.text(k) : k; };
    var image = null, sheet = null, sets = {}, texs = {}, flashes = {}, widths = {}, cachePx = 0, counter = { drawImage: 0 };
    var lastStats = { drawImage: 0, layers: 0, textures: 0, cachePx: 0 }, lastLabels = [], lastBodies = [];
    function T(k) { var v = text(k); return v == null ? '' : String(v); }
    function word(i) { return T('brawl.hits.' + (((i % 3) + 3) % 3)); }
    function signText() { return T('brawl.sign'); }
    function roster(type) {
      var C = JG.brawlCore, R = C && C.ROSTER && C.ROSTER[type];
      if (R) return R;
      var s = SIZES[type] || [40, 44];
      return { id: type, nameKey: 'brawl.monsters.' + type, w: s[0], h: s[1], boss: type === 'techDebt' };
    }
    function stageKey(n) { var C = JG.brawlCore, S = C && C.STAGES && C.STAGES[n - 1]; return S ? S.nameKey : 'brawl.stages.' + (STAGE_IDS[n - 1] || 'gate'); }
    function fontsReady() { try { return typeof document === 'undefined' || !document.fonts || document.fonts.check('15px Bangers'); } catch (e) { return true; } }
    function minPx(px, view) { return Math.max(px, view && view.css ? 10 / view.css : 0); }
    function font(weight, px, fam, view) { return weight + ' ' + minPx(px, view).toFixed(2) + 'px ' + fam; }
    function di(ctx, img, a, b, c2, d, e, f, g, h) {
      counter.drawImage++;
      if (e === undefined) ctx.drawImage(img, a, b, c2, d); else ctx.drawImage(img, a, b, c2, d, e, f, g, h);
    }
    function drawTex(ctx, tx) { if (tx) di(ctx, tx.c, tx.x0, tx.y0, tx.w, tx.h); }
    // the hit flash: a full white silhouette only for small monsters; large ones and the boss get a light tint
    // (photosensitivity: a big white area must not strobe; the core also limits onsets to 3 a second)
    var flashA = 1;
    function flashAlpha(f) { var R = roster(f.type), w = f.w || R.w; return f.boss || R.boss ? 0.35 : w >= 46 ? 0.5 : 1; }
    function drawFlash(ctx, tx) { if (!tx) return; var ga = ctx.globalAlpha; ctx.globalAlpha = ga * flashA; drawTex(ctx, tx); ctx.globalAlpha = ga; }
    function outlined(ctx, s, x, y, fill, lw, stroke) {
      ctx.lineJoin = 'round'; ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke || INK; ctx.strokeText(s, x, y);
      ctx.fillStyle = fill; ctx.fillText(s, x, y);
    }
    function measure(ctx, s) { var k = ctx.font + '|' + s, w = widths[k]; if (w === undefined) { w = widths[k] = ctx.measureText(s).width; } return w; }
    function setPx(view) {
      var px = clamp(Math.round((view.scale || 2) * 2) / 2, 1, 3);
      if (px !== cachePx) { cachePx = px; sets = {}; texs = {}; flashes = {}; }
      return px;
    }
    function tex(type) {
      var k = type, t = texs[k];
      if (t === undefined) {
        var d = TEX[type]; if (!d) return (texs[k] = null);
        t = texs[k] = bake(d[0], d[1], d[2], d[3], cachePx, function (c) { d[4](c, rng(7000 + type.length * 131 + type.charCodeAt(0))); });
      }
      return t;
    }
    function flashTex(type) {
      var t = flashes[type];
      if (t === undefined) {
        var s = tex(type); if (!s) return (flashes[type] = null);
        t = flashes[type] = bake(s.x0, s.y0, s.w, s.h, cachePx, function (c) {
          c.drawImage(s.c, s.x0, s.y0, s.w, s.h); c.globalCompositeOperation = 'source-in'; c.fillStyle = '#fff'; c.fillRect(s.x0, s.y0, s.w, s.h);
        });
      }
      return t;
    }
    /** the backdrop set for stage n (bright: the stage 4 layout in day colours, for the crossfade) */
    function layers(n, bright) {
      n = n >= 1 && n <= 4 ? n : 1;
      var dusk = n === 4 && !bright, key = n + (dusk ? 'd' : 'b') + (n === 1 && !fontsReady() ? 'x' : '');
      var L = sets[key];
      if (L) return L;
      for (var k in sets) if (k.charAt(0) !== String(n)) delete sets[k];
      var MH = 120, info = {};
      L = sets[key] = {
        sky: bake(0, 0, 384, 150, cachePx, function (c) { paintSky(c, dusk); }),
        clouds: bake(0, 0, 512, 92, cachePx, function (c) { paintClouds(c, dusk); }),
        towers: bake(0, 0, 640, 140, cachePx, function (c) { paintTowers(c, dusk); }),
        mid: bake(0, 0, 768, MH, cachePx, function (c) { paintMid(c, n, dusk, MH, info); }),
        ground: bake(0, 0, 512, 90, cachePx, function (c) { paintGround(c, dusk, n); }),
        fore: bake(0, 0, 512, 18, cachePx, function (c) { paintFore(c, dusk); }),
        arch: n === 1 ? bake(-66, -100, 132, 101, cachePx, function (c) { paintArch(c, signText()); }) : null,
        info: info, MH: MH, dusk: dusk
      };
      return L;
    }
    function strip(ctx, img, off, period, y, w, h, vw) {
      var x = -mod(off, period);
      for (; x < vw; x += period) di(ctx, img.c, x, y, w + 0.05, h);
    }
    function backdrop(ctx, L, camX, t, view, hi, alpha) {
      var vw = view.w, mid = L.mid, i;
      if (alpha !== undefined) ctx.globalAlpha = alpha;
      di(ctx, L.sky.c, 0, 0, Math.max(384, vw), 150);
      strip(ctx, L.clouds, camX * 0.08 + (hi ? t * 2 : 0), 512, 0, 512, 92, vw);
      strip(ctx, L.towers, camX * 0.25, 640, 10, 640, 140, vw);
      var moff = mod(camX * 0.55, 768);
      strip(ctx, mid, camX * 0.55, 768, 150 - L.MH, 768, L.MH, vw);
      if (hi) {
        var y0 = 150 - L.MH;
        ctx.lineCap = 'round';
        L.info.falls.forEach(function (f) {
          for (var c = -1; c <= 1; c++) {
            var x = f.x - moff + c * 768; if (x < -10 || x > vw + 10) continue;
            ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.3; ctx.beginPath();
            for (var k = 0; k < 3; k++) {
              var len = f.bottom - f.top - 8, yy = y0 + f.top + mod(t * 55 + k * 17 + f.x, len);
              ctx.moveTo(x - 4 + k * 4, yy); ctx.lineTo(x - 4 + k * 4, Math.min(y0 + f.bottom - 3, yy + 7));
            }
            ctx.stroke();
          }
        });
        for (i = 0; i < L.info.sparkles.length; i++) {
          var s = L.info.sparkles[i], sx = mod(s[0] - moff, 768), a = 0.5 + 0.5 * Math.sin(t * 4 + s[2]);
          if (sx > vw + 4) continue;
          star4(ctx, sx, y0 + s[1], 1 + a * 1.8); ctx.fillStyle = 'rgba(255,255,255,' + (0.3 + 0.7 * a).toFixed(2) + ')'; ctx.fill();
        }
      }
      strip(ctx, L.ground, camX, 512, 150, 512, 90, vw);
      if (L.arch) { var ax = 260 - camX; if (ax > -70 && ax < vw + 70) di(ctx, L.arch.c, ax - 66, 150 - 100, 132, 101); }
      if (alpha !== undefined) ctx.globalAlpha = 1;
    }
    function foreground(ctx, L, camX, view, alpha) {
      if (alpha !== undefined) ctx.globalAlpha = alpha;
      strip(ctx, L.fore, camX * 1.25, 512, 222, 512, 18, view.w);
      if (alpha !== undefined) ctx.globalAlpha = 1;
    }

    /* ----- monsters ----- */
    function eyeMode(f, def) {
      var a = f.act;
      if (a === 'ko') return 'ko';
      if (a === 'hurt' || a === 'down') return 'hurt';
      if (a === 'dizzy') return 'dizzy';
      if (a === 'tele' || a === 'attack') return 'angry';
      return def || 'open';
    }
    function foeBody(ctx, f, s) {
      var type = f.type, t = s.t, a = f.act, aT = f.actT || 0, mode = s.mode, look = s.look, flash = f.flash > 0, i, tx;
      flashA = flash ? flashAlpha(f) : 1;
      var walking = a === 'walk', ph = t * 9 + f.id;
      if (type === 'oldFields') {
        tx = tex('oldFields'); var ft = flash ? flashTex('oldFields') : null, d1 = 0;
        for (i = 0; i < 6; i++) {
          var dx = 2 * Math.sin(3 * t + 0.9 * i);
          if (i < 2 && a === 'tele') dx -= 6 * ease(aT / 12);
          if (i < 2 && a === 'attack') dx += 22 * ease(aT < 8 ? aT / 8 : 1 - (aT - 12) / 12);
          if (i === 1) d1 = dx;
          var sy0 = (ROWY(i) - 1.6 - tx.y0) * tx.px;
          di(ctx, tx.c, 0, sy0, tx.c.width, 9.2 * tx.px, tx.x0 + dx, ROWY(i) - 1.6, tx.w, 9.2);
          if (ft) { var ga0 = ctx.globalAlpha; ctx.globalAlpha = ga0 * flashA; di(ctx, ft.c, 0, sy0, ft.c.width, 9.2 * ft.px, ft.x0 + dx, ROWY(i) - 1.6, ft.w, 9.2); ctx.globalAlpha = ga0; }
        }
        var st = walking ? Math.sin(ph) * 3 : 0;
        ctx.fillStyle = INK; ellipse(ctx, -8 + st, -0.6, 4, 1.8); ctx.fill(); ellipse(ctx, 8 - st, -0.6, 4, 1.8); ctx.fill();
        eyes(ctx, [[2 + d1 - 5, ROWY(1) + 3, 3.7, -1], [2 + d1 + 5, ROWY(1) + 3, 3.7, 1]], mode, look, t);
        return;
      }
      if (type === 'unusedAuto') {
        var march = walking ? Math.sin(t * 11 + f.id) : 0;
        [[-6, march], [6, -march]].forEach(function (L) {
          var lift = Math.max(0, L[1]) * 3;
          limb(ctx, [[L[0], -16], [L[0] + L[1] * 2, -3 - lift]], 2.6, '#9AA2B0');
          rr(ctx, L[0] - 4 + L[1] * 2, -3.6 - lift, 8, 3.6, 1); fillInk(ctx, '#4A4F5A', 1);
        });
        var keyS = Math.cos(t * 6); keyS = (keyS < 0 ? -1 : 1) * Math.max(0.15, Math.abs(keyS));
        ctx.save(); ctx.translate(-16, -30); rr(ctx, -2.5, -0.9, 4, 1.8, 0.6); fillInk(ctx, '#C9A20F', 0.7);
        ctx.translate(-4, 0); ctx.scale(keyS, 1); ellipse(ctx, 0, -3.4, 2.4, 3.4); fillInk(ctx, YELLOW, 1); ellipse(ctx, 0, 3.4, 2.4, 3.4); fillInk(ctx, YELLOW, 1); ctx.restore();
        drawTex(ctx, tex('unusedAuto')); if (flash) drawFlash(ctx, flashTex('unusedAuto'));
        var punch = a === 'attack' ? ease(aT < 6 ? aT / 6 : 1 - (aT - 10) / 10) : a === 'tele' ? -0.3 * ease(aT / 10) : 0;
        limb(ctx, [[9, -27], [16 + punch * 14, -27]], 2.4, '#9AA2B0'); rr(ctx, 15 + punch * 14, -30, 5.5, 6, 1.2); fillInk(ctx, '#8E97A6', 1);
        gear(ctx, 0, -20.5, 4.4, 8, t * 2.2, '#9AA2B0', '#5E6675');
        ctx.beginPath(); ctx.moveTo(0, -45.5); ctx.lineTo(0, -51); ctx.lineWidth = 1.2; ctx.strokeStyle = INK; ctx.stroke();
        circle(ctx, 0, -52, 1.9); fillInk(ctx, Math.floor(t * 2.4 + f.id) % 2 ? '#23C9E8' : '#0E5E70', 0.8);
        eyes(ctx, [[-4.6, -33.5, 3.4, -1], [4.6, -33.5, 3.4, 1]], mode, [0.95, -0.25 + 0.15 * Math.sin(t * 0.7 + f.id)], t);
        return;
      }
      if (type === 'messyReports') {
        var ang = a === 'tele' ? aT * aT * 0.004 : (f.x || 0) / 20;
        if (a === 'attack') {
          ctx.strokeStyle = 'rgba(17,17,17,.45)'; ctx.lineWidth = 1.3; ctx.beginPath();
          for (i = 0; i < 3; i++) { var yy = -10 - i * 13 + (i === 1 ? 0 : 2); ctx.moveTo(-24 - i * 3, yy); ctx.lineTo(-38 - i * 4 - (mod(t * 40 + i * 9, 12)), yy); }
          ctx.stroke();
        }
        if (a === 'tele') for (i = 0; i < 3; i++) { var pf = mod(t * 3 + i * 0.33, 1); circle(ctx, -18 - pf * 14, -3 - pf * 6, 2 + pf * 3); ctx.fillStyle = 'rgba(200,180,170,' + (0.6 * (1 - pf)).toFixed(2) + ')'; ctx.fill(); }
        ctx.save(); ctx.translate(0, -23); ctx.rotate(ang); drawTex(ctx, tex('messyReports')); if (flash) drawFlash(ctx, flashTex('messyReports')); ctx.restore();
        eyes(ctx, [[-6.5, -26, 4.8, -1], [6.5, -26, 4.8, 1]], mode, look, t);
        return;
      }
      if (type === 'missingAuto') {
        var wid = a === 'tele' ? 1 + 0.25 * ease(aT / 30) : a === 'attack' ? 1.25 + 0.05 * Math.sin(t * 12) : 1;
        ctx.save(); ctx.translate(0, -24);
        if (a === 'attack') {
          ctx.setLineDash([3, 4]); ctx.lineDashOffset = -t * 40; ctx.strokeStyle = 'rgba(180,107,255,.85)'; ctx.lineWidth = 1.4;
          for (i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(look[0] * 46 + i * 6, look[1] * 46 + i * 8); ctx.quadraticCurveTo(look[0] * 20 - i * 10, look[1] * 20 + i * 4, 0, 0); ctx.stroke(); }
          ctx.setLineDash([]);
        }
        ctx.scale(wid, wid);
        drawTex(ctx, tex('missingAuto'));
        var rc = ['#B46BFF', '#9A52EC', '#7A3BD0', '#55209A', '#2A0B4F'];
        for (i = 0; i < 5; i++) {
          var r = 22 - i * 4;
          ctx.save(); ctx.rotate((i % 2 ? -1 : 1) * t * (1.4 + i * 0.45));
          ctx.setLineDash([r * 0.95, r * 0.5]); ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.lineWidth = 2.4 - i * 0.25; ctx.strokeStyle = rc[i]; ctx.stroke();
          ctx.restore();
        }
        ctx.setLineDash([]);
        circle(ctx, 0, 0, 24.5); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(17,17,17,.55)'; ctx.stroke();
        for (i = 0; i < 4; i++) {
          var p = mod(t * 0.3 + i * 0.25, 1), rad = 27 * (1 - p), an = t * 1.6 + i * TAU / 4 + p * 3;
          ctx.save(); ctx.translate(Math.cos(an) * rad, Math.sin(an) * rad); ctx.rotate(an + p * 4); ctx.globalAlpha = Math.min(1, (1 - p) * 2.2);
          rr(ctx, -2.6, -2.1, 5.2, 4.2, 0.5); fillInk(ctx, i % 2 ? '#FFF8E7' : '#FFE98A', 0.6);
          ctx.beginPath(); ctx.moveTo(-1.6, -0.6); ctx.lineTo(1.6, -0.6); ctx.moveTo(-1.6, 0.9); ctx.lineTo(0.8, 0.9); ctx.lineWidth = 0.4; ctx.stroke();
          ctx.restore();
        }
        circle(ctx, 0, 0, 8); ctx.fillStyle = '#05010C'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = MAGENTA; ctx.stroke();
        if (flash) { circle(ctx, 0, 0, 22); ctx.fillStyle = 'rgba(255,255,255,' + (0.75 * flashA).toFixed(2) + ')'; ctx.fill(); }
        eyes(ctx, [[-3.3, -0.5, 2.9, -1], [3.3, -0.5, 2.9, 1]], mode, look, t);
        ctx.restore();
        return;
      }
      if (type === 'dupRecords') {
        var sc = f.half || f.small ? 0.68 : (f.scale > 0 ? f.scale : 1);
        var hop = walking ? Math.abs(Math.sin(t * 7 + f.id)) * 5 : a === 'attack' ? Math.sin(clamp(aT / 16, 0, 1) * Math.PI) * 10 : 0;
        ctx.save(); ctx.scale(sc, sc); ctx.translate(0, -hop);
        tx = tex('dupRecords');
        var blinkA = mod(t + f.id * 0.37, 3.1) < 0.13, blinkB = mod(t + f.id * 0.37 + 1.4, 2.7) < 0.13;
        if (!f.half) {
          ctx.save(); ctx.globalAlpha = 0.55; ctx.translate(6, -4 + Math.sin(t * 3 + 1) * 0.8); drawTex(ctx, tx);
          eyes(ctx, [[-4.5, -24, 3.5, -1], [4.5, -24, 3.5, 1]], blinkB && mode === 'open' ? 'closed' : mode, look, t); ctx.restore();
        }
        drawTex(ctx, tx); if (flash) drawFlash(ctx, flashTex('dupRecords'));
        eyes(ctx, [[-4.5, -24, 3.6, -1], [4.5, -24, 3.6, 1]], blinkA && mode === 'open' ? 'closed' : mode, look, t);
        ctx.restore();
        return;
      }
      if (type === 'shadowSheets') {
        var raise = a === 'tele' ? ease(aT / 14) : 0, throwK = a === 'attack' ? ease(aT / 6) : 0;
        var wig = Math.sin(t * 4 + f.id) * 2;
        limb(ctx, [[-13, -26], [-19, -22 + wig], [-21, -14]], 1.8, '#6BE38A'); circle(ctx, -21, -13.5, 1.8); fillInk(ctx, '#6BE38A', 1);
        drawTex(ctx, tex('shadowSheets')); if (flash) drawFlash(ctx, flashTex('shadowSheets'));
        var hx = lerp(lerp(19, 4, raise), 24, throwK), hy = lerp(lerp(-15 - wig, -60, raise), -42, throwK);
        limb(ctx, [[13, -26], [lerp(20, 12, raise), lerp(-24, -48, raise)], [hx, hy]], 1.8, '#6BE38A');
        if (raise > 0.05 && a === 'tele') { ctx.save(); ctx.translate(hx, hy - 3.5); rr(ctx, -8, -3.5, 16, 7, 1); fillInk(ctx, '#4A5568', 1.2); ctx.restore(); }
        circle(ctx, hx, hy, 1.9); fillInk(ctx, '#6BE38A', 1);
        eyes(ctx, [[-4.6, -30.5, 3.3, -1, '#5ACB7A'], [4.6, -30.5, 3.3, 1, '#5ACB7A']], mode === 'open' ? 'smug' : mode, look, t);
        if (mode === 'open' || mode === 'angry') {
          ctx.beginPath(); ctx.moveTo(-8.5, -36); ctx.quadraticCurveTo(-1, mode === 'angry' ? -34 : -38.5, 8.5, mode === 'angry' ? -37 : -37.6); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
        }
        ctx.beginPath(); ctx.moveTo(-2.5, -24.5); ctx.quadraticCurveTo(1.5, -23, 4.5, -25.6); ctx.lineWidth = 1.1; ctx.stroke();
        return;
      }
      if (type === 'slowProc') {
        var rise = a === 'tele' ? ease(aT / 50) : 0, flop = a === 'attack' ? Math.max(0, 1 - aT / 18) : 0;
        if (flop > 0) for (i = 0; i < 4; i++) { var pd = 1 - flop; circle(ctx, (i < 2 ? -1 : 1) * (30 + pd * 16 + (i % 2) * 6), -3 - pd * 4, 3 + pd * 4); ctx.fillStyle = 'rgba(220,205,200,' + (0.7 * flop).toFixed(2) + ')'; ctx.fill(); }
        ctx.save(); ctx.translate(0, -10 * rise); ctx.scale(1 - 0.08 * rise + 0.45 * flop, 1 + 0.12 * rise - 0.4 * flop);
        drawTex(ctx, tex('slowProc')); if (flash) drawFlash(ctx, flashTex('slowProc'));
        var lvl = 1 - mod(t * 0.22, 1);
        ctx.beginPath(); ctx.moveTo(-3.6 * lvl, -29.5 + 7 * (1 - lvl)); ctx.lineTo(3.6 * lvl, -29.5 + 7 * (1 - lvl)); ctx.lineTo(0, -22.5); ctx.closePath(); ctx.fillStyle = '#F2C14E'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(-3.8 * (1 - lvl) - 0.4, -14.6); ctx.lineTo(3.8 * (1 - lvl) + 0.4, -14.6); ctx.lineTo(0, -14.6 - 6 * (1 - lvl) - 0.5); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(0, -22.5); ctx.lineTo(0, -15); ctx.lineWidth = 0.6; ctx.strokeStyle = '#C99A2A'; ctx.stroke();
        eyes(ctx, [[-8, -50, 5, -1, '#9A8FC2'], [8, -50, 5, 1, '#9A8FC2']], mode === 'open' ? 'sleepy' : mode, look, t);
        ctx.beginPath(); ctx.moveTo(-4, -39); ctx.quadraticCurveTo(-2, -40.5, 0, -39); ctx.quadraticCurveTo(2, -37.5, 4, -39); ctx.lineWidth = 1.2; ctx.strokeStyle = INK; ctx.stroke();
        ctx.restore();
        var la = t * 5;
        ctx.beginPath(); ctx.arc(0, -79 - 10 * rise, 5, 0, TAU); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -79 - 10 * rise, 5, la, la + 4.2); ctx.lineWidth = 3.4; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 1.8; ctx.strokeStyle = '#fff'; ctx.stroke();
        if ((a === 'idle' || a === 'walk') && mod(t + f.id, 4) < 2.6) {
          ctx.lineWidth = 1.3; ctx.strokeStyle = '#fff';
          for (i = 0; i < 3; i++) {
            var zp = mod(t * 0.9 + i * 0.33, 1), zs = 2 + i * 0.9, zx = 14 + i * 5 + zp * 4, zy = -66 - i * 7 - zp * 6;
            ctx.globalAlpha = 1 - zp;
            ctx.beginPath(); ctx.moveTo(zx - zs, zy - zs); ctx.lineTo(zx + zs, zy - zs); ctx.lineTo(zx - zs, zy + zs); ctx.lineTo(zx + zs, zy + zs);
            ctx.lineWidth = 2.6; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#fff'; ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        return;
      }
      if (type === 'redTape') {
        var down = f.shield === false || f.guard === false || f.shieldDown > 0;
        var bash = a === 'attack' ? ease(aT < 6 ? aT / 6 : 1 - (aT - 10) / 12) : 0, brace = a === 'tele' ? ease(aT / 20) : 0;
        if (down) { ctx.save(); ctx.translate(20, -1.2); ctx.scale(1, 0.32); ctx.rotate(0.2); drawTex(ctx, tex('redTapeShield')); ctx.restore(); }
        ctx.save(); ctx.translate(bash * 4 - brace * 2, 0); ctx.rotate(bash * 0.12);
        drawTex(ctx, tex('redTape')); if (flash) drawFlash(ctx, flashTex('redTape'));
        eyes(ctx, [[-2.5, -30.5, 3.4, -1], [4.8, -31, 3.4, 1]], mode === 'open' ? (down ? 'worried' : 'angry') : mode, look, t);
        ctx.restore();
        if (!down) { ctx.save(); ctx.translate(11 + bash * 12 - brace * 2, -18 + Math.sin(t * 2.5 + f.id) * 0.6); drawTex(ctx, tex('redTapeShield')); if (flash) drawFlash(ctx, flashTex('redTapeShield')); ctx.restore(); }
        return;
      }
      if (type === 'ghostUsers') {
        var dash = a === 'attack';
        if (dash) {
          ctx.strokeStyle = 'rgba(246,241,255,.8)'; ctx.lineWidth = 1.6; ctx.beginPath();
          for (i = 0; i < 3; i++) { ctx.moveTo(-14, -20 + i * 7); ctx.lineTo(-30 - i * 5, -20 + i * 7); } ctx.stroke();
          ctx.scale(1.25, 0.86);
        }
        ctx.beginPath(); ctx.moveTo(-12, -18); ctx.arc(0, -18, 12, Math.PI, 0); ctx.lineTo(12, -3);
        for (i = 0; i < 4; i++) { var x1 = 12 - (i + 1) * 6, ym = -1 + 2.2 * Math.sin(t * 6 + i * 1.7 + f.id); ctx.quadraticCurveTo(x1 + 3, ym + 2.5, x1, -3); }
        ctx.closePath(); ctx.fillStyle = flash ? '#fff' : 'rgba(246,241,255,.88)'; ctx.fill(); inkIt(ctx, 1.6);
        ctx.beginPath(); ctx.moveTo(-6.5, -21); ctx.lineTo(0, -11); ctx.lineTo(6.5, -21); ctx.lineWidth = 1.5; ctx.strokeStyle = MAGENTA; ctx.stroke();
        rr(ctx, -3.6, -12, 7.2, 8.6, 1); fillInk(ctx, '#fff', 0.8);
        rr(ctx, -2.4, -10.6, 3, 3, 0.4); ctx.fillStyle = '#C9CCD6'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(-2.4, -6.2); ctx.lineTo(2.4, -6.2); ctx.lineWidth = 0.5; ctx.strokeStyle = '#8A86B0'; ctx.stroke();
        eyes(ctx, [[-4.2, -21.5, 2.9, -1], [4.2, -21.5, 2.9, 1]], mode, look, t);
        ellipse(ctx, 0.5, -15.5, 1.1, 1.4); ctx.fillStyle = INK; ctx.fill();
        return;
      }
      if (type === 'quickFix') {
        for (i = 0; i < 6; i++) {
          var lx = -6 + i * 2.4, sw = Math.sin(t * 22 + i * Math.PI + f.id) * (walking || a === 'attack' ? 1.8 : 0.4);
          ctx.beginPath(); ctx.moveTo(lx, -5.5); ctx.quadraticCurveTo(lx + sw - 1, -3, lx + sw, -0.4); ctx.lineWidth = 1.1; ctx.strokeStyle = INK; ctx.stroke();
        }
        ctx.save(); if (a === 'attack') ctx.rotate(-0.15 * Math.sin(clamp(aT / 10, 0, 1) * Math.PI));
        drawTex(ctx, tex('quickFix')); if (flash) drawFlash(ctx, flashTex('quickFix'));
        eyes(ctx, [[3.5, -14.5, 2.3, -1], [7.8, -14, 2.3, 1]], mode, look, t);
        ctx.restore();
        return;
      }
      if (type === 'vendorLock') { padlock(ctx, f, s, flash); return; }
      if (type === 'techDebt') { boss(ctx, f, s); return; }
      // unknown type: a generic blob with eyes
      var R = roster(type);
      ellipse(ctx, 0, -R.h / 2, R.w / 2, R.h / 2); fillInk(ctx, flash ? '#fff' : '#2A2440', 2);
      eyes(ctx, [[-5, -R.h * 0.65, 3.6, -1], [5, -R.h * 0.65, 3.6, 1]], mode, look, t);
    }
    /* Vendor Lock: tele 'cast' pops the shackle and whirls the chain overhead; 'attack' 'chain' / 'reel' holds the chain
     * out in front (the long run is drawn in world space by chainRun); tele / attack 'slam' rears up and drops; dizzy or
     * exposed leaves the shackle hanging open; KO springs it fully open and tips the padlock over backwards */
    function chainLinks(ctx, pts, lw) {
      // a run of oval links along a polyline, alternating face-on and edge-on
      var k = 0, i, step = 3.6;
      for (i = 1; i < pts.length; i++) {
        var x0 = pts[i - 1][0], y0 = pts[i - 1][1], dx = pts[i][0] - x0, dy = pts[i][1] - y0, L = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
        for (var d = 0; d < L; d += step, k++) {
          ctx.save(); ctx.translate(x0 + dx * d / L, y0 + dy * d / L); ctx.rotate(a);
          if (k % 2) { ctx.beginPath(); ctx.moveTo(-2.2, 0); ctx.lineTo(2.2, 0); ctx.lineWidth = (lw || 1) * 2.6; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = (lw || 1) * 1.2; ctx.strokeStyle = '#C9CCD6'; ctx.stroke(); }
          else { ellipse(ctx, 0, 0, 2.5, 1.6); ctx.lineWidth = (lw || 1) * 2.4; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = (lw || 1) * 1.1; ctx.strokeStyle = '#E6E8EE'; ctx.stroke(); }
          ctx.restore();
        }
      }
    }
    function shackle(ctx, open, lift, flash) {
      // the arch, pivoting on its right leg (10, -38) as it opens
      ctx.save(); ctx.translate(10, -38 - lift); ctx.rotate(-open); ctx.translate(-10, 38);
      ctx.beginPath(); ctx.moveTo(-10, -36); ctx.lineTo(-10, -45); ctx.arc(0, -45, 10, Math.PI, 0); ctx.lineTo(10, -36);
      ctx.lineCap = 'butt'; ctx.lineWidth = 7.4; ctx.strokeStyle = INK; ctx.stroke();
      ctx.lineWidth = 4.6; ctx.strokeStyle = flash ? '#fff' : '#C9CCD6'; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -45, 10.6, Math.PI * 1.1, Math.PI * 1.55); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.stroke();
      ctx.lineCap = 'round';
      ctx.restore();
    }
    function padlock(ctx, f, s, flash) {
      var t = s.t, a = f.act, aT = f.actT || 0, k = f.tele, i, mode = s.mode;
      var cast = a === 'tele' && k === 'cast', slamT = a === 'tele' && k === 'slam', slamA = a === 'attack' && k === 'slam';
      var out = a === 'attack' && (k === 'chain' || k === 'reel'), ko = a === 'ko', dazed = a === 'dizzy' || f.exposed;
      var walking = a === 'walk' || (a === 'attack' && k === 'reel');
      if (ko) { var tip = ease(clamp(aT / 14, 0, 1)); ctx.translate(-18, 0); ctx.rotate(-tip * 1.45); ctx.translate(18, 0); }
      // the slam: rear up through the wind-up, drop and squash on the hit
      var rear = slamT ? ease(aT / 14) : 0, drop = slamA ? Math.max(0, 1 - aT / 10) : 0;
      ctx.save(); ctx.translate(0, -8 * rear); ctx.scale(1 + 0.18 * drop, 1 - 0.16 * drop + 0.06 * rear);
      // stubby legs
      var st = walking ? Math.sin(t * 12 + f.id) : 0;
      [[-8, st], [8, -st]].forEach(function (L) {
        var lift = Math.max(0, L[1]) * 2.4;
        rr(ctx, L[0] - 3.4, -8 - lift, 6.8, 7.6, 2); fillInk(ctx, BLUE, 1.4);
        rr(ctx, L[0] - 4.6 + L[1] * 1.2, -2.8 - lift, 9.2, 3.4, 1.6); fillInk(ctx, INK, 0.8);
      });
      // the coiled chain at its back (idle / walking); whirled overhead in the tell; held out front when thrown
      if (cast) {
        // (whirled out at its front, shoulder high, clear of the name label over its head)
        var spin = t * 16, cx = 25, cy = -44 - 3 * ease(aT / 10), rad = 8 + 3 * ease(aT / 12), pts = [[15, -24], [19, -34]];
        for (i = 0; i <= 10; i++) { var an = spin + i * 0.55; pts.push([cx + Math.cos(an) * rad * 0.55, cy + Math.sin(an) * rad]); }
        chainLinks(ctx, pts, 1);
        var ea = spin + 5.5; circle(ctx, cx + Math.cos(ea) * rad * 0.55, cy + Math.sin(ea) * rad, 2.6); fillInk(ctx, '#C9CCD6', 1.3);
        // swish marks around the whirl
        ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.2;
        for (i = 0; i < 3; i++) { var sa = spin * 0.7 + i * 2.1; ctx.beginPath(); ctx.ellipse(cx, cy, (rad + 4) * 0.55, rad + 4, 0, sa, sa + 0.8); ctx.stroke(); }
      } else if (!out) {
        var sw = Math.sin(t * 3 + f.id) * (walking ? 2.2 : 0.8);
        chainLinks(ctx, [[-17, -27], [-22 + sw * 0.3, -19], [-23 + sw, -9], [-19 + sw, -4], [-15, -9]], 1);
        circle(ctx, -15, -9, 2.2); fillInk(ctx, '#C9CCD6', 1.2);
      }
      // the shackle: popped in the tell and while dazed, fully open in a KO
      var pop = cast ? ease(aT / 8) : 0, open = ko ? 1.2 * ease(clamp(aT / 6, 0, 1)) : dazed ? 0.55 + 0.08 * Math.sin(t * 9) : cast ? 0.3 * pop : 0;
      var lift = ko ? 6 : dazed ? 5 : 7 * pop + (cast ? Math.abs(Math.sin(t * 22)) * 1.2 : 0);
      shackle(ctx, open, lift, flash);
      drawTex(ctx, tex('vendorLock')); if (flash) drawFlash(ctx, flashTex('vendorLock'));
      if (out) {
        // the chain leaves its front, under the key plate
        rr(ctx, 13, -27, 7, 6, 2); fillInk(ctx, '#C9CCD6', 1.2);
      }
      eyes(ctx, [[-7, -31.5, 4.4, -1], [7, -31.5, 4.4, 1]], mode, s.look, t);
      ctx.restore();
    }
    // the chain in the world: from Vendor Lock's front (its hand) to (x2, y2), sagging a little, in screen units
    function chainRun(ctx, f, camX, x2, y2, taut) {
      var hx = f.x - camX + (f.face || 1) * 17, hy = 150 + f.z - (f.y || 0) - 24;
      var mx = (hx + x2) / 2, my = Math.max(hy, y2) + (taut ? 3 : 9), pts = [], n = 10;
      for (var i = 0; i <= n; i++) { var q = i / n, a = (1 - q) * (1 - q), b = 2 * (1 - q) * q, c = q * q; pts.push([a * hx + b * mx + c * x2, a * hy + b * my + c * y2]); }
      chainLinks(ctx, pts, 1);
    }
    function bossPhase(f) { if (f.phase >= 1) return f.phase; var k = f.hp / (f.hpMax || 1); return k > 0.6 ? 1 : k > 0.25 ? 2 : 3; }
    function boss(ctx, f, s) {
      var t = s.t, a = f.act, aT = f.actT || 0, ph = bossPhase(f), i;
      var glow = f.exposed || a === 'stuck' || (ph === 3 && (a === 'attack' || a === 'stuck'));
      if (a === 'tele' || a === 'attack') for (i = 0; i < 5; i++) {
        var p = mod(t * 1.5 + i * 0.2, 1); circle(ctx, -70 + i * 35 + Math.sin(i * 3) * 8, -4 - p * 10, 4 + p * 6);
        ctx.fillStyle = 'rgba(190,160,140,' + (0.55 * (1 - p)).toFixed(2) + ')'; ctx.fill();
      }
      var heave = 1 + 0.02 * Math.sin(t * 2.1);
      ctx.save(); ctx.scale(1 / heave, heave);
      drawTex(ctx, tex('techDebt')); if (f.flash > 0) { flashA = flashAlpha(f); drawFlash(ctx, flashTex('techDebt')); }
      if (ph >= 2) {
        ctx.strokeStyle = 'rgba(255,90,60,' + (0.55 + 0.25 * Math.sin(t * 5)).toFixed(2) + ')'; ctx.lineWidth = 1.4; ctx.beginPath();
        ctx.moveTo(-50, -96); ctx.lineTo(-42, -88); ctx.lineTo(-46, -80); ctx.moveTo(30, -100); ctx.lineTo(36, -92); ctx.lineTo(31, -86);
        ctx.moveTo(-60, -30); ctx.lineTo(-52, -26); ctx.stroke();
      }
      BOSS_GEARS.forEach(function (G, k) {
        var x = G[0], y = G[1], r = G[2];
        if (k === 0 && (glow || ph === 3)) {
          var gg = ctx.createRadialGradient(x, y, 2, x, y, r * 1.9);
          gg.addColorStop(0, 'rgba(255,170,90,.95)'); gg.addColorStop(0.5, 'rgba(255,122,61,.55)'); gg.addColorStop(1, 'rgba(255,122,61,0)');
          ctx.fillStyle = gg; ctx.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
        }
        gear(ctx, x, y, r, G[3], G[4] * t * (k === 0 ? 0.6 : 1.1) + k, k === 0 && glow ? '#FF7A3D' : k % 2 ? '#7A3F22' : '#8A4B2A', k === 0 ? '#3B1A0E' : '#4A2A18');
      });
      var em = s.mode === 'open' && (a === 'tele') ? 'angry' : s.mode;
      eyes(ctx, [[-22, -64, 10.5, -1], [18, -62, 7.2, 1]], em === 'open' ? 'angry' : em, s.look, t);
      if (ph === 3) { circle(ctx, -22, -64, 11.2); ctx.lineWidth = 1.1; ctx.strokeStyle = '#FF4F3D'; ctx.stroke(); }
      ctx.restore();
    }
    function bossWhip(ctx, f, sx, sy, zones, t) {
      var a = f.act, aT = f.actT || 0, lanes = [], i;
      if (a !== 'attack' && a !== 'tele') return;
      for (i = 0; i < zones.length; i++) if (/whip|lane/.test(zones[i].kind || '')) lanes.push(zones[i]);
      if (a === 'attack' && lanes.length > 1) {
        for (i = 0; i < lanes.length; i++) bossWhip(ctx, f, sx, sy, [lanes[i]], t);
        return;
      }
      var lane = lanes[0] || null, ly = lane ? 150 + lane.z : sy - 10, x0 = sx - 62, y0 = sy - 22;
      ctx.lineCap = 'round';
      if (a === 'tele') {
        var k = ease(aT / 20), tipx = x0 - 18 - 6 * k, tipy = y0 - 30 * k;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0 - 20, y0 + 4, tipx, tipy);
        ctx.lineWidth = 8.5; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 6; ctx.strokeStyle = '#5A3A22'; ctx.stroke();
        return;
      }
      var kk = ease(clamp(aT / 10, 0, 1)), ex = lerp(x0 - 20, -30, kk);
      ctx.beginPath(); ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 - 30, ly + 4, (x0 + ex) / 2, ly - 10 + Math.sin(t * 20) * 4, ex, ly - 4);
      ctx.lineWidth = 9; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 6.4; ctx.strokeStyle = '#6B4A2E'; ctx.stroke();
      ctx.lineWidth = 1.2; ctx.strokeStyle = '#8A5B36'; ctx.stroke();
    }
    function bossKO(ctx, f, t) {
      var k = ease(clamp((f.actT || 0) / 50, 0, 1));
      ctx.save(); ctx.globalAlpha = 1 - k; ctx.scale(1 - 0.6 * k, 1 - 0.78 * k); drawTex(ctx, tex('techDebt')); ctx.restore();
      ctx.save(); ctx.globalAlpha = k;
      for (var i = 0; i < 3; i++) {
        var cx = -40 + i * 26, r = 9 * k;
        ctx.beginPath(); for (var j = 0; j < 30; j++) { var an = j * 0.55, rad = r * j / 30; ctx.lineTo(cx + Math.cos(an) * rad, -r - 1 + Math.sin(an) * rad); }
        ctx.lineWidth = 4.2; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 2.4; ctx.strokeStyle = '#6B4A2E'; ctx.stroke();
      }
      gear(ctx, 40, -6 * k, 8 * k + 0.1, 8, 0, '#8A4B2A'); gear(ctx, 40, -17 * k, 6 * k + 0.1, 7, 0.3, '#B5693A'); gear(ctx, 40, -26 * k, 4.4 * k + 0.1, 6, 0, '#C98A4B');
      ctx.restore();
    }
    /** one monster at its feet position (sx, sy); collects KO words and confetti in `post` */
    /* a knocked-down monster lies along -dir from its feet (about 0.9 h + 0.2 w long): near a screen edge the drawing is
     * slid inward so the whole stack stays on screen (vw unknown: no shift) */
    // u over the roster height that a monster's art can reach: Vendor Lock's shackle pops about 8 u in the cast tell and
    // rears about 11 u in the slam wind-up, so its name and bar sit above that (the tell stays in sight)
    var HEAD_ROOM = { vendorLock: 14 };
    function scaleOf(f) { return f.type === 'dupRecords' && (f.half || f.small) ? 0.68 : f.scale > 0 ? f.scale : 1; }
    function lieReach(f) { var R = roster(f.type), sc = scaleOf(f); return R.h * sc * 0.9 + R.w * sc * 0.2; }
    function lieShift(f, sx, vw, dir) {
      if (!(vw > 0)) return 0;
      var reach = lieReach(f) + 3;
      return dir > 0 ? Math.max(0, reach - sx) : -Math.max(0, sx + reach - vw);
    }
    /** the screen rect a monster's body covers (standing, or lying when knocked down); null when it is not drawn */
    function bodyRect(f, camX, vw, roo) {
      var R = roster(f.type), sc = scaleOf(f), w = R.w * sc, h = R.h * sc, sx = f.x - camX, sy = 150 + f.z - (f.y || 0);
      if (f.act === 'ko') return null;
      if (f.boss || R.boss) return { x: sx - w * 0.5, y: sy - h, w: w, h: h, boss: true };
      if (f.act === 'down' && f.type !== 'missingAuto' && f.type !== 'ghostUsers') {
        var dir = f.face || (roo && roo.x < f.x ? -1 : 1), x = sx + lieShift(f, sx, vw, dir), reach = lieReach(f), lh = w * 0.48 + h * 0.32;
        return dir > 0 ? { x: x - reach, y: sy - lh, w: reach + w * 0.35, h: lh } : { x: x - w * 0.35, y: sy - lh, w: reach + w * 0.35, h: lh };
      }
      var bw = w * 0.86, head = HEAD_ROOM[f.type] || 0;
      return { x: sx - bw / 2, y: sy - h - head, w: bw, h: h + head };
    }
    function drawFoe(ctx, f, s, post) {
      var R = roster(f.type), a = f.act, aT = f.actT || 0, dir = f.face || (s.roo && s.roo.x < f.x ? -1 : 1);
      var floaty = f.type === 'missingAuto' || f.type === 'ghostUsers';
      ctx.save(); ctx.translate(s.sx, s.sy);
      if (a === 'ko') {
        var ko = clamp(1 - aT / 18, 0, 1);
        if (f.type === 'techDebt') { bossKO(ctx, f, s.t); ctx.restore(); return; }
        if (post) post.push({ kind: 'ko', x: s.sx, y: s.sy - R.h * 0.6, t: aT, id: f.id });
        // Vendor Lock tips over (padlock() turns it) and fades, instead of the squash
        if (f.type === 'vendorLock') { ctx.globalAlpha = clamp(1 - (aT - 16) / 12, 0, 1); if (aT >= 28) { ctx.restore(); return; } }
        else {
          if (ko <= 0) { ctx.restore(); return; }
          ctx.scale(1 + (1 - ko) * 0.5, ko);
        }
      } else {
        if (a === 'tele') ctx.translate(Math.sin(s.t * 70 + f.id) * 0.7, 0);
        if (a === 'hurt') { ctx.translate(-dir * 2 * Math.max(0, 1 - aT / 10), 0); ctx.rotate(-dir * 0.14 * Math.max(0, 1 - aT / 14)); }
        if (a === 'down') {
          if (floaty) ctx.rotate(-dir * 0.6);
          else { ctx.translate(lieShift(f, s.sx, s.vw, dir), 0); ctx.rotate(-dir * 1.25); ctx.translate(dir * R.h * 0.08, 0); }
        }
        var wob = 1 + 0.05 * Math.sin(TAU * 1.3 * s.t + f.id);
        if (f.type !== 'techDebt') ctx.scale(1 / wob, wob);
      }
      ctx.scale(dir, 1);
      var look = [1, 0];
      if (s.roo) {
        var lx = (s.roo.x - f.x) * dir, ly = (s.roo.z - (s.roo.y || 0) - 40) - (f.z - (f.y || 0) - R.h * 0.7), ll = Math.hypot(lx, ly) || 1;
        look = [lx / ll, ly / ll];
      }
      foeBody(ctx, f, { t: s.t, mode: eyeMode(f), look: look });
      ctx.restore();
      ctx.globalAlpha = 1;
      if (a === 'dizzy') for (var i = 0; i < 3; i++) {
        var an = s.t * 4 + i * TAU / 3;
        star5(ctx, s.sx + Math.cos(an) * R.w * 0.32, s.sy - R.h - 5 + Math.sin(an) * 2.5, 2.6, s.t * 3); fillInk(ctx, YELLOW, 0.8);
      }
    }
    function drawRoo(ctx, R, sx, sy, t, tick) {
      // no blink while he kneels (nothing can hit him then); dizzy stars over his head instead
      if (R.inv > 0 && R.act !== 'ko' && Math.floor((tick || 0) / 4) % 2) ctx.globalAlpha = 0.4;
      // chained by Vendor Lock: the hurt pose held (its middle frame), straining a little against the chain
      var locked = R.act === 'locked', act = locked ? 'hurt' : R.act, actT = locked ? 5 : R.actT || 0;
      if (locked) sx += Math.sin(t * 31) * 0.5;
      var an = sheet && image && sheet.anims ? (sheet.anims[act] || sheet.anims.idle) : null;
      if (an) {
        var useL = R.face < 0 && an.L && an.L.length, frames = useL ? an.L : an.R, fr = frames && frames[frameIndex(an, act, actT)], ppu = sheet.ppu || 2.667;
        if (fr) {
          if (R.face < 0 && !useL) { ctx.save(); ctx.translate(sx, sy); ctx.scale(-1, 1); di(ctx, image, fr[0], fr[1], fr[2], fr[3], fr[4] / ppu, fr[5] / ppu, fr[2] / ppu, fr[3] / ppu); ctx.restore(); }
          else di(ctx, image, fr[0], fr[1], fr[2], fr[3], sx + fr[4] / ppu, sy + fr[5] / ppu, fr[2] / ppu, fr[3] / ppu);
        }
      } else { ctx.save(); ctx.translate(sx, sy); codeRoo(ctx, act || 'idle', actT, t, R.face || 1); ctx.restore(); }
      ctx.globalAlpha = 1;
      if (locked) lockWraps(ctx, R, sx, sy, t);
      if (R.act === 'ko' && an) for (var si = 0; si < 3; si++) {
        var sa = t * 4 + si * TAU / 3;
        star5(ctx, sx + Math.cos(sa) * 10, sy - 62 + Math.sin(sa) * 3, 2.8, t * 3); fillInk(ctx, YELLOW, 0.8);
      }
      if (R.act === 'hurt' && (R.actT || 0) < 8) {
        var k = (R.actT || 0) / 8; star5(ctx, sx + (R.face || 1) * 8, sy - 44, 6 + k * 5, 0.3); ctx.fillStyle = 'rgba(255,255,255,' + (0.9 * (1 - k)).toFixed(2) + ')'; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(17,17,17,' + (1 - k).toFixed(2) + ')'; ctx.stroke();
      }
    }
    /** the chain wrapped round a locked Roo (front halves of three loops) and the small padlock on his chest, cracking
     *  with every mash (roo.lock.n of roo.lock.need) */
    function lockWraps(ctx, R, sx, sy, t) {
      var L = R.lock || { n: 0, need: 6 }, face = R.face || 1, i;
      [[-22, 13, 0.18], [-34, 12, -0.12], [-45, 10, 0.1]].forEach(function (w) {
        var pts = [];
        for (i = 0; i <= 8; i++) { var a = Math.PI * i / 8; pts.push([sx + Math.cos(a) * w[1], sy + w[0] + Math.sin(a) * 3.2 + Math.cos(a) * w[1] * w[2]]); }
        chainLinks(ctx, pts, 0.9);
      });
      var px = sx + face * 3, py = sy - 33, k = clamp(L.n / (L.need || 6), 0, 1), jig = k > 0 ? Math.sin(t * 40) * 0.6 * k : 0;
      ctx.save(); ctx.translate(px + jig, py); ctx.rotate(-0.12 * face);
      ctx.beginPath(); ctx.arc(0, -3.2, 2.6, Math.PI, 0); ctx.lineWidth = 2.6; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 1.3; ctx.strokeStyle = '#C9CCD6'; ctx.stroke();
      rr(ctx, -4, -3.4, 8, 6.6, 1.6); fillInk(ctx, YELLOW, 1.1);
      circle(ctx, 0, -0.6, 0.9); ctx.fillStyle = INK; ctx.fill();
      // cracks: one more zig-zag per mash
      ctx.strokeStyle = INK; ctx.lineWidth = 0.7;
      for (i = 0; i < Math.min(L.n, 6); i++) {
        var cx2 = -3 + (i % 3) * 3, cy2 = i < 3 ? -3.2 : 3.1, d = i < 3 ? 1 : -1;
        ctx.beginPath(); ctx.moveTo(cx2, cy2); ctx.lineTo(cx2 + 0.8, cy2 + d * 1.4); ctx.lineTo(cx2 - 0.4, cy2 + d * 2.3); ctx.lineTo(cx2 + 0.5, cy2 + d * 3.1); ctx.stroke();
      }
      ctx.restore();
    }
    /** where MASH! goes over a locked Roo: {x, y, w, h} (the label rect, for labels() to avoid), px, y (text centre).
     *  Held inside the screen, so Roo chained against either camera wall still shows the whole word and every pip */
    function mashRect(ctx, R, sx, sy, view) {
      var need = Math.max(1, (R.lock && R.lock.need) || 6), y = Math.max(view.portrait ? 16 : 40, sy - 96);
      ctx.save(); ctx.font = font('400', 17, DISPLAY, view);
      var half = Math.max(measure(ctx, T('brawl.mash')) * 1.1 / 2 + 3.5, (need - 1) * 7.5 / 2 + 4);
      ctx.restore();
      var px = clamp(sx, half + 4, view.w - half - 4);
      return { x: px - half, y: y - 13, w: half * 2, h: 32, px: px, ty: y };
    }
    /** MASH! over a locked Roo: pulsing, with one pip per press needed (filled as he mashes); every input mode */
    function mashPrompt(ctx, R, sx, sy, t, view, at) {
      var L = R.lock || { n: 0, need: 6 }, need = Math.max(1, L.need || 6), n = clamp(L.n || 0, 0, need);
      var M = at || mashRect(ctx, R, sx, sy, view), y = M.ty;
      var pulse = 1 + 0.1 * Math.abs(Math.sin(t * 9)), s = T('brawl.mash');
      sx = M.px;
      ctx.save(); ctx.translate(sx, y); ctx.rotate(-0.06); ctx.scale(pulse, pulse);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font('400', 17, DISPLAY, view);
      ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = MAGENTA; ctx.strokeText(s, 1.5, 2);
      outlined(ctx, s, 0, 0, YELLOW, 3.2);
      ctx.restore();
      var gap = 7.5, x0 = sx - (need - 1) * gap / 2;
      for (var i = 0; i < need; i++) { circle(ctx, x0 + i * gap, y + 14, 2.7); fillInk(ctx, i < n ? YELLOW : 'rgba(255,255,255,.35)', 1.2); }
    }
    function frameIndex(an, act, actT) {
      var hold = an.hold || [], n = hold.length || (an.R || []).length || 1, total = 0, i;
      for (i = 0; i < n; i++) total += hold[i] || 6;
      var tt = actT;
      if (an.loop && total) tt = mod(actT, total);
      else if (act === 'victory' && n > 4 && actT >= total) {
        var head = 0; for (i = 0; i < n - 4; i++) head += hold[i] || 6;
        tt = head + mod(actT - head, total - head);
      }
      for (i = 0; i < n; i++) { tt -= hold[i] || 6; if (tt < 0) return i; }
      return n - 1;
    }
    function heroRoo(ctx, x, y, tall, t, act) {
      var an = sheet && image && sheet.anims ? sheet.anims[act === 'victory' ? 'victory' : 'hero'] : null;
      if (an && an.R && an.R.length) {
        var fr = an.R[act === 'victory' ? frameIndex(an, 'victory', Math.floor(t * 60)) : 0], s = tall / (fr[3] / (sheet.ppu || 2.667));
        di(ctx, image, fr[0], fr[1], fr[2], fr[3], x + fr[4] / sheet.ppu * s, y + fr[5] / sheet.ppu * s, fr[2] / sheet.ppu * s, fr[3] / sheet.ppu * s);
        return;
      }
      var k = tall / 76;
      ctx.save(); ctx.translate(x, y); ctx.scale(k, k); codeRoo(ctx, act || 'hero', act === 'victory' ? Math.floor(t * 60) : 0, t, 1); ctx.restore();
    }

    /* ----- pickups, projectiles, zones ----- */
    function coffee(ctx, x, y, t) {
      var b = Math.sin(t * 3) * 1.5;
      ctx.save(); ctx.translate(x, y - 3 + b);
      ctx.strokeStyle = 'rgba(185,192,204,.9)'; ctx.lineWidth = 1.2;
      for (var i = 0; i < 2; i++) { ctx.beginPath(); var sx = -2 + i * 4, ph = t * 5 + i; ctx.moveTo(sx, -17); ctx.quadraticCurveTo(sx + 2 * Math.sin(ph), -20, sx, -23 - mod(t * 4 + i, 2)); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(-5, -13); ctx.lineTo(5, -13); ctx.lineTo(4, -1); ctx.lineTo(-4, -1); ctx.closePath(); fillInk(ctx, '#fff', 1.2);
      ctx.beginPath(); ctx.moveTo(-4.6, -9); ctx.lineTo(4.6, -9); ctx.lineTo(4.3, -5); ctx.lineTo(-4.3, -5); ctx.closePath(); fillInk(ctx, MAGENTA, 0.8);
      rr(ctx, -6, -15.5, 12, 3, 1.2); fillInk(ctx, '#D8D2C8', 1);
      star4(ctx, 7, -16, 2 + Math.sin(t * 6) * 0.8); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.restore();
    }
    function zone(ctx, Z, camX, t) {
      var x = Z.x - camX, y = 150 + Z.z, kind = Z.kind || '', w = Z.w || 0, d = Z.d || 0, pulse = 0.5 + 0.5 * Math.sin(t * 14);
      ctx.save(); ctx.setLineDash([4, 3]); ctx.lineDashOffset = -t * 30;
      if (/ring|land/.test(kind)) {
        var r = (w || 20) / 2; ellipse(ctx, x, y, r, d ? d / 2 : r * 0.5);
        ctx.fillStyle = 'rgba(17,17,17,' + (0.12 + 0.1 * pulse).toFixed(2) + ')'; ctx.fill();
        ctx.lineWidth = 1.4; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.lineDashOffset += 3.5; ctx.strokeStyle = INK; ctx.stroke();
      } else if (/slam|circle|flop/.test(kind)) {
        ellipse(ctx, x, y, (w || 68) / 2, d ? d / 2 : (w || 68) * 0.25);
        ctx.fillStyle = 'rgba(240,80,60,' + (0.15 + 0.12 * pulse).toFixed(2) + ')'; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = '#F0503C'; ctx.stroke();
      } else {
        var ww = w || 400, dd = d || 14;
        rr(ctx, x - ww / 2, y - dd / 2, ww, dd, Math.min(4, dd / 2));
        ctx.fillStyle = 'rgba(224,33,138,' + (0.14 + 0.14 * pulse).toFixed(2) + ')'; ctx.fill(); ctx.lineWidth = 1.3; ctx.strokeStyle = MAGENTA; ctx.stroke();
      }
      ctx.restore();
    }
    function shot(ctx, S, camX, t, foes) {
      var x = S.x - camX, y = 150 + S.z - (S.y || 0);
      if (S.kind === 'chain') {
        // Vendor Lock's chain: the run from its hand, then the head (an open hook ring)
        var o = null;
        for (var i = 0; foes && i < foes.length; i++) if (foes[i].id === S.from) o = foes[i];
        if (o) chainRun(ctx, o, camX, x, y, true);
        ctx.save(); ctx.translate(x, y); ctx.rotate(t * 14);
        ctx.beginPath(); ctx.arc(0, 0, 3.6, 0.5, Math.PI * 2 - 0.2); ctx.lineWidth = 3.6; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = '#C9CCD6'; ctx.stroke();
        ctx.restore();
        return;
      }
      ctx.save(); ctx.translate(x, y);
      if (S.kind === 'gear') gear(ctx, 0, 0, 6, 8, t * 9 + S.id, '#8A4B2A');
      else { ctx.rotate(t * 7 + (S.id || 0)); rr(ctx, -8, -3.5, 16, 7, 1); fillInk(ctx, '#4A5568', 1.2); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(-2.7, -3.5); ctx.lineTo(-2.7, 3.5); ctx.moveTo(2.7, -3.5); ctx.lineTo(2.7, 3.5); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.stroke(); }
      ctx.restore();
    }

    /* ----- comic words and confetti ----- */
    function comicWord(ctx, s, x, y, size, k, view, rotA, alpha) {
      var pop = k < 0.2 ? 0.6 + 2.4 * k : 1 + 0.06 * Math.sin(k * 20) * (1 - k);
      ctx.save(); ctx.translate(x, y); ctx.rotate(rotA || -0.12); ctx.scale(pop, pop);
      ctx.globalAlpha = (k > 0.75 ? Math.max(0, (1 - k) / 0.25) : 1) * (alpha === undefined ? 1 : clamp(alpha, 0, 1));
      ctx.font = font('400', size, DISPLAY, view); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      star5(ctx, 0, 0, size * 1.05, 0.2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = INK; ctx.stroke();
      ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.28; ctx.strokeStyle = MAGENTA; ctx.strokeText(s, size * 0.08, size * 0.1);
      outlined(ctx, s, 0, 0, YELLOW, size * 0.2);
      ctx.restore();
    }
    function confetti(ctx, x, y, id, k, n) {
      var cols = [MAGENTA, YELLOW, BLUE, '#23C9E8', '#3FCB6A', '#fff'];
      for (var i = 0; i < n; i++) {
        var a = hash2(id, i) * TAU, sp = 30 + hash2(id, i + 50) * 40, tt = k * 0.9;
        var px = x + Math.cos(a) * sp * tt, py = y + Math.sin(a) * sp * tt * 0.8 - 30 * tt + 60 * tt * tt;
        ctx.save(); ctx.translate(px, py); ctx.rotate(k * 12 + i); ctx.globalAlpha = Math.max(0, 1 - k * 0.9);
        ctx.fillStyle = cols[i % cols.length]; ctx.fillRect(-1.6, -1, 3.2, 2); ctx.restore();
      }
    }

    /* ----- names and health bars ----- */
    // blocks: rects (view units) a name should not cover: Roo's head and body and the NEW: card. Every monster gets its
    // name and bar (DESIGN.md section 4), placed by priority (last hit, then hurt, then nearest to Roo). Each label tries
    // spots over its own head, then stacked upward (and a little to either side), then a label or two to a side, always
    // fully inside the screen: a spot may never cover a name already placed, another monster's body or Roo's head, and
    // its leader (the ink line from a raised or side label to its monster's head) may never cross another monster's
    // body; the NEW: card is avoided whenever any such spot exists. With no free spot at all the monster shows its bar
    // alone, over its own head.
    function labels(ctx, foes, camX, view, hudBottom, blocks, roo) {
      var css = view.css || 2, fs = minPx(7.5, view), wrap = css < 1.6, barH = view.touch ? 5 : 4, placed = [], list = [], bodies = [], i, k;
      var keep = blocks || [], M = 4, rh = roo ? 150 + roo.z - (roo.y || 0) - 76 : 0, rx = roo ? roo.x - camX - 13 : 0;
      ctx.font = '700 ' + fs.toFixed(2) + 'px ' + COMIC;
      for (i = 0; i < foes.length; i++) {
        var f = foes[i], R = roster(f.type), body = bodyRect(f, camX, view.w, roo);
        if (body && body.x + body.w > 0 && body.x < view.w) bodies.push({ f: f, r: body });
        if (f.boss || R.boss || f.act === 'ko' || f.hp <= 0 && f.act !== 'down') continue;
        var name = T(R.nameKey), lines = [name];
        // at phone scale only long names wrap (a short two-word name like "Old Fields" stays on one line)
        if (wrap && measure(ctx, name) > 48) { var sp = name.indexOf(' '); if (sp > 0) lines = [name.slice(0, sp), name.slice(sp + 1)]; }
        var tw = 0; for (k = 0; k < lines.length; k++) tw = Math.max(tw, measure(ctx, lines[k]));
        var boxW = tw + 6, boxH = lines.length * fs * 1.02 + 2.6, top = (body ? body.y : 150 + f.z - (f.y || 0) - R.h * scaleOf(f)) - 3;
        var near = roo ? Math.abs(f.x - roo.x) + 2 * Math.abs(f.z - roo.z) : 0;
        var bx = body ? body.x + body.w / 2 : f.x - camX, bh = body ? Math.max(0, body.w / 2 - 4) : 0;
        list.push({ f: f, lines: lines, boxW: boxW, boxH: boxH, bottom: top, x: bx, x0: bx - bh, x1: bx + bh, pri: (f.lastHit ? 3 : 0) + (f.flash > 0 || f.act === 'hurt' ? 2 : 0) + (f.label === false ? -4 : 0), z: f.z, near: near });
      }
      list.sort(function (a, b) { return b.pri - a.pri || a.near - b.near || b.z - a.z; });
      for (i = 0; i < list.length; i++) {
        var L = list[i], gw = Math.max(L.boxW, 30), showName = L.f.label !== false, gh = showName ? L.boxH + 1.4 + barH : barH;
        var base = Math.max(hudBottom, L.bottom - gh), bx = 0, by = 0, found = false, bestCost = 1e9;
        // spots: up to 6 rows straight up (or half a label to a side); only when none is free, a full label to a side.
        // A spot is free when neither the label nor its leader (down to the monster's own head) touches a placed label
        // or another monster's body
        for (var set = 0; set < LABEL_OFFS.length; set++) {
          var offs = LABEL_OFFS[set];
          for (var lv = 0; lv < 7 && (!found || bestCost >= 500); lv++) {
            var y = base - lv * (gh + 2);
            if (y < hudBottom - 0.01) break;
            for (var oi = 0; oi < offs.length; oi++) {
              var x = clamp(L.x - gw / 2 + offs[oi] * gw, M, view.w - gw - M);
              if (rectsHit(x, y, gw, gh, placed, null) || rectsHit(x, y, gw, gh, bodies, L.f)) continue;
              // Roo's head and shoulders: never under a name (the bar alone is better than a name over the hero's face)
              if (roo && x < rx + 26 && x + gw > rx && y < rh + 40 && y + gh > rh) continue;
              // the leader: from under the label (as close over the monster as the label allows) to the nearest point
              // of the top of the monster's own body
              var foot = y + gh + 0.6, lx = clamp(L.x, x + 3, x + gw - 3), ex = clamp(lx, L.x0, L.x1);
              if ((L.bottom - foot > 3 || Math.abs(ex - lx) > 4) && segHits(lx, foot, ex, L.bottom - 1, bodies, L.f)) continue;
              var cost = lv * 10 + Math.abs(x + gw / 2 - L.x) * 0.6 + (rectsHit(x, y, gw, gh, keep, null) ? 1000 : 0);
              // a leader across Roo's head is allowed only when nothing better is free
              if (roo && (L.bottom - foot > 3 || Math.abs(ex - lx) > 4) && segIn(lx, foot, ex, L.bottom - 1, rx, rh, 26, 40)) cost += 500;
              // nor through a block (MASH! and its pips, the NEW: card) when a clear spot exists
              if (L.bottom - foot > 3 || Math.abs(ex - lx) > 4) for (k = 0; k < keep.length; k++) if (segIn(lx, foot, ex, L.bottom - 1, keep[k].x, keep[k].y, keep[k].w, keep[k].h)) { cost += 300; break; }
              if (cost < bestCost) { bestCost = cost; bx = x; by = y; found = true; }
            }
          }
        }
        // nowhere free: the bar alone, over its own head (a name never lands on another monster or label, and no leader)
        if (!found) { showName = false; gw = 31.2; bx = clamp(L.x - 15.6, M, view.w - 31.2 - M); by = Math.max(hudBottom, L.bottom - barH - 1); gh = barH; L.bottom = by + barH + 0.6; }
        L.rect = { x: bx, y: by, w: gw, h: gh }; L.show = showName; placed.push(L.rect);
      }
      // leaders first (a raised label: a short ink line from under its bar down to the monster's head), then the labels
      // on top, so a leader never crosses a name
      for (i = 0; i < list.length; i++) {
        L = list[i]; var r = L.rect, cx = r.x + r.w / 2;
        foot = (L.show ? r.y + L.boxH + 1.4 : r.y) + barH + 0.6;
        // from under the label (as close above the monster as the label allows) to the monster's own head; a label
        // straight over its monster needs none
        lx = clamp(L.x, cx - r.w / 2 + 3, cx + r.w / 2 - 3); ex = clamp(lx, L.x0, L.x1);
        if (L.bottom - foot <= 3 && Math.abs(ex - lx) <= 4) continue;
        ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(lx, foot); ctx.lineTo(ex, L.bottom - 1);
        ctx.lineWidth = 2.4; ctx.strokeStyle = PAPER; ctx.stroke(); ctx.lineWidth = 1; ctx.strokeStyle = INK; ctx.stroke();
        circle(ctx, ex, L.bottom - 1, 1.3); fillInk(ctx, PAPER, 0.8);
      }
      for (i = list.length - 1; i >= 0; i--) {
        L = list[i]; r = L.rect; cx = r.x + r.w / 2;
        var barY = L.show ? r.y + L.boxH + 1.4 : r.y;
        if (L.show) {
          rr(ctx, cx - L.boxW / 2, r.y, L.boxW, L.boxH, L.lines.length > 1 ? 3 : L.boxH / 2);
          ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = INK; ctx.stroke();
          ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          for (k = 0; k < L.lines.length; k++) ctx.fillText(L.lines[k], cx, r.y + 1.4 + fs * 1.02 * (k + 0.5));
        }
        var hk = clamp(L.f.hp / (L.f.hpMax || 1), 0, 1);
        ctx.fillStyle = INK; ctx.fillRect(cx - 15.6, barY - 0.6, 31.2, barH + 1.2);
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(cx - 15, barY, 30, barH);
        ctx.fillStyle = MAGENTA; ctx.fillRect(cx - 15, barY, 30 * hk, barH);
        ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.fillRect(cx - 15, barY, 30 * hk, barH * 0.35);
      }
      // kept as is for art.debug.labels(), which builds its plain copies only when asked
      lastLabels = list; lastBodies = bodies;
    }
    function bossBar(ctx, f, view, y) {
      var R = roster(f.type), k = clamp(f.hp / (f.hpMax || 1), 0, 1), x = (view.w - 250) / 2;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = font('400', 12, DISPLAY, view);
      outlined(ctx, T(R.nameKey), x, y, '#fff', 2.4);
      var by = y + 7.5;
      ctx.fillStyle = INK; ctx.fillRect(x - 1.2, by - 1.2, 252.4, 11.4);
      ctx.fillStyle = '#3A2530'; ctx.fillRect(x, by, 250, 9);
      ctx.fillStyle = MAGENTA; ctx.fillRect(x, by, 250 * k, 9);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x, by, 250 * k, 3);
      ctx.fillStyle = INK; ctx.fillRect(x + 250 * 0.6 - 0.6, by, 1.2, 9); ctx.fillRect(x + 250 * 0.25 - 0.6, by, 1.2, 9);
    }

    /* ----- HUD ----- */
    function hudRow(ctx, snap, view, y) {
      var R = snap.roo || { hp: 0, hpMax: 1 }, k = clamp(R.hp / (R.hpMax || 1), 0, 1), narrow = (view.css || 2) < 1.6;
      var lw = minPx(12, view), bw = narrow ? 70 : 100, low = k < 0.3;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = '400 ' + lw.toFixed(2) + 'px ' + DISPLAY;
      var roo = T('brawl.hud.roo'); outlined(ctx, roo, 6, y + 9, YELLOW, 2.4);
      var bx = 6 + measure(ctx, roo) + 4;
      ctx.fillStyle = INK; ctx.fillRect(bx - 1.2, y + 3.8, bw + 2.4, 11.4);
      var cw = bw / 10, blink = low && Math.floor((snap.tick || 0) / 10) % 2;
      for (var i = 0; i < 10; i++) {
        // empty slots stay visible as grey cells (they vanished on the ink strip)
        ctx.fillStyle = '#3A3A44'; ctx.fillRect(bx + i * cw + 0.5, y + 5, cw - 1, 9);
        var fill = clamp(k * 10 - i, 0, 1); if (fill <= 0) continue;
        ctx.fillStyle = low ? (blink ? '#FF5AB0' : MAGENTA) : YELLOW; ctx.fillRect(bx + i * cw + 0.5, y + 5, (cw - 1) * fill, 9);
      }
      var leftEnd = bx + bw + 6;
      ctx.textAlign = 'right'; ctx.font = '400 ' + minPx(13, view).toFixed(2) + 'px ' + DISPLAY;
      var hrs = T('brawl.hud.hours') + ' ' + (snap.hours || 0), hw = measure(ctx, hrs);
      if (narrow && view.w - 6 - hw < leftEnd + 60) hrs = String(snap.hours || 0) + ' h';
      outlined(ctx, hrs, view.w - 6, y + 9, '#fff', 2.4);
      var rightStart = view.w - 6 - measure(ctx, hrs) - 6;
      if (snap.stage > 0) {
        var st = T('brawl.stage').replace('{n}', snap.stage), nm = T(snap.stageKey || stageKey(snap.stage)), cx = (leftEnd + rightStart) / 2, avail = rightStart - leftEnd;
        ctx.textAlign = 'center'; var fs = minPx(9, view); ctx.font = '700 ' + fs.toFixed(2) + 'px ' + COMIC;
        var one = st + '  ' + nm;
        if (measure(ctx, one) <= avail) outlined(ctx, one, cx, y + 9, '#fff', 2.2);
        else if (fs * 2 + 1 <= view.h - y + 4 || view.h <= 30) { outlined(ctx, st, cx, y + 9 - fs * 0.52, YELLOW, 2.2); outlined(ctx, nm, cx, y + 9 + fs * 0.52, '#fff', 2.2); }
        else outlined(ctx, nm, cx, y + 9, '#fff', 2.2);
      }
    }

    /* ----- banners, hints, GO, sweep ----- */
    function band(ctx, view, y, h, col, k, slant) {
      var w = view.w + 60, x0 = -30 - (1 - k) * w;
      ctx.beginPath(); ctx.moveTo(x0 + slant, y); ctx.lineTo(x0 + w + slant, y); ctx.lineTo(x0 + w, y + h); ctx.lineTo(x0, y + h); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    }
    function bannerK(B) { var t = (B.t || 0) / 60, dur = B.dur || 2; return { k: ease(Math.min(t / 0.25, (dur - t) / 0.25, 1)), t: t, dur: dur }; }
    function banner(ctx, B, snap, view) {
      if (!B) return;
      var q = bannerK(B), k = q.k, cx = view.w / 2;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (B.kind === 'stage' || B.kind === 'clear') {
        band(ctx, view, 82, 54, B.kind === 'stage' ? 'rgba(224,33,138,.92)' : 'rgba(31,79,216,.92)', k, 18);
        ctx.save(); ctx.globalAlpha = k;
        ctx.font = font('400', 26, DISPLAY, view);
        var line = B.kind === 'stage' ? T('brawl.stage').replace('{n}', B.n || snap.stage) : T('brawl.stageClear');
        ctx.lineWidth = 6; ctx.strokeStyle = B.kind === 'stage' ? '#7A0E4A' : '#0E2A80'; ctx.strokeText(line, cx + 2, 103);
        outlined(ctx, line, cx, 101, YELLOW, 3.2);
        ctx.font = font('700', 11, COMIC, view);
        var sub = B.kind === 'stage' ? T(stageKey(B.n || snap.stage)) : T('brawl.hud.hours') + ' +' + (B.hours != null ? B.hours : snap.hours || 0);
        outlined(ctx, sub, cx, 124, '#fff', 2.4);
        ctx.restore();
        return;
      }
      if (B.kind === 'bossWarn') {
        var on = Math.floor(q.t * 4) % 2;
        ctx.fillStyle = 'rgba(17,17,17,' + (0.35 * k).toFixed(2) + ')'; ctx.fillRect(0, 0, view.w, view.h);
        [70, 140].forEach(function (yy) {
          ctx.save(); ctx.beginPath(); ctx.rect(0, yy, view.w, 12); ctx.clip();
          ctx.fillStyle = YELLOW; ctx.fillRect(0, yy, view.w, 12); ctx.fillStyle = INK;
          for (var x = -24 + mod(q.t * 40, 24); x < view.w + 12; x += 24) { ctx.beginPath(); ctx.moveTo(x, yy + 12); ctx.lineTo(x + 12, yy); ctx.lineTo(x + 24, yy); ctx.lineTo(x + 12, yy + 12); ctx.closePath(); ctx.fill(); }
          ctx.restore();
        });
        ctx.save(); ctx.globalAlpha = k; ctx.font = font('400', 22, DISPLAY, view);
        outlined(ctx, T('brawl.bossWarn'), cx, 111, on ? '#FF5A4A' : YELLOW, 3.4);
        ctx.restore();
        return;
      }
      if (B.kind === 'bossPhase2' || B.kind === 'bossPhase3') {
        ctx.save(); ctx.globalAlpha = k; ctx.translate(cx, 100); ctx.rotate(-0.05); var s = 1 + 0.15 * Math.max(0, 1 - q.t / 0.3); ctx.scale(s, s);
        ctx.font = font('400', 24, DISPLAY, view);
        ctx.lineWidth = 7; ctx.strokeStyle = MAGENTA; ctx.strokeText(T('brawl.' + B.kind), 2, 3);
        outlined(ctx, T('brawl.' + B.kind), 0, 0, YELLOW, 3.4);
        ctx.restore();
        return;
      }
      if (B.kind === 'assist' || B.kind === 'sweep') {
        band(ctx, view, 88, 42, 'rgba(31,79,216,.94)', k, -18);
        ctx.save(); ctx.globalAlpha = k; ctx.font = font('400', B.kind === 'sweep' ? 26 : 22, DISPLAY, view);
        juneMark(ctx, cx - measure(ctx, T('brawl.' + B.kind)) / 2 - 16, 109, 9);
        outlined(ctx, T('brawl.' + B.kind), cx + 6, 109, '#fff', 3.2);
        ctx.restore();
        return;
      }
      if (B.kind === 'break') {
        // upper third (above the canal), so Roo's kneel below stays in view
        ctx.save(); ctx.globalAlpha = k; ctx.translate(cx, 54); var pop = 0.85 + 0.15 * k; ctx.scale(pop, pop);
        rr(ctx, -92, -26, 184, 56, 8); ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 2.4; ctx.strokeStyle = INK; ctx.stroke();
        coffee(ctx, -70, 18, q.t);
        ctx.font = font('400', 22, DISPLAY, view); ctx.lineWidth = 5; ctx.strokeStyle = MAGENTA; ctx.strokeText(T('brawl.breakTitle'), 10, -6);
        outlined(ctx, T('brawl.breakTitle'), 8, -8, YELLOW, 3);
        ctx.font = font('700', 10, COMIC, view); ctx.fillStyle = INK; ctx.fillText(T('brawl.breakSub'), 8, 14);
        ctx.restore();
      }
    }
    /** June's mark: a round badge with a code-drawn spark (no text) */
    function juneMark(ctx, x, y, r) {
      circle(ctx, x, y, r); fillInk(ctx, YELLOW, 1.6);
      star4(ctx, x, y, r * 0.7); fillInk(ctx, BLUE, 0.9);
    }
    function hint(ctx, kind, snap, view) {
      var key = kind === 'combo' ? 'brawl.hintCombo' : kind === 'kick' ? 'brawl.hintKick' : kind === 'guard' ? 'brawl.hintGuard' : null;
      if (!key) return;
      var s = T(key); ctx.font = font('700', 10, COMIC, view); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var w = measure(ctx, s) + 16, h = minPx(10, view) + 7, y = 206 - h / 2, b = 0.5 + 0.5 * Math.sin((snap.t || 0) * 5);
      rr(ctx, view.w / 2 - w / 2, y, w, h, h / 2); ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 1.6 + b * 0.6; ctx.strokeStyle = INK; ctx.stroke();
      ctx.fillStyle = INK; ctx.fillText(s, view.w / 2, y + h / 2 + 0.4);
    }
    function newMonsterRect(ctx, type, view, top) {
      var R = roster(type);
      ctx.font = font('400', 12, DISPLAY, view); var w1 = measure(ctx, T('brawl.newMonster'));
      ctx.font = font('700', 10, COMIC, view); var w2 = measure(ctx, T(R.nameKey));
      return { x: 6, y: top, w: 38 + w1 + 6 + w2 + 10, h: Math.max(30, minPx(12, view) + 8) };
    }
    function newMonsterCard(ctx, type, snap, view, top) {
      var R = roster(type), s1 = T('brawl.newMonster'), s2 = T(R.nameKey);
      ctx.font = font('400', 12, DISPLAY, view); var w1 = measure(ctx, s1);
      ctx.font = font('700', 10, COMIC, view); var w2 = measure(ctx, s2);
      var h = Math.max(30, minPx(12, view) + 8), w = 38 + w1 + 6 + w2 + 10, x = 6, y = top;
      rr(ctx, x, y, w, h, 6); ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 1.8; ctx.strokeStyle = INK; ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.rect(x + 2, y + 2, 32, h - 4); ctx.clip();
      ctx.fillStyle = '#C9ECFF'; ctx.fillRect(x + 2, y + 2, 32, h - 4);
      var sc = Math.min(1, 26 / Math.max(R.w, R.h)) * (R.boss ? 1 : 1);
      ctx.translate(x + 18, y + h - 3); ctx.scale(sc, sc);
      foeBody(ctx, { type: type, id: 1, act: 'idle', actT: 0, x: 0, z: 0, y: 0, hp: 1, hpMax: 1, flash: 0 }, { t: snap.t || 0, mode: 'open', look: [1, 0] });
      ctx.restore();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = font('400', 12, DISPLAY, view); outlined(ctx, s1, x + 38, y + h / 2, MAGENTA, 2);
      ctx.font = font('700', 10, COMIC, view); ctx.fillStyle = INK; ctx.fillText(s2, x + 38 + w1 + 6, y + h / 2 + 0.5);
    }
    function goArrow(ctx, snap, view) {
      if (Math.floor((snap.tick || 0) / 15) % 2) return;
      var x = view.w - 64, y = 104, R = snap.roo;
      // over Roo's head (he ends a wave on the right): move up under the HUD row instead
      if (R) { var rx = R.x - (snap.camX || 0), ry = 150 + R.z - (R.y || 0); if (rx + 14 > x - 34 && rx - 14 < x + 38 && ry - 78 < y + 16 && ry > y - 16) y = view.portrait ? 30 : 44; }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font('400', 24, DISPLAY, view);
      ctx.lineWidth = 6; ctx.strokeStyle = MAGENTA; ctx.strokeText(T('brawl.go'), x + 2, y + 2);
      outlined(ctx, T('brawl.go'), x, y, YELLOW, 3.2);
      ctx.beginPath(); ctx.moveTo(x + 18, y - 9); ctx.lineTo(x + 34, y); ctx.lineTo(x + 18, y + 9); ctx.lineTo(x + 18, y + 4); ctx.lineTo(x + 12, y + 4); ctx.lineTo(x + 12, y - 4); ctx.lineTo(x + 18, y - 4); ctx.closePath();
      fillInk(ctx, YELLOW, 2);
    }
    function sweepFlash(ctx, sw, view) {
      var k = clamp(sw / 60, 0, 1);
      ctx.fillStyle = 'rgba(31,79,216,' + (0.38 * k).toFixed(3) + ')'; ctx.fillRect(0, 0, view.w, view.h);
      var x = (1 - k) * (view.w + 40) - 20, g = ctx.createLinearGradient(x - 24, 0, x + 4, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.85, 'rgba(255,255,255,.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(x - 24, 0, 28, view.h);
    }

    /* ----- title and win screens ----- */
    function title(ctx, snap, view) {
      var t = snap.t || 0, cx = 262;
      var g = ctx.createLinearGradient(130, 0, 384, 0); g.addColorStop(0, 'rgba(17,17,17,0)'); g.addColorStop(0.4, 'rgba(17,17,17,.38)'); g.addColorStop(1, 'rgba(17,17,17,.5)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, view.w, view.h);
      var mons = [['oldFields', 220, 200], ['messyReports', 300, 214], ['missingAuto', 352, 176]];
      mons.forEach(function (m, i) {
        ctx.save(); ctx.translate(m[1], m[2] - (m[0] === 'missingAuto' ? 10 : 0)); ctx.scale(-0.8, 0.8);
        shadow(ctx, 0, m[0] === 'missingAuto' ? 10 : 0, 16, 3.5);
        foeBody(ctx, { type: m[0], id: i + 1, act: 'idle', actT: 0, x: m[1], z: 50, y: 0, hp: 1, hpMax: 1, flash: 0 }, { t: t, mode: 'angry', look: [1, 0] });
        ctx.restore();
      });
      shadow(ctx, 74, 222, 34, 6);
      heroRoo(ctx, 74, 222, 110, t, 'hero');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = font('400', 34, DISPLAY, view);
      var ti = T('brawl.title'), tw = measure(ctx, ti), s = Math.min(1, 236 / tw);
      ctx.save(); ctx.translate(cx, 62); ctx.scale(s, s); ctx.rotate(-0.04);
      ctx.lineWidth = 9; ctx.strokeStyle = MAGENTA; ctx.strokeText(ti, 3, 4);
      outlined(ctx, ti, 0, 0, YELLOW, 5); ctx.restore();
      ctx.font = font('700', 11, COMIC, view); outlined(ctx, T('brawl.subtitle'), cx, 92, '#fff', 2.6);
      if (t >= 0.6 && Math.floor(t * 2) % 2 === 0) { ctx.font = font('400', 16, DISPLAY, view); outlined(ctx, T(view.arcade ? 'brawl.arcade.start' : view.touch ? 'brawl.startTouch' : 'brawl.start'), cx, 124, '#fff', 3); }
      // the keys are listed once, by the screen's legend under the monitor (brawl-ui.js), not again in here
    }
    function fmtTime(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
    function winCard(ctx, snap, view) {
      var W = snap.win || {}, t = W.t != null ? W.t : 0;
      ctx.fillStyle = 'rgba(17,17,17,.45)'; ctx.fillRect(0, 0, view.w, view.h);
      for (var i = 0; i < 26; i++) {
        var cx2 = hash2(i, 3) * view.w, sp = 18 + hash2(i, 4) * 22, cy = mod(hash2(i, 5) * 260 + t * sp, 260) - 10;
        ctx.save(); ctx.translate(cx2 + Math.sin(t * 2 + i) * 6, cy); ctx.rotate(t * 3 + i); ctx.fillStyle = [MAGENTA, YELLOW, BLUE, '#23C9E8', '#fff'][i % 5]; ctx.fillRect(-2, -1.2, 4, 2.4); ctx.restore();
      }
      shadow(ctx, 70, 224, 30, 5);
      heroRoo(ctx, 70, 224, 104, t, 'victory');
      var x0 = 146, x1 = 376, y0 = 22, cx = (x0 + x1) / 2;
      // the card is as tall as its content: title, four rows, rank, hand-off lines, then the continue line at the bottom
      var rh = Math.max(16, minPx(10, view) + 5), ry = y0 + 48 + 4 * rh + 6;
      ctx.font = font('700', 9, COMIC, view);
      var hand = wrapText(ctx, T('brawl.winHandoff'), x1 - x0 - 20), lh = minPx(9, view) * 1.15;
      var handEnd = ry + 18 + (hand.length - 1) * lh, contY = handEnd + Math.max(16, minPx(13, view) * 0.6 + 10), y1 = contY + Math.max(12, minPx(13, view) * 0.5 + 6);
      ctx.fillStyle = MAGENTA; ctx.fillRect(x0 + 4, y0 + 5, x1 - x0, y1 - y0);
      rr(ctx, x0, y0, x1 - x0, y1 - y0, 6); ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 2.6; ctx.strokeStyle = INK; ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var ti = T(W.title === 'win' ? 'brawl.winTitle' : 'brawl.winTitleAssist');
      ctx.font = font('400', 22, DISPLAY, view); var s = Math.min(1, (x1 - x0 - 16) / measure(ctx, ti));
      ctx.save(); ctx.translate(cx, y0 + 20); ctx.scale(s, s); ctx.lineWidth = 6; ctx.strokeStyle = MAGENTA; ctx.strokeText(ti, 2, 2.5); outlined(ctx, ti, 0, 0, YELLOW, 3.4); ctx.restore();
      var rows = [['brawl.winHours', W.hours || 0, false], ['brawl.winMonsters', W.monsters || 0, false], ['brawl.winBreaks', W.breaks || 0, false], ['brawl.winTime', W.time || 0, true]];
      rows.forEach(function (r, i) {
        var st = 0.5 + 0.35 * i, k = clamp((t - st) / 0.7, 0, 1); if (t < st) return;
        var y = y0 + 48 + i * rh, v = Math.round(r[1] * k);
        if (i % 2 === 0) { ctx.fillStyle = 'rgba(31,79,216,.08)'; ctx.fillRect(x0 + 8, y - rh / 2 + 1, x1 - x0 - 16, rh - 2); }
        ctx.textAlign = 'left'; ctx.font = font('700', 10, COMIC, view); ctx.fillStyle = INK; ctx.fillText(T(r[0]), x0 + 14, y + 0.5);
        ctx.textAlign = 'right'; ctx.font = font('400', 14, DISPLAY, view); ctx.fillStyle = BLUE; ctx.fillText(r[2] ? fmtTime(v) : String(v), x1 - 14, y + 0.5);
      });
      if (t >= 2.3) {
        var pk = clamp((t - 2.3) / 0.25, 0, 1), ps = pk < 1 ? 0.5 + pk * 0.7 : 1 + 0.03 * Math.sin(t * 4);
        ctx.save(); ctx.translate(cx, ry); ctx.scale(Math.min(ps, 1.2), Math.min(ps, 1.2)); ctx.rotate(-0.03);
        ctx.textAlign = 'center'; ctx.font = font('400', 16, DISPLAY, view); outlined(ctx, T('brawl.rank' + clamp(W.rank || 1, 1, 3)), 0, 0, MAGENTA, 2.6, '#fff');
        ctx.restore();
      }
      ctx.textAlign = 'center'; ctx.font = font('700', 9, COMIC, view); ctx.fillStyle = INK;
      hand.forEach(function (ln, i) { ctx.fillText(ln, cx, ry + 18 + i * lh); });
      // the continue line stays put (a slow breath, not a blink, so the card never shows an empty band)
      ctx.strokeStyle = 'rgba(17,17,17,.18)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0 + 18, contY - 10); ctx.lineTo(x1 - 18, contY - 10); ctx.stroke();
      ctx.font = font('400', 13, DISPLAY, view); var cs = T(view.arcade ? 'brawl.arcade.winContinue' : view.touch ? 'brawl.winContinueTouch' : 'brawl.winContinue'), sc2 = Math.min(1, (x1 - x0 - 12) / measure(ctx, cs));
      ctx.save(); ctx.globalAlpha = t < 0.6 ? 0.5 : 0.85 + 0.15 * Math.sin(t * 4); ctx.translate(cx, contY); ctx.scale(sc2, sc2); outlined(ctx, cs, 0, 0, BLUE, 2.4, '#fff'); ctx.restore();
    }
    function greedyWrap(ctx, words, maxW) {
      var lines = [], cur = '';
      for (var i = 0; i < words.length; i++) { var nx = cur ? cur + ' ' + words[i] : words[i]; if (cur && measure(ctx, nx) > maxW) { lines.push(cur); cur = words[i]; } else cur = nx; }
      if (cur) lines.push(cur);
      return lines;
    }
    // balanced: the narrowest width (to 1/64 of maxW) that still needs no more lines, so no one-word orphan line
    function wrapText(ctx, s, maxW) {
      var words = s.split(' '), lines = greedyWrap(ctx, words, maxW);
      if (lines.length < 2) return lines;
      var lo = 0, hi = maxW;
      for (var it = 0; it < 6; it++) { var mid = (lo + hi) / 2; if (greedyWrap(ctx, words, mid).length <= lines.length) hi = mid; else lo = mid; }
      return greedyWrap(ctx, words, hi);
    }

    /* ----- one frame ----- */
    function begin(ctx, view) {
      ctx.setTransform(view.scale, 0, 0, view.scale, 0, 0);
      ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.imageSmoothingEnabled = true; ctx.setLineDash([]);
    }
    function brightK(snap, foes) {
      if (snap.stage !== 4) return 0;
      if (snap.fx && typeof snap.fx.bright === 'number') return clamp(snap.fx.bright, 0, 1);
      if (snap.phase === 'win') return 1;
      for (var i = 0; i < foes.length; i++) if ((foes[i].boss || foes[i].type === 'techDebt') && foes[i].act === 'ko') return ease((foes[i].actT || 0) / 60);
      return 0;
    }
    function draw(ctx, snap, view) {
      if (!ctx || !snap || !view) return;
      counter.drawImage = 0;
      setPx(view);
      begin(ctx, view);
      var t = snap.t || 0, tick = snap.tick || 0, fx = snap.fx || {}, foes = snap.foes || [], hi = view.quality !== 'low';
      var stage = snap.phase === 'title' || !(snap.stage >= 1) ? 1 : snap.stage;
      var camX = snap.phase === 'title' ? t * 8 : snap.camX || 0;
      var bk = brightK(snap, foes), L = layers(stage, false), LB = bk > 0 ? layers(stage, true) : null;
      var sh = fx.shake ? fx.shake : 0, shx = sh ? (hash2(tick, 1) - 0.5) * 2 * sh : 0, shy = sh ? (hash2(tick, 2) - 0.5) * sh : 0;
      ctx.save(); ctx.translate(shx, shy);
      if (bk < 1) backdrop(ctx, L, camX, t, view, hi);
      if (LB) backdrop(ctx, LB, camX, t, view, hi, bk < 1 ? bk : undefined);
      if (snap.phase === 'title') {
        ctx.restore();
        if (hi) foreground(ctx, L, camX, view);
        title(ctx, snap, view);
        return;
      }
      var zones = fx.zones || [], i;
      for (i = 0; i < zones.length; i++) zone(ctx, zones[i], camX, t);
      // ground shadows (and the Slow Processes aura) under everything
      for (i = 0; i < foes.length; i++) {
        var f = foes[i], R = roster(f.type), fsx = f.x - camX, gy = 150 + f.z;
        if (fsx < -R.w - 70 || fsx > view.w + R.w + 70) continue;
        if (f.type === 'slowProc' && f.act !== 'ko') {
          ctx.save(); ellipse(ctx, fsx, gy, 60, 18); ctx.fillStyle = 'rgba(154,143,194,.13)'; ctx.fill();
          ctx.setLineDash([1.5, 3.2]); ctx.lineDashOffset = -t * 8; ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(110,99,160,.8)'; ctx.stroke(); ctx.restore();
        }
        var sk = f.act === 'ko' ? clamp(1 - (f.actT || 0) / 24, 0, 1) : 1, lift = clamp(1 - (f.y || 0) / 80, 0.4, 1);
        if (sk > 0) shadow(ctx, fsx, gy, R.w * 0.48 * sk * lift, Math.min(5, R.w * 0.09) * sk * lift);
      }
      var roo = snap.roo;
      if (roo) shadow(ctx, roo.x - camX, 150 + roo.z, 14 * clamp(1 - (roo.y || 0) / 80, 0.4, 1), 4);
      (snap.pickups || []).forEach(function (p) { shadow(ctx, p.x - camX, 150 + p.z, 6, 2); });
      (snap.shots || []).forEach(function (p) { shadow(ctx, p.x - camX, 150 + p.z, 6 * clamp(1 - (p.y || 0) / 80, 0.3, 1), 2); });
      // actors, painter-sorted by depth
      var items = [];
      // the boss is a far layer (sorted before everything): Roo stands inside its 150 u footprint to reach it, so a
      // depth sort hid him (and his kicks) behind it whenever his lane was behind the boss's
      for (i = 0; i < foes.length; i++) items.push({ z: foes[i].boss || foes[i].type === 'techDebt' ? -1e6 : foes[i].z, k: 0, o: foes[i], n: i });
      if (roo) items.push({ z: roo.z, k: 1, o: roo, n: -1 });
      (snap.pickups || []).forEach(function (p, j) { items.push({ z: p.z, k: 2, o: p, n: 100 + j }); });
      (snap.shots || []).forEach(function (p, j) { items.push({ z: p.z + 0.01, k: 3, o: p, n: 200 + j }); });
      // a locked Roo: the chain from Vendor Lock to his chest, just in front of whichever of the two is nearer (a monster
      // in a nearer lane between them still paints over it)
      var lockF = null;
      if (roo && roo.act === 'locked' && roo.lock) for (i = 0; i < foes.length; i++) if (foes[i].id === roo.lock.by && foes[i].act !== 'ko') lockF = foes[i];
      if (lockF) items.push({ z: Math.max(roo.z, lockF.z) + 0.005, k: 4, o: lockF, n: 300 });
      items.sort(function (a, b) { return a.z - b.z || a.n - b.n; });
      var post = [], bossF = null;
      for (i = 0; i < items.length; i++) {
        var it = items[i], o = it.o;
        if (it.k === 0) {
          var Rf = roster(o.type), sx = o.x - camX, sy = 150 + o.z - (o.y || 0);
          if (sx < -Rf.w - 40 || sx > view.w + Rf.w + 40) continue;
          if (o.boss || o.type === 'techDebt') { bossF = o; bossWhip(ctx, o, sx, sy, zones, t); }
          drawFoe(ctx, o, { sx: sx, sy: sy, t: t, roo: roo, vw: view.w }, post);
        } else if (it.k === 1) drawRoo(ctx, o, o.x - camX, 150 + o.z - (o.y || 0), t, tick);
        else if (it.k === 2) coffee(ctx, o.x - camX, 150 + o.z - (o.y || 0), t);
        else if (it.k === 4) chainRun(ctx, o, camX, roo.x - camX + (o.x >= roo.x ? 6 : -6), 150 + roo.z - (roo.y || 0) - 30, false);
        else shot(ctx, o, camX, t, foes);
      }
      ctx.restore();
      if (hi) { if (bk < 1) foreground(ctx, L, camX, view); if (LB) foreground(ctx, LB, camX, view, bk < 1 ? bk : undefined); }
      // hit words, KO words and confetti
      var words = fx.words;
      if (words && words.length) {
        // quick repeat hits on one target: the newest word wins, an older one fades out over 4 steps, and successive
        // words alternate left and right of the hit (they piled up into one unreadable smear); big KO words on top
        var newest = {}, order = {}, wordSpots = [];
        words.forEach(function (W) { var id = W.id === undefined ? 'n' : W.id; if (!(id in newest) || (W.t || 0) < newest[id]) newest[id] = W.t || 0; order[id] = (order[id] || 0) + 1; });
        words.slice().sort(function (a, b) { return (a.big ? 1 : 0) - (b.big ? 1 : 0) || (b.t || 0) - (a.t || 0); }).forEach(function (W) {
          var id = W.id === undefined ? 'n' : W.id, k = clamp((W.t || 0) / 30, 0, 1), fade = 1, nx = 0, ny = 0;
          if (k >= 1) return;
          if (!W.big && (W.t || 0) > newest[id]) { fade = 1 - newest[id] / 4; if (fade <= 0) return; }
          if (!W.big && order[id] > 1 && (W.t || 0) === newest[id]) { var side = (W.word || 0) % 2 ? 1 : -1; nx = side * 12; ny = -8; }
          // words on different targets at once (a double kick: WHAM! and BAM!) step aside so one never hides the other
          var sz = W.big ? 15 : 11, wx = W.x - camX + nx, wy = 150 + W.z - (W.y || 40) + ny;
          for (var tryN = 0, q; tryN < 4; tryN++) {
            for (q = 0; q < wordSpots.length; q++) if (wordSpots[q][2] !== id && Math.abs(wordSpots[q][0] - wx) < (sz + wordSpots[q][3]) * 1.9 && Math.abs(wordSpots[q][1] - wy) < (sz + wordSpots[q][3]) * 0.9) break;
            if (q === wordSpots.length) break;
            wx = clamp(wx + (wx < wordSpots[q][0] ? -1 : 1) * (sz + wordSpots[q][3]) * 1.9 - (wx - wordSpots[q][0]), sz * 2.5, view.w - sz * 2.5);
            if (tryN >= 1) wy -= sz * 1.2;
          }
          wordSpots.push([wx, wy, id, sz]);
          comicWord(ctx, typeof W.word === 'string' ? W.word : word(W.word || 0), wx, wy, sz, k, view, undefined, fade);
        });
      } else {
        for (i = 0; i < foes.length; i++) {
          f = foes[i];
          if (f.act === 'hurt' && (f.actT || 0) < 16) {
            var Rh = roster(f.type), dir = f.face || 1;
            comicWord(ctx, word((f.id || 0) + Math.round(f.hp || 0)), f.x - camX + dir * Rh.w * 0.25, 150 + f.z - (f.y || 0) - Rh.h * 0.75, 10, (f.actT || 0) / 16, view, dir > 0 ? -0.15 : 0.15);
          }
        }
      }
      post.forEach(function (p) {
        var k = clamp(p.t / 34, 0, 1);
        confetti(ctx, p.x, p.y, p.id || 1, k, 6);
        if (!(words && words.length) && k < 1) comicWord(ctx, word(p.id || 0), p.x, p.y - 12, 15, k, view);
      });
      for (i = 0; i < foes.length; i++) {
        f = foes[i];
        if (f.act === 'block' || f.block > 0) { Rh = roster(f.type); comicWord(ctx, T('brawl.block'), f.x - camX + (f.face || 1) * 10, 150 + f.z - (f.y || 0) - Rh.h - 6, 10, clamp((f.actT || f.block || 0) / 30, 0, 0.7), view, 0.08); }
      }
      // names, bars and HUD
      var hudBottom = view.portrait ? 2 : 25;
      if (bossF && bossF.act !== 'ko') hudBottom += 0;
      var blocks = [];
      // Roo's head and shoulders (a name may cover his legs before it climbs far away from its monster)
      if (roo) { var rsy = 150 + roo.z - (roo.y || 0); blocks.push({ x: roo.x - camX - 13, y: rsy - 76, w: 26, h: 40 }); }
      if (fx.newMonster) blocks.push(newMonsterRect(ctx, fx.newMonster, view, (view.portrait ? 4 : 28) + (bossF ? 24 : 0)));
      // MASH! over a chained Roo: names keep off it as they keep off his head
      var mashAt = roo && roo.act === 'locked' && snap.phase === 'play' ? mashRect(ctx, roo, roo.x - camX, rsy, view) : null;
      if (mashAt) blocks.push(mashAt);
      labels(ctx, foes, camX, view, hudBottom + (bossF ? 24 : 0), blocks, roo);
      if (mashAt) mashPrompt(ctx, roo, roo.x - camX, rsy, t, view, mashAt);
      if (!view.portrait) {
        var hg = ctx.createLinearGradient(0, 0, 0, 30); hg.addColorStop(0, 'rgba(17,17,17,.45)'); hg.addColorStop(1, 'rgba(17,17,17,0)');
        ctx.fillStyle = hg; ctx.fillRect(0, 0, view.w, 30);
        hudRow(ctx, snap, view, 4);
      }
      if (bossF && bossF.act !== 'ko' && snap.phase === 'play') bossBar(ctx, bossF, view, view.portrait ? 9 : 32);
      if (snap.phase === 'win') { winCard(ctx, snap, view); lastStats = { drawImage: counter.drawImage, layers: Object.keys(sets).length, textures: Object.keys(texs).length, cachePx: cachePx }; return; }
      if (fx.go) goArrow(ctx, snap, view);
      if (fx.hint) hint(ctx, fx.hint, snap, view);
      if (fx.newMonster) newMonsterCard(ctx, fx.newMonster, snap, view, (view.portrait ? 4 : 28) + (bossF ? 24 : 0));
      if (fx.sweep > 0) sweepFlash(ctx, fx.sweep, view);
      banner(ctx, fx.banner, snap, view);
      lastStats = { drawImage: counter.drawImage, layers: Object.keys(sets).length, textures: Object.keys(texs).length, cachePx: cachePx };
    }
    function drawCard(ctx, kind, data, view) {
      if (!ctx || !view) return;
      begin(ctx, view);
      var cx = view.w / 2;
      if (kind === 'hud') {
        ctx.fillStyle = INK; ctx.fillRect(0, 0, view.w, view.h);
        // the title and loading cards already show the game's name in the screen: the strip stays quiet until play
        if (data && data.roo && data.phase === 'play' || data && data.phase === 'win') hudRow(ctx, data, view, (view.h - 18) / 2);
        return;
      }
      if (kind === 'pause') {
        // a comic card like the win card (ink outline, paper fill, magenta offset) with the two pills inside it; the pills
        // stay at y 116 (brawl-ui.js measures its QUIT tap band from there)
        ctx.fillStyle = 'rgba(17,17,17,.62)'; ctx.fillRect(0, 0, view.w, view.h);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        var pt = T('brawl.pauseTitle'), keys = data && data.arcade ? T('brawl.arcade.pauseKeys') : data && data.touch ? '' : T('brawl.pauseKeys');
        ctx.font = font('400', 32, DISPLAY, view); var tw0 = measure(ctx, pt);
        ctx.font = font('700', 10, COMIC, view); var kw = keys ? measure(ctx, keys) : 0;
        ctx.font = font('400', 14, DISPLAY, view);
        var a = T('brawl.pauseResume'), b = T('brawl.pauseQuit'), wa = measure(ctx, a) + 26, wb = measure(ctx, b) + 26, h = minPx(14, view) + 10, gap = 12;
        var x0 = cx - (wa + wb + gap) / 2, y = 116;
        var cw = Math.min(view.w - 16, Math.max(200, wa + wb + gap + 32, tw0 + 40, kw + 28));
        var cy0 = 44, cy1 = keys ? y + h + 30 : y + h + 16;
        ctx.fillStyle = MAGENTA; ctx.fillRect(cx - cw / 2 + 4, cy0 + 5, cw, cy1 - cy0);
        rr(ctx, cx - cw / 2, cy0, cw, cy1 - cy0, 6); ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 2.6; ctx.strokeStyle = INK; ctx.stroke();
        ctx.save(); ctx.font = font('400', 32, DISPLAY, view); ctx.translate(cx, 74); ctx.rotate(-0.03);
        ctx.lineWidth = 8; ctx.strokeStyle = MAGENTA; ctx.strokeText(pt, 2, 2); outlined(ctx, pt, 0, 0, YELLOW, 4.4);
        ctx.restore();
        ctx.font = font('400', 14, DISPLAY, view);
        rr(ctx, x0, y, wa, h, h / 2); ctx.fillStyle = BLUE; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.fillText(a, x0 + wa / 2, y + h / 2 + 0.5);
        rr(ctx, x0 + wa + gap, y, wb, h, h / 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
        ctx.fillStyle = INK; ctx.fillText(b, x0 + wa + gap + wb / 2, y + h / 2 + 0.5);
        if (keys) { ctx.font = font('700', 10, COMIC, view); ctx.fillStyle = INK; ctx.fillText(keys, cx, y + h + 15); }
        return;
      }
      if (kind === 'loading' || kind === 'error') {
        var g = ctx.createLinearGradient(0, 0, 0, view.h); g.addColorStop(0, '#2E7BE6'); g.addColorStop(1, '#173AA8');
        ctx.fillStyle = kind === 'error' ? INK : g; ctx.fillRect(0, 0, view.w, view.h);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font('400', 26, DISPLAY, view);
        ctx.lineWidth = 7; ctx.strokeStyle = MAGENTA; ctx.strokeText(T('brawl.title'), cx + 2, view.h / 2 - 6);
        outlined(ctx, T('brawl.title'), cx, view.h / 2 - 8, YELLOW, 4);
        if (kind === 'loading') for (var i = 0; i < 3; i++) { circle(ctx, cx - 12 + i * 12, view.h / 2 + 22, 3); fillInk(ctx, i === 1 ? YELLOW : '#fff', 1.2); }
        else { ctx.save(); ctx.translate(cx, view.h / 2 + 26); drawTex(ctx, (setPx(view), tex('redTapeShield'))); ctx.restore(); }
      }
    }

    return {
      setImage: function (img) {
        image = img || null;
        var S = JG.BRAWL_SPRITES;
        sheet = image && S && S.anims ? S : null;
      },
      draw: draw,
      drawCard: drawCard,
      release: function () { image = null; sheet = null; sets = {}; texs = {}; flashes = {}; widths = {}; cachePx = 0; },
      stats: function () { return { drawImage: lastStats.drawImage, layers: lastStats.layers, textures: lastStats.textures, cachePx: lastStats.cachePx }; },
      debug: {
        foe: function (ctx, f, opts2) {
          opts2 = opts2 || {}; var view = opts2.view || { scale: 2 }; setPx(view);
          var R = roster(f.type), post = [];
          shadow(ctx, 0, 0 + (f.y || 0), R.w * 0.48, Math.min(5, R.w * 0.09));
          drawFoe(ctx, f, { sx: 0, sy: 0, t: opts2.t || 0, roo: opts2.roo || { x: (f.x || 0) - 60, z: f.z || 0, y: 0 } }, post);
          post.forEach(function (p) { var k = clamp(p.t / 34, 0, 1); confetti(ctx, p.x, p.y, p.id || 1, k, 6); if (k < 1) comicWord(ctx, word(p.id || 0), p.x, p.y - 12, 15, k, view); });
        },
        roo: function (ctx, R, t) { shadow(ctx, 0, 0, 14, 4); drawRoo(ctx, R, 0, 0, t || 0, 0); },
        /** the last draw's name labels and monster body rects (view units; dev checks) */
        labels: function () {
          return { labels: lastLabels.map(function (q) { return { id: q.f.id, type: q.f.type, show: q.show, x: q.rect.x, y: q.rect.y, w: q.rect.w, h: q.rect.h, head: q.bottom, ox: q.x, ox0: q.x0, ox1: q.x1 }; }),
            bodies: lastBodies.map(function (q) { return { id: q.f.id, type: q.f.type, x: q.r.x, y: q.r.y, w: q.r.w, h: q.r.h, boss: !!q.r.boss }; }) };
        }
      }
    };
  }

  JG.brawlArt = { create: create };
})();
