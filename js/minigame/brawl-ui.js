/* JG.brawl: ORG-LAND BRAWL's screen, controller and loop (plan Stage 3 "Screen and controller"; DESIGN.md sections 1,
 * 4 and 7). The montage offers it ("Push Y to join the fight"); act3.js runs JG.brawl.play inside the director's
 * w.takeover after the camera pushes into Roo's monitor (shot 'montage.join'). Classic IIFE; no DOM or THREE at load
 * (the overlay is built on the first play()). Styles only through JG.css('ui-brawl', ...), strings only through
 * JG.text('brawl.*'); no timers, rAF, wall clock or Math.random (the loop is the takeover scope's everyTick).
 *
 * The interface is FROZEN (INTERFACES.md section 4):
 *   JG.brawl.preload() -> Promise<img | null>   loads the Roo atlas named by JG.BRAWL_SPRITES (null: none or broken;
 *                                               never warns). Runs by itself when the montage beat starts (not in auto
 *                                               mode); the atlas is dropped again when the montage beat ends.
 *   JG.brawl.release()                          drops the atlas (the next play() reloads it)
 *   JG.brawl.play(w, tools) -> Promise<'win'|'assist'|'timeout'|'idle'|'quit'|'error'>
 *       w      the w2 of a director w.takeover (its scope owns the run: cancelling it removes everything at once and the
 *              promise rejects with JG.Cancel)
 *       tools  {seed?, cap?, arcade?} -> JG.brawlCore.create({seed, cap}); defaults JG.config.seed and JG.config.brawlCap.
 *              arcade: true (the #arcade kiosk, site/js/story/arcade.js; an addition): no office monitor or film (the
 *              monitor grows from the middle of a dark screen), the title waits for ANY controller button (or J / K /
 *              Enter / Space) instead of starting by itself after 30 s, and 45 s untouched on it ends the run 'idle'
 *              (the kiosk grows a fresh title); the win card holds 2 s before a press can close it; controller wording
 *              (legend "D-PAD MOVE  A / B FIGHT  START PAUSE", "PRESS ANY BUTTON", the pause card's START / SELECT
 *              line); no SOUND button; the montage instrumental plays from the fight's start to the end of the run;
 *              any press wakes suspended audio (JG.arcade.wake)
 *   JG.brawl.press(action) -> bool              the one path for keys, buttons and tests: 'jab' | 'kick' | 'esc' (pause;
 *                                               on the pause card, title or win screen: quit) | 'resume' | 'quit'
 *   JG.brawl.state(full?) -> null | {phase, paused, t, g, stage, wave, hours, breaks, hp, foes, result, layout, sprites,
 *                       overlay, canvas: {w, h, css}}  (+ additions: anim 'intro'|'outro'|null, k 0..1 of that anim,
 *                       loading, touch, muted, draws; with full = true also snap, a fresh core snapshot, for dev bots)
 *
 * What play() does: pauses the office film (monitor prop videoHold), stops the 3D render (JG.loop.setRendering(false):
 * the push-in's last frame stays behind a dim layer), grows a monitor (ink bezel, no brand) out of the projected
 * monitor rect over INTRO s, shows the core's title, then steps the core at 1/60 s from a fixed-step accumulator fed
 * by w.scope.everyTick (at most 5 steps per tick) and draws once per tick (fixed-step test pump: every
 * round(2 x timeScale) ticks). On a result it shrinks back into the monitor over OUTRO s and resolves. Sounds come
 * from the core's events through w.sfx (SOUND-MAP.md), one copy of an id per 3 steps, at most 4 per tick.
 *
 * Layouts (state().layout): 'wide' desktop (legend strip of key caps under the monitor, SOUND button at its end);
 * 'strip' portrait (monitor with the HUD row in its top bezel inside the top square; on touch a controller on the
 * paper strip below: d-pad left, JAB / KICK right, QUIT pill and SOUND on top); 'side' touch landscape (d-pad and QUIT
 * in the left gutter, JAB / KICK and SOUND in the right); 'over' touch where the gutters are too narrow (controls
 * over the screen's lower corners). Every control is >= 44 px, inside the safe area, and none overlap. Generic shapes
 * in June's colours; no console glyphs.
 *
 * Input: J / K / Esc through JG.input.on('key'); X = jab, Y = kick through JG.input.on('press') (keyboard X / Y);
 * movement is JG.input.move (mz = -move.y: arrows, WASD, a pad's D-pad or stick); the on-screen d-pad feeds
 * JG.input.setVirtualMove (8-way, pointer capture, one finger each for pad and buttons).
 * Gamepad (pollPad; JG.input.grabPad(true) while a run is up, so the pad's buttons press nothing else): face buttons
 * 0 and 2 jab, 1 and 3 kick (Xbox-style "standard" pads: A / X jab, B / Y kick; generic SNES-style USB pads, X=0 A=1
 * B=2 Y=3: X / B jab, A / Y kick). Start (9): on the title and win card it continues, in the fight it pauses, on the
 * pause card it resumes. Select / Back (8): on the pause card it quits; in the fight it mutes (as before), in arcade
 * it does nothing there. On the pause card the jab buttons resume and B (1) still quits (the story's old mapping;
 * kick means nothing while paused); in arcade every button but Select resumes. In arcade any button (D-pad aside)
 * continues the title and win card. On
 * the pause card a tap on QUIT quits and any other tap resumes; on the title and win card a tap is a jab. Window blur
 * ('input-blur') and a hidden tab open the pause card (not on the win card, which returns by itself); 45 s paused
 * with no input returns 'idle' (in arcade steering does not count as input there: only a button, key or tap does).
 * Chained by Vendor Lock (snap roo.act 'locked'), every jab or kick edge from any of these (keys J / K / X / Y, any pad
 * face button, the touch JAB / KICK buttons) is a mash: the core counts it and the art draws MASH! and its pips; the
 * mash events sound through the same rate-limited sfx (chain swish, lock thud, mash pop, escape ting). A second press
 * in the same frame (two thumbs on JAB and KICK, A and B together) waits for the next step instead of merging into
 * one edge, so every press fills a pip.
 * DOM hooks (tests): overlay [data-ui=brawl], game canvas canvas.bz-cv, HUD canvas canvas.bz-hud, monitor .bz-mon,
 * legend [data-ui=brawl-legend], controls [data-brawl=esc|jab|kick|dpad|mute] (QUIT pill = esc).
 * state() also reports arcade (bool). */
(function () {
  'use strict';
  var JG = window.JG = window.JG || {};
  var STEP = 1 / 60, MAX_STEPS = 5, INTRO = 0.5, OUTRO = 0.32, HUD_U = 24, LOAD_WAIT = 2;
  // #arcade: the title never starts the fight by itself (the 45 s idle rule ends it first), a title that someone keeps
  // steering without a button press still ends after ARCADE_TITLE_MAX s, and the win card holds ARCADE_WIN_ARM s
  var ARCADE_TUNE = { titleMaxSec: 1e6, winArmSec: 2 }, ARCADE_TITLE_MAX = 120, PAD_N = 20;
  var MASH_Q_MAX = 4; // queued same-frame mashes (more than this in one frame is a stuck key, not a player)
  var LEGEND = [['brawl.caps.move', 'brawl.keys.move'], ['brawl.caps.jab', 'brawl.keys.jab'], ['brawl.caps.kick', 'brawl.keys.kick'], ['brawl.caps.quit', 'brawl.keys.quit']];
  var LEGEND_ARCADE = [['brawl.arcade.caps.move', 'brawl.arcade.keys.move'], ['brawl.arcade.caps.fight', 'brawl.arcade.keys.fight'], ['brawl.arcade.caps.pause', 'brawl.arcade.keys.pause']];
  var CSS = [
    '.jg-brawl{position:absolute;inset:0;z-index:6;pointer-events:auto;touch-action:none;-webkit-user-select:none;user-select:none;overflow:hidden;',
    '  -webkit-touch-callout:none;font-family:var(--comic)}',
    '.jg-brawl[hidden]{display:none!important}',
    '.jg-brawl .bz-safe{position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:var(--sat,0px) var(--sar,0px) var(--sab,0px) var(--sal,0px)}',
    // the frozen office frame stays faintly visible behind a dim layer; portrait phones get paper under the controller
    '.jg-brawl .bz-dim{position:absolute;inset:0;background:rgba(12,14,28,.97);',
    '  background-image:radial-gradient(rgba(31,79,216,.22) 1px,transparent 1.6px);background-size:7px 7px}',
    '.jg-brawl .bz-paper{position:absolute;left:0;right:0;bottom:0;background:var(--paper,#FFF8E7);border-top:3px solid var(--ink,#111);',
    '  background-image:radial-gradient(rgba(31,79,216,.13) 1.2px,transparent 1.8px);background-size:9px 9px}',
    // the monitor: a chunky ink-outlined bezel, a little power light, nothing written on it
    '.jg-brawl .bz-mon{position:absolute;box-sizing:border-box;border:3px solid var(--ink,#111);border-radius:16px;transform-origin:0 0;',
    '  background:linear-gradient(#2C3040,#1B1E2A 60%,#151722);box-shadow:0 0 0 3px var(--paper,#FFF8E7),7px 7px 0 3px var(--ink,#111);will-change:transform}',
    '.jg-brawl .bz-mon .led{position:absolute;width:8px;height:8px;border-radius:50%;background:var(--yellow,#FFD21F);border:2px solid var(--ink,#111);',
    '  box-shadow:0 0 6px rgba(255,210,31,.8)}',
    '.jg-brawl .bz-mon .vent{position:absolute;height:3px;border-radius:2px;background:#0E1018;box-shadow:0 5px 0 #0E1018}',
    '.jg-brawl .bz-cv,.jg-brawl .bz-hud{position:absolute;display:block;background:#111;border-radius:3px}',
    '.jg-brawl .bz-cv{box-shadow:0 0 0 2px #0B0C12}',
    // the power-on beat: the screen lights up white and the game fades in out of it while the monitor grows
    '.jg-brawl .bz-on{position:absolute;pointer-events:none;border-radius:3px;opacity:0;',
    '  background:radial-gradient(ellipse at 50% 50%,#fff 0,#fff 30%,rgba(214,240,255,.92) 70%,rgba(160,210,255,.85) 100%)}',
    // desktop legend: key caps and their actions
    '.jg-brawl .bz-legend{position:absolute;display:flex;align-items:center;justify-content:center;flex-wrap:nowrap;gap:6px 14px;white-space:nowrap;',
    '  color:var(--paper,#FFF8E7);font:700 15px/1 var(--comic)}',
    '.jg-brawl .bz-legend .it{display:inline-flex;align-items:center;gap:7px}',
    '.jg-brawl .bz-legend .cap{display:inline-block;min-width:14px;padding:5px 8px 4px;border:2px solid var(--ink,#111);border-radius:7px;',
    '  background:var(--paper,#FFF8E7);color:var(--ink,#111);box-shadow:0 3px 0 var(--ink,#111);font:700 13px/1 Inter,var(--comic);text-align:center}',
    '.jg-brawl .bz-legend .lab{font:400 18px/1 var(--display);letter-spacing:.04em;color:var(--yellow,#FFD21F);text-shadow:2px 2px 0 var(--ink,#111)}',
    '.jg-brawl.on-paper .bz-legend .lab{color:var(--magenta,#E0218A);text-shadow:none}',
    '.jg-brawl .bz-legend.wrap{flex-wrap:wrap;white-space:normal}',
    // controller: generic shapes in June colours
    '.jg-brawl .bz-pad{position:absolute;inset:0;pointer-events:none}',
    '.jg-brawl .bz-pad>*{position:absolute;pointer-events:auto;touch-action:none;box-sizing:border-box;-webkit-tap-highlight-color:transparent}',
    '.jg-brawl .bz-b{display:grid;place-items:center;margin:0;padding:0;border:3px solid var(--ink,#111);box-shadow:3px 3px 0 var(--ink,#111);',
    '  font:400 22px/1 var(--display);letter-spacing:.05em;color:var(--ink,#111);cursor:pointer}',
    '.jg-brawl .bz-b.on{transform:translate(2px,2px);box-shadow:1px 1px 0 var(--ink,#111)}',
    '.jg-brawl .bz-b.jab{border-radius:50%;background:var(--yellow,#FFD21F)}',
    '.jg-brawl .bz-b.kick{border-radius:50%;background:var(--magenta,#E0218A);color:#fff;text-shadow:1px 1px 0 var(--ink,#111)}',
    '.jg-brawl .bz-b.quit{border-radius:999px;background:var(--paper,#FFF8E7);font-size:19px}',
    '.jg-brawl .bz-b.mute{border-radius:50%;background:#fff}',
    '.jg-brawl .bz-b.mute svg{width:22px;height:22px;display:block}',
    '.jg-brawl .bz-b.mute .x{display:none}.jg-brawl .bz-b.mute.muted .x{display:inline}.jg-brawl .bz-b.mute.muted .wv{display:none}',
    '.jg-brawl .bz-legend .bz-b.mute{position:relative;width:44px;height:44px;flex:none;margin-left:6px}',
    '.jg-brawl .bz-dpad .cross{position:absolute;inset:0;filter:drop-shadow(3px 3px 0 #111)}',
    '.jg-brawl .bz-dpad .arm{position:absolute;box-sizing:border-box;background:var(--blue,#1F4FD8);border:3px solid var(--ink,#111);border-radius:10px}',
    '.jg-brawl .bz-dpad .hub{position:absolute;box-sizing:border-box;background:var(--blue,#1F4FD8)}',
    '.jg-brawl .bz-dpad .dot{position:absolute;box-sizing:border-box;border-radius:50%;border:3px solid rgba(17,17,17,.55);background:#1A44BE}',
    '.jg-brawl .bz-dpad .tri{position:absolute;width:0;height:0;border:9px solid transparent}',
    '.jg-brawl .bz-dpad .tri.u{border-bottom:12px solid var(--paper,#FFF8E7);border-top-width:0}',
    '.jg-brawl .bz-dpad .tri.d{border-top:12px solid var(--paper,#FFF8E7);border-bottom-width:0}',
    '.jg-brawl .bz-dpad .tri.l{border-right:12px solid var(--paper,#FFF8E7);border-left-width:0}',
    '.jg-brawl .bz-dpad .tri.r{border-left:12px solid var(--paper,#FFF8E7);border-right-width:0}',
    '.jg-brawl .bz-dpad[data-dir*=u] .tri.u{border-bottom-color:var(--yellow,#FFD21F)}.jg-brawl .bz-dpad[data-dir*=d] .tri.d{border-top-color:var(--yellow,#FFD21F)}',
    '.jg-brawl .bz-dpad[data-dir*=l] .tri.l{border-right-color:var(--yellow,#FFD21F)}.jg-brawl .bz-dpad[data-dir*=r] .tri.r{border-left-color:var(--yellow,#FFD21F)}',
    '.jg-brawl .bz-dpad .lab{position:absolute;left:0;right:0;text-align:center;font:400 17px/1 var(--display);letter-spacing:.08em;color:var(--blue,#1F4FD8)}',
    '.jg-brawl[data-layout=over] .bz-pad>*{opacity:.82}',
    '.jg-brawl[data-layout=side] .bz-dpad .lab,.jg-brawl[data-layout=over] .bz-dpad .lab{color:var(--paper,#FFF8E7);text-shadow:1px 1px 0 #111}',
    '.jg-brawl .bz-pad[hidden],.jg-brawl .bz-legend[hidden],.jg-brawl .bz-paper[hidden],.jg-brawl .bz-hud[hidden]{display:none!important}'
  ].join('\n');
  var SPEAKER = '<path d="M3 9h4l5-4v14l-5-4H3z" fill="#111" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/>' +
    '<path class="wv" d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round"/>' +
    '<path class="x" d="M16 9l6 6M22 9l-6 6" fill="none" stroke="#E0218A" stroke-width="2.6" stroke-linecap="round"/>';

  var dom = null, run = null, touchSeen = false;
  var sheet = { promise: null, img: null, broken: false, settled: false };

  // ---------------------------------------------------------------- the atlas
  function preload() {
    var S = JG.BRAWL_SPRITES;
    if (!S || !S.image || typeof Image === 'undefined') return Promise.resolve(null);
    if (sheet.promise) return sheet.promise;
    var me = sheet;
    me.promise = new Promise(function (res) {
      var img = new Image();
      img.decoding = 'async';
      img.onload = function () {
        img.onload = img.onerror = null;
        var ok = img.naturalWidth > 0 && img.naturalHeight > 0;
        if (sheet === me) { me.img = ok ? img : null; me.broken = !ok; me.settled = true; }
        res(ok ? img : null);
      };
      img.onerror = function () { // the code-drawn Roo stands in; no warning
        img.onload = img.onerror = null;
        if (sheet === me) { me.broken = true; me.settled = true; }
        res(null);
      };
      try { img.src = JG.assets && JG.assets.url ? JG.assets.url(S.image) : S.image; } catch (e) { img.onerror(); }
    });
    return me.promise;
  }
  function release() { sheet = { promise: null, img: null, broken: false, settled: false }; }
  if (JG.on) {
    // the montage, or the title of a #brawl link (the fight follows it directly)
    JG.on('beat', function (id) { if ((id === 'montage' || id === 'arcade' || (id === 'title' && JG.config.brawlDirect)) && !(JG.director && JG.director.auto)) preload(); });
    // (the arcade beat keeps the atlas between its runs: one decode for the whole day)
    JG.on('beat-exit', function (id) { if ((id === 'montage' || id === 'arcade') && !run) release(); });
  }

  // ---------------------------------------------------------------- overlay
  function mk(tag, cls, parent, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(e);
    return e;
  }
  function build() {
    if (dom) return dom;
    JG.css('ui-brawl', CSS);
    var H = JG.ui && JG.ui._, parent = H && H.dom ? H.dom().ui : (document.getElementById('game') || document.body);
    var root = mk('div', 'jg-brawl', parent, { 'data-ui': 'brawl', role: 'application', 'aria-label': JG.text('brawl.title') });
    root.hidden = true;
    var safe = mk('div', 'bz-safe', root, { 'aria-hidden': 'true' });
    var dim = mk('div', 'bz-dim', root, { 'aria-hidden': 'true' });
    var paper = mk('div', 'bz-paper', root, { 'aria-hidden': 'true' });
    var mon = mk('div', 'bz-mon', root);
    mk('span', 'led', mon, { 'aria-hidden': 'true' });
    mk('span', 'vent', mon, { 'aria-hidden': 'true' });
    var hud = mk('canvas', 'bz-hud', mon, { 'aria-hidden': 'true' });
    var cv = mk('canvas', 'bz-cv', mon, { role: 'img', 'aria-label': JG.text('brawl.title') });
    var on = mk('span', 'bz-on', mon, { 'aria-hidden': 'true' });
    var legend = mk('div', 'bz-legend', root, { 'data-ui': 'brawl-legend' });
    var pad = mk('div', 'bz-pad', root, { 'data-ui': 'brawl-pad' });
    var dpad = mk('div', 'bz-dpad', pad, { 'data-brawl': 'dpad', role: 'group', 'aria-label': JG.text('brawl.keys.move') });
    var cross = mk('span', 'cross', dpad, { 'aria-hidden': 'true' }); // the drop shadow covers the cross only, not the label
    var dp = { h: mk('span', 'arm h', cross), v: mk('span', 'arm v', cross), hub: mk('span', 'hub', cross), hub2: mk('span', 'hub', cross), dot: mk('span', 'dot', cross),
      u: mk('span', 'tri u', cross), d: mk('span', 'tri d', cross), l: mk('span', 'tri l', cross), r: mk('span', 'tri r', cross), lab: mk('span', 'lab', dpad) };
    dp.lab.textContent = JG.text('brawl.keys.move');
    function btn(cls, key, action) {
      var b = mk('button', 'bz-b ' + cls, pad, { type: 'button', 'data-brawl': action, 'aria-label': JG.text(key) });
      b.textContent = JG.text(key);
      wireButton(b, function (e) { press(action, e); });
      return b;
    }
    var quit = btn('quit', 'brawl.keys.quit', 'esc'), jab = btn('jab', 'brawl.keys.jab', 'jab'), kick = btn('kick', 'brawl.keys.kick', 'kick');
    var mute = mk('button', 'bz-b mute', pad, { type: 'button', 'data-brawl': 'mute', 'aria-label': JG.text('brawl.keys.mute') });
    mute.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + SPEAKER + '</svg>';
    wireButton(mute, function (e) { toggleMute(e); });
    wireDpad(dpad);
    cv.addEventListener('pointerdown', canvasTap);
    // a finger anywhere means touch controls from now on (the mouse never switches them on)
    document.addEventListener('pointerdown', function (e) { if (e.pointerType === 'touch' || e.pointerType === 'pen') touchSeen = true; }, true);
    dom = { root: root, safe: safe, dim: dim, paper: paper, mon: mon, cv: cv, hud: hud, legend: legend, pad: pad, dpad: dpad, dp: dp,
      quit: quit, jab: jab, kick: kick, mute: mute, on: on, ctx: cv.getContext('2d'), hctx: hud.getContext('2d'), led: mon.querySelector('.led'), vent: mon.querySelector('.vent'),
      legendArcade: null };
    fillLegend(false);
    if (H && H.hooks && H.hooks.reset) H.hooks.reset.push(function () { if (!run && dom) dom.root.hidden = true; });
    return dom;
  }
  /** the legend's key caps: the keyboard's, or the controller's in arcade (rebuilt only when that changes) */
  function fillLegend(arcade) {
    if (!dom || dom.legendArcade === arcade) return;
    dom.legendArcade = arcade;
    [].slice.call(dom.legend.querySelectorAll('.it')).forEach(function (el) { el.remove(); });
    var before = dom.mute && dom.mute.parentNode === dom.legend ? dom.mute : null;
    (arcade ? LEGEND_ARCADE : LEGEND).forEach(function (p) {
      var it = mk('span', 'it', null);
      mk('span', 'cap', it).textContent = JG.text(p[0]);
      mk('span', 'lab', it).textContent = JG.text(p[1]);
      dom.legend.insertBefore(it, before);
    });
  }
  function wireButton(b, fn) {
    var pid = null;
    b.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      pid = e.pointerId; b.classList.add('on');
      try { b.setPointerCapture(e.pointerId); } catch (x) { /* not capturable */ }
      fn(e);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) {
      b.addEventListener(ev, function (e) { if (e.pointerId === pid) { pid = null; b.classList.remove('on'); } });
    });
    // keyboard activation (Tab + Enter / Space) arrives as a click with no pointer
    b.addEventListener('click', function (e) { if (e.detail === 0) fn(e); });
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }
  function wireDpad(el) {
    var pid = null;
    function steer(e) {
      var b = el.getBoundingClientRect(), R = b.width / 2;
      var dx = (e.clientX - b.left - R) / R, dy = (e.clientY - b.top - R) / R;
      var d = Math.sqrt(dx * dx + dy * dy), dir = '';
      if (d < 0.2) { setMove(0, 0, ''); return; }
      // 8 sectors of 45 degrees; screen up is move +y (away from the viewer)
      var sector = Math.round(Math.atan2(-dy, dx) / (Math.PI / 4));
      var ang = sector * Math.PI / 4, mx = Math.round(Math.cos(ang) * 1000) / 1000, my = Math.round(Math.sin(ang) * 1000) / 1000;
      if (my > 0.3) dir += 'u'; if (my < -0.3) dir += 'd'; if (mx < -0.3) dir += 'l'; if (mx > 0.3) dir += 'r';
      setMove(mx, my, dir);
    }
    function setMove(mx, my, dir) {
      el.setAttribute('data-dir', dir);
      if (!run || run.done) return;
      run.padMove = dir ? [mx, my] : [0, 0];
      run.pausedIdle = dir ? 0 : run.pausedIdle;
      JG.input.setVirtualMove(mx, my);
    }
    function end(e) {
      if (e.pointerId !== pid) return;
      pid = null;
      el.setAttribute('data-dir', '');
      if (run) run.padMove = null;
      JG.input.setVirtualMove(null);
    }
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (pid !== null && pid !== e.pointerId) return; // one finger steers
      pid = e.pointerId;
      touchSeen = touchSeen || e.pointerType !== 'mouse';
      try { el.setPointerCapture(e.pointerId); } catch (x) { /* not capturable */ }
      steer(e);
    });
    el.addEventListener('pointermove', function (e) { if (e.pointerId === pid) { e.preventDefault(); steer(e); } });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) { el.addEventListener(ev, end); });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }
  function canvasTap(e) {
    var r = run;
    if (!r || r.done || !r.view) return;
    e.preventDefault();
    var b = dom.cv.getBoundingClientRect(), css = b.width / r.view.w;
    var ux = (e.clientX - b.left) / css, uy = (e.clientY - b.top) / css;
    if (r.paused) {
      // the pause card (brawl-art drawCard 'pause'): KEEP PLAYING and QUIT pills side by side at y 116; a tap on QUIT
      // quits, any other tap resumes
      // (the band around the pills is at least 44 CSS px tall, so a thumb finds QUIT at phone scale)
      var ph2 = pillH(r.view), mid = 116 + ph2 / 2, half = Math.max(ph2 / 2 + 8, 22 / r.view.css);
      if (Math.abs(uy - mid) <= half && ux > pauseSplit(r.view)) press('quit');
      else press('resume');
      return;
    }
    var ph = r.snap && r.snap.phase;
    if (ph === 'title' || ph === 'win') press('jab');
  }
  function pillH(view) { return Math.max(14, 10 / view.css) + 10; }
  /** the x (u) between the pause card's two pills, measured the way brawl-art lays them out */
  function pauseSplit(view) {
    var ctx = dom.ctx, size = Math.max(14, 10 / view.css);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = '400 ' + size.toFixed(2) + 'px Bangers, "Comic Neue", Impact, sans-serif';
    var wa = ctx.measureText(JG.text('brawl.pauseResume')).width + 26, wb = ctx.measureText(JG.text('brawl.pauseQuit')).width + 26;
    ctx.restore();
    return view.w / 2 - (wa + wb + 12) / 2 + wa + 6;
  }
  function toggleMute(e) {
    if (!JG.input) return;
    JG.input.inject('mute', e && e.pointerType === 'mouse' ? 'mouse' : e && e.pointerType ? 'touch' : 'keyboard');
    syncMute();
  }
  function isMuted() {
    try { return !!(JG.audio && JG.audio.debug && JG.audio.debug().muted); } catch (e) { return false; }
  }
  function syncMute() {
    if (!dom) return;
    var m = isMuted();
    if (dom.mute.classList.contains('muted') !== m) dom.mute.classList.toggle('muted', m);
  }
  function isTouch() {
    if (touchSeen) return true;
    return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }
  function px(v) { return Math.round(v * 100) / 100 + 'px'; }
  function place(el, x, y, w, h) {
    el.style.left = px(x); el.style.top = px(y);
    if (w !== undefined) el.style.width = px(w);
    if (h !== undefined) el.style.height = px(h);
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // ---------------------------------------------------------------- layout
  /** the geometry of one layout, in CSS px relative to the overlay (pure maths; layout() applies it) */
  function geometry(W, H, L, safe, touch) {
    var V = JG.brawlCore.VIEW, portrait = !!L.portrait;
    var bp = Math.round(clamp(Math.min(W, H) * 0.02, 6, 14)), chin = bp + Math.round(clamp(Math.min(W, H) * 0.018, 6, 12));
    var g = { layout: 'wide', portrait: false, bp: bp, chin: chin, pad: null, legend: null, paper: null };
    var sl = safe.l, sr = safe.r, st = safe.t, sb = safe.b, css, cw, ch, hudH = 0, bw, bh, bx, by;
    function monitor(availW, availH, withHud) {
      css = Math.min(availW / V.w, availH / (V.h + (withHud ? HUD_U : 0)));
      cw = V.w * css; ch = V.h * css; hudH = withHud ? HUD_U * css : 0;
      bw = cw + 2 * bp; bh = bp + hudH + ch + chin;
    }
    if (portrait) {
      var strip = H - L.h - sb, padH = 0;
      if (touch && strip < 170) g.layout = 'over';
      else g.layout = 'strip';
      g.portrait = g.layout === 'strip';
      var m = 8;
      monitor(L.w - sl - sr - 2 * m - 2 * bp, L.h - st - 2 * m - bp - chin, g.portrait);
      bx = (L.w - bw) / 2; by = st + (L.h - st - bh) / 2;
      g.paper = { y: L.h, h: H - L.h };
      if (g.layout === 'strip') {
        // the screen sits near the top and the paper strip starts just under it (past the bezel's offset shadow), so
        // no dark band is left between them
        by = st + m;
        var pTop = Math.round(by + bh + 16);
        g.paper = { y: pTop, h: H - pTop };
        if (touch) {
          // controller on the paper strip: a QUIT .. SOUND row, then the d-pad left and JAB / KICK right. Half the free
          // height goes between the row and the d-pad (up to 120 px), the rest above and below, a little more below
          // (thumbs rest low), so a tall strip has no big empty paper band at either end
          var x0 = sl + 14, x1 = W - sr - 14, y0 = pTop + 12, y1 = H - sb - 12, top = 44, lab = 20;
          var D = Math.round(clamp(Math.min(y1 - y0 - top - 24 - lab, (x1 - x0) * 0.47), 120, 200));
          var B = Math.round(clamp(D * 0.44, 58, 84));
          var free = Math.max(0, y1 - y0 - top - D - lab), gapMid = clamp(free * 0.5, 24, 120), gy = y0 + (free - gapMid) * 0.45;
          var cy = gy + top + gapMid + D / 2;
          padH = D;
          g.pad = {
            quit: { x: x0, y: gy, w: 96, h: 44 },
            mute: { x: x1 - 44, y: gy, w: 44, h: 44 },
            dpad: { x: x0, y: cy - D / 2, w: D, h: D },
            jab: { x: x1 - B * 2 - 14, y: cy - B / 2 + B * 0.32, w: B, h: B },
            kick: { x: x1 - B, y: cy - B / 2 - B * 0.32, w: B, h: B }
          };
        } else g.legend = { x: sl + 12, y: pTop + 18, w: W - sl - sr - 24, wrap: true, mute: true };
      }
      if (g.layout === 'over') overPad();
    } else if (touch) {
      // gutters of 158 px each; where that leaves the screen under 1.15 px/u (a notched phone's insets), 144 px gutters
      // (still a 112 px d-pad and 56 px buttons) down to 0.9 px/u, as portrait phones play at about 0.93; only below
      // that do the controls go over the screen ('over')
      var G = 158, mm = 8;
      monitor(W - sl - sr - 2 * G - 2 * bp, H - st - sb - 2 * mm - bp - chin, false);
      if (css < 1.15) { G = 144; monitor(W - sl - sr - 2 * G - 2 * bp, H - st - sb - 2 * mm - bp - chin, false); }
      if (css < 0.9) {
        g.layout = 'over';
        monitor(W - sl - sr - 2 * mm - 2 * bp, H - st - sb - 2 * mm - bp - chin, false);
      } else g.layout = 'side';
      bx = sl + (W - sl - sr - bw) / 2; by = st + (H - st - sb - bh) / 2;
      if (g.layout === 'side') {
        var gl = bx - sl, gr = W - sr - (bx + bw), Dd = Math.round(clamp(Math.min(gl - 18, 150), 112, 150)), Bb = Math.round(clamp((gr - 30) / 2, 56, 66));
        var lc = sl + gl / 2, rc = bx + bw + gr / 2, low = H - sb - 14;
        g.pad = {
          quit: { x: lc - Math.min(96, gl - 18) / 2, y: st + 12, w: Math.min(96, gl - 18), h: 44 },
          mute: { x: rc - 22, y: st + 12, w: 44, h: 44 },
          dpad: { x: lc - Dd / 2, y: low - Dd - 14, w: Dd, h: Dd }, // its MOVE label (21 px) stays above the bottom edge
          jab: { x: rc - Bb - 5, y: low - Bb - 6, w: Bb, h: Bb },
          kick: { x: rc + 5, y: low - Bb - 6 - Bb * 0.72, w: Bb, h: Bb }
        };
      } else overPad();
    } else {
      var mw = 16, legH = 56;
      monitor(W - sl - sr - 2 * mw - 2 * bp, H - st - sb - 2 * mw - bp - chin - legH, false);
      bx = sl + (W - sl - sr - bw) / 2; by = st + mw + Math.max(0, (H - st - sb - 2 * mw - legH - bh) / 2);
      g.legend = { x: sl + 12, y: by + bh + 14, w: W - sl - sr - 24, wrap: false, mute: true };
    }
    function overPad() {
      var D = 132, B = 60, low = H - sb - 14, cx = W / 2;
      g.pad = {
        dpad: { x: sl + 14, y: low - D, w: D, h: D },
        jab: { x: W - sr - 14 - B * 2 - 12, y: low - B, w: B, h: B },
        kick: { x: W - sr - 14 - B, y: low - B - B * 0.7, w: B, h: B },
        quit: { x: cx - 96 - 6, y: low - 44, w: 96, h: 44 },
        mute: { x: cx + 6, y: low - 44, w: 44, h: 44 }
      };
    }
    g.css = css; g.canvas = { x: bp, y: bp + hudH, w: cw, h: ch }; g.hud = hudH ? { x: bp, y: bp - 1, w: cw, h: hudH } : null;
    g.mon = { x: bx, y: by, w: bw, h: bh };
    return g;
  }
  function readSafe() {
    var cs = getComputedStyle(dom.safe);
    return { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  }
  function layout(force) {
    var r = run;
    if (!dom || !r) return;
    var L = JG.loop && JG.loop.rect && JG.loop.rect.w > 1 ? JG.loop.rect : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight, W: window.innerWidth, H: window.innerHeight, portrait: false };
    var W = L.W || L.w, H = L.H || L.h, touch = isTouch(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    var key = [W, H, L.w, L.h, !!L.portrait, touch, dpr].join(':');
    if (!force && r.layoutKey === key) return;
    r.layoutKey = key;
    var g = geometry(W, H, L, readSafe(), touch), V = JG.brawlCore.VIEW;
    var scale = clamp(g.css * dpr, 1, 3);
    dom.root.setAttribute('data-layout', g.layout);
    dom.root.classList.toggle('on-paper', !!g.paper && g.layout === 'strip');
    // monitor, bezel details and the two canvases
    place(dom.mon, g.mon.x, g.mon.y, g.mon.w, g.mon.h);
    var bw = 3; // the bezel border; children are placed inside it
    place(dom.cv, g.canvas.x - bw, g.canvas.y - bw, g.canvas.w, g.canvas.h);
    place(dom.on, g.canvas.x - bw, g.canvas.y - bw, g.canvas.w, g.canvas.h);
    var cvW = Math.round(V.w * scale), cvH = Math.round(V.h * scale);
    if (dom.cv.width !== cvW || dom.cv.height !== cvH) { dom.cv.width = cvW; dom.cv.height = cvH; }
    dom.hud.hidden = !g.hud;
    if (g.hud) {
      place(dom.hud, g.hud.x - bw, g.hud.y - bw, g.hud.w, g.hud.h);
      var hw = Math.round(V.w * scale), hh = Math.round(HUD_U * scale);
      if (dom.hud.width !== hw || dom.hud.height !== hh) { dom.hud.width = hw; dom.hud.height = hh; }
    }
    var ledY = g.canvas.y + g.canvas.h + (g.chin - 8) / 2 - bw;
    place(dom.led, g.mon.w - bw * 2 - g.bp - 10, ledY);
    place(dom.vent, g.mon.w / 2 - bw - 18, ledY + 0.5, 36);
    dom.vent.style.height = '3px';
    // background, paper strip, legend, pad
    dom.paper.hidden = !g.paper;
    if (g.paper) { dom.paper.style.top = px(g.paper.y); dom.paper.style.height = px(g.paper.h); }
    dom.legend.hidden = !g.legend;
    if (g.legend) {
      dom.legend.classList.toggle('wrap', !!g.legend.wrap);
      place(dom.legend, g.legend.x, g.legend.y, g.legend.w);
      if (dom.mute.parentNode !== dom.legend) dom.legend.appendChild(dom.mute);
      dom.mute.style.left = dom.mute.style.top = dom.mute.style.width = dom.mute.style.height = '';
    } else if (dom.mute.parentNode !== dom.pad) dom.pad.appendChild(dom.mute);
    var P = g.pad;
    [dom.quit, dom.jab, dom.kick, dom.dpad].forEach(function (el) { el.hidden = !P; });
    dom.mute.hidden = (!P && !g.legend) || !!r.arcade; // arcade: no SOUND button (a kiosk keeps its volume)
    if (P) {
      place(dom.quit, P.quit.x, P.quit.y, P.quit.w, P.quit.h);
      place(dom.jab, P.jab.x, P.jab.y, P.jab.w, P.jab.h);
      place(dom.kick, P.kick.x, P.kick.y, P.kick.w, P.kick.h);
      place(dom.mute, P.mute.x, P.mute.y, P.mute.w, P.mute.h);
      var D = P.dpad.w, arm = Math.round(D / 3);
      place(dom.dpad, P.dpad.x, P.dpad.y, D, D);
      place(dom.dp.h, 0, arm, D, arm); place(dom.dp.v, arm, 0, arm, D);
      // two covers hide the arms' inner borders where they cross, so the cross reads as one outlined shape
      place(dom.dp.hub, arm + 3, arm - 0.5, arm - 6, arm + 1);
      place(dom.dp.hub2, arm - 0.5, arm + 3, arm + 1, arm - 6);
      place(dom.dp.dot, D / 2 - arm * 0.28, D / 2 - arm * 0.28, arm * 0.56, arm * 0.56);
      place(dom.dp.u, D / 2 - 9, arm * 0.3); place(dom.dp.d, D / 2 - 9, D - arm * 0.3 - 12);
      place(dom.dp.l, arm * 0.3, D / 2 - 9); place(dom.dp.r, D - arm * 0.3 - 12, D / 2 - 9);
      dom.dp.lab.style.top = px(D + 4); dom.dp.lab.hidden = g.layout === 'over';
      var fs = Math.round(clamp(P.jab.w * 0.34, 18, 26)) + 'px';
      dom.jab.style.fontSize = fs; dom.kick.style.fontSize = fs;
    }
    dom.dp.hub.style.zIndex = dom.dp.hub2.style.zIndex = '1'; dom.dp.dot.style.zIndex = '2';
    [dom.dp.u, dom.dp.d, dom.dp.l, dom.dp.r].forEach(function (t) { t.style.zIndex = '2'; });
    r.geom = g;
    r.layoutName = g.layout;
    r.view = { w: V.w, h: V.h, scale: scale, css: g.css, portrait: g.portrait, touch: touch, quality: (JG.loop && JG.loop.quality) || 'high', arcade: !!r.arcade };
    r.hudView = { w: V.w, h: HUD_U, scale: scale, css: g.css, portrait: true, touch: touch, quality: r.view.quality };
    applyAnim(r);
    if (!force) draw(r);
  }

  // ---------------------------------------------------------------- the monitor grows out of the 3D screen
  /** the office monitor's panel projected into overlay px (null when it cannot be measured) */
  function monitorRect(w) {
    try {
      var T = window.THREE, cam = JG.camera && JG.camera.object, P = w.prop('monitor'), obj = P && P.object;
      if (!T || !cam || !obj || !T.Box3) return null;
      obj.updateWorldMatrix(true, false); cam.updateMatrixWorld();
      var box = new T.Box3().setFromObject(obj);
      if (box.isEmpty()) return null;
      var L = JG.loop.rect, v = new T.Vector3(), x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (var i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
        if (!(v.z < 1) || !isFinite(v.x) || !isFinite(v.y)) return null;
        var sx = (L.x || 0) + (v.x + 1) / 2 * L.w, sy = (L.y || 0) + (1 - v.y) / 2 * L.h;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
      }
      if (x1 - x0 < 8 || y1 - y0 < 8) return null;
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } catch (e) { return null; }
  }
  function ease(k) { k = clamp(k, 0, 1); return -(Math.cos(Math.PI * k) - 1) / 2; }
  /** apply the zoom: k 0 = the monitor in the 3D frame, 1 = the full overlay */
  function applyAnim(r) {
    if (!dom || !r.geom) return;
    var k = r.anim ? (r.anim === 'intro' ? ease(r.animT / INTRO) : 1 - ease(r.animT / OUTRO)) : 1;
    r.k = k;
    var m = r.geom.mon, from = r.from;
    if (!from) { var s0 = 0.35; from = { x: m.x + m.w * (1 - s0) / 2, y: m.y + m.h * (1 - s0) / 2, w: m.w * s0, h: m.h * s0 }; }
    if (k >= 1) dom.mon.style.transform = '';
    else {
      // the overlay's monitor starts exactly on the 3D monitor's projected box and grows to its place
      var sx0 = from.w / m.w, sy0 = from.h / m.h, tx0 = from.x - m.x, ty0 = from.y - m.y;
      var sx = sx0 + (1 - sx0) * k, sy = sy0 + (1 - sy0) * k, tx = tx0 * (1 - k), ty = ty0 * (1 - k);
      dom.mon.style.transform = 'translate(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px) scale(' + sx.toFixed(4) + ',' + sy.toFixed(4) + ')';
    }
    var o = String(Math.round(k * 1000) / 1000), o2 = String(Math.round(clamp((k - 0.55) / 0.45, 0, 1) * 1000) / 1000);
    dom.dim.style.opacity = o; dom.paper.style.opacity = o;
    // one soft power-on flash during the intro only (bright through k 0.3, gone by k 0.85); never on the way out
    var on = r.anim === 'intro' ? clamp(1 - (k - 0.3) / 0.55, 0, 1) : 0;
    dom.on.style.opacity = String(Math.round(on * 1000) / 1000);
    dom.pad.style.opacity = o2; dom.legend.style.opacity = o2;
  }

  // ---------------------------------------------------------------- sound (SOUND-MAP.md)
  function sound(r, id, opts) {
    if (!r || !r.w || r.voices >= 4) return;
    var C = JG.CONTRACT && JG.CONTRACT.sfx;
    if (C && C.indexOf(id) < 0) return;
    if (r.lastSfx[id] !== undefined && r.steps - r.lastSfx[id] < 3) return; // one copy of an id per 3 steps
    r.lastSfx[id] = r.steps; r.voices++;
    try { r.w.sfx(id, opts || {}); } catch (e) { if (!(JG.isCancel && JG.isCancel(e))) JG.error('brawl.sfx', e); }
  }
  function later(r, steps, id, opts) { r.queue.push({ at: r.steps + steps, id: id, opts: opts }); }
  function onEvent(r, e) {
    switch (e.type) {
      case 'start':
        if (r.started) break;
        r.started = true; sound(r, 'ui_confirm');
        // arcade: the fight music from the start of a game to the end of the run (the kiosk's title stays quiet)
        if (r.arcade) { try { r.w.music('montageInstrumental', { restart: true, fadeIn: 0.4 }); } catch (e) { if (!(JG.isCancel && JG.isCancel(e))) JG.error('brawl.music', e); } }
        break;
      case 'go': sound(r, 'ui_blip', { volume: 0.7 }); break;
      case 'whiff': sound(r, 'swish', { rate: e.move === 'kick' ? 0.9 : 1.4 }); break;
      case 'hit':
        if (e.target && e.target !== 'foe') break;
        if (e.move === 'kick') { sound(r, 'thud', { volume: 0.8, rate: 1.2 }); sound(r, 'brawl_hit', { rate: 0.7 }); }
        else { sound(r, 'brawl_hit', { rate: e.combo === 3 ? 0.85 : e.combo === 2 ? 1.12 : 1 }); if (e.move === 'cross') sound(r, 'pat'); }
        break;
      case 'block': sound(r, 'ting', { rate: 1.5 }); break;
      case 'shieldBreak': sound(r, 'thud', { volume: 0.6, rate: 1.35 }); break;
      case 'ko': sound(r, 'brawl_pop', e.by === 'june' ? { volume: 0.5 } : {}); break;
      case 'split': sound(r, 'brawl_pop', { rate: 1.25 }); break;
      case 'bowl': sound(r, 'brawl_hit', { rate: 0.7 }); break;
      case 'hurt': sound(r, 'brawl_hurt', e.heavy ? { rate: 0.9 } : {}); break;
      case 'pickup': sound(r, 'sip'); later(r, 24, 'ting'); break;
      case 'break': sound(r, 'brew'); break;
      case 'attack':
        if (e.kind === 'roll') sound(r, 'whoosh', { volume: 0.8 });
        else if (e.kind === 'dash') sound(r, 'swish', { rate: 0.8 });
        break;
      case 'throw': sound(r, 'swish', { rate: 0.8 }); break;
      case 'telegraph':
        if (e.foe === 'techDebt') { sound(r, 'tick'); later(r, 8, 'tick'); later(r, 16, 'tick'); }
        else if (e.foe === 'vendorLock' && e.kind === 'cast') { sound(r, 'swish', { volume: 0.5, rate: 0.6 }); later(r, 14, 'swish', { volume: 0.5, rate: 0.6 }); }
        break;
      // Vendor Lock: the chain flies (swish), takes hold (thud), each press rattles it (a small pop), the escape rings out
      case 'chain': sound(r, 'swish', { rate: 0.7 }); break;
      case 'lock': sound(r, 'thud', { rate: 0.8 }); break;
      case 'mash': sound(r, 'brawl_pop', { volume: 0.35, rate: 1.3 + 0.08 * (e.n || 0) }); break;
      case 'unlock': r.mashQ = 0; if (e.how === 'mash') { sound(r, 'ting'); sound(r, 'brawl_hit', { rate: 0.8 }); } break;
      case 'land':
        if (e.kind === 'chain' && e.hit) break; // the lock sounds it
        sound(r, 'thud', e.kind === 'flop' || e.kind === 'whip' || e.kind === 'slam' ? {} : { volume: 0.4, rate: 1.2 });
        break;
      case 'clear': sound(r, 'ting'); break;
      case 'stageClear': sound(r, 'allclear'); break;
      case 'boss': sound(r, 'tick'); later(r, 10, 'tick'); later(r, 20, 'tick'); break;
      case 'bossPhase': sound(r, 'glass', { volume: 0.5 }); sound(r, 'whoosh'); break;
      case 'assist': case 'sweep': sound(r, 'scan_sweep'); later(r, 96, 'allclear'); break;
      case 'win': r.mashQ = 0; r.winAt = r.steps; sound(r, 'sting_hero'); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- input
  function press(action) {
    var r = run;
    if (!r || r.done) return false;
    r.pausedIdle = 0;
    if (r.arcade && JG.arcade && JG.arcade.wake) JG.arcade.wake(); // inside a key / tap gesture this can start audio
    var phase = r.snap ? r.snap.phase : 'title';
    if (action === 'quit') { sound(r, 'ui_deny', { volume: 0.6 }); r.core.quit(); finish(r, 'quit'); return true; }
    if (action === 'esc') {
      if (r.paused || phase === 'title' || phase === 'win') { sound(r, 'ui_deny', { volume: 0.6 }); r.core.quit(); finish(r, 'quit'); return true; }
      setPaused(r, true); return true;
    }
    if (action === 'resume') { setPaused(r, false); return true; }
    if (action === 'jab' || action === 'kick') {
      if (r.paused) { if (action === 'jab' || r.arcade) setPaused(r, false); return true; }
      // chained: a press this frame already has an edge waiting -> queue it as its own mash for a later step
      if ((r.edge.jab || r.edge.kick) && chained(r)) { r.mashQ = Math.min(MASH_Q_MAX, r.mashQ + 1); return true; }
      r.edge[action] = true;
      return true;
    }
    return false;
  }
  function chained(r) { return !!(r.snap && r.snap.phase === 'play' && r.snap.roo && r.snap.roo.act === 'locked'); }
  function setPaused(r, on) {
    if (!r || r.done || r.paused === !!on) return;
    r.paused = !!on; r.pausedIdle = 0; r.edge = { jab: false, kick: false }; r.acc = 0; r.mashQ = 0;
    sound(r, on ? 'ui_blip' : 'ui_confirm');
    draw(r);
  }
  /** the pad's buttons (JG.input.padButtons: every connected pad OR-ed); edges against the last poll */
  function pollPad(r) {
    var b = JG.input && JG.input.padButtons ? JG.input.padButtons() : null, was = r.padPrev;
    r.padPrev = b || [];
    if (!b) return;
    var e = [], any = false, i;
    // 12-15 are the D-pad on a standard-mapping pad only; on other pads they are ordinary buttons
    for (i = 0; i < PAD_N; i++) { e[i] = !!b[i] && !was[i]; if (e[i] && (i < 12 || i > 15 || !b.dpad12)) any = true; }
    if (!any) return;
    r.pausedIdle = 0;
    if (r.arcade && JG.arcade && JG.arcade.wake) JG.arcade.wake(); // refused without the kiosk's autoplay flag; harmless
    var jab = e[0] || e[2], kick = e[1] || e[3], phase = r.snap ? r.snap.phase : 'title';
    if (r.paused) {
      if (e[8]) press('quit');                                    // Select / Back: quit from the pause card
      else if (!r.arcade && e[1]) press('quit');                  // B: the story's old "B quits" (kick is idle here)
      else if (e[9] || jab || r.arcade) press('resume');          // Start, a jab button; in arcade any other button
      return;
    }
    if (phase === 'play') {
      if (e[9]) { press('esc'); return; }                         // Start pauses
      if (e[8] && !r.arcade) { JG.input.inject('mute', 'gamepad'); syncMute(); }
      if (jab) press('jab');
      if (kick) press('kick');
      // chained: A and X (both jabs) in one poll are two mashes, not one
      if (chained(r)) { var nf = (e[0] ? 1 : 0) + (e[1] ? 1 : 0) + (e[2] ? 1 : 0) + (e[3] ? 1 : 0); for (i = (jab ? 1 : 0) + (kick ? 1 : 0); i < nf; i++) press('jab'); }
      return;
    }
    // the title and the win card: any button in arcade; else Start or a face button (Select still mutes)
    if (r.arcade || e[9] || jab || kick) { press(kick && !jab && !e[9] && !r.arcade ? 'kick' : 'jab'); return; }
    if (e[8]) { JG.input.inject('mute', 'gamepad'); syncMute(); }
  }

  // ---------------------------------------------------------------- run
  function draw(r) {
    if (!r || !r.view || !r.core || !dom) return;
    var snap = r.snap || (r.snap = r.core.snapshot());
    if (r.loading) { r.art.drawCard(dom.ctx, 'loading', {}, r.view); if (r.view.portrait) r.art.drawCard(dom.hctx, 'hud', {}, r.hudView); r.draws++; return; }
    if (r.failed) { r.art.drawCard(dom.ctx, 'error', {}, r.view); r.draws++; return; }
    r.art.draw(dom.ctx, snap, r.view);
    if (r.view.portrait) r.art.drawCard(dom.hctx, 'hud', snap, r.hudView);
    if (r.paused) r.art.drawCard(dom.ctx, 'pause', { touch: r.view.touch, arcade: !!r.arcade }, r.view);
    r.draws++;
  }
  function finish(r, outcome) {
    if (!r || r.done) return;
    r.done = true; r.outcome = outcome;
    r.offs.forEach(function (off) { try { off(); } catch (e) { JG.error('brawl.off', e); } });
    r.offs = [];
    if (r.padMove) JG.input.setVirtualMove(null);
    // shrink back into the monitor, then hand the screen back (frame() resolves when the outro ends)
    r.anim = 'outro'; r.animT = 0;
  }
  function teardown(r) {
    r.done = true; r.dead = true;
    if (r.tick) r.tick.cancel();
    r.offs.forEach(function (off) { try { off(); } catch (e) { JG.error('brawl.off', e); } });
    r.offs = [];
    if (dom) {
      dom.root.hidden = true;
      dom.mon.style.transform = '';
      dom.dpad.setAttribute('data-dir', '');
      [dom.quit, dom.jab, dom.kick, dom.mute].forEach(function (b) { b.classList.remove('on'); });
    }
    if (r.art) { try { r.art.release(); } catch (e) { JG.error('brawl.art', e); } }
    if (r.film) { try { r.film(false); } catch (e) { JG.error('brawl.film', e); } }
    r.resolve = null;
    if (run === r) run = null;
    // (arcade: the beat keeps the pad grabbed between runs, so Select cannot mute the kiosk in the gap)
    if (JG.input) { JG.input.setVirtualMove(null); if (JG.input.grabPad && !r.arcade) JG.input.grabPad(false); }
    if (JG.loop && !r.arcade) JG.loop.setRendering(true); // (arcade has no 3D view to come back to)
  }
  function frame(r, dt) {
    if (r.dead) return true;
    try {
      r.voices = 0;
      layout(false);
      if (r.anim) {
        r.animT += dt;
        var len = r.anim === 'intro' ? INTRO : OUTRO;
        if (r.animT >= len) {
          if (r.anim === 'outro') { applyAnim(r); var res = r.resolve; r.resolve = null; if (res) res(r.outcome); return true; }
          r.anim = null;
        }
        applyAnim(r);
        if (r.done) return;
      }
      if (r.loading) {
        r.loadT += dt;
        if (sheet.settled || !sheet.promise || r.loadT >= LOAD_WAIT) { r.loading = false; r.art.setImage(sheet.img); r.snap = null; }
        else { if (r.ticks++ % 6 === 0) draw(r); return; }
      }
      // the gamepad first: its Start resumes and B quits from the pause card
      pollPad(r);
      if (r.done) return;
      if (r.paused) {
        // steering keeps the pause card alive in the normal game; in arcade only a button or key does (a pad left
        // leaning on its D-pad or a drifting stick must not hold the kiosk on PAUSE all day)
        var mv = JG.input.move;
        if (!r.arcade && (Math.abs(mv.x) > 0.35 || Math.abs(mv.y) > 0.35)) r.pausedIdle = 0;
        r.pausedIdle += dt;
        if (r.pausedIdle >= JG.brawlCore.TUNE.idleSec) { r.core.quit(); finish(r, 'idle'); }
        return;
      }
      r.acc = Math.min(r.acc + dt, MAX_STEPS * STEP + 1e-9);
      var n = 0;
      while (r.acc >= STEP - 1e-9 && n < MAX_STEPS && !r.done && !r.paused) {
        r.acc -= STEP; n++; r.steps++;
        var m = JG.input.move, edge = r.edge;
        r.edge = { jab: false, kick: false };
        // a queued mash (a second press in one frame while chained) takes the next step with no edge of its own
        if (r.mashQ > 0 && !edge.jab && !edge.kick) { r.mashQ--; if (chained(r)) edge = { jab: true, kick: false }; else r.mashQ = 0; }
        var evs = r.core.step({ mx: m.x, mz: -m.y, jab: edge.jab, kick: edge.kick });
        for (var i = 0; i < evs.length; i++) onEvent(r, evs[i]);
        for (var q = r.queue.length - 1; q >= 0; q--) if (r.queue[q].at <= r.steps) { var it = r.queue.splice(q, 1)[0]; sound(r, it.id, it.opts); }
        if (r.winAt >= 0) { var wt = r.steps - r.winAt; if (wt >= 30 && wt <= 135 && wt % 6 === 0) sound(r, 'tick', { volume: 0.5 }); }
        var result = r.core.result();
        if (result) { r.snap = r.core.snapshot(); draw(r); finish(r, result); return; }
      }
      if (n) r.snap = r.core.snapshot();
      // arcade: a title kept alive by steering alone (no button) still hands over to a fresh one
      if (r.arcade && r.snap && r.snap.phase === 'title' && r.snap.t >= ARCADE_TITLE_MAX) { r.core.quit(); finish(r, 'idle'); return; }
      r.ticks++;
      if (r.ticks % 30 === 0) syncMute();
      var every = JG.loop && JG.loop.fixed ? Math.max(1, Math.round(2 * (JG.loop.timeScale || 1))) : 1;
      if (n && (r.ticks % every === 0 || r.anim)) draw(r);
    } catch (e) {
      JG.error('brawl', e);
      // a throw after the run already ended (the outro itself, or a layout that throws every tick) would stop the
      // outro from ever finishing: hand the screen back now instead of freezing on the last frame
      if (r.done) { var res2 = r.resolve; r.resolve = null; if (res2) res2(r.failed ? 'error' : (r.outcome || 'error')); return true; }
      r.failed = true;
      try { draw(r); } catch (e2) { /* the error card itself failed: the overlay closes anyway */ }
      finish(r, 'error');
    }
  }

  function play(w, tools) {
    tools = tools || {};
    if (run) return Promise.resolve('error');
    var scope = w.scope;
    return scope.promise(function (resolve) {
      var r = run = { w: w, arcade: !!tools.arcade, core: null, art: null, snap: null, paused: false, pausedIdle: 0, acc: 0, edge: { jab: false, kick: false }, mashQ: 0, lastSfx: {},
        offs: [], queue: [], voices: 0, steps: 0, ticks: 0, draws: 0, winAt: -1, started: false, done: false, dead: false, failed: false, outcome: null,
        resolve: resolve, view: null, hudView: null, geom: null, layoutKey: '', layoutName: '', tick: null, anim: 'intro', animT: 0, k: 0,
        from: null, film: null, loading: false, loadT: 0, padMove: null, padPrev: {} };
      try {
        build();
        r.core = JG.brawlCore.create({ seed: tools.seed !== undefined ? tools.seed : JG.config.seed, cap: tools.cap !== undefined ? tools.cap : JG.config.brawlCap,
          tune: r.arcade ? ARCADE_TUNE : undefined });
        fillLegend(r.arcade);
        r.art = JG.brawlArt.create({ text: JG.text });
        r.art.setImage(sheet.img);
        if (!sheet.img && !sheet.broken) {
          var pending = preload();
          if (JG.BRAWL_SPRITES && JG.BRAWL_SPRITES.image) r.loading = true; // a short "loading" card while the atlas arrives
          pending.then(function (img) { if (run === r && !r.loading && img) r.art.setImage(img); });
        }
        r.snap = r.core.snapshot();
        // the film on the 3D monitor pauses while the mini-game has the screen
        // (arcade has no office: the monitor grows from the middle of the screen)
        var mon = null;
        if (!r.arcade) { try { mon = w.prop('monitor'); } catch (e) { mon = null; } }
        if (mon && typeof mon.videoHold === 'function') { r.film = mon.videoHold; mon.videoHold(true); }
        r.from = r.arcade ? null : monitorRect(w);
        dom.root.hidden = false;
        layout(true);
        if (JG.loop) JG.loop.setRendering(false);
        JG.input.arm(0);
        if (JG.input.grabPad) JG.input.grabPad(true); // the pad's buttons are read by pollPad only, never twice
        syncMute();
        r.offs.push(JG.input.on('key', function (code, down, info) {
          if (!down || info.repeat) return;
          if (code === 'KeyJ' || info.key === 'j') press('jab');
          else if (code === 'KeyK' || info.key === 'k') press('kick');
          else if (code === 'Escape' || info.key === 'escape') press('esc');
          else if (r.arcade && (code === 'Enter' || code === 'NumpadEnter' || code === 'Space')) {
            // arcade: Enter / Space continue the title and win card and leave the pause card
            if (r.paused) press('resume');
            else if (r.snap && r.snap.phase !== 'play') press('jab');
          } else if (run === r) r.pausedIdle = 0;
        }));
        r.offs.push(JG.input.on('press', function (a) {
          if (a === 'x') press('jab');
          else if (a === 'y') press('kick');
          else if (a === 'mute') syncMute();
        }));
        r.offs.push(JG.on('input-blur', function () { if (r.snap && r.snap.phase !== 'win') setPaused(r, true); }));
        r.offs.push(JG.on('layout', function () { layout(false); }));
        var onVis = function () { if (document.hidden && r.snap && r.snap.phase !== 'win') setPaused(r, true); };
        document.addEventListener('visibilitychange', onVis);
        r.offs.push(function () { document.removeEventListener('visibilitychange', onVis); });
        draw(r);
      } catch (e) {
        JG.error('brawl.play', e);
        teardown(r);
        resolve('error');
        return;
      }
      r.tick = scope.everyTick(function (dt) { return frame(r, dt); });
      return function () { teardown(r); };
    });
  }

  function state(full) {
    var r = run;
    if (!r || !r.core) return null;
    var s = r.snap || r.core.snapshot();
    var out = {
      phase: s.phase, paused: r.paused, t: s.t, g: s.g, stage: s.stage, wave: s.wave, hours: s.hours, breaks: s.breaks,
      hp: s.roo.hp, foes: s.foes.length, result: s.result || r.outcome, layout: r.layoutName, sprites: sheet.img && !r.loading ? 'atlas' : 'fallback',
      overlay: !!(dom && !dom.root.hidden),
      canvas: r.view ? { w: dom.cv.width, h: dom.cv.height, css: +r.view.css.toFixed(3) } : null,
      anim: r.anim, k: +r.k.toFixed(3), loading: r.loading, touch: r.view ? r.view.touch : false, muted: isMuted(), draws: r.draws,
      arcade: !!r.arcade, steps: r.steps
    };
    if (full) out.snap = r.core.snapshot();
    return out;
  }

  JG.brawl = { preload: preload, release: release, play: play, press: press, state: state };
})();
