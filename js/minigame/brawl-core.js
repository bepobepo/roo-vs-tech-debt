/* JG.brawlCore: ORG-LAND BRAWL's simulation (plan "ORG-LAND BRAWL", Stage 2 "Logic"; numbers in DESIGN.md sections 1-3
 * and 8, tuned with the Node bot in dev/scratch/stage1/brawl-bot.js). Pure: no DOM, no THREE, no timers, no wall clock,
 * no unseeded randomness. Classic IIFE that also runs in Node (it attaches to window.JG when there is a window, else to
 * globalThis.JG). Fixed 1/60 s steps; plain-data state; the caller feeds input, reads events and snapshots. Sound and
 * visuals only ever consume events and snapshots. The public interface is FROZEN (INTERFACES.md); additions only.
 *
 *   JG.brawlCore.STEP = 1/60      VIEW = {w: 384, h: 240} logical units (u)      GROUND = {top: 150, zMin: 0, zMax: 70}
 *   ROSTER = {<id>: {id, nameKey, w, h, hp, boss}}   the eleven monster ids of DESIGN.md section 2, plus Vendor Lock
 *                                  (vendorLock, added 2026-12-11, last); nameKey is a JG.text key
 *   STAGES = [{n, id, nameKey}]   the four stages, n 1..4
 *   MOVES  = {jab, cross, kick}   Roo's frame data {startup, active, recovery, dmg, reach:[min,max], lane, push, stun, stop}
 *   FOES   = {<id>: {ai, speed, dmg, heavy, tele, score, ...}}   per-monster behaviour numbers (added in Stage 2)
 *   SCRIPT = the default level script (format below; added in Stage 2)
 *   TUNE   the default tuning (one object); create({tune}) overrides fields shallowly
 *   create({seed, cap, tune, script}) -> game
 *     seed    uint32 (default 1); the sim RNG is JG.rng(seed ^ 0xB0A7)
 *     cap     game-clock seconds until "JUNE STEPS IN" sweeps everything (default JG.config.brawlCap, else 540)
 *             (also when the whole run, title included, reaches TUNE.runMaxSec - TUNE.winMinSec; the card ends by runMaxSec)
 *     tune    partial TUNE
 *     script  optional level script, same format as SCRIPT (tests use one-wave scripts)
 *   game.step({mx, mz, jab, kick}) -> events[]   one 1/60 s step. mx -1..1 (+ right), mz -1..1 (+ toward the viewer,
 *                                  i.e. down the screen; keyboard "up" is mz -1); jab/kick true on the step a press
 *                                  arrives (edges; the core buffers them 8 steps). Missing fields count as 0/false.
 *                                  After result() is set, step() does nothing and returns [].
 *   game.result() -> null | 'win' | 'assist' | 'timeout' | 'idle' | 'quit'
 *   game.quit()                    the player left (Esc twice); result() becomes 'quit' if it was null
 *   game.snapshot() -> plain data (INTERFACES.md, plus the additions documented in EVENTS.md)
 *   game.hash() -> 8 hex digits    FNV-1a over the canonical snapshot (same seed + same inputs -> same hash)
 *
 * Level script: [{tokens, dmg, waves: [wave...], boss: bool}] one entry per stage (n = index + 1). A wave is one camera
 * lock (arena k of the stage locks the camera at camX = k * TUNE.arenaGap; the boss arena follows the last wave):
 *   {id, par (s), hint?, coffee? (world x of the scripted cup dropped when the wave clears),
 *    spawns: [{type, side: 'R'|'L'|'top', z?, delay (steps after the wave starts), hp?, dir?}],
 *    next?: {id, when (alive count that triggers it), spawns: [...]}}   part b; its delays count from the trigger
 *   assist: false = no JUNE ASSIST on this wave (the tutorial wave 1.1); its sweep at sweepAt x par still applies
 * Events: {type, ...}; the full list with payloads is in the Stage 2 notes (scratchpad brawl/EVENTS.md). Consumers
 * ignore types they do not know.
 *
 * Vendor Lock (added 2026-12-11; additions only). FOES.vendorLock.ai 'locker': it keeps its distance like a walker,
 * telegraphs a cast (telegraph kind 'cast', a 'chain' lane zone in front of it) when Roo is in its lane and range, then
 * throws its chain (a shot of kind 'chain' with `from` = its id; a 'ring' zone where it lands). The chain locks Roo when
 * its head passes him or it lands on him and he can be locked (not inv, ko, getup, already locked; never in the outro):
 * Roo's act becomes 'locked' (snapshot roo.lock = {n, need, t, max, by}, null otherwise). He cannot move or attack;
 * every jab or kick edge is a mash; need mashes free him (Vendor Lock dizzy and exposed for a while), max steps open the
 * lock by itself, Vendor Lock reels in (foe act 'attack', tele 'reel') and slams him (tele / attack kind 'slam', heavy),
 * which frees him too, and the lock ends at once when Vendor Lock is hit down, hurt or KO'd. Every release gives Roo a
 * short grace (inv). Other monsters can still hit a locked Roo (light hits leave him locked, heavy ones knock him free);
 * Missing Automations does not pull him while he is locked.
 *   Events added: chain {id, x, z, tx, tz}  lock {id, need, max, x, z}  mash {n, need}
 *                 unlock {how: 'mash' | 'time' | 'slam' | 'hit' | 'down', id, n}   ('down': another monster knocked
 *                 Roo down, or a coffee break)   land {kind: 'chain', hit} as other shots */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var JG = root.JG = root.JG || {};

  var STEP = 1 / 60, VIEW = { w: 384, h: 240 }, GROUND = { top: 150, zMin: 0, zMax: 70 };
  function mon(id, w, h, hp, boss) { return { id: id, nameKey: 'brawl.monsters.' + id, w: w, h: h, hp: hp, boss: !!boss }; }
  var ROSTER = {
    oldFields: mon('oldFields', 40, 44, 40), unusedAuto: mon('unusedAuto', 36, 50, 50), messyReports: mon('messyReports', 46, 46, 60),
    missingAuto: mon('missingAuto', 48, 48, 70), dupRecords: mon('dupRecords', 38, 36, 50), shadowSheets: mon('shadowSheets', 34, 48, 45),
    slowProc: mon('slowProc', 62, 70, 150), redTape: mon('redTape', 40, 52, 80), ghostUsers: mon('ghostUsers', 26, 30, 20),
    quickFix: mon('quickFix', 18, 16, 15), techDebt: mon('techDebt', 150, 120, 800, true),
    vendorLock: mon('vendorLock', 44, 54, 90)
  };
  var STAGES = [{ n: 1, id: 'gate', nameKey: 'brawl.stages.gate' }, { n: 2, id: 'gardens', nameKey: 'brawl.stages.gardens' },
    { n: 3, id: 'falls', nameKey: 'brawl.stages.falls' }, { n: 4, id: 'core', nameKey: 'brawl.stages.core' }];

  // Roo's moves: startup, active, recovery (steps); reach in u in front of Roo's centre; lane = z half-width in u
  var MOVES = {
    jab: { startup: 4, active: 3, recovery: 7, dmg: 10, reach: [8, 34], lane: 12, push: 4, stun: 14, stop: 2 },
    cross: { startup: 6, active: 4, recovery: 12, dmg: 20, reach: [8, 38], lane: 12, push: 16, stun: 22, stop: 5 },
    kick: { startup: 8, active: 4, recovery: 16, dmg: 24, reach: [10, 46], lane: 14, push: 70, stun: 36, stop: 6 }
  };

  // Behaviour numbers per monster (DESIGN.md section 2). ai picks the brain; tele = telegraph steps; reach = how far past
  // its own front a melee attack lands; atk = attack length in steps, act = the step it lands; cool = steps of rest after.
  var FOES = {
    oldFields: { ai: 'walker', speed: 30, dmg: 8, tele: 24, reach: 12, atk: 12, act: 4, cool: 60, score: 2 },
    unusedAuto: { ai: 'patrol', speed: 48, dmg: 10, tele: 20, reach: 14, atk: 10, act: 3, cool: 40, score: 4 },
    messyReports: { ai: 'roller', speed: 34, roll: 190, rollDist: 280, dmg: 14, heavy: true, tele: 36, dizzy: 60, cool: 100, score: 5 },
    missingAuto: { ai: 'floater', speed: 22, hover: 20, dmg: 10, tele: 40, pull: 90, pullSpeed: 30, pullRange: 170, zapR: 16, zapEvery: 30, cool: 150, score: 6 },
    dupRecords: { ai: 'walker', attack: 'hop', speed: 42, dmg: 6, tele: 18, reach: 12, lunge: 20, atk: 12, cool: 50, score: 4, halfHp: 25, halfDmg: 4, halfW: 26, halfH: 24, halfScore: 1 },
    shadowSheets: { ai: 'thrower', speed: 26, dmg: 8, tele: 30, keep: 120, flee: 80, flight: 60, ring: 10, cool: 150, score: 4 },
    slowProc: { ai: 'tank', speed: 12, dmg: 16, heavy: true, tele: 60, r: 34, aura: 60, auraMul: 0.6, atk: 14, cool: 90, score: 12 },
    redTape: { ai: 'walker', attack: 'bash', guard: true, speed: 26, dmg: 10, tele: 30, reach: 10, lunge: 30, atk: 10, cool: 70, shieldOff: 150, turn: 24, score: 6 },
    ghostUsers: { ai: 'ghost', speed: 64, dash: 160, dmg: 6, tele: 24, orbit: 70, past: 30, dizzy: 50, cool: 110, score: 2 },
    quickFix: { ai: 'walker', speed: 64, dmg: 5, tele: 12, reach: 6, atk: 10, act: 3, cool: 45, score: 1 },
    techDebt: { ai: 'boss', dmg: 14, heavy: true, score: 80 },
    // Vendor Lock: keeps `keep` u off; casts when Roo is within `lane` u of its depth and castMin..castMax u in front;
    // the chain flies `flight` steps (hits within `ring`); a lock opens after `mash` presses or lockMax steps; it reels in
    // at `reel` u/s and slams (slamTele steps of wind-up, never before slamAfter steps of the lock, so even a short throw
    // leaves about 1.5 s to mash; it lands on step slamAct of atk); dizzy = the exposed window after a
    // mash escape, which first yanks it in (yankSpeed u/s for up to yankT steps) to `yank` u past touching Roo; grace =
    // Roo's inv after any release
    vendorLock: { ai: 'locker', speed: 32, keep: 84, lane: 14, castMin: 40, castMax: 120, tele: 36, flight: 18, ring: 8, recover: 24,
      mash: 6, lockMax: 150, reel: 48, slamAfter: 66, slamTele: 18, slamAct: 4, atk: 16, dmg: 12, heavy: true, dizzy: 72, yank: 14, yankT: 20, yankSpeed: 240,
      grace: 30, cool: 150, score: 7 }
  };

  // The level script (DESIGN.md section 3). z omitted = a seeded lane.
  function sp(type, side, z, delay) { return { type: type, side: side, z: z, delay: delay || 0 }; }
  var SCRIPT = [
    { tokens: 1, dmg: 0.75, waves: [
      { id: '1.1', par: 10, hint: 'combo', assist: false, spawns: [sp('oldFields', 'R', 30, 60), sp('oldFields', 'R', 50, 150)] },
      { id: '1.2', par: 13, hint: 'kick', coffee: 560, spawns: [sp('oldFields', 'R', 20, 0), sp('oldFields', 'L', 55, 90), sp('unusedAuto', 'R', 38, 200)] },
      { id: '1.3', par: 17, spawns: [sp('dupRecords', 'L', null, 0), sp('dupRecords', 'R', null, 120)] }] },
    { tokens: 2, dmg: 1, waves: [
      { id: '2.1', par: 15, spawns: [sp('oldFields', 'R', null, 0), sp('oldFields', 'R', null, 60), sp('shadowSheets', 'R', 12, 120), sp('oldFields', 'L', null, 300)] },
      { id: '2.2', par: 14, coffee: 590, spawns: [sp('messyReports', 'R', 35, 0), sp('oldFields', 'L', 20, 120), sp('oldFields', 'R', 55, 240)] },
      { id: '2.3', par: 20, spawns: [sp('redTape', 'R', 35, 0), sp('shadowSheets', 'R', 10, 90), sp('shadowSheets', 'R', 60, 180)],
        next: { id: '2.3b', when: 1, spawns: [sp('ghostUsers', 'top', null, 0), sp('ghostUsers', 'top', null, 10), sp('ghostUsers', 'top', null, 20)] } }] },
    { tokens: 2, dmg: 1, waves: [
      // 3.1: par 16 -> 20 with Vendor Lock's part b (its clock runs from the wave start): at 16 a slower player met it at
      // or after the assist and June swept it in 18 of 20 slow-bot runs; at 20 Roo KOs it in most of them
      { id: '3.1', par: 20, coffee: 270, spawns: [sp('unusedAuto', 'L', 18, 0), sp('unusedAuto', 'R', 52, 0), sp('missingAuto', 'top', null, 120)],
        next: { id: '3.1b', when: 1, spawns: [sp('vendorLock', 'R', 35, 0)] } },
      { id: '3.2', par: 28, spawns: [sp('slowProc', 'R', 35, 0), sp('dupRecords', 'L', null, 60), sp('dupRecords', 'R', null, 240)] },
      { id: '3.3', par: 22, spawns: [sp('messyReports', 'R', 20, 0), sp('messyReports', 'L', 50, 200)],
        next: { id: '3.3b', when: 1, spawns: [sp('missingAuto', 'top', null, 0), sp('ghostUsers', 'top', null, 30), sp('ghostUsers', 'top', null, 40), sp('ghostUsers', 'top', null, 50)] } }] },
    { tokens: 2, dmg: 1, boss: true, waves: [
      { id: '4.1', par: 21, coffee: 300, spawns: [sp('redTape', 'R', null, 0), sp('slowProc', 'R', null, 180), sp('quickFix', 'L', null, 300), sp('quickFix', 'L', null, 320)] }] }
  ];

  var TUNE = {
    // frozen keys
    idleSec: 45, titleArmSec: 0.6, winArmSec: 0.6, winCardSec: 20, bannerSec: 2,
    // screens and flow
    // the whole run (title + fight + win card) never passes runMaxSec of game time: near the end the cap sweep fires early
    // (leaving winMinSec for the card) and the card returns by itself at runMaxSec. The UI adds about 3.5 s (push-in,
    // grow, loading card <= 2 s, shrink), so a run stays under 9:35 even with a 30 s title and a 20 s card.
    runMaxSec: 570, winMinSec: 8,
    titleMaxSec: 30, clearSec: 2.5, bossWarnSec: 3, phaseBannerSec: 1.5, breakBannerSec: 1.5, sweepBannerSec: 2, assistBannerSec: 2,
    outroSec: 2.5, hintSec: 4, newMonsterSec: 2.5, goBlink: 30, camLead: 0.4, camSpeed: 120, arenaGap: 320, bossPar: 56,
    // GO with no rightward progress for goAutoSec: Roo walks on by himself (a confused player, a masher, no d-pad)
    goAutoSec: 6,
    // steps of walking between two whiffs while a direction is held (see rooTick)
    freeWalkGap: 16,
    // Roo
    rooHp: 100, rooSpeedX: 84, rooSpeedZ: 56, threshold: 0.35, bufferTicks: 8, chainTicks: 24, cancelTick: 9, kickSlide: 8,
    autoFaceX: 48, autoFaceZ: 14, rooHalf: 9, rooLane: 10,
    hurtStun: 14, hurtPush: 12, hurtInv: 60, heavyPush: 40, heavyKneel: 20, heavyInv: 90, getupTicks: 20,
    breakTicks: 90, breakInv: 150, breakPush: 60, breakStun: 120, breakRadius: 120, breakDmgMul: 0.75, breakDmgFloor: 0.5,
    // monsters
    hpScale: 1.5, dmgScale: 1, teleScale: 1, maxAlive: 5, koTicks: 30, hitbox: 0.4, hitMaxY: 55,
    // a monster's hit flash starts at most once per flashGap steps (<= 3 a second); edgePad keeps its whole body on screen
    flashGap: 20, edgePad: 4,
    // crowd spacing: walking / idle monsters closer than sepX x their mean width whose drawn bodies share more than sepY of
    // the shorter one's height (0: any shared height, so a name label fits over the front one's head; lying ones: within
    // sepZ u of depth) are eased apart by up to sepPush u a step, at full
    // push once they overlap 1/sepRamp of the gap (deterministic, pair order = spawn order), so two never stand on top of
    // each other on screen; monsters waiting for a token on the same side of Roo queue max(holdQueue, own width) u
    // further out each (at most 3 deep)
    sepX: 0.85, sepZ: 14, sepY: 0, sepPush: 1.2, sepRamp: 4, holdQueue: 24, wallSpill: 0.35, launchFan: 0.35, launchSpread: 0.2,
    launchTicks: 24, launchHeight: 18, downTicks: 36, riseTicks: 18, bowlDmg: 10, bowlStun: 22, crossHop: 6,
    tankCrossStagger: 10, tankKickPush: 20, tankKickStagger: 24,
    tokenCool: 40, tokenHoldMax: 240, holdMin: 50, holdMax: 70,
    // pickups and score
    coffeeHeal: 40, coffeeHours: 3, pityHp: 35, chainFrom: 5, stageBonus: 10, rank2At: 240, rank3At: 270,
    // bounding: per-wave assist and sweep (x par), the 7:00 catch-up
    // (DESIGN.md: 1.5 / 2.25. 1.3 assisted a slower first-time player on most waves; with the jab reach fix the slow bot
    // stays under 8:00 at 1.5 / 2. The tutorial wave 1.1 has no assist at all.)
    assistAt: 1.5, sweepAt: 2, assistCut: 0.5, catchupSec: 420, catchupBossHp: 0.5,
    // the boss's own JUNE ASSIST leaves it at least this share of its health, so the player still lands the KO
    bossAssistFloor: 0.1,
    // the boss (index = phase - 1)
    bossHp: 1800, bossPhase2: 0.6, bossPhase3: 0.25, bossCoffeeAt: 0.5,
    bossWhipEvery: [150, 150, 130], bossWhipTele: [45, 45, 42], bossWhipTicks: 20, bossLaneHalf: 11, bossStuck: 100, bossExposedMul: 1.5,
    bossQuickEvery: [240, 180, 180], bossQuickMax: [2, 3, 3], bossGearEvery: 230, bossGearFlight: 50, bossGearDmg: 10, bossGearRing: 12,
    bossKoStop: 8, bossSlowmo: 40, bossFront: 62
  };

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var ACT_OUT = { roll: 'attack', dash: 'attack', pull: 'attack', reel: 'attack' };
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function num(v) { v = +v; return isFinite(v) ? v : 0; }
  function sgn(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  function create(opts) {
    opts = opts || {};
    var T = {}, k;
    for (k in TUNE) T[k] = TUNE[k];
    if (opts.tune) for (k in opts.tune) T[k] = opts.tune[k];
    var script = copy(opts.script || SCRIPT);
    var seed = (opts.seed === undefined ? 1 : opts.seed) >>> 0;
    var rand = (JG.rng || mulberry)((seed ^ 0xB0A7) >>> 0);
    var capSec = +opts.cap > 0 ? +opts.cap : (JG.config && +JG.config.brawlCap > 0 ? +JG.config.brawlCap : 540);
    var capTicks = Math.max(1, Math.round(capSec * 60));
    function sec(v) { return Math.round(v * 60); }
    function tele(P) { return Math.max(6, Math.round(P.tele * T.teleScale)); }

    var s = {
      tick: 0, g: 0, phase: 'title', stage: 0, wave: null, camX: 0,
      flow: 'title', flowT: 0, waveIdx: -1, W: null, nextLock: 0, bossStarted: false, catchup: false, swept: false,
      roo: { x: 70, z: 40, y: 0, face: 1, hp: T.rooHp, hpMax: T.rooHp, act: 'idle', actT: 0, inv: 0, combo: 0, lastHit: -999,
        hitIds: {}, landed: false, koFor: 0, brk: false, slow: false, pulled: false, auto: false, lock: null },
      foes: [], pickups: [], shots: [], tokens: [],
      fx: { shake: 0, hitstop: 0, banner: null, hint: null, hintT: 0, go: false, newMonster: null, newT: 0, zones: [], sweep: 0, slowmo: 0, words: [] },
      newQueue: [], seen: {}, hours: 0, breaks: 0, stageBreaks: 0, monsters: 0, chain: 0, chainT: -999, lastHitId: 0,
      idle: 0, buf: { jab: -99, kick: -99 }, win: null, result: null, nextId: 1, bossCoffee: false, goBest: 0, goStall: 0, goAuto: false, freeUntil: 0
    };
    var ev = [];
    function emit(type, o) { var e = { type: type }; if (o) for (var q in o) e[q] = o[q]; ev.push(e); }

    // ---------------------------------------------------------------- flow helpers
    function banner(kind, dur, extra) {
      s.fx.banner = { kind: kind, t: 0, dur: dur };
      if (extra) for (var q in extra) s.fx.banner[q] = extra[q];
    }
    function stageDef() { return script[s.stage - 1] || { tokens: 2, dmg: 1, waves: [] }; }
    function alive() { var n = 0; for (var i = 0; i < s.foes.length; i++) if (s.foes[i].act !== 'ko') n++; return n; }
    function setTokens(n) { s.tokens = []; for (var i = 0; i < n; i++) s.tokens.push({ holder: 0, cool: 0 }); }
    function startStage(n, bossOnly) {
      s.stage = n; s.wave = null; s.waveIdx = -1; s.W = null; s.stageBreaks = 0;
      s.camX = 0; s.foes = []; s.shots = []; s.pickups = [];
      var R = s.roo;
      R.x = 70; R.z = 40; R.face = 1; R.hp = R.hpMax; R.act = 'idle'; R.actT = 0; R.combo = 0; R.lock = null;
      setTokens(stageDef().tokens || 2);
      s.bossOnly = !!bossOnly;
      if (bossOnly) { s.camX = stageDef().waves.length * T.arenaGap; R.x = s.camX + 70; }
      s.flow = 'banner'; s.flowT = 0; s.fx.go = false;
      banner('stage', T.bannerSec, { n: n });
      emit('stage', { n: n });
    }
    function startWave(idx) {
      var def = stageDef().waves[idx];
      s.waveIdx = idx; s.flow = 'fight'; s.flowT = 0; s.fx.go = false;
      s.camX = idx * T.arenaGap;
      s.W = { def: def, id: def.id, t: 0, pending: [], partB: def.next || null, assisted: false, par: def.par };
      queue(def.spawns, 0);
      s.wave = def.id;
      emit('wave', { id: def.id, par: def.par });
      if (def.hint) showHint(def.hint);
    }
    function queue(list, at) {
      (list || []).forEach(function (q) { s.W.pending.push({ type: q.type, side: q.side, z: q.z, at: at + (q.delay || 0), hp: q.hp, dir: q.dir }); });
    }
    function showHint(kind) { s.fx.hint = kind; s.fx.hintT = sec(T.hintSec); emit('hint', { kind: kind }); }
    function toWin(kind) {
      s.phase = 'win'; s.flow = 'win';
      s.fx.banner = null; s.fx.go = false; s.fx.hint = null; s.fx.newMonster = null; s.fx.zones = []; s.fx.words = []; s.shots = [];
      var secs = Math.round(s.g / 60);
      s.win = { kind: kind, title: kind === 'win' ? 'win' : 'assist', hours: s.hours, monsters: s.monsters, breaks: s.breaks, time: secs,
        rank: s.hours > T.rank3At ? 3 : s.hours >= T.rank2At ? 2 : 1, t: 0 };
      var R = s.roo; R.act = 'victory'; R.actT = 0; R.inv = 0; R.lock = null;
      emit('win', { title: s.win.title, kind: kind });
    }
    function end(result) {
      if (s.result) return;
      s.result = result;
      emit('end', { result: result });
    }

    // ---------------------------------------------------------------- spawning
    function laneZ() { return Math.round(10 + rand() * 50); }
    function spawn(q) {
      var R0 = ROSTER[q.type], P = FOES[q.type];
      if (!R0 || !P) return null;
      var z = q.z === null || q.z === undefined ? laneZ() : q.z, x, y = 0, side = q.side || 'R';
      if (side === 'L') x = s.camX - 30;
      else if (side === 'top') { x = s.camX + 110 + rand() * 180; y = 130; }
      else if (side === 'at') x = q.x;
      else x = s.camX + VIEW.w + 30;
      // regular monsters: ROSTER.hp x TUNE.hpScale; the boss: TUNE.bossHp as is
      var hp = q.hp || Math.max(1, Math.round(P.ai === 'boss' ? T.bossHp : R0.hp * T.hpScale));
      var f = { id: s.nextId++, type: q.type, x: x, z: clamp(z, 4, 66), y: y, hp: hp, hpMax: hp, act: 'walk', actT: 0,
        face: x < s.camX + VIEW.w / 2 ? 1 : -1, flash: 0, stun: 0, cool: 30 + Math.floor(rand() * 30), token: false, tokenT: 0,
        enter: side !== 'at', w: R0.w, h: R0.h, small: false, shield: !!P.guard, shieldT: 0, teleKind: null, hits: {}, zo: ((s.nextId % 3) - 1) * 16,
        exposed: false, dir: q.dir || (side === 'L' ? 1 : -1), ang: rand() * 6.283, vx: 0, tx: 0, tz: 0, done: 0, zapT: 0, behind: 0, phase: 0 };
      if (s.W && s.W.assisted && P.ai !== 'boss') { f.hp = Math.max(1, Math.round(f.hp * (1 - T.assistCut))); }
      s.foes.push(f);
      emit('spawn', { id: f.id, foe: f.type, side: side });
      if (!s.seen[f.type] && P.ai !== 'boss') { s.seen[f.type] = true; s.newQueue.push(f.type); }
      if (P.guard && !s.seen.__guardHint) { s.seen.__guardHint = true; showHint('guard'); }
      return f;
    }

    // ---------------------------------------------------------------- tokens
    function needsToken(f) { var a = FOES[f.type].ai; return a !== 'patrol' && a !== 'boss'; }
    function release(f) {
      if (!f.token) return;
      f.token = false;
      for (var i = 0; i < s.tokens.length; i++) if (s.tokens[i].holder === f.id) { s.tokens[i].holder = 0; s.tokens[i].cool = T.tokenCool; }
    }
    function tokenTick() {
      var R = s.roo;
      s.tokens.forEach(function (tk) {
        if (tk.cool > 0) tk.cool--;
        if (tk.holder) {
          var h = null;
          for (var i = 0; i < s.foes.length; i++) if (s.foes[i].id === tk.holder) h = s.foes[i];
          if (!h || h.act === 'ko' || !h.token) { if (h) h.token = false; tk.holder = 0; tk.cool = T.tokenCool; }
          else if (++h.tokenT > T.tokenHoldMax && h.act !== 'tele' && h.act !== 'attack' && h.act !== 'roll' && h.act !== 'pull' && h.act !== 'dash' && h.act !== 'reel') { release(h); h.cool = 40; }
        }
      });
      if (R.act === 'ko' || R.act === 'getup') return;
      s.tokens.forEach(function (tk) {
        if (tk.holder || tk.cool > 0) return;
        var best = null, bd = 1e9;
        s.foes.forEach(function (f) {
          if (f.token || f.enter || f.cool > 0 || !needsToken(f) || (f.act !== 'walk' && f.act !== 'idle')) return;
          if (f.type === 'ghostUsers' && s.foes.some(function (o) { return o.type === 'ghostUsers' && o.token; })) return;
          var d = Math.abs(f.x - R.x) + 2 * Math.abs(f.z - R.z);
          if (d < bd) { bd = d; best = f; }
        });
        if (best) { best.token = true; best.tokenT = 0; tk.holder = best.id; }
      });
    }

    // ---------------------------------------------------------------- Roo
    function rooAble() { var a = s.roo.act; return a !== 'ko' && a !== 'getup' && s.flow !== 'outro'; }
    function hw(f) { return f.w * T.hitbox; }
    // the white hit flash: at most one onset per TUNE.flashGap steps per monster (photosensitivity: <= 3 a second)
    function flashFoe(f) { if (f.flash > 0 || s.tick - (f.flashAt || -999) >= T.flashGap) { if (!(f.flash > 0)) f.flashAt = s.tick; f.flash = 3; } }
    function nearestFoe() {
      var best = null, bd = 1e9, R = s.roo;
      s.foes.forEach(function (f) {
        if (f.act === 'ko' || f.act === 'down' || f.enter) return;
        var dx = Math.abs(f.x - R.x), dz = Math.abs(f.z - R.z);
        if (FOES[f.type].ai === 'boss') dx = Math.max(0, dx - T.bossFront);
        if (dx <= T.autoFaceX && dz <= T.autoFaceZ && dx < bd) { bd = dx; best = f; }
      });
      return best;
    }
    // any monster the buffered move could hit (either side): a kick counts a step's slack, a jab or cross its own reach
    // (2 u short of the tip). Using the kick's reach for a jab stopped a masher 34..54 u out, where every jab whiffs.
    function foeNear(name) {
      var kick = name === 'kick', M = MOVES[kick ? 'kick' : 'jab'], R = s.roo;
      var reach = M.reach[1] + (kick ? 8 : -2), lane = M.lane + (kick ? 6 : 0);
      return s.foes.some(function (f) {
        if (f.act === 'ko' || f.act === 'down' || f.enter || f.y > T.hitMaxY) return false;
        var boss = FOES[f.type].ai === 'boss', dx = Math.abs(f.x - R.x) - (boss ? T.bossFront : hw(f));
        return dx <= reach && Math.abs(f.z - R.z) <= (boss ? 40 : lane);
      });
    }
    function startAttack(name, mx) {
      var R = s.roo;
      if (Math.abs(mx) >= T.threshold) R.face = mx > 0 ? 1 : -1;
      else { var f = nearestFoe(); if (f) R.face = f.x >= R.x ? 1 : -1; }
      if (name === 'jab') {
        var chained = (R.act === 'jab' && R.landed) || s.tick - R.lastHit <= T.chainTicks;
        R.combo = chained ? R.combo + 1 : 1;
        if (R.combo >= 3) { name = 'cross'; R.combo = 0; }
      } else R.combo = 0;
      R.act = name; R.actT = 0; R.hitIds = {}; R.landed = false;
    }
    function inReach(f, M) {
      var R = s.roo;
      if (f.act === 'ko' || f.act === 'down' || f.enter || f.y > T.hitMaxY) return false;
      var boss = FOES[f.type].ai === 'boss', h = boss ? T.bossFront : hw(f);
      if (boss && s.flow !== 'boss') return false; // not during the warning banner
      var dx = (f.x - R.x) * R.face;
      if (dx + h < M.reach[0] || dx - h > M.reach[1]) return false;
      return Math.abs(f.z - R.z) <= (boss ? 40 : M.lane);
    }
    function rooAttackTick() {
      var R = s.roo, M = MOVES[R.act], total = M.startup + M.active + M.recovery;
      R.actT++;
      if (R.act === 'kick' && R.actT <= M.startup) R.x += R.face * T.kickSlide / M.startup;
      if (R.actT > M.startup && R.actT <= M.startup + M.active) {
        s.foes.slice().forEach(function (f) {
          if (R.hitIds[f.id] || !inReach(f, M)) return;
          R.hitIds[f.id] = true;
          if (hitFoe(f, M, R.act)) { R.landed = true; R.lastHit = s.tick; }
        });
      }
      if (R.actT === M.startup + M.active && !R.landed) { emit('whiff', { move: R.act }); R.combo = 0; }
      if (R.actT >= total) { R.act = 'idle'; R.actT = 0; }
    }
    function scoreKo(f, by) {
      var P = FOES[f.type];
      s.monsters++;
      if (by !== 'june') s.hours += f.small ? P.halfScore : P.score; // June's sweeps clean up but do not score
      emit('ko', { id: f.id, foe: f.type, x: r3(f.x), z: r3(f.z), by: by, small: !!f.small });
    }
    function koFoe(f, by) {
      if (f.act === 'ko') return;
      release(f);
      var ai = FOES[f.type].ai;
      f.act = 'ko'; f.actT = 0; f.teleKind = null; f.exposed = false;
      if (ai !== 'floater' && ai !== 'ghost') f.y = 0;
      scoreKo(f, by);
      if (f.type === 'dupRecords' && !f.small && by !== 'june') split(f);
      if (FOES[f.type].ai === 'boss') bossKo(by);
    }
    function split(f) {
      var P = FOES.dupRecords, room = T.maxAlive - alive(), out = [];
      [-1, 1].forEach(function (d, i) {
        if (i >= room) return;
        var h = spawn({ type: 'dupRecords', side: 'at', x: clamp(f.x + d * 14, s.camX + 20, s.camX + 364), z: clamp(f.z + d * 6, 4, 66), hp: Math.max(1, Math.round(P.halfHp * T.hpScale)) });
        if (!h) return;
        h.small = true; h.w = P.halfW; h.h = P.halfH; h.enter = false; h.act = 'hurt'; h.actT = 0; h.stun = 20; h.face = d; h.cool = 40;
        out.push(h.id);
      });
      emit('split', { id: f.id, into: out });
    }
    function hitFoe(f, M, move) {
      var R = s.roo, P = FOES[f.type], ai = P.ai;
      // Red Tape: the shield blocks jabs and crosses from the front; a kick drops it
      if (f.shield && move !== 'kick' && f.face === -R.face) {
        pushX(f, R.face * 3); f.block = 30;
        s.fx.hitstop = Math.max(s.fx.hitstop, 2);
        emit('block', { id: f.id, foe: f.type, x: r3(f.x), z: r3(f.z), y: 30 });
        return false;
      }
      var mult = (f.exposed ? (ai === 'boss' ? T.bossExposedMul : 2) : 1);
      var dmg = Math.round(M.dmg * mult);
      f.hp = Math.max(0, f.hp - dmg);
      flashFoe(f);
      s.lastHitId = f.id;
      s.chain = s.tick - s.chainT <= T.chainTicks ? s.chain + 1 : 1;
      s.chainT = s.tick;
      if (s.chain >= T.chainFrom) s.hours += 1;
      var ko = f.hp <= 0;
      s.fx.hitstop = Math.max(s.fx.hitstop, M.stop + (ko ? 3 : 0));
      s.fx.shake = move === 'kick' ? 3 : 1.5;
      var word = Math.floor(rand() * 3);
      f.word = word;
      s.fx.words.push({ word: word, x: f.x, z: f.z, y: f.y + f.h * 0.6, t: 0, big: ko || move === 'kick', id: f.id });
      if (s.fx.words.length > 6) s.fx.words.shift();
      emit('hit', { target: 'foe', id: f.id, foe: f.type, move: move, dmg: dmg, combo: move === 'cross' ? 3 : move === 'kick' ? 0 : R.combo, chain: s.chain, x: r3(f.x), z: r3(f.z),
        y: r3(f.y + f.h * 0.6), ko: ko, word: word, mult: mult });
      if (f.shield && move === 'kick') { f.shield = false; f.shieldT = P.shieldOff; emit('shieldBreak', { id: f.id }); }
      if (ko) { koFoe(f, 'roo'); return true; }
      var armoured = f.act === 'tele' || f.act === 'attack';
      if (ai === 'boss') return true;
      if (ai === 'tank') {
        if (move === 'kick') pushX(f, R.face * T.tankKickPush);
        if (!armoured && move !== 'jab') { setHurt(f, move === 'kick' ? T.tankKickStagger : T.tankCrossStagger, false); }
        return true;
      }
      if (f.act === 'roll' && move !== 'kick') return true;
      if (move === 'kick') {
        release(f); f.teleKind = null; f.exposed = false;
        f.act = 'down'; f.actT = 0; f.vx = R.face * M.push / T.launchTicks; f.face = -R.face; f.hits = {}; f.y0 = baseY(f);
        // a launch fans out a little in depth (away from Roo's lane), so two monsters kicked at once land apart: the
        // second one kicked on the same step fans the other way, twice as far, and flies launchSpread shorter
        var twin = 0;
        for (var q = 0; q < s.foes.length; q++) if (s.foes[q] !== f && s.foes[q].launchAt === s.tick) twin++;
        f.launchAt = s.tick;
        f.lz = (f.z > R.z + 1 ? 1 : f.z < R.z - 1 ? -1 : (f.id % 2 ? 1 : -1)) * T.launchFan * (twin % 2 ? -2 : 1);
        if (twin) f.vx *= 1 - T.launchSpread * Math.min(twin, 2);
        return true;
      }
      pushX(f, M.push * R.face);
      setHurt(f, M.stun, move === 'cross');
      return true;
    }
    function setHurt(f, stun, hop) {
      release(f);
      f.act = 'hurt'; f.actT = 0; f.stun = stun; f.hop = hop ? 1 : 0; f.teleKind = null; f.exposed = false; f.y0 = baseY(f);
    }
    function baseY(f) { var ai = FOES[f.type].ai; return ai === 'floater' || ai === 'ghost' ? f.y : 0; }
    function hurtRoo(dmg, heavy, f) {
      var R = s.roo;
      if (R.inv > 0 || R.act === 'ko' || R.act === 'getup' || s.phase !== 'play' || s.flow === 'outro') return false;
      var mul = (stageDef().dmg || 1) * T.dmgScale * Math.max(T.breakDmgFloor, Math.pow(T.breakDmgMul, s.stageBreaks));
      var d = Math.max(1, Math.round(dmg * mul));
      R.hp = Math.max(0, R.hp - d);
      var from = f ? sgn(R.x - f.x) || -R.face : -R.face;
      emit('hurt', { dmg: d, heavy: !!heavy, hp: R.hp, foe: f ? f.type : null, id: f ? f.id : 0, x: r3(R.x), z: r3(R.z) });
      s.chain = 0;
      if (R.lock) {
        // locked: a light hit leaves him chained (no stagger or push; the usual inv blink); a heavy one or a coffee break
        // knocks him free (Vendor Lock's own slam is how 'slam')
        if (!heavy && R.hp > 0) { R.inv = T.hurtInv; return true; }
        unlock(f && f.id === R.lock.by ? 'slam' : 'down');
      }
      if (R.hp <= 0) {
        // no game over: Roo takes a knee for a coffee break and carries on at full health
        R.act = 'ko'; R.actT = 0; R.koFor = T.breakTicks; R.brk = true; R.inv = T.breakInv; R.combo = 0;
        s.breaks++; s.stageBreaks++;
        // monsters close by back off at once, so the kneel stays in view (they are stunned through it)
        s.foes.forEach(function (f) {
          if (f.act === 'ko' || FOES[f.type].ai === 'boss' || Math.abs(f.x - R.x) >= T.breakRadius) return;
          f.x = clamp(f.x + (f.x >= R.x ? 1 : -1) * T.breakPush, s.camX + edge(f, 16), s.camX + VIEW.w - edge(f, 16));
          if (f.act !== 'down') setHurt(f, T.breakTicks, false);
        });
        banner('break', T.breakBannerSec);
        emit('break', { n: s.breaks });
        return true;
      }
      if (heavy) {
        R.act = 'ko'; R.actT = 0; R.koFor = T.heavyKneel; R.brk = false; R.inv = T.heavyInv;
        R.x += from * T.heavyPush;
      } else {
        R.act = 'hurt'; R.actT = 0; R.inv = T.hurtInv;
        R.x += from * T.hurtPush;
      }
      R.combo = 0;
      clampRoo();
      return true;
    }
    function clampRoo() {
      var R = s.roo, maxX = s.camX + 370;
      s.foes.forEach(function (f) { if (FOES[f.type].ai === 'boss' && f.act !== 'ko') maxX = Math.min(maxX, f.x - T.bossFront + 4); });
      R.x = clamp(R.x, s.camX + 14, maxX);
      R.z = clamp(R.z, 4, 66);
    }
    function rooTick(inp) {
      var R = s.roo;
      if (R.inv > 0) R.inv--;
      R.slow = false;
      if (R.act === 'hurt') { if (++R.actT >= T.hurtStun) { R.act = 'idle'; R.actT = 0; } clampRoo(); return; }
      if (R.act === 'ko') {
        if (++R.actT >= R.koFor) {
          R.act = 'getup'; R.actT = 0;
          if (R.brk) {
            R.hp = R.hpMax; R.brk = false;
            s.foes.forEach(function (f) {
              var ai = FOES[f.type].ai;
              if (f.act === 'ko' || ai === 'boss' || Math.abs(f.x - R.x) >= T.breakRadius) return;
              f.x = clamp(f.x + (f.x >= R.x ? 1 : -1) * T.breakPush, s.camX + 16, s.camX + 368);
              if (f.act !== 'down') setHurt(f, T.breakStun, false);
            });
            emit('getup', { brk: true });
          } else emit('getup', { brk: false });
        }
        return;
      }
      if (R.act === 'getup') { if (++R.actT >= T.getupTicks) { R.act = 'idle'; R.actT = 0; } return; }
      if (R.act === 'locked') {
        // chained: no walking, no swings (the presses are mashes, counted in step()); the lock opens by itself at max
        R.actT++;
        if (!R.lock || s.flow === 'outro') unlock('time');
        else if (++R.lock.t >= R.lock.max) unlock('time');
        clampRoo();
        return;
      }
      if (s.flow === 'outro') { if (R.act !== 'victory') { R.act = 'victory'; R.actT = 0; } else R.actT++; return; }
      var mx = clamp(num(inp.mx), -1, 1), mz = clamp(num(inp.mz), -1, 1);
      // GO with no progress for TUNE.goAutoSec: Roo walks right by himself until the next arena locks
      R.auto = s.flow === 'go' && s.goAuto;
      if (R.auto) { mx = 1; if (Math.abs(mz) < T.threshold) mz = 0; }
      if (MOVES[R.act]) {
        // a jab that landed cancels into the next jab or a kick from TUNE.cancelTick
        var canCancel = R.act === 'jab' && R.landed && R.actT >= T.cancelTick;
        if (canCancel && s.tick - s.buf.kick <= T.bufferTicks) { s.buf.kick = -99; startAttack('kick', mx); rooAttackTick(); clampRoo(); return; }
        if (canCancel && s.tick - s.buf.jab <= T.bufferTicks) { s.buf.jab = -99; startAttack('jab', mx); rooAttackTick(); clampRoo(); return; }
        rooAttackTick(); clampRoo(); return;
      }
      // walking while mashing: with a direction held and nothing close enough to hit, a press still swings (a whiff), but
      // the next one waits until Roo has walked TUNE.freeWalkGap steps (it stays buffered meanwhile), so a player who
      // mashes J or K while holding an arrow keeps walking at about half speed. The GO auto-walk ignores presses.
      if (R.auto) { s.buf.jab = -99; s.buf.kick = -99; }
      var want = s.tick - s.buf.kick <= T.bufferTicks ? 'kick' : s.tick - s.buf.jab <= T.bufferTicks ? 'jab' : null;
      var free = (Math.abs(mx) >= T.threshold || Math.abs(mz) >= T.threshold) && !foeNear(want);
      if (!free || s.tick >= s.freeUntil) {
        if (want) {
          s.buf[want] = -99; startAttack(want, mx);
          if (free) { var M0 = MOVES[R.act]; s.freeUntil = s.tick + M0.startup + M0.active + M0.recovery + T.freeWalkGap; }
          rooAttackTick(); clampRoo(); return;
        }
      }
      var slow = 1;
      s.foes.forEach(function (f) {
        var P = FOES[f.type];
        if (P.aura && f.act !== 'ko' && Math.hypot(f.x - R.x, f.z - R.z) < P.aura) slow = P.auraMul;
      });
      R.slow = slow < 1;
      var moving = false;
      if (Math.abs(mx) >= T.threshold) { R.x += mx * T.rooSpeedX * slow * STEP; R.face = mx > 0 ? 1 : -1; moving = true; }
      if (Math.abs(mz) >= T.threshold) { R.z += mz * T.rooSpeedZ * slow * STEP; moving = true; }
      clampRoo();
      var act = moving ? 'walk' : 'idle';
      if (act !== R.act) { R.act = act; R.actT = 0; } else R.actT++;
    }
    function rooForces() {
      // Missing Automations' pull drags Roo toward its core
      var R = s.roo;
      R.pulled = false;
      if (R.act === 'ko' || R.act === 'getup' || R.act === 'locked') return; // chained in place: no pull into a zap
      s.foes.forEach(function (f) {
        if (f.act !== 'pull') return;
        var P = FOES[f.type], dx = f.x - R.x, dz = f.z - R.z, d = Math.hypot(dx, dz);
        if (d > P.pullRange || d < 1) return;
        R.x += dx / d * P.pullSpeed * STEP; R.z += dz / d * P.pullSpeed * STEP * 0.7; R.pulled = true;
      });
      if (R.pulled) clampRoo();
    }

    // ---------------------------------------------------------------- monsters
    function moveTo(f, tx, tz, spd) {
      var dx = tx - f.x, dz = tz - f.z, st = spd * STEP;
      f.x += clamp(dx, -st, st); f.z += clamp(dz, -st * 0.7, st * 0.7);
      return Math.abs(dx) > 2 || Math.abs(dz) > 2;
    }
    function faceRoo(f) { f.face = s.roo.x >= f.x ? 1 : -1; }
    function startTele(f, kind, P) {
      f.act = 'tele'; f.actT = 0; f.teleKind = kind; f.teleFor = tele(P);
      emit('telegraph', { id: f.id, foe: f.type, kind: kind });
    }
    function startAct(f, act, kind) { f.act = act; f.actT = 0; f.done = 0; emit('attack', { id: f.id, foe: f.type, kind: kind }); }
    function endAttack(f, P) { f.act = 'walk'; f.actT = 0; f.teleKind = null; f.exposed = false; f.cool = P.cool; release(f); }
    // a spot dist in front of or behind Roo on the monster's side; when that is outside the arena, the other side
    // (the arena here is where the monster's whole body fits, so a crowd near an edge spills to Roo's other side)
    function sideX(f, dist) {
      var R = s.roo, side = f.x >= R.x ? 1 : -1, x = R.x + side * dist, lo = s.camX + edge(f, 24), hi = s.camX + VIEW.w - edge(f, 24);
      if (x > hi || x < lo) x = R.x - side * dist;
      return clamp(x, lo, hi);
    }
    function holdSpot(f, dist) {
      var R = s.roo, side = f.x >= R.x ? 1 : -1, rank = 0;
      // monsters waiting on the same side of Roo queue up a little further out each (older first), not on one spot
      for (var i = 0; i < s.foes.length; i++) {
        var o = s.foes[i];
        if (o !== f && o.id < f.id && !o.token && !o.enter && o.act !== 'ko' && o.act !== 'down' && needsToken(o) && (o.x >= R.x ? 1 : -1) === side) rank++;
      }
      return { x: sideX(f, (dist || T.holdMin + ((f.id * 7) % (T.holdMax - T.holdMin + 1))) + Math.min(rank, 3) * Math.max(T.holdQueue, f.w)), z: clamp(R.z + f.zo, 4, 66) };
    }
    // a monster's whole body stays on screen: its centre is eased (2 u a step) to within w/2 + TUNE.edgePad of the edges,
    // and never passes the hard pad
    function edge(f, pad) { return Math.max(pad, f.w / 2 + T.edgePad); }
    // a knock-back never carries a monster's body past the screen edge (it stops at the edge, or where it already was)
    // what the edge stops goes a little into depth (TUNE.wallSpill per u), so monsters beaten into a corner fan out up and
    // down the floor instead of piling onto one spot
    function pushX(f, dx) {
      var e = edge(f, 14), lo = s.camX + e, hi = s.camX + VIEW.w - e, x = f.x + dx;
      f.x = dx > 0 ? Math.min(x, Math.max(hi, f.x)) : Math.max(x, Math.min(lo, f.x));
      spill(f, Math.abs(x - f.x));
    }
    function spill(f, lost) { if (lost > 0) f.z = clamp(f.z + (f.id % 2 ? 1 : -1) * lost * T.wallSpill, 4, 66); }
    function arena(f, pad) {
      var e = edge(f, pad), lo = s.camX + e, hi = s.camX + VIEW.w - e;
      if (f.x < lo) f.x = Math.min(lo, f.x + 2); else if (f.x > hi) f.x = Math.max(hi, f.x - 2);
      f.x = clamp(f.x, s.camX + pad, s.camX + VIEW.w - pad); f.z = clamp(f.z, 2, 68);
    }
    function contact(f, extra, lane) {
      var R = s.roo;
      return Math.abs(R.x - f.x) <= hw(f) + T.rooHalf + (extra || 0) && Math.abs(R.z - f.z) <= (lane || T.rooLane);
    }

    function walkerAI(f, P) {
      var R = s.roo, dx = R.x - f.x, adx = Math.abs(dx), dz = R.z - f.z, range = hw(f) + P.reach;
      if (f.act === 'tele') { if (f.actT >= f.teleFor) startAct(f, 'attack', P.attack || 'slap'); return; }
      if (f.act === 'attack') {
        if (P.attack === 'hop' || P.attack === 'bash') {
          var n = P.atk;
          if (f.actT <= n) { f.x += f.face * P.lunge / n; if (P.attack === 'hop') f.y = 10 * Math.sin(Math.PI * f.actT / n); }
          if (!f.done && contact(f, 2)) { f.done = 1; hurtRoo(f.small ? P.halfDmg : P.dmg, false, f); }
          if (f.actT >= n + 6) { f.y = 0; endAttack(f, P); }
        } else {
          if (f.actT === P.act && !f.done && adx <= range + T.rooHalf && Math.abs(dz) <= T.rooLane) { f.done = 1; hurtRoo(P.dmg, false, f); }
          if (f.actT >= P.atk) endAttack(f, P);
        }
        return;
      }
      if (f.cool > 0) f.cool--;
      if (P.guard) {
        // Red Tape turns slowly, so Roo can get behind the shield
        var want = dx >= 0 ? 1 : -1;
        if (want !== f.face) { if (++f.behind >= P.turn) { f.face = want; f.behind = 0; } } else f.behind = 0;
      } else faceRoo(f);
      var spot;
      if (f.token && rooAble()) {
        spot = { x: sideX(f, range + T.rooHalf - 6), z: R.z };
        if (adx <= range + T.rooHalf && Math.abs(dz) <= 6 && !f.cool && (!P.guard || f.face === sgn(dx))) {
          faceRoo(f); startTele(f, P.attack || 'slap', P); return;
        }
      } else spot = holdSpot(f);
      f.act = moveTo(f, spot.x, spot.z, P.speed) ? 'walk' : 'idle';
    }
    function patrolAI(f, P) {
      var R = s.roo;
      if (f.act === 'tele') { if (f.actT >= f.teleFor) startAct(f, 'attack', 'punch'); return; }
      if (f.act === 'attack') {
        if (f.actT === P.act && !f.done && contact(f, P.reach)) { f.done = 1; hurtRoo(P.dmg, false, f); }
        if (f.actT >= P.atk) { f.act = 'walk'; f.actT = 0; f.cool = P.cool; f.face = f.dir; }
        return;
      }
      if (f.cool > 0) f.cool--;
      f.x += f.dir * P.speed * STEP;
      if (f.x > s.camX + 360) f.dir = -1; else if (f.x < s.camX + 24) f.dir = 1;
      f.face = f.dir; f.act = 'walk';
      if (!f.cool && rooAble() && contact(f, P.reach)) { f.face = R.x >= f.x ? 1 : -1; startTele(f, 'punch', P); }
    }
    function rollerAI(f, P) {
      var R = s.roo;
      if (f.act === 'tele') { if (f.actT >= f.teleFor) { startAct(f, 'roll', 'roll'); f.rolled = 0; } return; }
      if (f.act === 'roll') {
        var st = P.roll * STEP;
        f.x += f.face * st; f.rolled += st;
        if (!f.done && Math.abs(R.x - f.x) <= hw(f) + T.rooHalf && Math.abs(R.z - f.z) <= 12) { f.done = 1; hurtRoo(P.dmg, true, f); }
        if (f.rolled >= P.rollDist || f.x > s.camX + 362 || f.x < s.camX + 22) {
          f.act = 'dizzy'; f.actT = 0; f.teleKind = null; release(f); f.cool = P.cool;
          emit('dizzy', { id: f.id, foe: f.type });
        }
        return;
      }
      if (f.act === 'dizzy') { if (f.actT >= P.dizzy) { f.act = 'walk'; f.actT = 0; } return; }
      if (f.cool > 0) f.cool--;
      faceRoo(f);
      var spot;
      if (f.token && rooAble()) {
        spot = { x: sideX(f, 110), z: R.z };
        var adx = Math.abs(R.x - f.x);
        if (!f.cool && Math.abs(R.z - f.z) <= 4 && adx >= 60 && adx <= 220) { faceRoo(f); startTele(f, 'spin', P); return; }
      } else spot = holdSpot(f, 120);
      f.act = moveTo(f, spot.x, spot.z, P.speed) ? 'walk' : 'idle';
    }
    function floaterAI(f, P) {
      var R = s.roo;
      f.y += clamp(P.hover + 2 * Math.sin(s.tick / 20 + f.id) - f.y, -1, 1);
      if (f.act === 'tele') { if (f.actT >= f.teleFor) { startAct(f, 'pull', 'pull'); f.exposed = true; f.zapT = 0; } return; }
      if (f.act === 'pull') {
        if (f.zapT > 0) f.zapT--;
        if (!f.zapT && Math.hypot(R.x - f.x, R.z - f.z) <= P.zapR + T.rooHalf) { f.zapT = P.zapEvery; if (hurtRoo(P.dmg, false, f)) emit('zap', { id: f.id }); }
        if (f.actT >= P.pull) endAttack(f, P);
        return;
      }
      if (f.cool > 0) f.cool--;
      faceRoo(f);
      var spot;
      if (f.token && rooAble()) {
        spot = { x: sideX(f, 80), z: R.z };
        if (!f.cool && Math.abs(Math.abs(R.x - f.x) - 80) <= 14 && Math.abs(R.z - f.z) <= 12) { startTele(f, 'rings', P); return; }
      } else spot = holdSpot(f, 110);
      f.act = moveTo(f, spot.x, spot.z, P.speed) ? 'walk' : 'idle';
    }
    function throwerAI(f, P) {
      var R = s.roo, dx = R.x - f.x, adx = Math.abs(dx);
      if (f.act === 'tele') {
        if (f.actT >= f.teleFor) {
          startAct(f, 'attack', 'throw');
          s.shots.push({ id: s.nextId++, kind: 'cell', x: f.x + f.face * 10, z: f.z, y: 40, sx: f.x + f.face * 10, sz: f.z, sy: 40,
            tx: R.x, tz: R.z, t: 0, dur: P.flight, ring: P.ring, dmg: P.dmg, from: f.id });
          emit('throw', { kind: 'cell', id: f.id });
          release(f);
        }
        return;
      }
      if (f.act === 'attack') { if (f.actT >= 10) { f.act = 'walk'; f.actT = 0; f.cool = P.cool; f.teleKind = null; } return; }
      if (f.cool > 0) f.cool--;
      faceRoo(f);
      var side = f.x >= R.x ? 1 : -1;
      var tx = R.x + side * P.keep;
      if (tx > s.camX + 360) tx = s.camX + 360; else if (tx < s.camX + 24) tx = s.camX + 24;
      if (adx > P.flee && adx < P.keep + 30) tx = f.x; // happy distance: stay
      var moving = moveTo(f, tx, clamp(R.z + f.zo * 1.5, 4, 66), P.speed);
      f.act = moving ? 'walk' : 'idle';
      if (f.token && !f.cool && rooAble() && adx >= 50 && adx <= 230) startTele(f, 'throw', P);
    }
    function tankAI(f, P) {
      var R = s.roo, d = Math.hypot(R.x - f.x, R.z - f.z);
      if (f.act === 'tele') { f.y = 14 * Math.min(1, f.actT / f.teleFor); if (f.actT >= f.teleFor) startAct(f, 'attack', 'flop'); return; }
      if (f.act === 'attack') {
        f.y = Math.max(0, 14 - f.actT * 3);
        if (f.actT === 5) {
          s.fx.shake = Math.max(s.fx.shake, 3);
          var hit = d <= P.r + T.rooHalf && hurtRoo(P.dmg, true, f);
          emit('land', { kind: 'flop', x: r3(f.x), z: r3(f.z), hit: !!hit, id: f.id });
        }
        if (f.actT >= P.atk) { f.y = 0; endAttack(f, P); }
        return;
      }
      if (f.cool > 0) f.cool--;
      faceRoo(f);
      var spot;
      if (f.token && rooAble()) {
        spot = { x: sideX(f, hw(f) + 4), z: R.z };
        if (!f.cool && d <= P.r) { startTele(f, 'rise', P); return; }
      } else spot = holdSpot(f, 72);
      f.act = moveTo(f, spot.x, spot.z, P.speed) ? 'walk' : 'idle';
    }
    function ghostAI(f, P) {
      var R = s.roo;
      if (f.act === 'tele') { if (f.actT >= f.teleFor) {
        startAct(f, 'dash', 'dash');
        var dx = R.x - f.x, dz = R.z - f.z, d = Math.max(1, Math.hypot(dx, dz));
        f.tx = R.x + dx / d * P.past; f.tz = clamp(R.z + dz / d * P.past, 4, 66); f.vx = dx / d; f.vz = dz / d;
      } return; }
      if (f.act === 'dash') {
        var st = P.dash * STEP;
        f.x += f.vx * st; f.z += f.vz * st;
        f.y += clamp(28 - f.y, -1, 1);
        if (!f.done && Math.abs(R.x - f.x) <= 12 && Math.abs(R.z - f.z) <= T.rooLane) { f.done = 1; hurtRoo(P.dmg, false, f); }
        if ((f.tx - f.x) * f.vx + (f.tz - f.z) * f.vz <= 0 || f.x < s.camX + 16 || f.x > s.camX + 368) {
          f.act = 'dizzy'; f.actT = 0; f.teleKind = null; release(f); f.cool = P.cool;
          emit('dizzy', { id: f.id, foe: f.type });
        }
        return;
      }
      if (f.act === 'dizzy') { f.y += clamp(24 - f.y, -1, 1); if (f.actT >= P.dizzy) { f.act = 'walk'; f.actT = 0; } return; }
      if (f.cool > 0) f.cool--;
      f.ang += 0.9 * STEP * (f.id % 2 ? 1 : -1);
      var tx = clamp(R.x + P.orbit * Math.cos(f.ang), s.camX + 20, s.camX + 364), tz = clamp(R.z + 26 * Math.sin(f.ang), 4, 66);
      moveTo(f, tx, tz, P.speed);
      f.y += clamp(32 + 8 * Math.sin(s.tick / 18 + f.id) - f.y, -1.5, 1.5);
      faceRoo(f); f.act = 'walk';
      if (f.token && !f.cool && rooAble()) startTele(f, 'shiver', P);
    }

    // ---------------------------------------------------------------- Vendor Lock and the lock
    function foeById(id) { for (var i = 0; i < s.foes.length; i++) if (s.foes[i].id === id) return s.foes[i]; return null; }
    // can the chain take hold of Roo now (one lock at a time; never through inv, a knee or the outro)
    function canLock() {
      var R = s.roo;
      return !R.lock && R.inv <= 0 && R.act !== 'ko' && R.act !== 'getup' && R.act !== 'locked' && R.act !== 'victory' && s.phase === 'play' &&
        (s.flow === 'fight' || s.flow === 'boss');
    }
    function lockRoo(f) {
      var R = s.roo, P = FOES[f.type];
      R.act = 'locked'; R.actT = 0; R.combo = 0; R.hitIds = {}; R.landed = false;
      R.lock = { n: 0, need: P.mash, t: 0, max: P.lockMax, by: f.id };
      s.buf.jab = -99; s.buf.kick = -99;
      f.act = 'reel'; f.actT = 0; f.teleKind = 'reel'; f.done = 0;
      s.fx.shake = Math.max(s.fx.shake, 2);
      emit('lock', { id: f.id, need: P.mash, max: P.lockMax, x: r3(R.x), z: r3(R.z) });
    }
    // a jab or kick edge while locked
    function mash() {
      var L = s.roo.lock;
      if (!L) return;
      L.n++;
      emit('mash', { n: L.n, need: L.need });
      if (L.n >= L.need) unlock('mash');
    }
    // how: 'mash' (Vendor Lock dizzy and exposed), 'time', 'slam', 'hit' (Vendor Lock hit down, hurt or gone), 'down'
    function unlock(how) {
      var R = s.roo, L = R.lock;
      if (!L) { if (R.act === 'locked') { R.act = 'idle'; R.actT = 0; } return; }
      var f = foeById(L.by), P = FOES.vendorLock;
      R.lock = null;
      if (R.act === 'locked') { R.act = 'idle'; R.actT = 0; }
      R.inv = Math.max(R.inv, P.grace);
      s.buf.jab = -99; s.buf.kick = -99; // presses made while chained never swing after the release
      if (f && f.act !== 'ko' && f.act !== 'down' && f.act !== 'hurt') {
        if (how === 'mash') {
          // Roo yanks the broken chain: Vendor Lock stumbles in to just past jab range, dizzy and exposed
          f.act = 'dizzy'; f.actT = 0; f.teleKind = null; f.exposed = true; f.dazeT = P.dizzy; release(f); f.cool = P.cool;
          var side = f.x >= R.x ? 1 : -1;
          f.yankX = clamp(R.x + side * (hw(f) + T.rooHalf + P.yank), s.camX + edge(f, 14), s.camX + VIEW.w - edge(f, 14)); f.yankZ = R.z;
          emit('dizzy', { id: f.id, foe: f.type });
        } else if (how !== 'slam') endAttack(f, P); // the slam plays out its own landing
      }
      // whatever opened the lock, the next cast waits a full cooldown (a 'hit' release leaves it hurt or down, where
      // endAttack never runs; without this it could cast again as soon as Roo's grace ran out)
      if (f && f.act !== 'ko') f.cool = Math.max(f.cool || 0, P.cool);
      emit('unlock', { how: how, id: L.by, n: L.n });
    }
    // the lock ends at once when its Vendor Lock is no longer standing
    function lockCheck() {
      var L = s.roo.lock;
      if (!L) return;
      var f = foeById(L.by);
      if (!f || f.act === 'ko' || f.act === 'down' || f.act === 'hurt') unlock('hit');
    }
    function lockerAI(f, P) {
      var R = s.roo, dx = R.x - f.x, adx = Math.abs(dx), dz = R.z - f.z, mine = !!(R.lock && R.lock.by === f.id);
      if (f.act === 'tele') {
        if (f.teleKind === 'slam') {
          if (!mine) { endAttack(f, P); return; }
          if (f.actT >= f.teleFor) { startAct(f, 'attack', 'slam'); f.teleKind = 'slam'; }
          return;
        }
        if (f.actT >= f.teleFor) {
          // the throw: straight along its lane, to where Roo is (held inside the lane and the range), so stepping out of
          // the lane or out of range during the tell makes it miss
          startAct(f, 'attack', 'chain'); f.teleKind = 'chain';
          var ax = clamp(dx * f.face, 20, P.castMax + 10);
          var p = { id: s.nextId++, kind: 'chain', x: f.x + f.face * 12, z: f.z, y: 30, sx: f.x + f.face * 12, sz: f.z, sy: 30,
            tx: clamp(f.x + f.face * ax, s.camX + 8, s.camX + VIEW.w - 8), tz: clamp(clamp(R.z, f.z - P.lane, f.z + P.lane), 4, 66), t: 0, dur: P.flight, ring: P.ring, dmg: 0, from: f.id };
          s.shots.push(p);
          emit('chain', { id: f.id, x: r3(p.sx), z: r3(p.sz), tx: r3(p.tx), tz: r3(p.tz) });
        }
        return;
      }
      if (f.act === 'attack' && f.teleKind === 'chain') {
        // waiting for the chain; a miss reels it back in (recover steps) and rests
        var out = false;
        for (var i = 0; i < s.shots.length; i++) if (s.shots[i].from === f.id && s.shots[i].kind === 'chain') out = true;
        if (!out && f.actT >= P.flight + P.recover) endAttack(f, P);
        return;
      }
      if (f.act === 'attack' && f.teleKind === 'slam') {
        if (f.actT === P.slamAct) {
          s.fx.shake = Math.max(s.fx.shake, 3);
          if (mine) { if (!hurtRoo(P.dmg, true, f) && R.lock) unlock('slam'); }
          emit('land', { kind: 'slam', x: r3(f.x + f.face * 14), z: r3(f.z), hit: mine, id: f.id });
        }
        if (f.actT >= P.atk) endAttack(f, P);
        return;
      }
      if (f.act === 'reel') {
        // walks the chain in up to Roo, then winds up the slam (Roo can still mash out of it)
        if (!mine) { endAttack(f, P); return; }
        f.face = dx >= 0 ? 1 : -1;
        var gx = R.x - f.face * (hw(f) + T.rooHalf + 2);
        if (!moveTo(f, gx, R.z, P.reel) && R.lock.t >= P.slamAfter) {
          f.act = 'tele'; f.actT = 0; f.teleKind = 'slam'; f.teleFor = Math.max(6, Math.round(P.slamTele * T.teleScale));
          emit('telegraph', { id: f.id, foe: f.type, kind: 'slam' });
        }
        return;
      }
      if (f.act === 'dizzy') {
        if (f.yankX !== null && f.yankX !== undefined) { if (f.actT > P.yankT || !moveTo(f, f.yankX, f.yankZ, P.yankSpeed)) f.yankX = null; }
        if (!(f.dazeT > 0)) { f.act = 'walk'; f.actT = 0; f.yankX = null; }
        return;
      }
      if (f.cool > 0) f.cool--;
      faceRoo(f);
      var spot;
      if (f.token && rooAble()) {
        spot = { x: sideX(f, P.keep), z: R.z };
        if (!f.cool && canLock() && Math.abs(dz) <= P.lane && adx >= P.castMin && adx <= P.castMax) { startTele(f, 'cast', P); return; }
      } else spot = holdSpot(f, 110);
      f.act = moveTo(f, spot.x, spot.z, P.speed) ? 'walk' : 'idle';
    }

    // ---------------------------------------------------------------- the boss
    function bossFoe() { for (var i = 0; i < s.foes.length; i++) if (FOES[s.foes[i].type].ai === 'boss') return s.foes[i]; return null; }
    function bossPhaseCheck(b) {
      var p = b.hp > b.hpMax * T.bossPhase2 ? 1 : b.hp > b.hpMax * T.bossPhase3 ? 2 : 3;
      if (p > b.phase && b.act !== 'ko') {
        b.phase = p;
        banner(p === 2 ? 'bossPhase2' : 'bossPhase3', T.phaseBannerSec);
        emit('bossPhase', { n: p });
      }
      if (!s.bossCoffee && b.hp <= b.hpMax * T.bossCoffeeAt && b.act !== 'ko') { s.bossCoffee = true; dropCoffee(s.camX + 120, 40, 'boss'); }
    }
    function bossAI(b) {
      var R = s.roo, ph = Math.max(1, b.phase) - 1;
      bossPhaseCheck(b);
      b.y = 0; b.face = -1;
      if (s.flow !== 'boss') { b.act = 'idle'; return; }
      b.wt = (b.wt || 0) + 1; b.qt = (b.qt || 0) + 1; b.gt = (b.gt || 0) + 1;
      // quick fixes
      var qn = 0;
      s.foes.forEach(function (f) { if (f.type === 'quickFix' && f.act !== 'ko') qn++; });
      if (b.qt >= T.bossQuickEvery[ph] && qn < T.bossQuickMax[ph] && alive() < T.maxAlive && b.act !== 'dizzy') {
        b.qt = 0;
        var q = spawn({ type: 'quickFix', side: 'at', x: b.x - 70, z: laneZ() });
        if (q) { q.enter = false; q.face = -1; emit('summon', { id: b.id, foe: 'quickFix', into: q.id }); }
      }
      if (b.act === 'tele') {
        if (b.actT >= b.teleFor) { startAct(b, 'attack', 'whip'); b.sweepX = b.x - T.bossFront; s.fx.shake = Math.max(s.fx.shake, 2); }
        return;
      }
      if (b.act === 'attack' && b.teleKind === 'gear') { if (b.actT >= 12) { b.act = 'idle'; b.actT = 0; b.teleKind = null; } return; }
      if (b.act === 'attack') {
        var left = s.camX, n = T.bossWhipTicks;
        b.sweepX = b.x - T.bossFront - (b.x - T.bossFront - left) * Math.min(1, b.actT / n);
        if (!b.done && R.x >= b.sweepX - T.rooHalf && inLanes(R.z, b.lanes)) { b.done = 1; hurtRoo(FOES.techDebt.dmg, true, b); }
        if (b.actT >= n) {
          emit('land', { kind: 'whip', x: r3(left), z: r3(R.z), hit: !!b.done, id: b.id });
          b.teleKind = null; b.lanes = null; b.wt = 0;
          if (b.phase >= 3) { b.act = 'dizzy'; b.actT = 0; b.exposed = true; emit('dizzy', { id: b.id, foe: b.type }); }
          else { b.act = 'idle'; b.actT = 0; }
        }
        return;
      }
      if (b.act === 'dizzy') { if (b.actT >= T.bossStuck) { b.act = 'idle'; b.actT = 0; b.exposed = false; } return; }
      b.act = 'idle';
      if (b.phase >= 2 && b.gt >= T.bossGearEvery && b.wt < T.bossWhipEvery[ph] - 60) {
        b.gt = 0; b.act = 'attack'; b.actT = 0; b.teleKind = 'gear';
        emit('telegraph', { id: b.id, foe: b.type, kind: 'gear' });
        var off = (rand() < 0.5 ? -1 : 1) * 28;
        [[R.x, R.z], [clamp(R.x + off, s.camX + 20, b.x - 80), clamp(R.z - sgn(off) * 14, 4, 66)]].forEach(function (p) {
          s.shots.push({ id: s.nextId++, kind: 'gear', x: b.x - 40, z: 35, y: 70, sx: b.x - 40, sz: 35, sy: 70, tx: p[0], tz: p[1], t: 0,
            dur: T.bossGearFlight, ring: T.bossGearRing, dmg: T.bossGearDmg, from: b.id });
        });
        emit('throw', { kind: 'gear', id: b.id });
        return;
      }
      if (b.wt >= T.bossWhipEvery[ph] && rooAble()) {
        b.lanes = whipLanes(b.phase, R.z);
        b.act = 'tele'; b.actT = 0; b.teleKind = 'whip'; b.teleFor = Math.max(12, Math.round(T.bossWhipTele[ph] * T.teleScale)); b.done = 0;
        emit('telegraph', { id: b.id, foe: b.type, kind: 'whip', lanes: b.lanes.map(function (l) { return [r3(l[0]), r3(l[1])]; }) });
      }
    }
    function whipLanes(phase, z) {
      if (phase < 2) { var h = T.bossLaneHalf; return [[z - h, z + h]]; }
      // phases 2-3: Roo's band and the band farthest from him, so the free band is always next to Roo (at most about
      // 23 u away: 25 steps of walking, inside the 42-step telegraph with a human's reaction time)
      var bands = [[4, 25.33], [25.33, 46.67], [46.67, 66]], i = z < 25.33 ? 0 : z < 46.67 ? 1 : 2, j;
      if (i === 0) j = 2; else if (i === 2) j = 0; else j = z < 36 ? 2 : 0;
      var a = Math.min(i, j), b = Math.max(i, j);
      if (b - a === 1) return [[bands[a][0] - 2, bands[b][1] + 2]];
      return [[bands[a][0] - 2, bands[a][1] + 2], [bands[b][0] - 2, bands[b][1] + 2]];
    }
    function inLanes(z, lanes) { return (lanes || []).some(function (l) { return z >= l[0] && z <= l[1]; }); }
    function bossKo(by) {
      s.fx.hitstop = Math.max(s.fx.hitstop, T.bossKoStop);
      s.fx.slowmo = T.bossSlowmo;
      s.shots = [];
      if (by !== 'roo') s.swept = true;
      s.foes.forEach(function (f) { if (f.act !== 'ko' && FOES[f.type].ai !== 'boss') koFoe(f, 'june'); });
      emit('slowmo', { steps: T.bossSlowmo });
      emit('clear', { wave: 'boss' });
      stageClear(true);
      s.flow = 'outro'; s.flowT = 0;
    }

    // ---------------------------------------------------------------- foes, shots, pickups
    function foeTick(f) {
      var P = FOES[f.type];
      if (f.flash > 0) f.flash--;
      if (f.block > 0) f.block--;
      f.actT++;
      if (f.act === 'ko') return P.ai === 'boss' || f.actT < T.koTicks;
      if (f.shieldT > 0 && --f.shieldT === 0 && P.guard) { f.shield = true; emit('shieldUp', { id: f.id }); }
      // Vendor Lock's daze after a mash escape: exposed (double damage) for the whole window, hits and all
      if (f.dazeT > 0) { f.dazeT--; f.exposed = f.dazeT > 0; }
      if (P.ai === 'boss') { bossAI(f); return true; }
      if (f.act === 'down') {
        var L = T.launchTicks;
        if (f.actT <= L) {
          var lx = f.x + f.vx;
          f.x = clamp(lx, s.camX + edge(f, 12), s.camX + VIEW.w - edge(f, 12));
          spill(f, Math.abs(lx - f.x));
          if (f.lz) f.z = clamp(f.z + f.lz, 4, 66);
          f.y = (f.y0 || 0) * (1 - f.actT / L) + 4 * T.launchHeight * (f.actT / L) * (1 - f.actT / L);
          bowl(f);
        } else if (f.actT <= L + T.downTicks) f.y = 0;
        else {
          f.y = (P.hover || (P.ai === 'ghost' ? 30 : 0)) * (f.actT - L - T.downTicks) / T.riseTicks;
          if (f.actT >= L + T.downTicks + T.riseTicks) { f.act = 'walk'; f.actT = 0; f.cool = Math.max(f.cool, 30); }
        }
        return true;
      }
      if (f.act === 'hurt') {
        if (f.hop) f.y = (f.y0 || 0) + T.crossHop * Math.max(0, Math.sin(Math.PI * Math.min(1, f.actT / 12)));
        // (a dazed Vendor Lock staggers back into its daze: the reward window survives the hits it pays for)
        if (f.actT >= f.stun) { f.act = f.dazeT > 0 ? 'dizzy' : 'walk'; f.actT = 0; f.y = f.y0 || 0; f.hop = 0; }
        arena(f, 12);
        return true;
      }
      if (f.enter) {
        var inside = f.x >= s.camX + 20 && f.x <= s.camX + VIEW.w - 20;
        if (f.y > (P.hover || (P.ai === 'ghost' ? 32 : 0)) + 8) { f.y -= 80 * STEP; if (!inside) f.x += (f.x < s.camX ? 1 : -1) * 40 * STEP; return true; }
        if (inside) f.enter = false;
        else { f.x += (f.x < s.camX + VIEW.w / 2 ? 1 : -1) * Math.max(P.speed, 40) * STEP; f.face = f.x < s.camX + VIEW.w / 2 ? 1 : -1; f.act = 'walk'; return true; }
      }
      switch (P.ai) {
        case 'walker': walkerAI(f, P); break;
        case 'patrol': patrolAI(f, P); break;
        case 'roller': rollerAI(f, P); break;
        case 'floater': floaterAI(f, P); break;
        case 'thrower': throwerAI(f, P); break;
        case 'tank': tankAI(f, P); break;
        case 'ghost': ghostAI(f, P); break;
        case 'locker': lockerAI(f, P); break;
      }
      arena(f, f.act === 'roll' || f.act === 'dash' ? 8 : 14);
      return true;
    }
    function bowl(f) {
      // a launched monster deals TUNE.bowlDmg to the monsters it passes through
      s.foes.slice().forEach(function (o) {
        if (o === f || o.act === 'ko' || o.act === 'down' || o.enter || f.hits[o.id] || FOES[o.type].ai === 'boss') return;
        if (Math.abs(o.x - f.x) > hw(o) + hw(f) || Math.abs(o.z - f.z) > 12) return;
        f.hits[o.id] = true;
        o.hp = Math.max(0, o.hp - T.bowlDmg); flashFoe(o);
        emit('bowl', { id: o.id, foe: o.type, by: f.id, x: r3(o.x), z: r3(o.z), ko: o.hp <= 0 });
        if (o.hp <= 0) koFoe(o, 'bowl');
        else if (FOES[o.type].ai !== 'tank') { pushX(o, sgn(f.vx) * 10); setHurt(o, T.bowlStun, false); }
      });
    }
    // only a grounded monster that is walking or standing gets eased aside (never one mid-attack, telegraphing, hurt or
    // entering; the hovering Missing Automations and Ghost Users float over the crowd and keep their own paths)
    function movable(f) { return !f.enter && (f.act === 'walk' || f.act === 'idle') && FOES[f.type].ai !== 'ghost' && FOES[f.type].ai !== 'floater'; }
    // a monster lying on the ground (landed after a launch) covers the strip behind its feet: it is an obstacle the
    // others step away from, never moved itself
    function lying(f) { return f.act === 'down' && f.actT > T.launchTicks && FOES[f.type].ai !== 'floater' && FOES[f.type].ai !== 'ghost'; }
    function separate() {
      for (var i = 0; i < s.foes.length; i++) for (var j = i + 1; j < s.foes.length; j++) {
        var a = s.foes[i], b = s.foes[j];
        if (a.act === 'ko' || b.act === 'ko' || FOES[a.type].ai === 'boss' || FOES[b.type].ai === 'boss') continue;
        var la = lying(a), lb = lying(b);
        if ((a.act === 'down' && !la) || (b.act === 'down' && !lb)) continue;
        var dx = b.x - a.x, dz = b.z - a.z, adx = Math.abs(dx), adz = Math.abs(dz);
        if (!la && !lb && adz < 8 && adx < (hw(a) + hw(b)) * 0.8) {
          var pz = (8 - adz) * 0.05 * (dz >= 0 ? 1 : -1) || (a.id % 2 ? 0.2 : -0.2);
          a.z = clamp(a.z - pz, 2, 68); b.z = clamp(b.z + pz, 2, 68);
        }
        // crowd spacing (sepX / sepZ / sepPush), judged on screen: the floor is drawn 1 u of depth = 1 u of height, so a
        // tall body in front covers one standing well behind it. Two conflict when their screen bodies (feet at z - y,
        // standing h tall, lying about w/2 + h/3) share more than sepY of the shorter height and their x spans overlap.
        // Push mostly sideways, a little in depth; each one that can move takes the push
        var ax = la ? a.x - a.face * a.h * 0.42 : a.x, bx = lb ? b.x - b.face * b.h * 0.42 : b.x;
        var aw = la ? a.h * 0.9 + a.w * 0.3 : a.w, bw = lb ? b.h * 0.9 + b.w * 0.3 : b.w;
        var needX = (aw + bw) / 2 * T.sepX;
        dx = bx - ax; adx = Math.abs(dx);
        if (adx >= needX) continue;
        if (la || lb) { if (adz >= T.sepZ) continue; }
        else {
          var ab = a.z - (a.y || 0), bb = b.z - (b.y || 0), yo = Math.min(ab, bb) - Math.max(ab - a.h, bb - b.h);
          if (yo <= Math.min(a.h, b.h) * T.sepY) continue;
        }
        // two Ghost Users drifting round Roo also give each other room (they never shared one spot on purpose)
        var gg = FOES[a.type].ai === 'ghost' && FOES[b.type].ai === 'ghost' && a.act === 'walk' && b.act === 'walk' && !a.enter && !b.enter;
        var ma = !la && (movable(a) || gg), mb = !lb && (movable(b) || gg);
        if (!ma && !mb) continue;
        var p = T.sepPush * Math.min(1, (1 - adx / needX) * T.sepRamp), sx = dx ? sgn(dx) : (a.id < b.id ? 1 : -1), sz = dz ? sgn(dz) : (a.id % 2 ? 1 : -1);
        if (ma) nudge(a, -sx * p, -sz * p * 0.35);
        if (mb) nudge(b, sx * p, sz * p * 0.35);
      }
    }
    // move by (dx, dz) inside the arena; what the screen edge stops in x goes into depth instead
    function nudge(f, dx, dz) {
      var e = edge(f, 14), lo = s.camX + e, hi = s.camX + VIEW.w - e, x = f.x + dx, lost = 0;
      if (dx > 0 && x > hi) { x = Math.max(hi, f.x); lost = f.x + dx - x; }
      else if (dx < 0 && x < lo) { x = Math.min(lo, f.x); lost = x - (f.x + dx); }
      f.x = x;
      f.z = clamp(f.z + dz + (dz >= 0 ? 1 : -1) * lost * 0.6, 4, 66);
    }
    function shotsTick() {
      var R = s.roo;
      s.shots = s.shots.filter(function (p) {
        p.t++;
        var q = Math.min(1, p.t / p.dur);
        p.x = p.sx + (p.tx - p.sx) * q; p.z = p.sz + (p.tz - p.sz) * q;
        if (p.kind === 'chain') return chainTick(p, q);
        p.y = p.sy * (1 - q) + 4 * 36 * q * (1 - q);
        if (p.t < p.dur) return true;
        var hit = Math.abs(R.x - p.tx) <= p.ring + T.rooHalf && Math.abs(R.z - p.tz) <= p.ring * 0.8 && hurtRoo(p.dmg, false, null);
        emit('land', { kind: p.kind, x: r3(p.tx), z: r3(p.tz), hit: !!hit, id: p.id });
        return false;
      });
    }
    // Vendor Lock's chain: a low, flat throw; it takes hold when its head passes Roo or lands on him (and only while
    // its owner is still throwing it: hit out of the throw, the chain drops)
    function chainTick(p, q) {
      var R = s.roo, f = foeById(p.from);
      p.y = p.sy * (1 - q) + 22 * q + 4 * 6 * q * (1 - q);
      var live = f && f.act === 'attack' && f.teleKind === 'chain';
      var near = Math.abs(R.x - p.x) <= T.rooHalf + 6 && Math.abs(R.z - p.z) <= p.ring * 0.8;
      var landed = p.t >= p.dur, onIt = landed && Math.abs(R.x - p.tx) <= p.ring + T.rooHalf && Math.abs(R.z - p.tz) <= p.ring * 0.8;
      if (live && (near || onIt) && canLock()) {
        lockRoo(f);
        emit('land', { kind: 'chain', x: r3(p.x), z: r3(p.z), hit: true, id: p.id });
        return false;
      }
      if (!live || landed) { emit('land', { kind: 'chain', x: r3(p.x), z: r3(p.z), hit: false, id: p.id }); return false; }
      return true;
    }
    function dropCoffee(x, z, why) {
      var p = { id: s.nextId++, kind: 'coffee', x: clamp(x, s.camX + 24, s.camX + 360), z: clamp(z, 8, 62), y: 0 };
      s.pickups.push(p);
      emit('drop', { kind: 'coffee', id: p.id, x: r3(p.x), z: r3(p.z), why: why });
    }
    function pickupsTick() {
      var R = s.roo;
      s.pickups = s.pickups.filter(function (p) {
        if (p.x < s.camX - 12) return false;
        if (R.act === 'ko' || Math.abs(R.x - p.x) > 14 || Math.abs(R.z - p.z) > 10) return true;
        var heal = Math.min(T.coffeeHeal, R.hpMax - R.hp), hours = heal > 0 ? 0 : T.coffeeHours;
        R.hp += heal; s.hours += hours;
        emit('pickup', { kind: p.kind, id: p.id, heal: heal, hours: hours });
        return false;
      });
    }
    function buildZones() {
      var Z = [], b;
      s.foes.forEach(function (f) {
        var P = FOES[f.type];
        if (f.act === 'ko') return;
        var left = f.teleFor ? Math.max(0, f.teleFor - f.actT) : 0;
        if (f.type === 'messyReports' && (f.act === 'tele' || f.act === 'roll')) {
          var len = f.act === 'roll' ? Math.max(0, P.rollDist - f.rolled) : P.rollDist;
          var x0 = Math.max(f.face > 0 ? f.x : f.x - len, s.camX), x1 = Math.min(f.face > 0 ? f.x + len : f.x, s.camX + VIEW.w);
          Z.push({ kind: 'roll', x: r3((x0 + x1) / 2), z: r3(f.z), w: r3(Math.max(0, x1 - x0)), d: 24, t: f.act === 'roll' ? 0 : left, id: f.id });
        } else if (f.type === 'slowProc' && (f.act === 'tele' || (f.act === 'attack' && f.actT <= 5))) {
          Z.push({ kind: 'slam', x: r3(f.x), z: r3(f.z), w: P.r * 2, d: P.r * 2, t: f.act === 'attack' ? Math.max(0, 5 - f.actT) : left + 5, id: f.id });
        } else if (P.ai === 'locker' && f.act === 'tele' && f.teleKind === 'cast') {
          // the chain's lane: from its hand out to its range, as deep as the chain can still catch Roo
          var cx0 = f.x + f.face * 12, cx1 = f.x + f.face * (P.castMax + 10 + P.ring);
          var lo = Math.max(Math.min(cx0, cx1), s.camX), hi = Math.min(Math.max(cx0, cx1), s.camX + VIEW.w);
          Z.push({ kind: 'chain', x: r3((lo + hi) / 2), z: r3(f.z), w: r3(Math.max(0, hi - lo)), d: r3(2 * (P.lane + P.ring * 0.8)), t: left, id: f.id });
        } else if (P.ai === 'locker' && f.teleKind === 'slam' && (f.act === 'tele' || (f.act === 'attack' && f.actT <= P.slamAct))) {
          Z.push({ kind: 'slam', x: r3(f.x + f.face * 14), z: r3(f.z), w: 36, d: 20, t: f.act === 'attack' ? Math.max(0, P.slamAct - f.actT) : left + P.slamAct, id: f.id });
        } else if (P.ai === 'boss' && (f.act === 'tele' || (f.act === 'attack' && f.teleKind === 'whip')) && f.lanes) {
          f.lanes.forEach(function (l) {
            var wx = f.x - T.bossFront - s.camX;
            Z.push({ kind: 'whip', x: r3(s.camX + wx / 2), z: r3((l[0] + l[1]) / 2), w: r3(wx), d: r3(l[1] - l[0]), t: f.act === 'tele' ? left : 0, id: f.id });
          });
        }
      });
      s.shots.forEach(function (p) { Z.push({ kind: 'ring', x: r3(p.tx), z: r3(p.tz), w: p.ring * 2, d: r3(p.ring * 1.6), t: p.dur - p.t, id: p.id, shot: p.kind }); });
      b = Z;
      s.fx.zones = b;
    }

    // ---------------------------------------------------------------- stage and wave flow
    function sweepAll(by) {
      s.foes.forEach(function (f) { if (f.act !== 'ko' && FOES[f.type].ai !== 'boss') koFoe(f, by); });
      if (s.W) s.W.pending = [], s.W.partB = null;
      s.shots = [];
      lockCheck(); // a swept Vendor Lock lets go on the same step (the 7:00 catch-up sweeps after the step's lockCheck)
    }
    function stageClear(quiet) {
      var bonus = s.stageBreaks === 0 ? T.stageBonus : 0;
      s.hours += bonus;
      // quiet: the boss's fall (slow motion, collapse, crossfade, flex) stays in view; no band over it
      if (!quiet) banner('clear', T.clearSec, { n: s.stage, hours: s.hours, bonus: bonus });
      emit('stageClear', { n: s.stage, hours: s.hours, bonus: bonus });
    }
    function waveCleared() {
      var def = s.W.def;
      emit('clear', { wave: s.W.id });
      if (def.coffee !== undefined && def.coffee !== null) dropCoffee(def.coffee, 40, 'script');
      if (s.roo.hp < T.pityHp) dropCoffee(s.roo.x + 40 * s.roo.face, s.roo.z, 'pity');
      var waves = stageDef().waves, more = s.waveIdx + 1 < waves.length;
      if (more || (stageDef().boss && !s.bossStarted)) {
        s.flow = 'go'; s.flowT = 0; s.fx.go = true;
        s.nextLock = (s.waveIdx + 1) * T.arenaGap;
        s.goBest = s.roo.x; s.goStall = 0; s.goAuto = false;
        emit('go', {});
      } else if (s.stage < script.length) {
        stageClear(); s.flow = 'clear'; s.flowT = 0;
      } else {
        // a script without a boss: its last wave ends the run
        stageClear(); s.flow = 'outro'; s.flowT = 0;
      }
    }
    function startBossWarn() {
      s.flow = 'bossWarn'; s.flowT = 0; s.fx.go = false; s.wave = 'boss';
      s.camX = stageDef().waves.length * T.arenaGap;
      banner('bossWarn', T.bossWarnSec);
      emit('boss', {});
      var b = spawn({ type: 'techDebt', side: 'at', x: s.camX + 300, z: 35 });
      b.enter = false; b.face = -1; b.phase = 1; b.act = 'idle';
      if (s.catchup) { b.hp = Math.max(1, Math.round(b.hpMax * T.catchupBossHp)); }
      bossPhaseCheck(b);
    }
    function startBossFight() {
      s.flow = 'boss'; s.flowT = 0; s.bossStarted = true;
      s.W = { def: { id: 'boss', par: T.bossPar }, id: 'boss', t: 0, pending: [], partB: null, assisted: false, par: T.bossPar };
      emit('wave', { id: 'boss', par: T.bossPar });
      emit('bossStart', {});
    }
    function bounding() {
      // per wave: JUNE ASSIST at assistAt x par, the wave sweep at sweepAt x par
      var W = s.W;
      if (!W || (s.flow !== 'fight' && s.flow !== 'boss')) return;
      W.t++;
      if (!W.assisted && W.def.assist !== false && W.t >= sec(W.par * T.assistAt)) {
        W.assisted = true;
        emit('assist', { wave: W.id });
        banner('assist', T.assistBannerSec);
        s.foes.slice().forEach(function (f) {
          if (f.act === 'ko') return;
          var cut = f.hp - Math.round(f.hpMax * T.assistCut);
          // the boss keeps TUNE.bossAssistFloor of its health: June softens it, the player lands the KO
          if (FOES[f.type].ai === 'boss') cut = Math.min(f.hp, Math.max(cut, Math.round(f.hpMax * T.bossAssistFloor)));
          f.hp = Math.max(0, cut); flashFoe(f);
          if (f.hp <= 0) koFoe(f, 'june');
          else if (FOES[f.type].ai === 'boss') bossPhaseCheck(f);
        });
      }
      if (W.t >= sec(W.par * T.sweepAt) && s.flow !== 'outro') {
        s.swept = true;
        s.fx.sweep = 60;
        banner('sweep', T.sweepBannerSec);
        emit('sweep', { wave: W.id });
        sweepAll('june');
        var b = bossFoe();
        if (b && b.act !== 'ko') { b.hp = 0; koFoe(b, 'june'); }
      }
    }
    function flowTick() {
      var R = s.roo;
      s.flowT++;
      // the 7:00 catch-up: June sweeps the current wave, the regular waves left are skipped, the boss starts at half health
      if (!s.bossStarted && !s.catchup && s.g >= sec(T.catchupSec) && hasBoss()) {
        s.catchup = true; s.swept = true;
        s.fx.sweep = 60;
        banner('sweep', T.sweepBannerSec);
        emit('sweep', { catchup: true, wave: s.wave });
        sweepAll('june');
        s.flow = 'catchup'; s.flowT = 0; s.fx.go = false;
        return;
      }
      // a boss fight still running at the catch-up time drops to the catch-up health at once
      if (s.bossStarted && !s.catchup && s.g >= sec(T.catchupSec)) {
        s.catchup = true;
        var cb = bossFoe();
        if (cb && cb.act !== 'ko' && cb.hp > cb.hpMax * T.catchupBossHp) {
          s.swept = true; cb.hp = Math.round(cb.hpMax * T.catchupBossHp); flashFoe(cb);
          emit('assist', { wave: 'boss', catchup: true });
          banner('assist', T.assistBannerSec);
          bossPhaseCheck(cb);
        }
      }
      switch (s.flow) {
        case 'banner':
          if (s.flowT >= sec(T.bannerSec)) { if (s.bossOnly) startBossWarn(); else startWave(0); }
          break;
        case 'fight': {
          var W = s.W;
          W.pending = W.pending.filter(function (q) {
            if (W.t < q.at || alive() >= T.maxAlive) return true;
            spawn(q); return false;
          });
          if (W.partB && !W.pending.length && alive() <= W.partB.when) {
            var nb = W.partB; W.partB = null;
            queue(nb.spawns, W.t);
            W.id = nb.id; s.wave = nb.id;
            emit('wave', { id: nb.id, par: W.par, part: 'b' });
          }
          if (!W.pending.length && !W.partB && alive() === 0) waveCleared();
          break;
        }
        case 'go': {
          if (R.x > s.goBest + 0.5) { s.goBest = R.x; s.goStall = 0; } else if (!s.goAuto && ++s.goStall >= sec(T.goAutoSec)) s.goAuto = true;
          if (!s.goAuto && s.flowT >= sec(2 * T.goAutoSec)) s.goAuto = true; // a GO never lasts long, however the stick wanders
          var target = R.x - T.camLead * VIEW.w;
          s.camX = Math.min(s.nextLock, s.camX + clamp(target - s.camX, 0, T.camSpeed * STEP));
          if (s.flowT % T.goBlink === 0) emit('go', {});
          if (s.camX >= s.nextLock - 1e-6) {
            s.camX = s.nextLock;
            if (s.waveIdx + 1 < stageDef().waves.length) startWave(s.waveIdx + 1); else startBossWarn();
          }
          break;
        }
        case 'clear':
          if (s.flowT >= sec(T.clearSec)) startStage(s.stage + 1);
          break;
        case 'catchup':
          if (s.flowT >= sec(T.sweepBannerSec)) startStage(script.length, true);
          break;
        case 'bossWarn':
          if (s.flowT >= sec(T.bossWarnSec)) startBossFight();
          break;
        case 'outro':
          if (s.flowT >= sec(T.outroSec)) toWin(s.swept ? 'assist' : 'win');
          break;
      }
    }
    function hasBoss() { return script.some(function (st) { return st.boss; }); }

    // ---------------------------------------------------------------- step
    function step(inp) {
      ev = [];
      if (s.result) return ev;
      inp = inp || {};
      s.tick++;
      var jab = !!inp.jab, kick = !!inp.kick;
      var active = jab || kick || Math.abs(num(inp.mx)) >= T.threshold || Math.abs(num(inp.mz)) >= T.threshold;
      s.idle = active ? 0 : s.idle + 1;
      if (s.idle >= sec(T.idleSec)) { end('idle'); return ev; }

      if (s.phase === 'title') {
        if ((s.tick >= sec(T.titleArmSec) && (jab || kick)) || s.tick >= sec(T.titleMaxSec)) {
          s.phase = 'play';
          emit('start', { auto: !(jab || kick) });
          startStage(1);
        }
        return ev;
      }
      if (s.phase === 'win') {
        s.win.t++;
        s.foes = s.foes.filter(function (f) { return f.act !== 'ko' || ++f.actT < T.koTicks || FOES[f.type].ai === 'boss'; });
        s.roo.actT++;
        if ((s.win.t >= sec(T.winArmSec) && (jab || kick)) || s.win.t >= sec(T.winCardSec) || s.tick >= sec(T.runMaxSec)) end(s.win.kind);
        return ev;
      }
      // play
      s.g++;
      if (jab) s.buf.jab = s.tick;
      if (kick) s.buf.kick = s.tick;
      // a press while chained is a mash (counted here, before a hit-stop could swallow it)
      if ((jab || kick) && s.roo.act === 'locked') mash();
      if (s.g >= capTicks || s.tick >= sec(T.runMaxSec - T.winMinSec)) {
        // the cap: "JUNE STEPS IN" clears everything (boss included) and the win card shows the assisted title
        s.foes.forEach(function (f) { if (f.act !== 'ko') { f.act = 'ko'; f.actT = 0; f.token = false; scoreKo(f, 'june'); } });
        s.fx.sweep = 60;
        emit('sweep', { cap: true });
        toWin('timeout');
        return ev;
      }
      if (s.fx.shake > 0) s.fx.shake = Math.max(0, s.fx.shake - 0.25);
      if (s.fx.sweep > 0) s.fx.sweep--;
      if (s.fx.hintT > 0 && --s.fx.hintT === 0) s.fx.hint = null;
      if (s.fx.newT > 0 && --s.fx.newT === 0) s.fx.newMonster = null;
      if (!s.fx.newMonster && s.newQueue.length) {
        s.fx.newMonster = s.newQueue.shift(); s.fx.newT = sec(T.newMonsterSec);
        emit('newMonster', { foe: s.fx.newMonster });
      }
      var B = s.fx.banner;
      if (B) { B.t++; if (B.t >= sec(B.dur)) s.fx.banner = null; }
      s.fx.words = s.fx.words.filter(function (w) { return ++w.t < 30; });
      if (s.fx.hitstop > 0) { s.fx.hitstop--; return ev; }
      if (s.fx.slowmo > 0) { s.fx.slowmo--; if (s.fx.slowmo % 2) return ev; }
      rooTick(inp);
      rooForces();
      s.foes = s.foes.filter(foeTick);
      separate();
      tokenTick();
      shotsTick();
      pickupsTick();
      bounding();
      lockCheck();
      flowTick();
      if (s.phase === 'play') { clampRoo(); buildZones(); }
      return ev;
    }

    function snapshot() {
      var R = s.roo, b = bossFoe();
      return {
        t: r3(s.tick / 60), g: r3(s.g / 60), tick: s.tick, phase: s.phase, stage: s.stage,
        stageKey: s.stage ? STAGES[s.stage - 1].nameKey : null, wave: s.wave, camX: r3(s.camX), flow: s.flow,
        roo: { x: r3(R.x), z: r3(R.z), y: r3(R.y), face: R.face, hp: R.hp, hpMax: R.hpMax, act: R.act, actT: R.actT, inv: R.inv, combo: R.combo,
          slow: R.slow, pulled: R.pulled, auto: !!R.auto, lock: R.lock ? { n: R.lock.n, need: R.lock.need, t: R.lock.t, max: R.lock.max, by: R.lock.by } : null },
        foes: s.foes.map(function (f) {
          // the brains' own acts (roll, dash, pull) are drawn as 'attack'; `tele` names the telegraph or attack kind
          return { id: f.id, type: f.type, x: r3(f.x), z: r3(f.z), y: r3(f.y), hp: f.hp, hpMax: f.hpMax, act: ACT_OUT[f.act] || f.act, actT: f.actT,
            face: f.face, label: f.act !== 'ko' || f.id === s.lastHitId, flash: f.flash, boss: !!ROSTER[f.type].boss,
            w: f.w, h: f.h, small: !!f.small, half: !!f.small, shield: !!f.shield, exposed: !!f.exposed, tele: f.teleKind || null, token: !!f.token,
            lastHit: f.id === s.lastHitId, word: f.word === undefined ? null : f.word, block: f.block || 0, enter: !!f.enter, phase: f.phase || 0 };
        }),
        pickups: s.pickups.map(function (p) { return { id: p.id, kind: p.kind, x: r3(p.x), z: r3(p.z), y: r3(p.y) }; }),
        shots: s.shots.map(function (p) {
          var o = { id: p.id, kind: p.kind, x: r3(p.x), z: r3(p.z), y: r3(p.y), tx: r3(p.tx), tz: r3(p.tz), t: p.t, dur: p.dur };
          if (p.kind === 'chain') o.from = p.from; // Vendor Lock's chain: drawn from its owner's hand to the head
          return o;
        }),
        fx: { shake: r3(s.fx.shake), hitstop: s.fx.hitstop, banner: s.fx.banner ? copy(s.fx.banner) : null, hint: s.fx.hint,
          go: s.fx.go, newMonster: s.fx.newMonster, zones: copy(s.fx.zones), sweep: s.fx.sweep, slowmo: s.fx.slowmo,
          words: s.fx.words.map(function (w) { return { word: w.word, x: r3(w.x), z: r3(w.z), y: r3(w.y), t: w.t, big: w.big, id: w.id }; }),
          bright: bright() },
        boss: b ? { id: b.id, hp: b.hp, hpMax: b.hpMax, phase: b.phase, act: b.act, exposed: !!b.exposed } : null,
        hours: s.hours, breaks: s.breaks, monsters: s.monsters, idle: r3(s.idle / 60), chain: s.chain,
        par: s.W ? { wave: s.W.id, t: r3(s.W.t / 60), par: s.W.par, assisted: s.W.assisted } : null,
        win: s.win ? { kind: s.win.kind, title: s.win.title, hours: s.win.hours, monsters: s.win.monsters, breaks: s.win.breaks, time: s.win.time, rank: s.win.rank, t: r3(s.win.t / 60) } : null,
        result: s.result
      };
    }
    // stage 4's dusk palette crossfades back to bright over 60 steps once the boss falls (art reads fx.bright)
    function bright() {
      if (s.phase === 'win') return 1;
      if (s.stage !== 4) return 1;
      var b = bossFoe();
      return b && b.act === 'ko' ? r3(Math.min(1, b.actT / 60)) : 0;
    }
    function hash() {
      var str = JSON.stringify(snapshot()), h = 0x811c9dc5;
      for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      return ('0000000' + h.toString(16)).slice(-8);
    }
    return {
      step: step,
      result: function () { return s.result; },
      quit: function () { end('quit'); },
      snapshot: snapshot,
      hash: hash,
      cap: capSec
    };
  }

  JG.brawlCore = { STEP: STEP, VIEW: VIEW, GROUND: GROUND, ROSTER: ROSTER, STAGES: STAGES, MOVES: MOVES, FOES: FOES, SCRIPT: SCRIPT, TUNE: TUNE, create: create };
})();
