/* JG.input (plan section 6, Input). Keyboard, touch (through the UI's chips, joystick and hold-chip) and gamepad,
 * mapped to actions 'x', 'y', 'skip' (hold), 'start', 'mute'. Classic script; touches the DOM only in init().
 *
 *   init(root)  poll()  update(dt)  move: {x, y}  isDown(action)  on('press'|'release', fn(action, source)) -> off
 *   on('key', fn(code, down, info)) -> off   every keydown and keyup outside text fields, before any mapping:
 *                                 code is e.code ('KeyJ', 'Escape', 'ArrowLeft'...), down true/false, info = {key
 *                                 (e.key lower-cased), repeat}. For mini-games that read keys the contract's
 *                                 actions do not name (J, K, Esc); it never presses an action itself
 *   inject(action, source?) -> true if delivered     the single press path: keys, chips, gamepad and tests all use it
 *   setVirtualMove(x, y | null)   touch joystick or __game.move; overrides keys while set
 *   setSkipHold(on, source)       the UI hold-chip (pointer down/up); Enter does the same from the keyboard
 *   skipHold() -> 0..1            hold progress for the skip chip
 *   arm(sec = 0.3)                x/y presses are ignored until sec of game time have passed (called when a prompt shows)
 *   setMode('roam'|'cine'|'choice'|'ui'|any mini-game id, e.g. 'brawl')   mode    lastSource    idleSeconds    clear()
 *
 * inject('start') calls JG.audio.unlock() synchronously before delivering the press, so a keyboard or gamepad start
 * unlocks audio inside its own gesture just as the title click does.
 * Move is WASD and arrows by e.code; +y is "forward" (up on the stick). X and Y match e.key or KeyX/KeyY. Enter held
 * 0.5 s (real time) gives one 'skip' press; a short Enter press in 'ui' mode gives 'start'. M mutes. Space, E and Esc
 * are unbound; arrows and Space are preventDefault-ed. Presses are edge-triggered and ignore e.repeat. The gamepad is
 * optional and disabled for good after its first throw. On window blur, keys are cleared and 'input-blur' is emitted
 * (the UI shows "Click the game to use the keyboard").
 *
 * Gamepads (every connected pad is read; buttons are OR-ed; any pad's D-pad, else the stick pushed furthest, moves):
 * A (0) -> x, Y (3) -> y,
 * Back / Select (8) -> mute, B (1) or Start (9) -> skip (held) and 'start' in 'ui' mode. Movement: the D-pad (standard
 * mapping: buttons 12 up, 13 down, 14 left, 15 right; non-standard pads: a hat on axes 6/7 once both have been seen
 * at 0, or a POV hat on axis 9 once its out-of-range rest value has been seen) wins over the left stick (axes 0/1,
 * dead zone 0.2; cheap "SNES" USB pads put their D-pad there).
 *   grabPad(on)  padGrabbed()   a mini-game reads the pad's buttons itself (ORG-LAND BRAWL): while grabbed, pad buttons press no
 *                 actions here (movement still flows into move); edges are still tracked, so nothing fires on release
 *   padButtons() -> null | [bool x 20]   the OR of every connected pad's buttons (for a mini-game's own mapping);
 *                 .dpad12 is true when a standard-mapping pad is connected (there 12-15 are the D-pad, not buttons)
 *   counts() -> {press, release, key}    listener counts (tests: nothing accumulates across runs) */
(function () {
  'use strict';
  var JG = window.JG;
  var MOVE = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
  var PREVENT = { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Space: 1 };

  var keys = {}, down = {}, listeners = { press: [], release: [], key: [] };
  var virtual = null, padMove = { x: 0, y: 0 }, padDisabled = false, padPrev = {}, padGrab = false, padRest = {};
  var NB = 20, HAT = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]]; // POV hat: up, then clockwise
  var armUntil = -1, enterAt = 0, enterFired = false, chipHoldAt = 0;

  var input = JG.input = {
    move: { x: 0, y: 0 }, mode: 'cine', lastSource: 'none', idleSeconds: 0, ready: false,

    init: function (root) {
      if (input.ready) return;
      input.ready = true;
      window.addEventListener('keydown', onKeyDown, { passive: false });
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', function () { input.clear(); JG.emit('input-blur'); });
      window.addEventListener('focus', function () { JG.emit('input-focus'); });
      if (root) root.addEventListener('pointerdown', function () { input.idleSeconds = 0; JG.emit('input-focus'); });
    },
    poll: function () {
      if (padDisabled || !navigator.getGamepads) return;
      try {
        var btn = readPads(padMove);
        if (!btn) { padMove.x = padMove.y = 0; return; }
        // A -> x, Y -> y, B/Start -> skip (held), Back -> mute (none of them while a mini-game grabs the pad)
        padButton(btn[0], 0, 'x'); padButton(btn[3], 3, 'y'); padButton(btn[8], 8, 'mute');
        var hold = !padGrab && (btn[1] || btn[9]);
        if (hold && !padPrev.hold) { input.setSkipHold(true, 'gamepad'); if (input.mode === 'ui') input.inject('start', 'gamepad'); }
        if (!hold && padPrev.hold) input.setSkipHold(false, 'gamepad');
        padPrev.hold = hold;
      } catch (e) {
        padDisabled = true;
        JG.warn('gamepad-off', 'gamepad disabled after an error: ' + (e && e.message || e));
      }
    },
    update: function (dt) {
      var x = 0, y = 0;
      Object.keys(keys).forEach(function (c) { var m = MOVE[c]; if (keys[c] && m) { x += m[0]; y += m[1]; } });
      if (virtual) { x = virtual.x; y = virtual.y; }
      else if (!x && !y && (padMove.x || padMove.y)) { x = padMove.x; y = padMove.y; }
      var len = Math.sqrt(x * x + y * y);
      if (len > 1) { x /= len; y /= len; }
      input.move.x = x; input.move.y = y;
      if (len > 0.05) input.idleSeconds = 0; else input.idleSeconds += dt;
      // skip hold (real time, so it feels the same at every time scale)
      var t0 = holdStart();
      if (t0 && !enterFired && performance.now() - t0 >= JG.config.skipHoldSec * 1000) {
        enterFired = true;
        input.inject('skip', input.lastSource);
      }
    },
    isDown: function (a) { if (a === 'skip') return !!holdStart(); return !!down[a]; },
    on: function (type, fn) {
      var l = listeners[type];
      if (!l) throw new Error('JG.input.on: unknown event ' + type);
      l.push(fn);
      return function off() { var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
    },
    inject: function (action, source) {
      source = source || 'inject';
      if (JG.CONTRACT && JG.CONTRACT.actions && JG.CONTRACT.actions.indexOf(action) < 0) { JG.track.missing('action', action); return false; }
      input.idleSeconds = 0;
      input.lastSource = source;
      if ((action === 'x' || action === 'y') && !input.armed()) return false;
      // 'start' is the title's gesture: unlock audio synchronously here, inside the keydown / click / pad handler that
      // called inject, so every start path (click, Enter, gamepad Start, tests) unlocks it (plan beat 0).
      if (action === 'start' && JG.audio && JG.audio.unlock) {
        try { JG.audio.unlock(); } catch (e) { JG.error('audio.unlock', e); }
      }
      if (action === 'mute' && JG.audio && JG.audio.setMuted) {
        try { JG.audio.setMuted(!(JG.audio.debug && JG.audio.debug().muted)); } catch (e) { JG.error('mute', e); }
      }
      emit('press', action, source);
      return true;
    },
    setVirtualMove: function (x, y) {
      if (x === null || x === undefined) { virtual = null; return; }
      virtual = { x: +x || 0, y: +y || 0 };
      input.lastSource = 'touch';
    },
    setSkipHold: function (on, source) {
      if (on) { if (!chipHoldAt) { chipHoldAt = performance.now(); enterFired = false; } input.lastSource = source || 'touch'; }
      else { chipHoldAt = 0; if (!enterAt) enterFired = false; }
    },
    skipHold: function () {
      var t0 = holdStart();
      if (!t0 || enterFired) return 0;
      return Math.min(1, (performance.now() - t0) / (JG.config.skipHoldSec * 1000));
    },
    arm: function (sec) { armUntil = JG.clock.t + (sec === undefined ? JG.config.armSec : sec); },
    armed: function () { return JG.clock.t >= armUntil - 1e-9; },
    setMode: function (m) {
      input.mode = m;
      if (m !== 'roam') virtual = virtual && input.lastSource === 'touch' ? virtual : null;
      if (JG.ui && JG.ui.setInputMode) { try { JG.ui.setInputMode(m); } catch (e) { JG.error('ui.setInputMode', e); } }
    },
    clear: function () { keys = {}; down = {}; enterAt = 0; chipHoldAt = 0; enterFired = false; input.move.x = input.move.y = 0; },
    grabPad: function (on) { padGrab = !!on; },
    padGrabbed: function () { return padGrab; },
    padButtons: function () {
      if (padDisabled || !navigator.getGamepads) return null;
      try { return readPads(null); } catch (e) { return null; }
    },
    counts: function () { return { press: listeners.press.length, release: listeners.release.length, key: listeners.key.length }; }
  };

  /** OR of every connected pad's buttons (null: no pad; btn.dpad12: some standard pad is connected, so 12-15 are a
   * D-pad); when mv is given, also the direction: any pad's D-pad first, else the stick pushed furthest (so a second
   * pad, or a worn stick resting just past the dead zone, cannot shut out the player by being first in index order) */
  var dirTmp = { x: 0, y: 0, dpad: false };
  function readPads(mv) {
    var pads = navigator.getGamepads(), btn = null, best = -1, bestDpad = false;
    if (mv) { mv.x = 0; mv.y = 0; }
    for (var i = 0; pads && i < pads.length; i++) {
      var pad = pads[i];
      if (!pad || !pad.connected) continue;
      if (!btn) { btn = []; for (var k = 0; k < NB; k++) btn[k] = false; btn.dpad12 = false; }
      if (pad.mapping === 'standard') btn.dpad12 = true;
      for (var b = 0; b < NB && b < pad.buttons.length; b++) if (isPressed(pad, b)) btn[b] = true;
      if (!mv || bestDpad) continue;
      padDir(pad, dirTmp);
      var mag = dirTmp.x * dirTmp.x + dirTmp.y * dirTmp.y;
      if (!mag) continue;
      if (dirTmp.dpad || mag > best) { best = mag; bestDpad = dirTmp.dpad; mv.x = dirTmp.x; mv.y = dirTmp.y; }
    }
    return btn;
  }
  function padDir(pad, mv) {
    var A = pad.axes || [], dx = 0, dy = 0, std = pad.mapping === 'standard';
    if (std) {
      if (isPressed(pad, 12)) dy += 1;
      if (isPressed(pad, 13)) dy -= 1;
      if (isPressed(pad, 14)) dx -= 1;
      if (isPressed(pad, 15)) dx += 1;
    } else {
      var rk = pad.index + ':' + pad.id, rest = padRest[rk] || (padRest[rk] = { hat67: false, hat9: false });
      // a hat on axes 6/7 (-1/0/1), trusted once both have been seen resting at 0 together (never a trigger resting
      // at -1); re-checked every poll until then, so a pad that first shows up with its hat pressed still gets it
      if (!rest.hat67 && A.length >= 8 && Math.abs(A[6] || 0) < 0.01 && Math.abs(A[7] || 0) < 0.01) rest.hat67 = true;
      if (rest.hat67) {
        if (Math.abs(A[6] || 0) > 0.5) dx = A[6] > 0 ? 1 : -1;
        if (Math.abs(A[7] || 0) > 0.5) dy = A[7] > 0 ? -1 : 1;
      }
      // a POV hat on axis 9: -1 up, then clockwise in steps of 2/7; about 1.29 (out of range) at rest. Trusted once
      // that out-of-range rest has been seen (a slider or pressure axis resting at -1 never shows it)
      if (A.length >= 10 && !rest.hat9 && (+A[9] || 0) > 1.05) rest.hat9 = true;
      if (!dx && !dy && rest.hat9) {
        var h = +A[9] || 0, s = Math.round((h + 1) * 3.5);
        if (s >= 0 && s <= 7 && Math.abs(h - (-1 + s * 2 / 7)) < 0.05) { dx = HAT[s][0]; dy = HAT[s][1]; }
      }
    }
    mv.dpad = !!(dx || dy);
    if (mv.dpad) { mv.x = dx; mv.y = dy; return; }
    var ax = A[0] || 0, ay = A[1] || 0;
    mv.x = Math.abs(ax) > 0.2 ? ax : 0;
    mv.y = Math.abs(ay) > 0.2 ? -ay : 0;
  }

  function holdStart() { return enterAt || chipHoldAt; }
  function emit(type, action, source) {
    listeners[type].slice().forEach(function (fn) { try { fn(action, source); } catch (e) { JG.error('input.' + type, e); } });
  }
  function emitKey(e, isDown) {
    if (!listeners.key.length) return;
    var info = { key: String(e.key || '').toLowerCase(), repeat: !!e.repeat };
    listeners.key.slice().forEach(function (fn) { try { fn(e.code || '', isDown, info); } catch (err) { JG.error('input.key', err); } });
  }
  function isPressed(pad, i) { var b = pad.buttons[i]; return !!(b && (b.pressed || b.value > 0.5)); }
  function padButton(p, i, action) {
    if (p && !padPrev[i] && !padGrab) { down[action] = true; input.inject(action, 'gamepad'); }
    if (!p && padPrev[i]) { if (down[action]) { down[action] = false; emit('release', action, 'gamepad'); } }
    padPrev[i] = p;
  }
  function editable(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }

  function onKeyDown(e) {
    if (editable(e.target)) return;
    if (PREVENT[e.code]) e.preventDefault();
    input.lastSource = 'keyboard';
    input.idleSeconds = 0;
    emitKey(e, true);
    if (MOVE[e.code]) { keys[e.code] = true; return; }
    if (e.repeat) return;
    var k = (e.key || '').toLowerCase();
    if (k === 'x' || e.code === 'KeyX') { down.x = true; input.inject('x', 'keyboard'); return; }
    if (k === 'y' || e.code === 'KeyY') { down.y = true; input.inject('y', 'keyboard'); return; }
    if (k === 'm' || e.code === 'KeyM') { input.inject('mute', 'keyboard'); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || k === 'enter') {
      if (input.mode === 'ui') { input.inject('start', 'keyboard'); return; }
      if (!enterAt) { enterAt = performance.now(); enterFired = false; }
    }
  }
  function onKeyUp(e) {
    if (!editable(e.target)) emitKey(e, false);
    if (MOVE[e.code]) { keys[e.code] = false; return; }
    var k = (e.key || '').toLowerCase();
    if (k === 'x' || e.code === 'KeyX') { down.x = false; emit('release', 'x', 'keyboard'); }
    if (k === 'y' || e.code === 'KeyY') { down.y = false; emit('release', 'y', 'keyboard'); }
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || k === 'enter') { enterAt = 0; if (!chipHoldAt) enterFired = false; }
  }
})();
