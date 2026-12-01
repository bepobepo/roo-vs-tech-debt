/* #arcade: the office kiosk (a cheap computer, a TV, a USB controller, Chrome in kiosk mode, unattended all day).
 * Classic IIFE; registers one beat and defines JG.arcade; touches the DOM only in install() (boot.js, #arcade only).
 *
 * The 'arcade' beat is listed in JG.CONTRACT.beats but NOT in JG.STORY_ORDER, so the story never reaches it and
 * __game.beats() / golden runs never see it. boot.js starts the director there for #arcade (no title card, no story,
 * no click): no scene (stage.scene null) and no 3D render, just ORG-LAND BRAWL in a director w.takeover, again and
 * again: every outcome ('win', 'assist', 'timeout', 'idle', 'quit', 'error') goes straight back to a fresh fight
 * title. JG.brawl.play runs with tools.arcade (brawl-ui.js): the title waits for any button (and after 45 s untouched
 * shrinks back and grows a fresh one), controller wording in the legend and on the cards, the fight music only
 * while a game runs. Each run gets its own takeover scope, so overlay listeners, ticks and sounds end with it; the
 * director's marks / log and JG.errors are trimmed so a day of runs adds nothing. A thrown error (outcome 'error')
 * waits 1 s and starts a fresh title; a WebGL context loss re-enters this beat between runs (director), and the
 * beat itself never ends (any exit returns 'arcade'). Last resorts: 3 'error' runs in a row, or one run lasting
 * 1800 s of game time, reload the page (same URL) after 15 s. The pad stays grabbed (JG.input.grabPad) for the whole
 * beat. A screen wake lock is asked for (best effort, secure contexts only), since pad presses do not keep the OS awake.
 * The page needs no WebGL here: boot.js skips the GLB preload and a renderer that cannot start (JG.loop, optional).
 *
 *   JG.arcade.install(root)   #game gets .jg-arcade: dark background, no mouse cursor, no story HUD, no 3D canvas,
 *                             no context menu; any key or tap wakes audio that is still suspended
 *   JG.arcade.wake() -> bool  creates the AudioContext once, then resumes it only after a real gesture (a gamepad
 *                             press is not one: launch Chrome with --autoplay-policy=no-user-gesture-required). In
 *                             arcade JG.audio starts no sound at all on a context that is not running, so a day
 *                             without the flag piles nothing up. The game plays fine silent.
 *   JG.arcade.fullscreen()    a touch tap in a plain tablet tab asks for full screen (see install); false when the
 *                             page already is (installed from arcade.webmanifest: index.html links it for #arcade only)
 *   JG.arcade.reload()        location.reload() (tests replace it)
 *   JG.arcade.stats           {runs, outcomes: {<outcome>: n}, last, errorsInRow, reloads}   (tests, debug badge) */
(function () {
  'use strict';
  var JG = window.JG = window.JG || {};
  var KEEP = 200; // director marks / log and JG.errors kept while the kiosk runs (the oldest are dropped)
  var CSS = [
    '#game.jg-arcade{background:#0C0E1C}',
    '#game.jg-arcade,#game.jg-arcade *{cursor:none!important}',
    '#game.jg-arcade #jg-stage{visibility:hidden}',
    // the story HUD (dock, chips, skip chip, mute button, notices, cards) never shows; the fight's overlay does
    '#game.jg-arcade .jg-ui>:not(.jg-brawl){visibility:hidden!important}'
  ].join('\n');
  // last resorts: ERR_MAX 'error' runs in a row, or one run lasting RUN_MAX s of game time (a stuck takeover), reload
  // the page (same URL) after RELOAD_WAIT s; the reload itself goes through JG.arcade.reload (tests replace it)
  var ERR_MAX = 3, RUN_MAX = 1800, RELOAD_WAIT = 15;
  var stats = { runs: 0, outcomes: {}, last: null, errorsInRow: 0, reloads: 0 };
  var lastWake = -1e9; // performance.now() of the last unlock asked for (wake)

  /** Start audio if the browser lets it. The AudioContext is made once (with Chrome's
   * --autoplay-policy=no-user-gesture-required it runs at once); after that resume() is asked for only once the page
   * has had a real user gesture (a key or a tap: navigator.userActivation), since Chrome never counts a gamepad press
   * as one: asking on every pad press would only pile up refused resume() calls and unlock sources all day. */
  function wake() {
    try {
      var a = JG.audio, d = a && a.debug ? a.debug() : null;
      if (!d || d.stub || d.ctx === 'running' || d.ctx === 'none' || d.ctx === 'closed') return false;
      var ua = navigator.userActivation;
      if (d.ctx !== 'not created' && !(ua ? ua.hasBeenActive : false)) return false;
      // one unlock per gesture: a tap reaches here up to three times (pointerup, touchend, the fight's own press),
      // and each unlock starts a one-sample buffer that waits on a context that may never run
      var t = (window.performance && performance.now()) || 0;
      if (t - lastWake < 300) return false;
      lastWake = t;
      a.unlock();
      return true;
    } catch (e) { return false; }
  }
  function trim(list) { if (list && list.length > KEEP * 2) list.splice(0, list.length - KEEP); }

  /** best effort: keep the TV awake (a gamepad press does not reset the OS idle timer); needs a secure context
   * (localhost or https); the lock drops whenever the page is hidden, so it is asked for again when it is shown */
  var lock = null;
  function wakeLock() {
    try {
      if (lock || document.hidden || !navigator.wakeLock || !navigator.wakeLock.request) return;
      lock = 'asking';
      navigator.wakeLock.request('screen').then(function (l) {
        lock = l;
        l.addEventListener('release', function () { lock = null; });
      }, function () { lock = null; });
    } catch (e) { lock = null; }
  }

  /** a tablet in a plain browser tab (not installed from arcade.webmanifest, which opens full screen already): a tap
   * hides the address bar and system bars. Touch and pen only (a desktop kiosk runs Chrome --kiosk, and a mouse click
   * there should not bring up Chrome's "press Esc" bubble); skipped where the page cannot go full screen (an iframe). */
  function fullscreen() {
    try {
      var d = document, el = d.documentElement;
      if (d.fullscreenElement || !d.fullscreenEnabled || !el.requestFullscreen) return false;
      var mm = window.matchMedia;
      if (mm && (mm('(display-mode: fullscreen)').matches || mm('(display-mode: standalone)').matches)) return false;
      var p = el.requestFullscreen({ navigationUI: 'hide' });
      if (p && p.catch) p.catch(function () { /* refused: the game runs fine in the tab */ });
      return true;
    } catch (e) { return false; }
  }
  function onTapUp(e) {
    wake();
    if (e && (e.pointerType === 'touch' || e.pointerType === 'pen')) fullscreen();
  }

  JG.arcade = {
    stats: stats,
    wake: wake,
    fullscreen: fullscreen,
    reload: function () { try { location.reload(); } catch (e) { /* nothing better left */ } },
    install: function (root) {
      JG.css('arcade', CSS);
      if (!root) return;
      root.classList.add('jg-arcade');
      root.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      // a key or a tap is a real gesture: the place where a refused AudioContext can still start. A touch counts as
      // one only when the finger lifts (pointerup / touchend), a mouse already on pointerdown.
      root.addEventListener('pointerdown', wake, true);
      root.addEventListener('pointerup', onTapUp, true);
      root.addEventListener('touchend', wake, true);
      window.addEventListener('keydown', wake, true);
      wakeLock();
      document.addEventListener('visibilitychange', wakeLock);
    }
  };
  function reloadSoon(w, why) {
    stats.reloads++;
    JG.warn('arcade-reload', 'arcade: reloading the page (' + why + ')');
    return w.wait(RELOAD_WAIT).then(function () { stats.errorsInRow = 0; JG.arcade.reload(); });
  }

  JG.beats.register({
    id: 'arcade', kind: 'card', skippable: false, est: 0,
    stage: { scene: null, cast: {}, ui: { fade: 0, letterbox: false, radar: null, callerCard: null, stagePanel: false } },
    needs: { sfx: [] },
    play: async function (w) {
      if (JG.loop) JG.loop.setRendering(false);
      // the pad stays grabbed for the whole beat (brawl-ui releases it only outside arcade), so between runs its
      // buttons press no story actions (Select would mute the kiosk with no SOUND button to undo it)
      if (JG.input && JG.input.grabPad) JG.input.grabPad(true);
      w.onCancel(function () {
        try { if (JG.input && JG.input.grabPad) JG.input.grabPad(false); } catch (e) { /* input never gates */ }
        try { if (JG.audio && JG.audio.music) JG.audio.music.stop(0.2); } catch (e) { /* audio never gates */ }
      });
      wake();
      w.mark('arcade');
      // watchdog: a run that never hands back (a stuck takeover) reloads the page
      var runT0 = -1, dog = false;
      w.scope.everyTick(function () {
        if (runT0 >= 0 && !dog && JG.clock.t - runT0 > RUN_MAX) { dog = true; reloadSoon(w, 'a run passed ' + RUN_MAX + ' s').catch(function () { /* cancelled */ }); }
      });
      for (;;) {
        var outcome = 'error';
        try {
          var brawl = JG.brawl && typeof JG.brawl.play === 'function' ? JG.brawl : null;
          if (brawl) {
            var seed = ((JG.config.seed >>> 0) + stats.runs * 7919) >>> 0; // a different game every run, still seeded
            stats.runs++;
            runT0 = JG.clock.t;
            outcome = await w.takeover({ id: 'brawl', mode: 'brawl' }, function (w2) {
              return brawl.play(w2, { arcade: true, seed: seed, cap: JG.config.brawlCap });
            });
          }
        } catch (e) {
          if (JG.isCancel(e)) throw e;
          JG.error('arcade', e);
        }
        runT0 = -1; dog = false;
        if (JG.loop) JG.loop.setRendering(false); // the takeover hands rendering back on its way out
        outcome = outcome || 'error';
        stats.outcomes[outcome] = (stats.outcomes[outcome] || 0) + 1;
        stats.last = outcome;
        stats.errorsInRow = outcome === 'error' ? stats.errorsInRow + 1 : 0;
        w.mark('brawl-' + outcome);
        w.music(null, { fade: 0.4 });
        if (JG.director) { trim(JG.director.marks); trim(JG.director.log); }
        trim(JG.errors);
        // the same error every time (a run that cannot even start): a fresh page is the last resort
        if (stats.errorsInRow >= ERR_MAX) await reloadSoon(w, ERR_MAX + ' runs in a row ended in an error');
        // at least one tick between runs (a run that cannot start resolves at once); a second after an error
        await w.wait(outcome === 'error' ? 1 : 0);
      }
    }
  });
})();
