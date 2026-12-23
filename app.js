/* ==========================================================================
   Ember · Study Timer
   Vanilla JS, no build step. All data lives in localStorage.
   Timers are computed from Date.now() timestamps, so they never drift
   when the tab is in the background.
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Utilities
     ------------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const DAY = 86400000;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const dk = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const parseDk = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const dayIndex = (k) => { const [y, m, d] = k.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAY); };
  const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  const todayKey = () => dk(Date.now());

  function fmtHM(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }
  function fmtHMS(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
  }
  const fmtHours = (h) => (h < 10 ? (Math.round(h * 10) / 10).toString() : Math.round(h).toLocaleString('en-US')) + 'h';
  const fmtDateLong = (d) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const fmtDateShort = (d) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtDateTime = (t) => {
    const d = new Date(t);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) +
      ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };
  const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const LABEL_COLORS = ['#ff7a1a', '#f5c542', '#4cc38a', '#4aa3ff', '#a77bff', '#ff6b8b', '#9aa0a6'];
  const MODE_NAMES = { timer: 'Timer', pomodoro: 'Pomodoro', stopwatch: 'Stopwatch', clock: 'Clock' };
  const MIN_SAVE_MS = 60 * 1000; // sessions shorter than a minute are not saved

  /* ------------------------------------------------------------------------
     2. Store
     ------------------------------------------------------------------------ */
  const KEY = 'ember.v1';
  const RUNS_KEY = 'ember.runs.v1';

  const defaultSettings = () => ({
    name: 'Ankit',
    dailyGoalMin: 480,
    streakMin: 15,
    mode: 'timer',
    clock24: false,
    pomo: { focus: 25, short: 5, long: 15, longEvery: 4, autoBreak: true, autoFocus: false, view: 'separate' },
    stopwatch: { chimeEvery: 0 },
    sound: { type: 'brown', volume: 0.45, playing: false, chime: true },
    style: { accent: 'orange', numFont: 'sans', seam: true, wakeLock: true, digits: 'flip', tile: 'classic' },
    progressSub: 'dashboard',
  });
  const defaultLabels = () => [
    { name: 'Math', color: LABEL_COLORS[0] },
    { name: 'Physics', color: LABEL_COLORS[3] },
    { name: 'Chemistry', color: LABEL_COLORS[2] },
    { name: 'English', color: LABEL_COLORS[5] },
    { name: 'Coding', color: LABEL_COLORS[4] },
  ];

  let state;
  function loadState() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { raw = null; }
    if (!raw || typeof raw !== 'object') {
      raw = { settings: defaultSettings(), sessions: [], labels: defaultLabels(), tasks: [], currentLabel: '', earned: {} };
      state = raw;
      checkAchievements(true);
      saveState();
      return;
    }
    const d = defaultSettings();
    raw.settings = Object.assign(d, raw.settings || {});
    raw.settings.pomo = Object.assign(defaultSettings().pomo, raw.settings.pomo || {});
    raw.settings.sound = Object.assign(defaultSettings().sound, raw.settings.sound || {});
    raw.settings.style = Object.assign(defaultSettings().style, raw.settings.style || {});
    raw.settings.stopwatch = Object.assign(defaultSettings().stopwatch, raw.settings.stopwatch || {});
    raw.sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
    // Sample data has been removed from the app: drop any demo sessions and sample tasks left over
    raw.sessions = raw.sessions.filter((s) => s && !s.seed);
    const SAMPLE_TASKS = ['Finish chapter 4 problem set', 'Review flashcards', 'Outline essay intro'];
    if (Array.isArray(raw.tasks)) raw.tasks = raw.tasks.filter((t) => !SAMPLE_TASKS.includes(t.text));
    delete raw.seeded;
    raw.labels = Array.isArray(raw.labels) ? raw.labels : defaultLabels();
    raw.tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
    raw.earned = raw.earned || {};
    raw.currentLabel = raw.currentLabel || '';
    if (!['dashboard', 'sessions', 'achievements'].includes(raw.settings.progressSub)) raw.settings.progressSub = 'dashboard';
    state = raw;
  }
  function saveState(quiet) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Could not save. Browser storage may be full.'); }
    // account.js listens for this to sync the account to the cloud
    if (!quiet) window.dispatchEvent(new CustomEvent('ember:saved'));
  }
  /* ------------------------------------------------------------------------
     3. Stats
     ------------------------------------------------------------------------ */
  let dataVersion = 0, statsCache = null, statsVersion = -1, statsDay = '';
  function stats() {
    const tk = todayKey();
    if (statsCache && statsVersion === dataVersion && statsDay === tk) return statsCache;
    const byDay = new Map();
    let total = 0, count = 0, maxSession = 0;
    for (const s of state.sessions) {
      const k = dk(s.start);
      const e = byDay.get(k) || { sec: 0, count: 0 };
      e.sec += s.dur; e.count++;
      byDay.set(k, e);
      total += s.dur; count++;
      if (s.dur > maxSession) maxSession = s.dur;
    }
    statsCache = { byDay, total, count, maxSession };
    statsVersion = dataVersion; statsDay = tk;
    return statsCache;
  }
  const daySec = (k) => (stats().byDay.get(k) || { sec: 0 }).sec;
  const dayCount = (k) => (stats().byDay.get(k) || { count: 0 }).count;

  function rangeTotals(fromDate, toDate) {
    const a = fromDate.getTime(), b = toDate.getTime();
    let sec = 0, n = 0;
    for (const s of state.sessions) if (s.start >= a && s.start < b) { sec += s.dur; n++; }
    return { sec, n };
  }

  function streakInfo(extraTodaySec = 0) {
    const thr = state.settings.streakMin * 60;
    const tk = todayKey();
    const banked = (k) => daySec(k) + (k === tk ? extraTodaySec : 0) >= thr;
    const todayBanked = banked(tk);
    let run = 0;
    let d = addDays(startOfDay(), -1);
    while (banked(dk(d))) { run++; d = addDays(d, -1); if (run > 5000) break; }
    const current = run + (todayBanked ? 1 : 0);
    // best streak across history
    const keys = [...stats().byDay.keys()].filter(banked);
    if (todayBanked && !keys.includes(tk)) keys.push(tk);
    const idx = keys.map(dayIndex).sort((x, y) => x - y);
    let best = 0, cur = 0, prev = null;
    for (const i of idx) { cur = prev !== null && i === prev + 1 ? cur + 1 : 1; best = Math.max(best, cur); prev = i; }
    return { current, best: Math.max(best, current), todayBanked, banked, thr };
  }

  /* ------------------------------------------------------------------------
     4. Levels, ranks, achievements
     ------------------------------------------------------------------------ */
  const RANKS = [
    { name: 'Beginner', hours: 0, req: 'First session' },
    { name: 'Apprentice', hours: 10, req: '10h' },
    { name: 'Scholar', hours: 50, req: '50h' },
    { name: 'Expert', hours: 150, req: '150h' },
    { name: 'Master', hours: 400, req: '400h' },
    { name: 'Grandmaster', hours: 1000, req: '1,000h' },
    { name: 'Legend', hours: 2500, req: '2,500h' },
  ];
  const levelHours = (L) => 5 * L * (L - 1); // L1 0h, L2 10h, L3 30h, L4 60h ...
  function levelInfo(hours) {
    let L = 1;
    while (levelHours(L + 1) <= hours) L++;
    const lo = levelHours(L), hi = levelHours(L + 1);
    return { level: L, lo, hi, frac: (hours - lo) / (hi - lo) };
  }
  function rankIndex(hours, sessions) {
    if (!sessions) return -1;
    let r = 0;
    RANKS.forEach((k, i) => { if (hours >= k.hours) r = i; });
    return r;
  }

  function achievementContext() {
    const st = stats();
    const hours = st.total / 3600;
    const sk = streakInfo(0);
    const goal = state.settings.dailyGoalMin * 60;
    let maxDay = 0, goalDays = 0;
    for (const [, v] of st.byDay) { if (v.sec > maxDay) maxDay = v.sec; if (v.sec >= goal) goalDays++; }
    let early = false, night = false, pomos = 0, swCount = 0, timersDone = 0, notes = 0, lunch = false;
    const subj = new Set(), modes = new Set(), perDay = new Map(), pomoDay = new Map(), months = new Map();
    for (const s of state.sessions) {
      const sd = new Date(s.start), h = sd.getHours(), k = dk(s.start);
      if (h < 7) early = true;
      if (h >= 23) night = true;
      if (h >= 12 && h < 14) lunch = true;
      const full = s.planned && s.dur >= s.planned * 0.99;
      if (s.mode === 'pomodoro' && full) { pomos++; pomoDay.set(k, (pomoDay.get(k) || 0) + 1); }
      if (s.mode === 'timer' && full) timersDone++;
      if (s.mode === 'stopwatch') swCount++;
      if (s.mode) modes.add(s.mode);
      if (s.notes && s.notes.trim()) notes++;
      if (s.subject) subj.add(s.subject);
      perDay.set(k, (perDay.get(k) || 0) + 1);
      const mk = sd.getFullYear() * 12 + sd.getMonth();
      months.set(mk, (months.get(mk) || 0) + s.dur);
    }
    const maxPerDay = Math.max(0, ...perDay.values());
    const maxPomoDay = Math.max(0, ...pomoDay.values());
    const maxMonth = Math.max(0, ...months.values());
    // comeback: studied again after a gap of 7+ days
    const days = [...st.byDay.keys()].sort();
    let comeback = false;
    for (let i = 1; i < days.length; i++) if ((parseDk(days[i]) - parseDk(days[i - 1])) / 864e5 >= 7) { comeback = true; break; }
    const tasksDone = Math.max(state.tasksDone || 0, state.tasks.filter((t) => t.done).length);
    // weekly aggregates (weeks start Sunday)
    const weeks = new Map();
    for (const [k, v] of st.byDay) {
      const d = parseDk(k);
      const wk = dk(addDays(d, -d.getDay()));
      const w = weeks.get(wk) || { sec: 0, days: new Set(), banked: 0 };
      w.sec += v.sec; w.days.add(d.getDay());
      if (v.sec >= state.settings.streakMin * 60) w.banked++;
      weeks.set(wk, w);
    }
    let weekend = false, perfect = false, maxWeek = 0;
    for (const [, w] of weeks) {
      if (w.days.has(0) && w.days.has(6)) weekend = true; // Sat+Sun within a Sun-start week means Sun..Sat; check adjacent weekend below
      if (w.banked >= 7) perfect = true;
      if (w.sec > maxWeek) maxWeek = w.sec;
    }
    // true weekend: Saturday and the following Sunday
    weekend = false;
    for (const [k] of st.byDay) { const d = parseDk(k); if (d.getDay() === 6 && st.byDay.has(dk(addDays(d, 1)))) { weekend = true; break; } }
    return { hours, sessions: st.count, best: sk.best, maxSession: st.maxSession, maxDay, goalDays, early, night, pomos, subjects: subj.size, weekend, perfect, maxWeek,
      swCount, timersDone, notes, lunch, modes: modes.size, maxPerDay, maxPomoDay, maxMonth, comeback, tasksDone, goal };
  }

  const ACH = [
    // 7 rank tiers
    ...RANKS.map((r, i) => ({ id: 'rank-' + i, name: r.name, desc: i === 0 ? 'Complete your first session' : `Study ${r.req} in total`, icon: 'book', rank: true,
      test: (c) => i === 0 ? [c.sessions >= 1, Math.min(1, c.sessions)] : [c.hours >= r.hours, c.hours / r.hours] })),
    // 17 more
    { id: 'streak-3', name: 'Warm Up', desc: 'Reach a 3-day streak', icon: 'flame', test: (c) => [c.best >= 3, c.best / 3] },
    { id: 'streak-7', name: 'On a Roll', desc: 'Reach a 7-day streak', icon: 'flame', test: (c) => [c.best >= 7, c.best / 7] },
    { id: 'streak-14', name: 'Fortnight Focus', desc: 'Reach a 14-day streak', icon: 'flame', test: (c) => [c.best >= 14, c.best / 14] },
    { id: 'streak-30', name: 'Unbreakable', desc: 'Reach a 30-day streak', icon: 'flame', test: (c) => [c.best >= 30, c.best / 30] },
    { id: 'streak-60', name: 'Iron Will', desc: 'Reach a 60-day streak', icon: 'flame', test: (c) => [c.best >= 60, c.best / 60] },
    { id: 'deep-dive', name: 'Deep Dive', desc: 'One session of 2 hours or more', icon: 'clock', test: (c) => [c.maxSession >= 7200, c.maxSession / 7200] },
    { id: 'marathon', name: 'Marathon Day', desc: 'Study 5 hours in a single day', icon: 'clock', test: (c) => [c.maxDay >= 18000, c.maxDay / 18000] },
    { id: 'goal-1', name: 'Goal Getter', desc: 'Hit your full daily goal once', icon: 'target', test: (c) => [c.goalDays >= 1, c.goalDays] },
    { id: 'week-10', name: 'Big Week', desc: 'Study 10 hours in one week', icon: 'calendar', test: (c) => [c.maxWeek >= 36000, c.maxWeek / 36000] },
    { id: 'perfect-week', name: 'Perfect Week', desc: 'Bank all 7 days of a week', icon: 'calendar', test: (c) => [c.perfect, c.perfect ? 1 : 0] },
    { id: 'weekend', name: 'Weekend Warrior', desc: 'Study on a Saturday and the Sunday after', icon: 'calendar', test: (c) => [c.weekend, c.weekend ? 1 : 0] },
    { id: 'early', name: 'Early Bird', desc: 'Start a session before 7 AM', icon: 'sun', test: (c) => [c.early, c.early ? 1 : 0] },
    { id: 'night', name: 'Night Owl', desc: 'Start a session after 11 PM', icon: 'moon', test: (c) => [c.night, c.night ? 1 : 0] },
    { id: 'pomo-10', name: 'Tomato Rookie', desc: 'Complete 10 Pomodoro focus blocks', icon: 'tomato', test: (c) => [c.pomos >= 10, c.pomos / 10] },
    { id: 'pomo-100', name: 'Tomato Pro', desc: 'Complete 100 Pomodoro focus blocks', icon: 'tomato', test: (c) => [c.pomos >= 100, c.pomos / 100] },
    { id: 'labels-5', name: 'Well Rounded', desc: 'Study 5 different subjects', icon: 'tag', test: (c) => [c.subjects >= 5, c.subjects / 5] },
    { id: 'sessions-100', name: 'Centurion', desc: 'Log 100 sessions', icon: 'hash', test: (c) => [c.sessions >= 100, c.sessions / 100] },
    // 10 more, different kinds
    { id: 'tasks-10', name: 'Task Slayer', desc: 'Check off 10 tasks', icon: 'check', test: (c) => [c.tasksDone >= 10, c.tasksDone / 10] },
    { id: 'tasks-50', name: 'List Crusher', desc: 'Check off 50 tasks', icon: 'check', test: (c) => [c.tasksDone >= 50, c.tasksDone / 50] },
    { id: 'notes-5', name: 'Note Taker', desc: 'Add notes to 5 sessions', icon: 'pen', test: (c) => [c.notes >= 5, c.notes / 5] },
    { id: 'all-modes', name: 'Explorer', desc: 'Save a session in Timer, Pomodoro and Stopwatch', icon: 'compass', test: (c) => [c.modes >= 3, c.modes / 3] },
    { id: 'stopwatch-10', name: 'Free Flow', desc: 'Log 10 Stopwatch sessions', icon: 'clock', test: (c) => [c.swCount >= 10, c.swCount / 10] },
    { id: 'timer-25', name: 'Countdown Champ', desc: 'Run 25 Timer sessions to the end', icon: 'target', test: (c) => [c.timersDone >= 25, c.timersDone / 25] },
    { id: 'pomo-day-8', name: 'Tomato Harvest', desc: 'Finish 8 Pomodoro blocks in one day', icon: 'tomato', test: (c) => [c.maxPomoDay >= 8, c.maxPomoDay / 8] },
    { id: 'overachiever', name: 'Overachiever', desc: 'Study at least 15 minutes past your daily goal', icon: 'bolt', test: (c) => [c.maxDay >= c.goal + 900, c.maxDay / (c.goal + 900)] },
    { id: 'month-40', name: 'Monthly Grind', desc: 'Study 40 hours in one month', icon: 'calendar', test: (c) => [c.maxMonth >= 144000, c.maxMonth / 144000] },
    { id: 'comeback', name: 'Comeback Kid', desc: 'Return to studying after a week away', icon: 'return', test: (c) => [c.comeback, c.comeback ? 1 : 0] },
  ];

  function checkAchievements(silent = false) {
    const c = achievementContext();
    const fresh = [];
    for (const a of ACH) {
      const [done] = a.test(c);
      if (done && !state.earned[a.id]) { state.earned[a.id] = Date.now(); fresh.push(a); }
      else if (!done && state.earned[a.id]) delete state.earned[a.id];
    }
    if (!silent) fresh.forEach((a, i) => setTimeout(() => toast(`Achievement unlocked: <b>${esc(a.name)}</b>`, 'trophy'), 400 + i * 700));
  }

  /* ------------------------------------------------------------------------
     5. Sound (Web Audio, fully synthesized)
     ------------------------------------------------------------------------ */
  const Sound = {
    ctx: null, master: null, nodes: [], timers: [], current: null,
    unlock() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    },
    noiseBuffer(kind) {
      const ctx = this.ctx, len = ctx.sampleRate * 6;
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let last = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
          else if (kind === 'pink') {
            b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
            b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
            d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
          } else if (kind === 'crackle') { d[i] = Math.random() < 0.0004 ? (Math.random() * 2 - 1) * 0.8 : 0; }
          else d[i] = w;
        }
        // smooth the loop seam
        const fade = 2000;
        for (let i = 0; i < fade; i++) { const g = i / fade; d[i] *= g; d[len - 1 - i] *= g; }
      }
      return buf;
    },
    src(buf) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; this.nodes.push(s); return s; },
    stopNodes() {
      this.timers.forEach(clearTimeout); this.timers = [];
      const old = this.nodes; this.nodes = [];
      const t = this.ctx ? this.ctx.currentTime : 0;
      old.forEach((n) => { try { n.stop ? n.stop(t + 0.6) : n.disconnect(); } catch (e) { /* noop */ } });
    },
    play(type) {
      if (!this.unlock()) return;
      const ctx = this.ctx;
      this.fadeTo(0, 0.25);
      setTimeout(() => {
        this.stopNodes();
        this.current = type;
        const bus = ctx.createGain(); bus.connect(this.master); this.nodes.push(bus);
        if (type === 'brown') {
          const s = this.src(this.noiseBuffer('brown'));
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
          s.connect(lp).connect(bus); bus.gain.value = 0.9; s.start();
        } else if (type === 'rain') {
          const s = this.src(this.noiseBuffer('pink'));
          const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 450;
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500;
          const g = ctx.createGain(); g.gain.value = 0.75;
          const lfo = ctx.createOscillator(); lfo.frequency.value = 0.08; const lg = ctx.createGain(); lg.gain.value = 0.15;
          lfo.connect(lg).connect(g.gain); lfo.start(); this.nodes.push(lfo);
          s.connect(hp).connect(lp).connect(g).connect(bus); s.start();
          const white = this.noiseBuffer('white');
          const drop = () => {
            if (this.current !== 'rain' || !this.ctx) return;
            const t = ctx.currentTime;
            const b = ctx.createBufferSource(); b.buffer = white;
            const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800 + Math.random() * 3500; bp.Q.value = 6;
            const dg = ctx.createGain(); dg.gain.setValueAtTime(0.0001, t); dg.gain.exponentialRampToValueAtTime(0.06 + Math.random() * 0.12, t + 0.004); dg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + Math.random() * 0.05);
            b.connect(bp).connect(dg).connect(bus); b.start(t, Math.random() * 5, 0.12);
            this.timers.push(setTimeout(drop, 25 + Math.random() * 110));
            if (this.timers.length > 50) this.timers.splice(0, 25);
          };
          drop();
        } else if (type === 'lofi') {
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.Q.value = 0.7;
          const pad = ctx.createGain(); pad.gain.value = 0.09;
          [110, 130.81, 164.81, 196, 246.94].forEach((f, i) => {
            const o = ctx.createOscillator(); o.type = i % 2 ? 'triangle' : 'sine'; o.frequency.value = f; o.detune.value = (Math.random() - 0.5) * 12;
            o.connect(pad); o.start(); this.nodes.push(o);
          });
          const trem = ctx.createOscillator(); trem.frequency.value = 0.18; const tg = ctx.createGain(); tg.gain.value = 0.035;
          trem.connect(tg).connect(pad.gain); trem.start(); this.nodes.push(trem);
          const fl = ctx.createOscillator(); fl.frequency.value = 0.05; const fg = ctx.createGain(); fg.gain.value = 250;
          fl.connect(fg).connect(lp.frequency); fl.start(); this.nodes.push(fl);
          pad.connect(lp).connect(bus);
          const hiss = this.src(this.noiseBuffer('brown')); const hg = ctx.createGain(); hg.gain.value = 0.16; hiss.connect(hg).connect(bus); hiss.start();
          const cr = this.src(this.noiseBuffer('crackle')); const cbp = ctx.createBiquadFilter(); cbp.type = 'highpass'; cbp.frequency.value = 1500; const cg = ctx.createGain(); cg.gain.value = 0.5;
          cr.connect(cbp).connect(cg).connect(bus); cr.start();
        }
        this.fadeTo(this.vol(), 1.2);
      }, this.nodes.length ? 260 : 0);
    },
    vol() { const v = state.settings.sound.volume; return v * v * 0.9; },
    fadeTo(v, s) { if (!this.ctx) return; const g = this.master.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(v, t + s); },
    stop() { if (!this.ctx) return; this.current = null; this.fadeTo(0, 0.4); setTimeout(() => { if (!this.current) this.stopNodes(); }, 450); },
    setVolume() { if (this.ctx && this.current) this.fadeTo(this.vol(), 0.1); },
    chime() {
      if (!state.settings.sound.chime || !this.unlock()) return;
      const ctx = this.ctx, t = ctx.currentTime + 0.02;
      [[880, 0], [1318.5, 0.18], [1760, 0.36]].forEach(([f, d]) => {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.22, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.6);
        o.connect(g).connect(ctx.destination); o.start(t + d); o.stop(t + d + 1.7);
      });
    },
  };
  // Unlock audio on the first tap / click (needed on mobile Safari / Chrome).
  const firstGesture = () => {
    Sound.unlock();
    if (state.settings.sound.playing && !Sound.current) Sound.play(state.settings.sound.type);
    window.removeEventListener('pointerdown', firstGesture, true);
    window.removeEventListener('keydown', firstGesture, true);
  };
  window.addEventListener('pointerdown', firstGesture, true);
  window.addEventListener('keydown', firstGesture, true);

  /* ------------------------------------------------------------------------
     6. UI helpers: toast, tooltip, popover, modal
     ------------------------------------------------------------------------ */
  const ICONS = {
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    flame: '<svg viewBox="0 0 24 24"><path d="M12 2.2c.9 3.3 5.9 5.6 5.9 11a5.9 5.9 0 0 1-11.8 0c0-2.5 1.3-4 2.5-5.1.2 1.7 1.1 2.7 2.2 3-.5-3.4.3-6.3 1.2-8.9Z"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    trophy: '<svg viewBox="0 0 24 24"><path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };
  // glyphs drawn inside hexagons (viewBox 0 0 100 110, centred at 50,55)
  const GLYPHS = {
    book: '<path d="M30 40c7-3 14-3 20 2 6-5 13-5 20-2v32c-7-3-14-3-20 2-6-5-13-5-20-2Z M50 42v32" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>',
    flame: '<path d="M50 30c2 8 14 13 14 26a14 14 0 0 1-28 0c0-6 3-9.5 6-12 .5 4 2.6 6.4 5.2 7.2C46 43 48 36 50 30Z" fill="currentColor"/>',
    clock: '<circle cx="50" cy="55" r="18" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M50 45v11l7 5" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
    target: '<circle cx="50" cy="55" r="18" fill="none" stroke="currentColor" stroke-width="4.5"/><circle cx="50" cy="55" r="8" fill="none" stroke="currentColor" stroke-width="4.5"/><circle cx="50" cy="55" r="2.5" fill="currentColor"/>',
    calendar: '<rect x="32" y="40" width="36" height="32" rx="5" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M32 50h36M41 35v9M59 35v9" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
    sun: '<circle cx="50" cy="55" r="9" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M50 36v5M50 69v5M31 55h5M64 55h5M37 42l3.5 3.5M59.5 64.5 63 68M37 68l3.5-3.5M59.5 45.5 63 42" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
    moon: '<path d="M60 66a17 17 0 1 1-6-30 13 13 0 0 0 6 30Z" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/>',
    tomato: '<circle cx="50" cy="58" r="15" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M44 41c3 1 4.5 2.5 6 2.5S53 42 56 41M50 43.5V37" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
    tag: '<path d="M33 40h17l18 18-15 15-20-18Z" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/><circle cx="42" cy="49" r="3" fill="currentColor"/>',
    hash: '<path d="M43 37 39 73M61 37l-4 36M33 49h36M31 61h36" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
    lock: '<rect x="37" y="51" width="26" height="20" rx="4" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M42 51v-6a8 8 0 0 1 16 0v6" fill="none" stroke="currentColor" stroke-width="4.5"/>',
    check: '<path d="m35 56 10 10 21-22" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
    pen: '<path d="M34 73h9l22-22-9-9-22 22v9Z M52 46l9 9" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>',
    compass: '<circle cx="50" cy="55" r="18" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="m58 47-5 11-11 5 5-11Z" fill="currentColor"/>',
    bolt: '<path d="M54 35 38 58h11l-3 17 16-23H51Z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    return: '<path d="M40 46h16a11 11 0 0 1 0 22H42 M46 38l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
    star: '<path d="m50 36 5.5 11.5 12.5 1.7-9 8.8 2.2 12.5L50 64.6l-11.2 5.9L41 58l-9-8.8 12.5-1.7Z" fill="currentColor"/>',
  };
  let hexId = 0;
  function hexSVG({ state: st = 'locked', glyph = 'book' } = {}) {
    const id = 'hx' + (++hexId);
    const pts = '50,3 95,28 95,82 50,107 5,82 5,28';
    let fill, stroke, color, dash = '';
    if (st === 'unlocked') { fill = `url(#${id})`; stroke = 'var(--accent-2)'; color = '#1a0d03'; }
    else if (st === 'next') { fill = 'var(--surface-3)'; stroke = 'var(--accent)'; color = 'var(--accent)'; }
    else { fill = 'var(--surface-3)'; stroke = 'var(--line-2)'; color = 'var(--muted-2)'; dash = ''; }
    return `<svg viewBox="0 0 100 110" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent-2)"/><stop offset="1" stop-color="var(--accent)"/></linearGradient></defs>
      <polygon points="${pts}" style="fill:${fill};stroke:${stroke}" stroke-width="${st === 'next' ? 4 : 3}" stroke-linejoin="round" ${dash}/>
      <g style="color:${color}">${GLYPHS[glyph] || ''}</g></svg>`;
  }

  function toast(html, icon = 'info') {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span class="t-ico">${ICONS[icon] || ICONS.info}</span><span>${html}</span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 3200);
  }

  const tip = $('#tooltip');
  let tipTimer = 0;
  function showTip(target) {
    const text = target.getAttribute('data-tip');
    if (!text) return;
    tip.textContent = text;
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    let x = r.left + r.width / 2;
    const w = tip.offsetWidth;
    x = clamp(x, w / 2 + 8, window.innerWidth - w / 2 - 8);
    tip.style.left = x + 'px';
    tip.style.top = Math.max(r.top, w ? 40 : 40) + 'px';
  }
  document.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); else tip.hidden = true; });
  document.addEventListener('touchstart', (e) => {
    const t = e.target.closest('[data-tip]');
    if (t) { showTip(t); clearTimeout(tipTimer); tipTimer = setTimeout(() => { tip.hidden = true; }, 1800); }
  }, { passive: true });
  window.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true, capture: true });

  const pop = $('#popover');
  let popAnchor = null, popRender = null;
  function openPopover(anchor, render) {
    if (popAnchor === anchor && !pop.hidden) { closePopover(); return; }
    popAnchor = anchor; popRender = render;
    render(pop);
    pop.hidden = false;
    placePopover();
  }
  function refreshPopover() { if (!pop.hidden && popRender) { popRender(pop); placePopover(); } }
  function placePopover() {
    if (!popAnchor) return;
    const r = popAnchor.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let x = r.left + r.width / 2 - w / 2;
    x = clamp(x, 12, window.innerWidth - w - 12);
    let y = r.bottom + 10;
    if (y + h > window.innerHeight - 12 && r.top - h - 10 > 12) y = r.top - h - 10;
    pop.style.left = x + 'px'; pop.style.top = Math.max(12, y) + 'px';
  }
  function closePopover() { pop.hidden = true; popAnchor = null; popRender = null; $$('.dock-btn.on').forEach((b) => { if (b.id !== 'dockFull') b.classList.remove('on'); }); }
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) closePopover();
    if (!e.target.closest('.nav-dd')) closeNavMenu();
  });
  window.addEventListener('resize', () => { placePopover(); });

  const modal = $('#modal'), modalCard = $('#modalCard');
  function openModal(html, onMount) {
    modalCard.innerHTML = html;
    modal.hidden = false;
    onMount && onMount(modalCard);
    const f = modalCard.querySelector('input, select, textarea, button');
    f && f.focus({ preventScroll: true });
  }
  function closeModal() { modal.hidden = true; modalCard.innerHTML = ''; }
  modal.addEventListener('pointerdown', (e) => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!modal.hidden) closeModal(); else if (!pop.hidden) closePopover(); else if (!$('#tasksDrawer').hidden) closeDrawer(); closeNavMenu(); }
  });

  /* ------------------------------------------------------------------------
     7. Flip tile component
     ------------------------------------------------------------------------ */
  class Flip {
    constructor(el) {
      this.el = el; this.v = null;
      el.innerHTML = '<div class="half top"><span></span></div><div class="half bottom"><span></span></div><div class="flap ftop"><span></span></div><div class="flap fbottom"><span></span></div><i class="plain"></i>';
      [this.top, this.bottom, this.ftop, this.fbottom] = $$('span', el);
      this.plain = el.querySelector('.plain');
    }
    set(v, animate = true) {
      v = String(v);
      if (v === this.v) return;
      const old = this.v; this.v = v;
      this.plain.textContent = v;
      if (document.body.classList.contains('plain-digits')) {
        this.top.textContent = this.bottom.textContent = this.ftop.textContent = this.fbottom.textContent = v;
        this.el.classList.remove('anim');
        if (old !== null && animate && !reducedMotion && !document.hidden) { this.plain.classList.remove('tick'); void this.plain.offsetWidth; this.plain.classList.add('tick'); }
        return;
      }
      if (old === null || !animate || reducedMotion || document.hidden || !this.el.offsetParent) {
        this.top.textContent = this.bottom.textContent = this.ftop.textContent = this.fbottom.textContent = v;
        this.el.classList.remove('anim');
        return;
      }
      this.top.textContent = v; this.ftop.textContent = old; this.fbottom.textContent = v; this.bottom.textContent = old;
      this.el.classList.remove('anim'); void this.el.offsetWidth; this.el.classList.add('anim');
      clearTimeout(this.t);
      this.t = setTimeout(() => { this.bottom.textContent = v; this.el.classList.remove('anim'); }, 540);
    }
  }
  const flips = {};
  ['tmH', 'tmM', 'tmS', 'clkH', 'clkM', 'clkS', 'pomH', 'pomM', 'pomS', 'swH', 'swM', 'swS'].forEach((id) => { flips[id] = new Flip(document.getElementById(id)); });

  /* ------------------------------------------------------------------------
     8. Timer engine (Timer, Pomodoro, Stopwatch)
     ------------------------------------------------------------------------ */
  const defaultRuns = () => ({
    timer: { running: false, startedAt: 0, acc: 0, planned: 25 * 60e3, sessionStart: 0 },
    pomodoro: { running: false, startedAt: 0, acc: 0, phase: 'focus', count: 0, day: todayKey(), sessionStart: 0 },
    stopwatch: { running: false, startedAt: 0, acc: 0, sessionStart: 0, chimed: 0 },
  });
  let runs;
  try { runs = Object.assign(defaultRuns(), JSON.parse(localStorage.getItem(RUNS_KEY)) || {}); } catch (e) { runs = defaultRuns(); }
  const saveRuns = () => { try { localStorage.setItem(RUNS_KEY, JSON.stringify(runs)); } catch (e) { /* ignore */ } };
  const elapsed = (r, now = Date.now()) => r.acc + (r.running ? now - r.startedAt : 0);
  const anyRunning = () => runs.timer.running || runs.pomodoro.running || runs.stopwatch.running;
  const phaseMs = (phase) => state.settings.pomo[phase] * 60e3;

  // What the Pomodoro shows. Separate: the current phase counts down on its own.
  // Combined: focus and the break after it are one countdown (50 + 10 reads as 1 hour).
  // This only changes the display. Phases still run and save one at a time.
  function pomoShown() {
    const r = runs.pomodoro, p = state.settings.pomo, isFocus = r.phase === 'focus';
    const dur = phaseMs(r.phase), e = Math.min(elapsed(r), dur);
    const combined = p.view === 'combined';
    const brk = isFocus ? ((r.count + 1) % p.longEvery === 0 ? 'long' : 'short') : r.phase;
    const focusMs = phaseMs('focus'), breakMs = phaseMs(brk);
    return {
      combined, isFocus, brk, focusMs, breakMs, elapsedMs: e, phaseLeft: dur - e,
      sec: Math.ceil((dur - e + (combined && isFocus ? breakMs : 0)) / 1000),
      hours: combined && focusMs + breakMs >= 3600e3,
    };
  }

  function startRun(mode) {
    for (const m of ['timer', 'pomodoro', 'stopwatch']) if (m !== mode && runs[m].running) pauseRun(m);
    const r = runs[mode], now = Date.now();
    r.running = true; r.startedAt = now;
    if (!r.sessionStart) r.sessionStart = now;
    Sound.unlock();
    afterRunChange();
  }
  function pauseRun(mode) {
    const r = runs[mode];
    if (!r.running) return;
    r.acc += Date.now() - r.startedAt; r.running = false; r.startedAt = 0;
    afterRunChange();
  }
  function clearRun(r) { r.running = false; r.acc = 0; r.startedAt = 0; r.sessionStart = 0; if ('chimed' in r) r.chimed = 0; }
  function afterRunChange() { saveRuns(); scheduleCompletion(); ensureTicker(); updateWakeLock(); renderAll(); }

  function addSession({ start, end, dur, planned, mode, subject }) {
    state.sessions.push({ id: uid(), start: Math.round(start), end: Math.round(end), dur: Math.round(dur), planned: planned ? Math.round(planned) : null, subject: subject ?? state.currentLabel ?? '', notes: '', mode });
    onDataChange();
  }
  function saveRun(mode, durMs, plannedMs, endTs) {
    const r = runs[mode];
    if (durMs < MIN_SAVE_MS) return false;
    addSession({ start: r.sessionStart || endTs - durMs, end: endTs, dur: durMs / 1000, planned: plannedMs ? plannedMs / 1000 : null, mode });
    return true;
  }

  // Timer mode
  function timerPrimary() {
    const r = runs.timer;
    if (r.running) pauseRun('timer'); else startRun('timer');
  }
  function timerReset() {
    const r = runs.timer, e = Math.min(elapsed(r), r.planned);
    const saved = saveRun('timer', e, r.planned, Date.now());
    clearRun(r); afterRunChange();
    toast(saved ? `Saved ${fmtHM(e / 1000)} partial session` : 'Timer reset');
  }
  function completeTimer(endTs) {
    const r = runs.timer;
    saveRun('timer', r.planned, r.planned, endTs);
    clearRun(r);
    Sound.chime();
    toast(`Timer complete · ${fmtHM(r.planned / 1000)} saved`, 'check');
    notify('Timer complete', `${fmtHM(r.planned / 1000)} of focus saved.`);
    const cd = $('#cdDisplay'); cd.classList.add('done'); setTimeout(() => cd.classList.remove('done'), 2500);
    afterRunChange();
  }
  function setTimerDuration(ms) {
    const r = runs.timer;
    if (r.running || r.acc > 0) { toast('Reset the timer first to change its duration'); return; }
    r.planned = clamp(Math.round(ms), 60e3, 24 * 3600e3 - 1000);
    saveRuns(); renderTimer();
  }

  // Pomodoro mode
  function pomoDayCheck() {
    const r = runs.pomodoro;
    if (r.day !== todayKey() && !r.running && r.acc === 0) { r.day = todayKey(); r.count = 0; r.phase = 'focus'; saveRuns(); }
  }
  function nextPhaseAfter(r, focusDone) {
    if (r.phase === 'focus') return (focusDone && r.count % state.settings.pomo.longEvery === 0) ? 'long' : 'short';
    return 'focus';
  }
  function completePhase(endTs) {
    const r = runs.pomodoro, dur = phaseMs(r.phase);
    const wasFocus = r.phase === 'focus';
    if (wasFocus) { saveRun('pomodoro', dur, dur, endTs); r.count++; }
    const next = nextPhaseAfter(r, wasFocus);
    clearRun(r); r.phase = next; r.day = todayKey();
    Sound.chime();
    const msg = wasFocus ? `Focus block done. Time for a ${next === 'long' ? 'long ' : ''}break.` : 'Break over. Back to focus.';
    toast(msg, wasFocus ? 'check' : 'info');
    notify(wasFocus ? 'Focus complete' : 'Break over', msg);
    const auto = next === 'focus' ? state.settings.pomo.autoFocus : state.settings.pomo.autoBreak;
    if (auto) startRun('pomodoro'); else afterRunChange();
  }
  function pomoSkip() {
    const r = runs.pomodoro;
    const wasRunning = r.running;
    if (r.phase === 'focus') {
      const e = Math.min(elapsed(r), phaseMs('focus'));
      if (saveRun('pomodoro', e, phaseMs('focus'), Date.now())) toast(`Saved ${fmtHM(e / 1000)} partial focus`);
    }
    const next = r.phase === 'focus' ? 'short' : 'focus';
    clearRun(r); r.phase = next;
    if (wasRunning) startRun('pomodoro'); else afterRunChange();
  }
  function pomoReset() {
    const r = runs.pomodoro;
    if (r.phase === 'focus') {
      const e = Math.min(elapsed(r), phaseMs('focus'));
      if (saveRun('pomodoro', e, phaseMs('focus'), Date.now())) toast(`Saved ${fmtHM(e / 1000)} partial focus`);
    }
    if (!r.running && r.acc === 0) { r.phase = 'focus'; r.count = 0; toast('Pomodoro cycle reset'); }
    clearRun(r); afterRunChange();
  }

  // Stopwatch
  function swFinish() {
    const r = runs.stopwatch, e = elapsed(r);
    const saved = saveRun('stopwatch', e, null, Date.now());
    clearRun(r); afterRunChange();
    toast(saved ? `Saved ${fmtHM(e / 1000)} session` : 'Under a minute, so nothing was saved');
  }

  // Live study time not yet saved (shown in the goal bar and streak flame)
  function liveSec(now = Date.now()) {
    let ms = 0;
    const t = runs.timer, p = runs.pomodoro, s = runs.stopwatch;
    if (t.running || t.acc) ms += Math.min(elapsed(t, now), t.planned);
    if (p.phase === 'focus' && (p.running || p.acc)) ms += Math.min(elapsed(p, now), phaseMs('focus'));
    if (s.running || s.acc) ms += elapsed(s, now);
    return ms / 1000;
  }

  // Ticker: fast when visible, slow when hidden, stopped when idle.
  let tickHandle = 0, tickRate = 0, completionTimer = 0, lastDay = todayKey();
  function needsTick() {
    if (anyRunning()) return true;
    if (document.hidden) return false;
    return (currentView === 'timer' && state.settings.mode === 'clock') || miniOpen;
  }
  function ensureTicker() {
    const want = needsTick() ? (document.hidden ? 1000 : 250) : 0;
    if (want === tickRate) return;
    clearInterval(tickHandle); tickHandle = 0; tickRate = want;
    if (want) tickHandle = setInterval(tick, want);
  }
  function scheduleCompletion() {
    clearTimeout(completionTimer);
    let soonest = Infinity;
    const t = runs.timer, p = runs.pomodoro;
    if (t.running) soonest = Math.min(soonest, t.planned - elapsed(t));
    if (p.running) soonest = Math.min(soonest, phaseMs(p.phase) - elapsed(p));
    if (soonest < Infinity) completionTimer = setTimeout(tick, Math.max(0, soonest) + 30);
  }
  function tick() {
    const now = Date.now();
    const t = runs.timer, p = runs.pomodoro, s = runs.stopwatch;
    if (t.running && elapsed(t, now) >= t.planned) completeTimer(t.startedAt + (t.planned - t.acc));
    if (p.running && elapsed(p, now) >= phaseMs(p.phase)) completePhase(p.startedAt + (phaseMs(p.phase) - p.acc));
    if (s.running && state.settings.stopwatch.chimeEvery) {
      const n = Math.floor(elapsed(s, now) / (state.settings.stopwatch.chimeEvery * 60e3));
      if (n > (s.chimed || 0)) { s.chimed = n; saveRuns(); Sound.chime(); toast(`${n * state.settings.stopwatch.chimeEvery} minutes on the stopwatch`); }
    }
    if (todayKey() !== lastDay) { lastDay = todayKey(); pomoDayCheck(); onDataChange(); }
    updateTitle();
    if (document.hidden) return;
    renderLive();
  }
  document.addEventListener('visibilitychange', () => {
    ensureTicker();
    if (!document.hidden) { tick(); renderAll(); updateWakeLock(); }
  });

  // Wake lock keeps screens on while a timer runs (where supported).
  let wakeLock = null;
  async function updateWakeLock() {
    const want = state.settings.style.wakeLock && anyRunning() && !document.hidden;
    try {
      if (want && !wakeLock && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; }
  }

  function notify(title, body) {
    if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then((r) => r.showNotification(title, { body, icon: 'icons/icon-192.png', tag: 'ember' }));
      else new Notification(title, { body, icon: 'icons/icon-192.png' });
    } catch (e) { /* ignore */ }
  }
  function askNotifyOnce() {
    if ('Notification' in window && Notification.permission === 'default' && !state.askedNotify) {
      state.askedNotify = true; saveState();
      Notification.requestPermission().catch(() => {});
    }
  }

  /* ------------------------------------------------------------------------
     9. Rendering: header, timer tab, goal bar
     ------------------------------------------------------------------------ */
  let currentView = 'timer';
  let lastBanked = null, lastStreakVer = -1;

  function renderHeader(force = false) {
    const live = liveSec();
    const thr = state.settings.streakMin * 60;
    const banked = daySec(todayKey()) + live >= thr;
    if (!force && banked === lastBanked && lastStreakVer === dataVersion) return;
    lastBanked = banked; lastStreakVer = dataVersion;
    const sk = streakInfo(live);
    $('#streakChip').classList.toggle('lit', sk.todayBanked);
    $('#streakCount').textContent = sk.current;
    $('#streakChip').setAttribute('aria-label', `${sk.current} day streak${sk.todayBanked ? ', today banked' : ', today not banked yet'}`);
    $('#streakChip').title = sk.todayBanked ? `${sk.current}-day streak · Today is banked` : `${sk.current}-day streak · Study ${fmtHM(Math.max(0, thr - daySec(todayKey()) - live))} more to bank today`;
    if (banked && lastBanked !== null && force === false) { /* noop */ }
  }
  function renderAvatar() {
    const n = (state.settings.name || '').trim();
    const initials = n ? n.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() : '?';
    $('#avatarInitials').textContent = initials;
  }

  function renderModeSwitch() {
    document.body.classList.toggle('is-running', anyRunning());
    $$('#modeSwitch .pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.settings.mode);
      b.setAttribute('aria-selected', b.dataset.mode === state.settings.mode);
      if (runs[b.dataset.mode]) b.classList.toggle('running', runs[b.dataset.mode].running);
    });
    $$('.stage .panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === state.settings.mode));
  }

  function renderTimer() {
    const r = runs.timer;
    const e = Math.min(elapsed(r), r.planned);
    const rem = Math.ceil((r.planned - e) / 1000);
    const h = Math.floor(rem / 3600), m = Math.floor((rem % 3600) / 60), s = rem % 60;
    $('#cdH').textContent = pad(h); $('#cdM').textContent = pad(m); $('#cdS').textContent = pad(s);
    flips.tmH.set(pad(h)); flips.tmM.set(pad(m)); flips.tmS.set(pad(s));
    $('#cdDisplay').classList.toggle('running', r.running);
    $('#cdBar').style.transform = `scaleX(${r.planned ? e / r.planned : 0})`;
    const idle = !r.running && r.acc === 0;
    $('#tStart').textContent = r.running ? 'Pause' : idle ? 'Start Timer' : 'Resume';
    $('#tReset').hidden = idle;
    const pm = Math.round(r.planned / 60e3);
    $$('#presets .pill').forEach((b) => b.classList.toggle('active', Number(b.dataset.preset) === pm && r.planned % 60e3 === 0));
  }

  function renderClock() {
    const d = new Date();
    let h = d.getHours();
    const c24 = state.settings.clock24;
    const ampm = h >= 12 ? 'PM' : 'AM';
    if (!c24) h = h % 12 || 12;
    flips.clkH.set(pad(h)); flips.clkM.set(pad(d.getMinutes())); flips.clkS.set(pad(d.getSeconds()));
    const ap = $('#clkAmPm'); ap.hidden = c24; ap.textContent = ampm;
    $('#clkDate').textContent = fmtDateLong(d);
    $$('#clkFmt button').forEach((b) => b.classList.toggle('active', (b.dataset.fmt === '24') === c24));
  }

  function renderPomodoro() {
    pomoDayCheck();
    const r = runs.pomodoro, v = pomoShown(), { isFocus, elapsedMs: e, sec: rem } = v;
    const panel = $('#pomoPanel');
    panel.classList.toggle('combined', v.combined);
    panel.classList.toggle('on-break', !isFocus);
    panel.classList.toggle('has-hours', v.hours);
    flips.pomH.set(pad(Math.floor(rem / 3600)));
    flips.pomM.set(pad(Math.floor((v.hours ? rem % 3600 : rem) / 60))); flips.pomS.set(pad(rem % 60));
    $('#pomoBar').style.gridTemplateColumns = `${v.focusMs}fr ${v.breakMs}fr`;
    $('#pomoBarFocus').style.transform = `scaleX(${isFocus ? e / v.focusMs : 1})`;
    $('#pomoBarBreak').style.transform = `scaleX(${isFocus ? 0 : e / v.breakMs})`;
    $$('#pomoView button').forEach((b) => { const on = (b.dataset.pomoview === 'combined') === v.combined; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    const sp = $('#pomoStatus');
    sp.className = 'status-pill' + (isFocus ? '' : ' break') + (r.running ? ' live' : '');
    sp.querySelector('b').textContent = isFocus ? 'Focus Time' : r.phase === 'long' ? 'Long Break' : 'Short Break';
    $('#pomoCount').textContent = `Session ${isFocus ? r.count + 1 : Math.max(1, r.count)}`;
    const idle = !r.running && r.acc === 0;
    $('#pStart').textContent = r.running ? 'Pause' : idle ? 'Start' : 'Resume';
    // focused today = saved pomodoro sessions today + live focus
    const tk = todayKey();
    let sec = 0;
    for (const s of state.sessions) if (s.mode === 'pomodoro' && dk(s.start) === tk) sec += s.dur;
    if (isFocus) sec += e / 1000;
    sec = Math.floor(sec);
    const brkName = v.brk === 'long' ? 'Long break' : 'Break';
    const next = !isFocus ? 'Next: Focus' : v.combined ? `${brkName} in ${fmtHM(Math.ceil(v.phaseLeft / 60e3) * 60)}` : `Next: ${brkName}`;
    $('#pomoFoot').textContent = `${Math.floor(sec / 60)}m ${sec % 60}s focused today · ${next}`;
  }

  function renderStopwatch() {
    const r = runs.stopwatch, e = Math.floor(elapsed(r) / 1000);
    flips.swH.set(pad(Math.min(99, Math.floor(e / 3600)))); flips.swM.set(pad(Math.floor((e % 3600) / 60))); flips.swS.set(pad(e % 60));
    const idle = !r.running && r.acc === 0;
    $('#swStart').textContent = r.running ? 'Pause' : idle ? 'Start' : 'Resume';
    $('#swReset').hidden = idle;
    const st = $('#swStatus');
    st.className = 'status-pill' + (r.running ? ' live' : idle ? ' idle' : ' break');
    st.querySelector('b').textContent = r.running ? 'Running' : idle ? 'Ready' : 'Paused';
  }

  function renderGoal() {
    const goal = state.settings.dailyGoalMin * 60;
    const done = daySec(todayKey()) + liveSec();
    const frac = goal ? clamp(done / goal, 0, 1) : 0;
    $('#goalFill').style.transform = `scaleX(${frac})`;
    $('#goalTrack').classList.toggle('done', frac >= 1);
    $('#goalTrack').setAttribute('aria-valuenow', Math.round(frac * 100));
    const s = Math.floor(done), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    $('#goalElapsed').textContent = `${pad(h)}h ${pad(m)}m elapsed`;
    $('#goalRemain').textContent = frac >= 1 ? 'Goal reached' : `${fmtHM(goal - done).replace(/^(\d+)m$/, '0h $1m')} remaining`;
    $('#goalLabel').textContent = fmtHM(goal).replace(/^(\d+)m$/, '0h $1m');
  }

  function renderLabelPickers() {
    const cur = state.currentLabel;
    const lab = state.labels.find((l) => l.name === cur);
    $$('[data-labelpick]').forEach((el) => {
      el.classList.toggle('has', !!cur);
      el.setAttribute('role', 'button'); el.tabIndex = 0;
      el.innerHTML = cur
        ? `<i class="dot" style="background:${esc(lab ? lab.color : '#9aa0a6')}"></i>${esc(cur)}`
        : `<svg viewBox="0 0 24 24" class="ico"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Create your label`;
    });
  }

  function renderMini() {
    if (!miniOpen) return;
    const mode = activeMode();
    const doc = miniDoc();
    let txt = '--:--';
    if (mode === 'timer') { const r = runs.timer; const rem = Math.ceil((r.planned - Math.min(elapsed(r), r.planned)) / 1000); txt = fmtClock(rem); }
    else if (mode === 'pomodoro') txt = fmtClock(pomoShown().sec);
    else if (mode === 'stopwatch') txt = fmtClock(Math.floor(elapsed(runs.stopwatch) / 1000));
    else { const d = new Date(); txt = state.settings.clock24 ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getHours() % 12 || 12}:${pad(d.getMinutes())}`; }
    doc.getElementById('miniTime').textContent = txt;
    const tint = mode === 'pomodoro' && state.settings.pomo.view === 'combined';
    miniEl.classList.toggle('combined', tint);
    miniEl.classList.toggle('on-break', tint && runs.pomodoro.phase !== 'focus');
    const lbl = mode === 'pomodoro' ? (runs.pomodoro.phase === 'focus' ? 'Focus' : 'Break') : MODE_NAMES[mode];
    doc.getElementById('miniLabel').textContent = state.currentLabel && mode !== 'clock' ? `${lbl} · ${state.currentLabel}` : lbl;
    const tg = doc.getElementById('miniToggle');
    tg.hidden = mode === 'clock';
    const r = runs[mode];
    if (r) tg.textContent = r.running ? 'Pause' : (r.acc ? 'Resume' : 'Start');
  }
  const fmtClock = (sec) => { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`; };
  function activeMode() {
    for (const m of ['timer', 'pomodoro', 'stopwatch']) if (runs[m].running) return m;
    return state.settings.mode;
  }

  function updateTitle() {
    const m = ['timer', 'pomodoro', 'stopwatch'].find((k) => runs[k].running);
    if (!m) { document.title = 'Ember · Study Timer'; return; }
    let sec;
    if (m === 'timer') sec = Math.ceil((runs.timer.planned - elapsed(runs.timer)) / 1000);
    else if (m === 'pomodoro') sec = pomoShown().sec;
    else sec = Math.floor(elapsed(runs.stopwatch) / 1000);
    document.title = `${fmtClock(Math.max(0, sec))} · ${state.currentLabel || MODE_NAMES[m]} — Ember`;
  }

  function renderLive() {
    if (currentView === 'timer') {
      const m = state.settings.mode;
      if (m === 'timer') renderTimer();
      else if (m === 'clock') renderClock();
      else if (m === 'pomodoro') renderPomodoro();
      else renderStopwatch();
      renderGoal();
    }
    renderHeader();
    renderMini();
    if (document.body.classList.contains('is-full')) { renderFullDate(); renderFullCtrl(); }
  }
  function renderAll() {
    if (document.body.classList.contains('is-full')) renderFullCtrl();
    renderModeSwitch();
    renderTimer(); renderClock(); renderPomodoro(); renderStopwatch();
    renderGoal(); renderHeader(true); renderAvatar(); renderLabelPickers(); renderMini(); renderTaskBadge(); updateTitle();
  }

  function onDataChange() {
    dataVersion++;
    checkAchievements();
    saveState();
    renderGoal(); renderHeader(true);
    if (currentView === 'progress') renderProgress();
    if (currentView === 'timer' && state.settings.mode === 'pomodoro') renderPomodoro();
  }

  /* ------------------------------------------------------------------------
     10. Progress tab
     ------------------------------------------------------------------------ */
  const ui = { range: 14, year: new Date().getFullYear(), selDay: todayKey(), search: '', subj: '__all', editId: null, delId: null, limit: 60 };

  function greeting() {
    const h = new Date().getHours();
    const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return `${part}, ${state.settings.name || 'there'}`;
  }

  function renderProgress() {
    $('#greeting').textContent = greeting();
    $('#todayDate').textContent = fmtDateLong(new Date());
    const sub = state.settings.progressSub;
    $$('#progSwitch .pill').forEach((b) => { b.classList.toggle('active', b.dataset.sub === sub); b.setAttribute('aria-selected', b.dataset.sub === sub); });
    $$('#progressMenu button').forEach((b) => b.classList.toggle('active', b.dataset.goto === sub));
    $$('#view-progress .sub').forEach((s) => s.classList.toggle('active', s.id === 'sub-' + sub));
    if (sub === 'dashboard') renderDashboard();
    else if (sub === 'sessions') renderSessions();
    else renderAchievements();
  }

  function barsHTML(items, cls = '') {
    const max = Math.max(1, ...items.map((i) => i.value));
    return `<div class="bars ${cls}" style="--gap:${items.length > 40 ? 2 : items.length > 20 ? 4 : 8}px">` + items.map((i) =>
      `<div class="bar ${i.hl ? 'hl-' + i.hl : ''}" data-tip="${esc(i.tip)}"><i style="height:${Math.max(2, (i.value / max) * 100)}%"></i><small>${esc(i.label || '')}</small></div>`
    ).join('') + '</div>';
  }

  function renderDashboard() {
    const el = $('#sub-dashboard');
    const today = startOfDay(), tk = todayKey(), st = stats();
    const todaySec = daySec(tk), yestSec = daySec(dk(addDays(today, -1)));
    const weekStart = addDays(today, -today.getDay());
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const tomorrow = addDays(today, 1);
    const wk = rangeTotals(weekStart, tomorrow), mo = rangeTotals(monthStart, tomorrow);
    const avg = st.count ? st.total / st.count : 0;
    const sk = streakInfo(0);

    // 7-day strip (Sun..Sat of current week)
    const days = [];
    for (let i = 0; i < 7; i++) { const d = addDays(weekStart, i); const k = dk(d); days.push({ d, k, done: sk.banked(k), today: k === tk, future: d > today }); }
    let links = '';
    for (let i = 0; i < 6; i++) if (days[i].done && days[i + 1].done) links += `<span class="wd-link" style="left:${(i + 0.5) / 7 * 100}%;width:${100 / 7}%"></span>`;
    const weekHTML = days.map((x) => {
      const cls = ['wd', x.done && 'done', x.today && 'today', x.future && 'future', x.today && x.done && 'flame'].filter(Boolean).join(' ');
      const inner = x.today && x.done ? ICONS.flame : x.done ? ICONS.check : '';
      return `<div class="${cls}" data-tip="${esc(fmtDateShort(x.d))}: ${esc(daySec(x.k) ? fmtHM(daySec(x.k)) : 'No study time')}"><span class="wd-dot">${inner}</span><small>${WD_SHORT[x.d.getDay()]}</small></div>`;
    }).join('');

    // Milestones
    const MS = [3, 7, 14, 30, 60];
    const next = MS.find((m) => m > sk.current);
    // evenly spaced nodes; progress interpolated between neighbouring milestones
    const pos = (v) => {
      const pts = [0, ...MS];
      if (v >= 60) return 100;
      let i = 0; while (v >= pts[i + 1]) i++;
      return ((i + (v - pts[i]) / (pts[i + 1] - pts[i])) / MS.length) * 100;
    };
    const nodes = MS.map((m) => {
      const cls = sk.current >= m ? 'done' : m === next ? 'next' : '';
      return `<span class="mnode ${cls}" style="left:${pos(m)}%">${sk.current >= m ? ICONS.check : m}</span>`;
    }).join('');
    const remain = thrLeft(sk);
    const status = sk.todayBanked
      ? 'Today is banked. Your streak is safe.'
      : `Study <b>${fmtHM(remain)}</b> more today to ${sk.current ? 'keep your streak alive' : 'start a new streak'}. <span class="muted">(${state.settings.streakMin}m minimum)</span>`;

    // Study activity
    const N = ui.range;
    const act = [];
    let actTotal = 0;
    for (let i = N - 1; i >= 0; i--) {
      const d = addDays(today, -i), k = dk(d), v = daySec(k); actTotal += v;
      let label = '';
      if (i === 0) label = 'Today';
      else if (N === 7) label = WD_SHORT[d.getDay()];
      else if (N === 14) label = i % 2 === 0 ? String(d.getDate()) : '';
      else if (N === 30) label = i % 5 === 0 ? String(d.getDate()) : '';
      else label = i % 15 === 0 ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : '';
      if (N === 90 && i < 8 && i !== 0) label = '';
      act.push({ value: v, label, hl: i === 0 ? 'orange' : '', tip: `${fmtDateShort(d)}: ${v ? fmtHM(v) : 'No study time'}` });
    }

    // Month by month (last 12 months)
    const months = [];
    for (let i = 11; i >= 0; i--) {
      const a = new Date(today.getFullYear(), today.getMonth() - i, 1), b = new Date(a.getFullYear(), a.getMonth() + 1, 1);
      const v = rangeTotals(a, b).sec;
      months.push({ value: v, label: MONTHS[a.getMonth()], hl: i === 0 ? 'orange' : '', tip: `${MONTHS[a.getMonth()]} ${a.getFullYear()}: ${v ? fmtHM(v) : 'No study time'}` });
    }

    // Best days (average per weekday since first session)
    const sums = Array(7).fill(0), occ = Array(7).fill(0);
    if (st.count) {
      const first = startOfDay(Math.min(...state.sessions.map((s) => s.start)));
      for (let d = new Date(first); d <= today; d = addDays(d, 1)) { occ[d.getDay()]++; sums[d.getDay()] += daySec(dk(d)); }
    }
    const avgs = sums.map((s, i) => (occ[i] ? s / occ[i] : 0));
    const peak = avgs.indexOf(Math.max(...avgs));
    const bestItems = avgs.map((v, i) => ({ value: v, label: WD_SHORT[i], hl: st.count && i === peak ? 'white' : '', tip: `${WD_LONG[i]}: ${fmtHM(v)} on average` }));

    el.innerHTML = `
      <div class="card">
        <div class="hero-today">
          <span class="card-title">Today</span>
          <span class="big">${fmtHM(todaySec)}</span>
          <span class="cap">Yesterday was ${fmtHM(yestSec)}</span>
        </div>
        <div class="divider"></div>
        <div class="metrics">
          <div class="metric"><span class="lbl">This week</span><span class="val">${fmtHM(wk.sec)}</span><span class="sm">${wk.n} session${wk.n === 1 ? '' : 's'}</span></div>
          <div class="metric"><span class="lbl">This month</span><span class="val">${fmtHM(mo.sec)}</span><span class="sm">${mo.n} session${mo.n === 1 ? '' : 's'}</span></div>
          <div class="metric"><span class="lbl">All time</span><span class="val">${fmtHM(st.total)}</span><span class="sm">${st.count} session${st.count === 1 ? '' : 's'}</span></div>
          <div class="metric"><span class="lbl">Average session</span><span class="val">${fmtHM(avg)}</span><span class="sm">per session</span></div>
        </div>
      </div>

      <div class="card streak-card">
        <div class="streak-left ${sk.todayBanked ? 'lit' : ''}">
          <svg class="flame-big" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2c.9 3.3 5.9 5.6 5.9 11a5.9 5.9 0 0 1-11.8 0c0-2.5 1.3-4 2.5-5.1.2 1.7 1.1 2.7 2.2 3-.5-3.4.3-6.3 1.2-8.9Z"/></svg>
          <div><div class="streak-num">${sk.current}</div><div class="streak-sub">day streak</div><div class="streak-best">Best ${sk.best}</div></div>
        </div>
        <div>
          <div class="streak-status">${status}</div>
          <div class="week">${links}${weekHTML}</div>
          <div class="milestones-head"><span class="card-title">Next milestone</span><span class="cap">${next ? `<b style="color:var(--text)">${next - sk.current}</b> day${next - sk.current === 1 ? '' : 's'} to go` : 'All milestones reached'}</span></div>
          <div class="mtrack"><span class="mtrack-line"></span><span class="mtrack-fill" style="width:${pos(sk.current)}%"></span>${nodes}${sk.current < 60 && !MS.includes(sk.current) ? `<span class="mcur" style="left:${pos(sk.current)}%" data-tip="Day ${sk.current}"></span>` : ''}</div>
        </div>
      </div>

      <div class="card">
        <div class="chart-head">
          <div><span class="card-title">Study activity</span><div class="mid">${fmtHM(actTotal)}</div><div class="cap">in the last ${N} days</div></div>
          <div class="seg" id="rangeSeg">${[7, 14, 30, 90].map((n) => `<button type="button" data-range="${n}" class="${n === N ? 'active' : ''}">${n}D</button>`).join('')}</div>
        </div>
        ${barsHTML(act)}
      </div>

      <div class="two-col">
        <div class="card">
          <div class="chart-head"><div><span class="card-title">Month by month</span><div class="mid">${fmtHM(mo.sec)}</div><div class="cap">this month</div></div></div>
          ${barsHTML(months, 'short')}
        </div>
        <div class="card">
          <div class="chart-head"><div><span class="card-title">Best days</span><div class="mid">${fmtHM(avgs[peak] || 0)}</div><div class="cap">${st.count ? `on an average ${WD_LONG[peak]}` : 'No sessions yet'}</div></div></div>
          ${barsHTML(bestItems, 'short')}
        </div>
      </div>

      <div class="card" id="heatCard">${heatmapHTML()}</div>
    `;
    const sel = el.querySelector('.hm-cell.sel');
    if (sel) { const sc = el.querySelector('.hm-scroll'); sc.scrollLeft = Math.max(0, sel.offsetLeft - sc.clientWidth / 2); }
  }
  function thrLeft(sk) { return Math.max(0, sk.thr - daySec(todayKey())); }

  function heatmapHTML() {
    const st = stats();
    const cy = new Date().getFullYear();
    const years = new Set([cy]);
    state.sessions.forEach((s) => years.add(new Date(s.start).getFullYear()));
    const yrs = [...years].sort((a, b) => b - a);
    if (!years.has(ui.year)) ui.year = cy;
    const Y = ui.year;
    const jan1 = new Date(Y, 0, 1), dec31 = new Date(Y, 11, 31);
    const start = addDays(jan1, -jan1.getDay());
    let cells = '', col = 0, tot = 0, sess = 0, active = 0;
    const monthCols = {};
    const level = (sec) => (!sec ? 0 : sec < 1800 ? 1 : sec < 3600 ? 2 : sec < 7200 ? 3 : 4);
    for (let d = new Date(start), i = 0; d <= dec31 || d.getDay() !== 0; d = addDays(d, 1), i++) {
      col = Math.floor(i / 7);
      const inYear = d.getFullYear() === Y;
      const k = dk(d), e = st.byDay.get(k);
      const sec = e ? e.sec : 0;
      if (inYear) {
        if (d.getDate() === 1 && monthCols[d.getMonth()] === undefined) monthCols[d.getMonth()] = d.getDay() === 0 ? col : col + 1;
        if (sec) { tot += sec; sess += e.count; active++; }
      }
      const tipTxt = `${fmtDateShort(d)}: ${sec ? `${fmtHM(sec)} · ${e.count} session${e.count === 1 ? '' : 's'}` : 'No study time'}`;
      cells += `<span class="hm-cell l${level(sec)} ${inYear ? '' : 'out'} ${k === ui.selDay ? 'sel' : ''}" data-day="${k}" ${inYear ? `data-tip="${esc(tipTxt)}"` : ''}></span>`;
      if (i > 380) break;
    }
    monthCols[0] = 0;
    const step = 18; // cell 15 + gap 3
    const mLabels = [0, 3, 6, 9].map((m) => `<span style="left:${(monthCols[m] || 0) * step}px">${MONTHS[m]}</span>`).join('');
    const selD = parseDk(ui.selDay), selE = st.byDay.get(ui.selDay);
    const selTxt = selE ? `${fmtHM(selE.sec)} across ${selE.count} session${selE.count === 1 ? '' : 's'}` : 'No study time';
    return `
      <div class="hm-head">
        <div><span class="card-title">Heat map</span><div class="cap" style="margin-top:6px">${fmtHM(tot)} · ${sess} session${sess === 1 ? '' : 's'} · ${active} active day${active === 1 ? '' : 's'}</div></div>
        <select class="select" id="yearSel" aria-label="Year">${yrs.map((y) => `<option value="${y}" ${y === Y ? 'selected' : ''}>${y}</option>`).join('')}</select>
      </div>
      <div class="hm-scroll"><div class="hm">
        <div></div><div class="hm-months">${mLabels}</div>
        <div class="hm-days"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span></div>
        <div class="hm-grid" id="hmGrid">${cells}</div>
      </div></div>
      <div class="hm-foot">
        <span><b>${esc(fmtDateShort(selD))}</b>: ${esc(selTxt)}</span>
        <span class="legend">Less<span></span><i></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span></span>More</span>
      </div>`;
  }

  $('#sub-dashboard').addEventListener('click', (e) => {
    const r = e.target.closest('[data-range]');
    if (r) { ui.range = Number(r.dataset.range); renderDashboard(); return; }
    const c = e.target.closest('.hm-cell[data-day]');
    if (c && !c.classList.contains('out')) { ui.selDay = c.dataset.day; const sc = $('#heatCard .hm-scroll').scrollLeft; $('#heatCard').innerHTML = heatmapHTML(); $('#heatCard .hm-scroll').scrollLeft = sc; }
  });
  $('#sub-dashboard').addEventListener('change', (e) => {
    if (e.target.id === 'yearSel') {
      ui.year = Number(e.target.value);
      ui.selDay = ui.year === new Date().getFullYear() ? todayKey() : `${ui.year}-01-01`;
      $('#heatCard').innerHTML = heatmapHTML();
    }
  });

  // Sessions
  function sessionStatus(s) {
    if (!s.planned) return { pct: 100, complete: true };
    const pct = Math.min(100, Math.round((s.dur / s.planned) * 100));
    return { pct, complete: pct >= 99 };
  }
  function filteredSessions() {
    const q = ui.search.trim().toLowerCase();
    return state.sessions.filter((s) => {
      if (ui.subj === '__none' && s.subject) return false;
      if (ui.subj !== '__all' && ui.subj !== '__none' && s.subject !== ui.subj) return false;
      if (!q) return true;
      const d = new Date(s.start);
      const hay = [s.subject || 'no subject', s.notes, fmtDateTime(s.start), d.toLocaleDateString('en-US', { month: 'long' }), WD_LONG[d.getDay()], dk(s.start), MODE_NAMES[s.mode] || ''].join(' ').toLowerCase();
      return hay.includes(q);
    }).sort((a, b) => b.start - a.start);
  }
  function renderSessions() {
    const el = $('#sub-sessions');
    const subjects = [...new Set(state.sessions.map((s) => s.subject).filter(Boolean))].sort();
    if (!el.querySelector('.s-controls')) {
      el.innerHTML = `
        <div class="s-controls">
          <label class="search">${ICONS.search}<input type="search" id="sSearch" placeholder="Search subjects, notes, or dates" autocomplete="off"></label>
          <select class="select" id="sSubj" aria-label="Filter by subject"></select>
        </div>
        <div class="s-summary" id="sSummary"></div>
        <div class="s-list" id="sList"></div>`;
      $('#sSearch').addEventListener('input', (e) => { ui.search = e.target.value; ui.limit = 60; renderSessionList(); });
      $('#sSubj').addEventListener('change', (e) => { ui.subj = e.target.value; ui.limit = 60; renderSessionList(); });
    }
    if ($('#sSearch').value !== ui.search) $('#sSearch').value = ui.search;
    if (ui.subj !== '__all' && ui.subj !== '__none' && !subjects.includes(ui.subj)) ui.subj = '__all';
    $('#sSubj').innerHTML = `<option value="__all">All subjects</option>${subjects.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}<option value="__none">No subject</option>`;
    $('#sSubj').value = ui.subj;
    renderSessionList();
  }
  function renderSessionList() {
    const list = filteredSessions();
    const shown = list.slice(0, ui.limit);
    const total = list.reduce((a, s) => a + s.dur, 0);
    $('#sSummary').textContent = list.length ? `${list.length} session${list.length === 1 ? '' : 's'} · ${fmtHM(total)}` : '';
    if (!list.length) {
      $('#sList').innerHTML = `<div class="card empty">${state.sessions.length ? 'No sessions match your search.' : 'No sessions yet. Start a timer and your history will show up here.'}</div>`;
      return;
    }
    const tk = todayKey(), yk = dk(addDays(startOfDay(), -1));
    let html = '', lastDay = '';
    const labelColor = (n) => (state.labels.find((l) => l.name === n) || {}).color;
    for (const s of shown) {
      const k = dk(s.start);
      if (k !== lastDay) { lastDay = k; html += `<div class="s-day">${k === tk ? 'Today' : k === yk ? 'Yesterday' : esc(fmtDateShort(new Date(s.start)))}</div>`; }
      if (ui.editId === s.id) { html += editRowHTML(s); continue; }
      const st = sessionStatus(s);
      const dot = st.complete ? 'complete' : st.pct > 0 ? 'partial' : '';
      const col = labelColor(s.subject);
      html += `
        <div class="s-row" data-id="${s.id}">
          <span class="s-dot ${dot}"></span>
          <div class="s-main">
            <div class="s-title"><span class="tnum">${fmtHM(s.dur)}</span><span class="subj ${s.subject ? '' : 'none'}">${col ? `<i class="dot" style="display:inline-block;background:${esc(col)};margin-right:6px;vertical-align:1px"></i>` : ''}${esc(s.subject || 'No subject')}</span></div>
            <div class="s-meta">${esc(fmtDateTime(s.start))} · ${s.planned ? `${fmtHM(s.planned)} planned` : 'Open-ended'} · ${esc(MODE_NAMES[s.mode] || 'Timer')}</div>
            ${s.notes ? `<div class="s-notes">${esc(s.notes)}</div>` : ''}
          </div>
          <div class="s-right">
            ${ui.delId === s.id
              ? `<span class="s-confirm">Delete this session?<button class="btn danger sm" data-act="del-yes" type="button">Delete</button><button class="btn ghost sm" data-act="del-no" type="button">Cancel</button></span>`
              : `<span class="s-status ${st.complete ? 'complete' : ''}">${st.complete ? '✓ Complete' : st.pct + '%'}</span>
                 <button class="s-act" data-act="edit" type="button" aria-label="Edit session">${ICONS.edit}</button>
                 <button class="s-act del" data-act="del" type="button" aria-label="Delete session">${ICONS.trash}</button>`}
          </div>
        </div>`;
    }
    if (list.length > shown.length) html += `<button class="btn ghost sm more" data-act="more" type="button">Show ${Math.min(60, list.length - shown.length)} more</button>`;
    $('#sList').innerHTML = html;
  }
  function editRowHTML(s) {
    const opts = [...new Set([...state.labels.map((l) => l.name), ...state.sessions.map((x) => x.subject).filter(Boolean)])];
    return `
      <form class="s-edit" data-id="${s.id}" data-act="save">
        <div class="field-row">
          <label class="field"><span>Duration (minutes)</span><input type="number" name="mins" min="1" max="1440" step="1" value="${Math.max(1, Math.round(s.dur / 60))}" required></label>
          <label class="field"><span>Subject</span><input type="text" name="subject" list="subjOpts" maxlength="40" value="${esc(s.subject)}" placeholder="No subject"></label>
          <datalist id="subjOpts">${opts.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>
        </div>
        <label class="field"><span>Notes</span><textarea name="notes" maxlength="400" placeholder="What did you work on?">${esc(s.notes)}</textarea></label>
        <div class="modal-actions" style="margin-top:4px"><button class="btn ghost sm" type="button" data-act="cancel">Cancel</button><button class="btn primary sm" type="submit">Save</button></div>
      </form>`;
  }
  $('#sub-sessions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'FORM') return;
    const row = b.closest('[data-id]');
    const id = row && row.dataset.id;
    const act = b.dataset.act;
    if (act === 'edit') { ui.editId = id; ui.delId = null; renderSessionList(); const f = $(`#sList form[data-id="${id}"] input`); f && f.focus(); }
    else if (act === 'cancel') { ui.editId = null; renderSessionList(); }
    else if (act === 'del') { ui.delId = id; ui.editId = null; renderSessionList(); }
    else if (act === 'del-no') { ui.delId = null; renderSessionList(); }
    else if (act === 'del-yes') { state.sessions = state.sessions.filter((s) => s.id !== id); ui.delId = null; onDataChange(); toast('Session deleted'); }
    else if (act === 'more') { ui.limit += 60; renderSessionList(); }
  });
  $('#sub-sessions').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, s = state.sessions.find((x) => x.id === f.dataset.id);
    if (!s) return;
    const mins = clamp(Math.round(Number(f.mins.value) || 1), 1, 1440);
    s.dur = mins * 60; s.end = s.start + s.dur * 1000;
    s.subject = f.subject.value.trim().slice(0, 40);
    s.notes = f.notes.value.trim().slice(0, 400);
    ui.editId = null;
    onDataChange();
    toast('Session updated', 'check');
  });

  // Achievements
  function renderAchievements() {
    const el = $('#sub-achievements');
    const c = achievementContext();
    const hours = c.hours;
    const earnedN = ACH.filter((a) => state.earned[a.id]).length;
    const lv = levelInfo(hours);
    const ri = rankIndex(hours, c.sessions);
    const rank = ri >= 0 ? RANKS[ri].name : 'Unranked';
    const nextRank = RANKS.slice(1).find((r) => r.hours > hours);
    const toLevel = lv.hi - hours;
    let caption = `${fmtHours(hours)} studied. ${fmtHours(toLevel)} to level ${lv.level + 1}`;
    caption += nextRank ? `, ${fmtHours(nextRank.hours - hours)} to ${nextRank.name}.` : '. You reached Legend.';
    if (!c.sessions) caption = 'Finish your first session to become a Beginner.';

    const nextIdx = ri + 1;
    const tiers = RANKS.map((r, i) => {
      const unlocked = i <= ri;
      const isNext = i === nextIdx;
      const cls = unlocked ? 'unlocked' : isNext ? 'next locked' : 'locked';
      const prog = isNext ? (i === 0 ? '0 of 1 session' : `${fmtHours(hours)} of ${r.req}`) : '';
      return `<div class="tier ${cls}"><div class="thex">${hexSVG({ state: unlocked ? 'unlocked' : isNext ? 'next' : 'locked', glyph: unlocked ? (i === ri ? 'book' : 'star') : isNext ? 'star' : 'lock' })}</div>
        <div class="tname">${r.name}</div><div class="treq">${r.req}</div>${prog ? `<div class="tprog">${prog}</div>` : ''}</div>`;
    }).join('');

    const grid = ACH.filter((a) => !a.rank).map((a) => {
      const [done, p] = a.test(c);
      const pr = clamp(p || 0, 0, 1);
      return `<div class="ach ${done ? 'earned' : 'locked'}" ${state.earned[a.id] ? `data-tip="Earned ${esc(new Date(state.earned[a.id]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}"` : ''}>
        <div class="ahex">${hexSVG({ state: done ? 'unlocked' : 'locked', glyph: a.icon })}</div>
        <div style="min-width:0;flex:1"><div class="an">${esc(a.name)}</div><div class="ad">${esc(a.desc)}</div>${done ? '' : `<div class="ap"><span style="transform:scaleX(${pr})"></span></div>`}</div>
      </div>`;
    }).join('');

    el.innerHTML = `
      <div class="ach-head"><h2>Achievements</h2><span class="muted tnum"><b style="color:var(--text)">${earnedN}</b> of ${ACH.length} earned</span></div>
      <div class="card level-hero">
        <div class="hex glow">${hexSVG({ state: 'unlocked', glyph: 'book' })}</div>
        <div>
          <div class="lvl">Level ${lv.level} <span class="rank">· ${rank}</span></div>
          <div class="lvl-cap">${esc(caption)}</div>
          <div class="lvl-bar"><span style="transform:scaleX(${clamp(lv.frac, 0, 1)})"></span></div>
          <div class="lvl-ends tnum"><span>Level ${lv.level} · ${lv.lo}h</span><span>Level ${lv.level + 1} · ${lv.hi}h</span></div>
        </div>
      </div>
      <div class="card">
        <div class="chart-head"><div><span class="card-title">Rank roadmap</span><div class="cap" style="margin-top:6px">${nextRank ? `Next: ${nextRank.name} at ${nextRank.req}` : 'Every rank unlocked'}</div></div></div>
        <div class="roadmap-wrap"><div class="roadmap">${tiers}</div></div>
      </div>
      <div class="card">
        <div class="chart-head"><div><span class="card-title">All achievements</span></div></div>
        <div class="ach-grid">${grid}</div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     11. Popovers: labels, goal, sound, style; tasks drawer; mini; fullscreen
     ------------------------------------------------------------------------ */
  let newLabelColor = LABEL_COLORS[1];
  function labelPopover(p) {
    const cur = state.currentLabel;
    p.innerHTML = `
      <div class="pop-title">Label this session</div>
      <div class="pop-list">
        <button class="pop-item ${!cur ? 'sel' : ''}" data-label="" type="button"><i class="dot"></i>No label</button>
        ${state.labels.map((l) => `<div class="pop-item ${l.name === cur ? 'sel' : ''}" data-label="${esc(l.name)}" role="button" tabindex="0"><i class="dot" style="background:${esc(l.color)}"></i>${esc(l.name)}<button class="x" data-dellabel="${esc(l.name)}" type="button" aria-label="Remove label ${esc(l.name)}">×</button></div>`).join('')}
      </div>
      <form class="pop-row" id="newLabelForm"><input class="input" id="newLabel" maxlength="24" placeholder="Create your label" autocomplete="off"><button class="pill solid sm" type="submit">Add</button></form>
      <div class="swatches" style="margin-top:10px">${LABEL_COLORS.map((c) => `<button type="button" class="swatch ${c === newLabelColor ? 'sel' : ''}" data-color="${c}" style="background:${c}" aria-label="Label color"></button>`).join('')}</div>`;
    p.onclick = (e) => {
      const del = e.target.closest('[data-dellabel]');
      if (del) { e.stopPropagation(); state.labels = state.labels.filter((l) => l.name !== del.dataset.dellabel); if (state.currentLabel === del.dataset.dellabel) state.currentLabel = ''; saveState(); renderLabelPickers(); refreshPopover(); return; }
      const sw = e.target.closest('[data-color]');
      if (sw) { newLabelColor = sw.dataset.color; refreshPopover(); $('#newLabel').focus(); return; }
      const it = e.target.closest('[data-label]');
      if (it) { state.currentLabel = it.dataset.label; saveState(); renderLabelPickers(); closePopover(); }
    };
    p.querySelector('#newLabelForm').onsubmit = (e) => {
      e.preventDefault();
      const v = $('#newLabel').value.trim().slice(0, 24);
      if (!v) return;
      if (!state.labels.some((l) => l.name.toLowerCase() === v.toLowerCase())) state.labels.push({ name: v, color: newLabelColor });
      state.currentLabel = state.labels.find((l) => l.name.toLowerCase() === v.toLowerCase()).name;
      saveState(); renderLabelPickers(); closePopover();
    };
  }
  document.addEventListener('click', (e) => { const lp = e.target.closest('[data-labelpick]'); if (lp) openPopover(lp, labelPopover); });
  document.addEventListener('keydown', (e) => { const lp = e.target.closest && e.target.closest('[data-labelpick]'); if (lp && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openPopover(lp, labelPopover); } });

  function goalPopover(p) {
    const g = state.settings.dailyGoalMin;
    p.innerHTML = `
      <div class="pop-title">Daily goal</div>
      <form id="goalForm">
        <div class="pop-row">
          <label class="setdur" style="animation:none"><label><input type="number" id="gH" min="0" max="16" value="${Math.floor(g / 60)}"><span>h</span></label><label><input type="number" id="gM" min="0" max="59" step="5" value="${g % 60}"><span>m</span></label></label>
          <button class="pill solid sm" type="submit">Save</button>
        </div>
      </form>
      <div class="chips" style="margin-top:12px">${[60, 120, 240, 360, 480, 600].map((m) => `<button type="button" class="chip ${m === g ? 'sel' : ''}" data-goal="${m}">${m / 60}h</button>`).join('')}</div>`;
    const apply = (mins) => { state.settings.dailyGoalMin = clamp(mins, 5, 16 * 60); saveState(); dataVersion++; checkAchievements(); renderGoal(); closePopover(); toast(`Daily goal set to ${fmtHM(state.settings.dailyGoalMin * 60)}`, 'check'); };
    p.querySelector('#goalForm').onsubmit = (e) => { e.preventDefault(); apply((Number($('#gH').value) || 0) * 60 + (Number($('#gM').value) || 0)); };
    p.onclick = (e) => { const c = e.target.closest('[data-goal]'); if (c) apply(Number(c.dataset.goal)); };
  }
  $('#goalEditBtn').addEventListener('click', (e) => openPopover(e.currentTarget, goalPopover));
  $('#goalTrack').addEventListener('click', () => openPopover($('#goalEditBtn'), goalPopover));

  function soundPopover(p) {
    const so = state.settings.sound;
    const types = [['brown', 'Brown noise'], ['rain', 'Soft rain'], ['lofi', 'Lo-fi hum']];
    p.innerHTML = `
      <div class="pop-title">Ambient sound</div>
      <div class="chips">${types.map(([k, n]) => `<button type="button" class="chip ${so.type === k ? 'sel' : ''}" data-snd="${k}">${n}</button>`).join('')}</div>
      <div class="pop-sep"></div>
      <div class="pop-row"><button class="pill ${so.playing ? 'solid' : 'ghost'} sm" id="sndToggle" type="button" style="min-width:92px">${so.playing ? 'Mute' : 'Play'}</button><input type="range" id="sndVol" min="0" max="1" step="0.01" value="${so.volume}" aria-label="Volume"></div>
      <label class="switch" style="margin-top:8px">Chime when a timer ends<input type="checkbox" id="sndChime" ${so.chime ? 'checked' : ''}></label>`;
    p.onclick = (e) => {
      const t = e.target.closest('[data-snd]');
      if (t) { so.type = t.dataset.snd; so.playing = true; Sound.play(so.type); saveState(); refreshPopover(); renderSoundDot(); return; }
      if (e.target.closest('#sndToggle')) { so.playing = !so.playing; so.playing ? Sound.play(so.type) : Sound.stop(); saveState(); refreshPopover(); renderSoundDot(); }
    };
    p.querySelector('#sndVol').oninput = (e) => { so.volume = Number(e.target.value); Sound.setVolume(); };
    p.querySelector('#sndVol').onchange = () => saveState();
    p.querySelector('#sndChime').onchange = (e) => { so.chime = e.target.checked; saveState(); if (so.chime) Sound.chime(); };
  }
  function renderSoundDot() { $('#soundDot').hidden = !state.settings.sound.playing; }

  function stylePopover(p) {
    const s = state.settings.style;
    const tiles = [
      ['classic', 'Classic', '#1e1e1e', '#f2f2f2', '#ff7a1a'], ['midnight', 'Midnight', '#12161f', '#dce8ff', '#7aa7ff'],
      ['paper', 'Paper', '#ece4d2', '#1c1a16', '#e8681a'], ['ember', 'Ember', '#1d1611', '#ff8a2a', '#ffd29a'],
      ['gold', 'Gold', '#17150f', '#ffc73a', '#ffc73a'], ['rose', 'Rose', '#f5cdd4', '#d33a5a', '#a8324a'],
      ['sage', 'Sage', '#e0e7dc', '#2d392c', '#4f7a4a'],
    ];
    p.innerHTML = `
      <div class="pop-title">Clock theme</div>
      <div class="tile-picks">${tiles.map(([k, n, bg, ink, dot, f]) => `<button type="button" class="tile-sw ${(s.tile || 'classic') === k ? 'sel' : ''}" data-tile="${k}" style="--a:${bg};--b:${ink};--d:${dot}${f ? ';--f:' + f : ''}" aria-label="${n} theme" data-tip="${n}">5<i></i></button>`).join('')}</div>
      <div class="pop-sep"></div>
      <div class="pop-title">Digits</div>
      <div class="chips">${[['flip', 'Flip clock'], ['plain', 'Plain']].map(([k, n]) => `<button type="button" class="chip ${s.digits === k ? 'sel' : ''}" data-digits="${k}">${n}</button>`).join('')}</div>
      <div class="pop-sep"></div>
      <label class="switch">Flip-tile center seam<input type="checkbox" id="stSeam" ${s.seam ? 'checked' : ''}></label>
      <label class="switch">Keep screen awake while running<input type="checkbox" id="stWake" ${s.wakeLock ? 'checked' : ''}></label>`;
    p.onclick = (e) => {
      const tl = e.target.closest('[data-tile]'); if (tl) {
        if (s.tile === tl.dataset.tile) return;
        s.tile = tl.dataset.tile; saveState();
        const swap = () => { applyStyle(); refreshPopover(); };
        if (document.startViewTransition && !reducedMotion) document.startViewTransition(swap); else swap();
        return;
      }
    };
    p.querySelector('#stSeam').onchange = (e) => { s.seam = e.target.checked; applyStyle(); saveState(); };
    p.querySelector('#stWake').onchange = (e) => { s.wakeLock = e.target.checked; saveState(); updateWakeLock(); };
  }
  function applyStyle() {
    const s = state.settings.style, root = document.documentElement;
    // Colours and numerals now come only from the chosen theme
    s.accent = 'orange'; s.numFont = 'sans';
    root.removeAttribute('data-accent'); root.removeAttribute('data-numfont');
    if (!s.tile || s.tile === 'classic') root.removeAttribute('data-tile'); else root.setAttribute('data-tile', s.tile);
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#0e0e0e');
    document.body.classList.toggle('no-seam', !s.seam);
    document.body.classList.toggle('plain-digits', s.digits === 'plain');
    renderViewToggles();
    if (pipWin) { const pr = pipWin.document.documentElement; ['data-accent', 'data-numfont', 'data-tile'].forEach((a) => { const v = root.getAttribute(a); v ? pr.setAttribute(a, v) : pr.removeAttribute(a); }); }
  }

  function renderViewToggles() {
    const d = state.settings.style.digits;
    $$('[data-viewtoggle]').forEach((el) => {
      el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Digit style');
      el.innerHTML = `<button type="button" data-digits="flip" class="${d === 'flip' ? 'active' : ''}" aria-pressed="${d === 'flip'}" title="Flip clock tiles"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 12h16" stroke="currentColor" stroke-width="1.8"/></svg><span>Flip</span></button><button type="button" data-digits="plain" class="${d === 'plain' ? 'active' : ''}" aria-pressed="${d === 'plain'}" title="Plain numbers"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7.5 8.5 6v12M13 9a2.5 2.5 0 1 1 4.2 1.8L13 16.5V18h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Plain</span></button>`;
    });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-digits]'); if (!b) return;
    state.settings.style.digits = b.dataset.digits; saveState(); applyStyle();
    // repaint tiles without a flip so the switch is instant
    Object.values(flips).forEach((f) => { const v = f.v; f.v = null; f.set(v == null ? '00' : v, false); });
    renderLive(); refreshPopover();
  });

  function dockPopover(btn, fn) { const was = btn.classList.contains('on'); closePopover(); if (!was) { btn.classList.add('on'); openPopover(btn, fn); } }
  $('#dockSound').addEventListener('click', (e) => dockPopover(e.currentTarget, soundPopover));
  $('#dockStyle').addEventListener('click', (e) => dockPopover(e.currentTarget, stylePopover));

  // Tasks drawer
  function renderTasks() {
    const ul = $('#taskList');
    if (!state.tasks.length) { ul.innerHTML = '<li class="empty" style="background:none;border:0;display:block">No tasks yet. Add what you plan to study.</li>'; renderTaskBadge(); return; }
    ul.innerHTML = state.tasks.map((t) => `<li class="${t.done ? 'done' : ''}" data-id="${t.id}"><button class="check" data-t="toggle" type="button" aria-label="Toggle done">${ICONS.check}</button><span class="t-text">${esc(t.text)}</span><button class="t-del" data-t="del" type="button" aria-label="Delete task">${ICONS.x}</button></li>`).join('');
    renderTaskBadge();
  }
  function renderTaskBadge() { const n = state.tasks.filter((t) => !t.done).length; const b = $('#taskBadge'); b.hidden = !n; b.textContent = n; }
  function openDrawer() { $('#tasksDrawer').hidden = false; $('#scrim').hidden = false; $('#dockTasks').classList.add('on'); renderTasks(); setTimeout(() => $('#taskInput').focus(), 50); }
  function closeDrawer() { $('#tasksDrawer').hidden = true; $('#scrim').hidden = true; $('#dockTasks').classList.remove('on'); }
  $('#dockTasks').addEventListener('click', () => ($('#tasksDrawer').hidden ? openDrawer() : closeDrawer()));
  $('#scrim').addEventListener('click', closeDrawer);
  $('[data-close-drawer]').addEventListener('click', closeDrawer);
  $('#taskForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#taskInput').value.trim();
    if (!v) return;
    state.tasks.unshift({ id: uid(), text: v.slice(0, 140), done: false });
    $('#taskInput').value = ''; saveState(); renderTasks();
  });
  $('#taskList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    const id = b.closest('li').dataset.id;
    if (b.dataset.t === 'toggle') { const t = state.tasks.find((x) => x.id === id); t.done = !t.done; if (t.done && !t.counted) { t.counted = true; state.tasksDone = (state.tasksDone || 0) + 1; checkAchievements(); } }
    else state.tasks = state.tasks.filter((x) => x.id !== id);
    saveState(); renderTasks();
  });
  $('#taskClearDone').addEventListener('click', () => { state.tasks = state.tasks.filter((t) => !t.done); saveState(); renderTasks(); });

  // Mini timer (Document Picture-in-Picture when available, floating card otherwise)
  let miniOpen = false, pipWin = null;
  const miniEl = $('#mini');
  const miniDoc = () => (pipWin ? pipWin.document : document);
  async function openMini() {
    if (miniOpen) { closeMini(); return; }
    miniOpen = true; miniEl.hidden = false; $('#dockMini').classList.add('on');
    if ('documentPictureInPicture' in window) {
      try {
        pipWin = await window.documentPictureInPicture.requestWindow({ width: 300, height: 190 });
        const link = pipWin.document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('styles.css', location.href).href;
        pipWin.document.head.appendChild(link);
        pipWin.document.body.className = 'pip';
        pipWin.document.title = 'Ember';
        pipWin.document.body.appendChild(miniEl);
        applyStyle();
        pipWin.addEventListener('pagehide', () => { document.body.appendChild(miniEl); pipWin = null; closeMini(); });
      } catch (e) { pipWin = null; }
    }
    ensureTicker(); renderMini();
  }
  function closeMini() {
    miniOpen = false;
    if (pipWin) { const w = pipWin; pipWin = null; document.body.appendChild(miniEl); try { w.close(); } catch (e) { /* noop */ } }
    miniEl.hidden = true; $('#dockMini').classList.remove('on'); ensureTicker();
  }
  $('#dockMini').addEventListener('click', openMini);
  miniEl.addEventListener('click', (e) => {
    if (e.target.closest('#miniClose')) { closeMini(); return; }
    if (e.target.closest('#miniToggle')) {
      const m = activeMode();
      if (m === 'timer') timerPrimary();
      else if (m === 'pomodoro') { runs.pomodoro.running ? pauseRun('pomodoro') : startRun('pomodoro'); }
      else if (m === 'stopwatch') { runs.stopwatch.running ? pauseRun('stopwatch') : startRun('stopwatch'); }
      renderMini();
    }
  });

  // Full screen: only the big time and the date stay on screen.
  // Uses the Fullscreen API, or a fake full-screen layout where it is missing (e.g. iPhone Safari).
  const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  let uiTimer = 0;
  const isFull = () => document.body.classList.contains('is-full');
  function setFull(on) {
    if (!on && isFull()) nextTip();
    document.body.classList.toggle('is-full', on);
    $('#dockFull').classList.toggle('on', on);
    closePopover(); closeDrawer();
    if (on) { pickQuote(); renderFullDate(); if (currentView !== 'timer') showView('timer'); }
    renderLive();
  }
  const QUOTES = [
    ['Well begun is half done.', 'Aristotle'],
    ['We are what we repeatedly do. Excellence, then, is not an act, but a habit.', 'Will Durant'],
    ['Do the difficult things while they are easy and do the great things while they are small.', 'Lao Tzu'],
    ['The beautiful thing about learning is that no one can take it away from you.', 'B.B. King'],
    ['Genius is one percent inspiration and ninety-nine percent perspiration.', 'Thomas Edison'],
    ['Concentrate all your thoughts upon the work at hand. The sun\'s rays do not burn until brought to a focus.', 'Alexander Graham Bell'],
    ['An investment in knowledge pays the best interest.', 'Benjamin Franklin'],
    ['Live as if you were to die tomorrow. Learn as if you were to live forever.', 'Mahatma Gandhi'],
    ['The man who moves a mountain begins by carrying away small stones.', 'Confucius'],
    ['Learning never exhausts the mind.', 'Leonardo da Vinci'],
    ['Small deeds done are better than great deeds planned.', 'Peter Marshall'],
    ['The expert in anything was once a beginner.', 'Helen Hayes'],
    ['It does not matter how slowly you go as long as you do not stop.', 'Confucius'],
    ['Focus on being productive instead of busy.', 'Tim Ferriss'],
    ['Discipline is choosing between what you want now and what you want most.', 'Augusta F. Kantra'],
    [() => `${state.settings.name || 'You'} likes to doomscroll lmao`, null],
  ];
  let quoteIdx = -1, quoteAt = 0;
  function pickQuote() {
    let i; do { i = Math.floor(Math.random() * QUOTES.length); } while (i === quoteIdx && QUOTES.length > 1);
    quoteIdx = i; quoteAt = Date.now();
    const el = $('#fullQuote'), [raw, who] = QUOTES[i];
    const text = typeof raw === 'function' ? raw() : raw;
    el.textContent = `\u201C${text}\u201D`;
    if (who) { const cite = document.createElement('cite'); cite.textContent = `\u2014 ${who}`; el.appendChild(cite); }
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  }
  function renderFullCtrl() {
    const m = state.settings.mode, r = runs[m];
    document.body.classList.toggle('has-ctrl', !!r); // the Clock has nothing to control
    if (!r) return;
    const idle = !r.running && r.acc === 0;
    $('#fcToggle').textContent = r.running ? 'Pause' : idle ? 'Start' : 'Resume';
    $('#fcFinish').hidden = idle;
  }
  function renderFullDate() {
    $('#fullDate').textContent = fmtDateLong(new Date());
    if (quoteIdx < 0 || Date.now() - quoteAt > 10 * 60e3) pickQuote(); // a fresh quote every 10 minutes
  }
  function exitFull() {
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else setFull(false);
  }
  $('#dockFull').addEventListener('click', () => {
    if (isFull()) { exitFull(); return; }
    if (fsSupported) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      Promise.resolve(req.call(el)).catch(() => setFull(true));
    } else setFull(true);
  });
  ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => {
    setFull(!!(document.fullscreenElement || document.webkitFullscreenElement));
  }));
  $('#fullExit').addEventListener('click', exitFull);
  // Ctrl+F (Cmd+F on Mac) toggles full screen
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || !modal.hidden) return;
    e.preventDefault();
    $('#dockFull').click();
  });
  // Show the small exit button briefly when the mouse moves or the screen is tapped.
  /* Keyboard shortcuts --------------------------------------------------- */
  const MOD = isMac ? '\u2318' : 'Ctrl';
  const SHORTCUTS = [
    [['Space'], 'Start, pause or resume'],
    [['Enter'], 'Finish and save the session'],
    [['R'], 'Reset without saving'],
    [['F'], 'Full screen'],
    [['M'], 'Mute or play sound'],
    [['\u2191', '\u2193'], 'Add or remove 5 minutes (Timer)'],
    [['1', '2', '3'], 'Focus, short break, long break'],
    [['T', 'P', 'L'], 'Timer, Progress, Leaderboard tabs'],
    [['?'], 'Show all shortcuts'],
    [['Esc'], 'Close menus, leave full screen'],
  ];
  const TIPS = [
    [['F'], 'full screen'], [['Space'], 'start / pause'], [['Enter'], 'finish session'], [['R'], 'reset'],
    [['M'], 'mute sound'], [['\u2191', '\u2193'], '\u00b15 minutes'], [['1', '2', '3'], 'focus / breaks'],
    [['T', 'P', 'L'], 'switch tabs'], [['?'], 'all shortcuts'],
  ];
  function renderTip(animate) {
    const el = $('#fsHint');
    const [keys, label] = TIPS[(state.tipIdx || 0) % TIPS.length];
    el.innerHTML = keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(keys.length === 2 && keys[0] === MOD ? ' + ' : ' ') + ' ' + esc(label);
    if (animate) { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }
  }
  function nextTip() { state.tipIdx = ((state.tipIdx || 0) + 1) % TIPS.length; saveState(); renderTip(true); }
  function openShortcuts() {
    openModal(`<h2>Keyboard shortcuts</h2><p class="sub-t">They work anywhere except while you're typing in a box.</p>
      <dl class="keys">${SHORTCUTS.map(([k, d]) => `<dt>${k.map((x) => `<kbd>${esc(x)}</kbd>`).join('')}</dt><dd>${esc(d)}</dd>`).join('')}</dl>
      <div class="modal-actions"><button class="btn primary sm" type="button" data-close>Got it</button></div>`, (m) => { m.querySelector('[data-close]').onclick = closeModal; });
  }
  $('#fsHint').addEventListener('click', openShortcuts);

  function resetNoSave() {
    const m = state.settings.mode, r = runs[m];
    if (!r || (!r.running && !r.acc)) return;
    clearRun(r); afterRunChange(); toast('Reset. Nothing was saved.');
  }
  function finishSession() {
    const m = state.settings.mode, r = runs[m];
    if (!r || (!r.running && !r.acc)) return;
    if (m === 'timer') timerReset(); else if (m === 'pomodoro') pomoReset(); else swFinish();
  }
  function nudgeTimer(deltaMin) {
    if (state.settings.mode !== 'timer') { toast('\u2191 \u2193 change the Timer mode duration'); return; }
    const r = runs.timer, e = elapsed(r);
    r.planned = clamp(r.planned + deltaMin * 60e3, Math.max(60e3, Math.ceil((e + 60e3) / 60e3) * 60e3), 24 * 3600e3 - 1000);
    saveRuns(); scheduleCompletion(); renderTimer(); renderMini();
  }
  function pomoPhase(phase) {
    const r = runs.pomodoro;
    if (state.settings.mode !== 'pomodoro') { state.settings.mode = 'pomodoro'; saveState(); renderModeSwitch(); ensureTicker(); }
    if (r.running || r.acc) { toast('Finish or reset the current block first'); renderLive(); return; }
    r.phase = phase; saveRuns(); renderPomodoro(); renderLive();
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return;
    if (e.key === '?') { e.preventDefault(); modal.hidden ? openShortcuts() : closeModal(); return; }
    if (!modal.hidden) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const onTimer = currentView === 'timer';
    const mode = state.settings.mode;
    switch (k) {
      case ' ':
        if (!onTimer || mode === 'clock' || tag === 'button') return;
        e.preventDefault();
        ({ timer: () => $('#tStart').click(), pomodoro: () => $('#pStart').click(), stopwatch: () => $('#swStart').click() })[mode]();
        break;
      case 'Enter': if (!onTimer || tag === 'button' || tag === 'a') return; e.preventDefault(); finishSession(); break;
      case 'r': if (onTimer) resetNoSave(); break;
      case 'f': $('#dockFull').click(); break;
      case 'm': { const so = state.settings.sound; so.playing = !so.playing; so.playing ? Sound.play(so.type) : Sound.stop(); saveState(); renderSoundDot(); refreshPopover(); toast(so.playing ? 'Sound on' : 'Sound muted'); break; }
      case 'ArrowUp': if (onTimer) { e.preventDefault(); nudgeTimer(5); } break;
      case 'ArrowDown': if (onTimer) { e.preventDefault(); nudgeTimer(-5); } break;
      case '1': if (onTimer) pomoPhase('focus'); break;
      case '2': if (onTimer) pomoPhase('short'); break;
      case '3': if (onTimer) pomoPhase('long'); break;
      case 't': if (isFull()) return; showView('timer'); break;
      case 'p': if (isFull()) return; showView('progress'); break;
      case 'l': if (isFull()) return; showView('leaderboard'); break;
      default: return;
    }
    if (isFull()) renderFullCtrl();
  });

  let overCtrl = false;
  const hideUiSoon = () => { clearTimeout(uiTimer); uiTimer = setTimeout(() => { if (!overCtrl) document.body.classList.remove('show-ui'); }, 500); };
  ['pointermove', 'pointerdown'].forEach((ev) => document.addEventListener(ev, () => {
    if (!isFull()) return;
    if (!document.body.classList.contains('show-ui')) renderFullCtrl();
    document.body.classList.add('show-ui');
    hideUiSoon();
  }, { passive: true }));
  // Keep the controls up while the pointer rests on them
  $('#fullCtrl').addEventListener('pointerenter', () => { overCtrl = true; clearTimeout(uiTimer); });
  $('#fullCtrl').addEventListener('pointerleave', () => { overCtrl = false; hideUiSoon(); });
  $('#fcToggle').addEventListener('click', () => {
    const m = state.settings.mode;
    if (m === 'timer') timerPrimary();
    else if (m === 'pomodoro') { runs.pomodoro.running ? pauseRun('pomodoro') : startRun('pomodoro'); }
    else if (m === 'stopwatch') { runs.stopwatch.running ? pauseRun('stopwatch') : startRun('stopwatch'); }
    renderFullCtrl();
  });
  $('#fcFinish').addEventListener('click', () => {
    const m = state.settings.mode;
    if (m === 'timer') timerReset(); else if (m === 'pomodoro') pomoReset(); else if (m === 'stopwatch') swFinish();
    renderFullCtrl();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isFull() && !document.fullscreenElement) setFull(false); });

  /* ------------------------------------------------------------------------
     12. Settings modals
     ------------------------------------------------------------------------ */
  function openSettings() {
    const s = state.settings;
    openModal(`
      <h2>Profile & settings</h2>
      <p class="sub-t">${window.EmberAccount && window.EmberAccount.signedIn() ? 'Your progress is saved to your account.' : 'Everything is stored on this device only.'}</p>
      <div id="accountSec"></div>
      <form id="setForm">
        <label class="field"><span>Display name</span><input name="name" maxlength="32" value="${esc(s.name)}" autocomplete="name"></label>
        <div class="field-row">
          <label class="field"><span>Daily goal (hours)</span><input name="gh" type="number" min="0" max="16" value="${Math.floor(s.dailyGoalMin / 60)}"></label>
          <label class="field"><span>+ minutes</span><input name="gm" type="number" min="0" max="59" value="${s.dailyGoalMin % 60}"></label>
        </div>
        <label class="field"><span>Minimum study per day to bank a streak (minutes)</span><input name="smin" type="number" min="1" max="600" value="${s.streakMin}"></label>
        <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Cancel</button><button class="btn primary sm" type="submit">Save</button></div>
      </form>
      <div class="danger-zone">
        <h3>Data</h3>
        <div class="row gap-s">
          <button class="btn ghost sm" id="exportBtn" type="button">Export backup</button>
          <label class="btn ghost sm" style="cursor:pointer">Import backup<input type="file" id="importFile" accept="application/json,.json" hidden></label>
          ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn ghost sm" id="notifBtn" type="button">Enable alerts</button>' : ''}
        </div>
        <div class="row gap-s" style="margin-top:10px">
          <button class="btn danger sm" id="resetAll" type="button">Reset / Clear all data</button>
        </div>
        <p class="cap" id="dzMsg" style="margin:10px 0 0"></p>
      </div>`, (m) => {
      m.querySelector('[data-close]').onclick = closeModal;
      m.querySelector('#setForm').onsubmit = (e) => {
        e.preventDefault();
        const f = e.target;
        s.name = f.name.value.trim().slice(0, 32) || 'Ankit';
        s.dailyGoalMin = clamp((Number(f.gh.value) || 0) * 60 + (Number(f.gm.value) || 0), 5, 960);
        s.streakMin = clamp(Math.round(Number(f.smin.value) || 15), 1, 600);
        dataVersion++; checkAchievements(); saveState(); renderAll(); if (currentView === 'progress') renderProgress();
        closeModal(); toast('Settings saved', 'check');
      };
      if (window.EmberAccount) window.EmberAccount.renderSettings(m.querySelector('#accountSec'));
      m.querySelector('#exportBtn').onclick = exportData;
      m.querySelector('#importFile').onchange = (e) => importData(e.target.files[0]);
      const nb = m.querySelector('#notifBtn'); if (nb) nb.onclick = () => { Notification.requestPermission().then(() => closeModal()); };
      const ra = m.querySelector('#resetAll');
      ra.onclick = () => confirmTwice(ra, 'Tap again to erase everything', () => {
        state.sessions = []; state.tasks = []; state.earned = {}; state.tasksDone = 0; state.labels = defaultLabels(); state.currentLabel = '';
        runs = defaultRuns(); saveRuns();
        onDataChange(); afterRunChange(); renderTasks(); closeModal(); toast('All data cleared. Fresh start.', 'check');
      });
    });
  }
  function confirmTwice(btn, msg, fn) {
    if (btn.dataset.armed) { fn(); return; }
    btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = msg;
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = old; } }, 4000);
  }
  function exportData() {
    const blob = new Blob([JSON.stringify({ app: 'ember-study-timer', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ember-backup-${todayKey()}.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function importData(file) {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const j = JSON.parse(rd.result);
        const d = j && j.data ? j.data : j;
        if (!d || !Array.isArray(d.sessions)) throw new Error('bad');
        d.sessions = d.sessions.filter((s) => s && typeof s.start === 'number' && typeof s.dur === 'number').map((s) => ({ id: String(s.id || uid()), start: s.start, end: s.end || s.start + s.dur * 1000, dur: s.dur, planned: s.planned || null, subject: String(s.subject || '').slice(0, 40), notes: String(s.notes || '').slice(0, 400), mode: ['timer', 'pomodoro', 'stopwatch'].includes(s.mode) ? s.mode : 'timer', seed: !!s.seed }));
        localStorage.setItem(KEY, JSON.stringify(d));
        loadState(); dataVersion++; checkAchievements(true); saveState(); applyStyle(); renderAll(); renderTasks(); if (currentView === 'progress') renderProgress();
        closeModal(); toast(`Imported ${state.sessions.length} sessions`, 'check');
      } catch (e) { const m = $('#dzMsg'); if (m) m.textContent = 'That file is not a valid Ember backup.'; }
    };
    rd.readAsText(file);
  }
  $('#avatarBtn').addEventListener('click', openSettings);

  function openPomoSettings() {
    const p = state.settings.pomo;
    openModal(`
      <h2>Pomodoro settings</h2>
      <p class="sub-t">Durations in minutes.</p>
      <form id="pomoForm">
        <div class="field-row">
          <label class="field"><span>Focus</span><input name="focus" type="number" min="1" max="180" value="${p.focus}"></label>
          <label class="field"><span>Short break</span><input name="short" type="number" min="1" max="60" value="${p.short}"></label>
          <label class="field"><span>Long break</span><input name="long" type="number" min="1" max="90" value="${p.long}"></label>
        </div>
        <label class="field"><span>Long break after every N focus blocks</span><input name="every" type="number" min="2" max="12" value="${p.longEvery}"></label>
        <label class="switch">Start breaks automatically<input type="checkbox" name="ab" ${p.autoBreak ? 'checked' : ''}></label>
        <label class="switch">Start focus automatically after a break<input type="checkbox" name="af" ${p.autoFocus ? 'checked' : ''}></label>
        <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Cancel</button><button class="btn primary sm" type="submit">Save</button></div>
      </form>`, (m) => {
      m.querySelector('[data-close]').onclick = closeModal;
      m.querySelector('#pomoForm').onsubmit = (e) => {
        e.preventDefault(); const f = e.target;
        p.focus = clamp(Math.round(+f.focus.value || 25), 1, 180); p.short = clamp(Math.round(+f.short.value || 5), 1, 60);
        p.long = clamp(Math.round(+f.long.value || 15), 1, 90); p.longEvery = clamp(Math.round(+f.every.value || 4), 2, 12);
        p.autoBreak = f.ab.checked; p.autoFocus = f.af.checked;
        saveState(); scheduleCompletion(); renderPomodoro(); closeModal(); toast('Pomodoro updated', 'check');
      };
    });
  }
  function openSwSettings() {
    const s = state.settings.stopwatch;
    openModal(`
      <h2>Stopwatch settings</h2>
      <p class="sub-t">Sessions under one minute are not saved.</p>
      <form id="swForm">
        <label class="field"><span>Interval chime</span>
          <select name="every" class="input">${[[0, 'Off'], [15, 'Every 15 minutes'], [25, 'Every 25 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour']].map(([v, n]) => `<option value="${v}" ${s.chimeEvery === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </label>
        <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Cancel</button><button class="btn primary sm" type="submit">Save</button></div>
      </form>`, (m) => {
      m.querySelector('[data-close]').onclick = closeModal;
      m.querySelector('#swForm').onsubmit = (e) => { e.preventDefault(); s.chimeEvery = Number(e.target.every.value); runs.stopwatch.chimed = Math.floor(elapsed(runs.stopwatch) / (Math.max(1, s.chimeEvery) * 60e3)); saveRuns(); saveState(); closeModal(); toast('Stopwatch updated', 'check'); };
    });
  }

  /* ------------------------------------------------------------------------
     13. Navigation & wiring
     ------------------------------------------------------------------------ */
  function closeNavMenu() { $('.nav-dd').classList.remove('open'); $('#progressTab').setAttribute('aria-expanded', 'false'); }
  function showView(view, sub) {
    currentView = view;
    if (sub) state.settings.progressSub = sub;
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.nav-tab').forEach((t) => t.classList.toggle('active', t.dataset.nav === view));
    moveNavInd();
    const hash = view === 'progress' ? '#progress/' + state.settings.progressSub : '#' + view;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    closePopover();
    if (view === 'progress') renderProgress();
    else if (view === 'leaderboard') renderLeaderboard();
    else renderAll();
    ensureTicker();
    saveState();
    window.scrollTo({ top: 0 });
  }
  function renderLeaderboard() {
    const host = $('#lbHost');
    if (window.EmberSocial) window.EmberSocial.render(host);
    else if (!host.innerHTML) host.innerHTML = '<div class="card empty">Leaderboard is loading…</div>';
  }

  // The highlight behind the active top tab. It slides to the new tab and
  // squishes on the way: the leading edge stretches out first, the trailing
  // edge catches up, and it settles with a small bounce.
  let navIndAt = null;
  function navTarget() {
    const nav = $('.mainnav'), tab = $(`.mainnav .nav-tab[data-nav="${currentView}"]`);
    if (!nav || !tab || !tab.offsetWidth) return null;
    const n = nav.getBoundingClientRect(), t = tab.getBoundingClientRect();
    return { x: t.left - n.left - nav.clientLeft, w: t.width };
  }
  function moveNavInd(instant) {
    const ind = $('.nav-ind'), to = navTarget();
    if (!ind || !to) return;
    $('.mainnav').classList.add('has-ind');
    const from = navIndAt;
    navIndAt = to;
    ind.getAnimations().forEach((a) => a.cancel());
    ind.style.transform = `translateX(${to.x}px)`;
    ind.style.width = to.w + 'px';
    if (instant || !from || reducedMotion || (Math.abs(from.x - to.x) < 1 && Math.abs(from.w - to.w) < 1)) return;
    const spanX = Math.min(from.x, to.x);
    const mid = { x: spanX, w: Math.max(from.x + from.w, to.x + to.w) - spanX };
    const tf = (p, sy) => `translateX(${p.x}px) scaleY(${sy})`;
    ind.animate([
      { transform: tf(from, 1), width: from.w + 'px', easing: 'cubic-bezier(.5,0,.75,.45)' },
      { transform: tf(mid, 0.8), width: mid.w + 'px', offset: 0.42, easing: 'cubic-bezier(.2,.9,.3,1)' },
      { transform: `translateX(${to.x}px) scale(1.07, .9)`, width: to.w + 'px', offset: 0.74, easing: 'ease-in-out' },
      { transform: `translateX(${to.x}px) scale(.98, 1.03)`, width: to.w + 'px', offset: 0.88, easing: 'ease-out' },
      { transform: tf(to, 1), width: to.w + 'px' },
    ], { duration: 520 });
    const tab = $(`.mainnav .nav-tab[data-nav="${currentView}"]`);
    tab.classList.remove('pop'); void tab.offsetWidth; tab.classList.add('pop');
  }
  window.addEventListener('resize', () => moveNavInd(true));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveNavInd(true));

  function routeFromHash() {
    const h = location.hash.replace('#', '');
    if (h === 'leaderboard' || h === 'progress/leaderboard') showView('leaderboard');
    else if (h.startsWith('progress')) { const sub = h.split('/')[1]; showView('progress', ['dashboard', 'sessions', 'achievements'].includes(sub) ? sub : null); }
    else showView('timer');
  }
  window.addEventListener('hashchange', routeFromHash);

  $$('[data-nav="timer"]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); showView('timer'); }));
  $$('[data-nav="leaderboard"]').forEach((b) => b.addEventListener('click', () => { closeNavMenu(); showView('leaderboard'); }));
  $('#progressTab').addEventListener('click', () => {
    const dd = $('.nav-dd');
    if (currentView !== 'progress') showView('progress');
    const open = !dd.classList.contains('open');
    dd.classList.toggle('open', open);
    $('#progressTab').setAttribute('aria-expanded', String(open));
  });
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => { closeNavMenu(); showView('progress', b.dataset.goto); }));
  $('#progSwitch').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) showView('progress', b.dataset.sub); });

  $('#modeSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    state.settings.mode = b.dataset.mode; saveState();
    renderModeSwitch(); renderLive(); ensureTicker();
  });

  $('#tStart').addEventListener('click', () => { timerPrimary(); askNotifyOnce(); });
  $('#tReset').addEventListener('click', timerReset);
  $('#presets').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) setTimerDuration(Number(b.dataset.preset) * 60e3); });
  $('#setDurBtn').addEventListener('click', () => {
    const f = $('#setDurForm'); f.hidden = !f.hidden;
    if (!f.hidden) { const p = runs.timer.planned / 1000; $('#sdH').value = Math.floor(p / 3600); $('#sdM').value = Math.floor((p % 3600) / 60); $('#sdS').value = Math.floor(p % 60); $('#sdM').focus(); }
  });
  $('#setDurForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const ms = ((+$('#sdH').value || 0) * 3600 + (+$('#sdM').value || 0) * 60 + (+$('#sdS').value || 0)) * 1000;
    if (ms < 60e3) { toast('Pick at least one minute'); return; }
    setTimerDuration(ms); $('#setDurForm').hidden = true;
  });
  $('#cdDisplay').addEventListener('click', () => { if (!runs.timer.running && !runs.timer.acc) $('#setDurBtn').click(); });

  $('#clkFmt').addEventListener('click', (e) => { const b = e.target.closest('[data-fmt]'); if (!b) return; state.settings.clock24 = b.dataset.fmt === '24'; saveState(); renderClock(); });

  $('#pStart').addEventListener('click', () => { runs.pomodoro.running ? pauseRun('pomodoro') : startRun('pomodoro'); askNotifyOnce(); });
  $('#pReset').addEventListener('click', pomoReset);
  $('#pSkip').addEventListener('click', pomoSkip);
  $('#pomoGear').addEventListener('click', openPomoSettings);
  $('#pomoView').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pomoview]'); if (!b) return;
    state.settings.pomo.view = b.dataset.pomoview; saveState(); renderLive(); updateTitle();
  });

  $('#swStart').addEventListener('click', () => { runs.stopwatch.running ? pauseRun('stopwatch') : startRun('stopwatch'); });
  $('#swReset').addEventListener('click', swFinish);
  $('#swGear').addEventListener('click', openSwSettings);


  /* ------------------------------------------------------------------------
     14. Boot
     ------------------------------------------------------------------------ */
  loadState();
  checkAchievements(true); saveState();
  applyStyle();
  renderTip(false);
  renderSoundDot();
  renderTasks();
  routeFromHash();
  tick();
  scheduleCompletion();
  ensureTicker();
  updateWakeLock();
  // Low-frequency refresh (day rollover, greeting) when idle and visible
  setInterval(() => { if (document.hidden) return; if (todayKey() !== lastDay) tick(); if (currentView === 'progress') $('#greeting').textContent = greeting(); }, 30000);

  // Small bridge so account.js (login, guest mode, cloud sync) can read and replace the data
  window.EmberApp = {
    getData: () => JSON.parse(JSON.stringify(state)),
    setData(d) {
      localStorage.setItem(KEY, JSON.stringify(d));
      loadState(); dataVersion++; checkAchievements(true); saveState(true);
      applyStyle(); renderAll(); renderTasks(); if (currentView === 'progress') renderProgress();
    },
    openModal, closeModal, toast, esc, fmtHM,
    // A small summary of this person's progress, shared with friends (social.js)
    publicStats() {
      const today = startOfDay(), tk = todayKey(), st = stats();
      const weekStart = addDays(today, -today.getDay());
      const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
      const tomorrow = addDays(today, 1);
      const sk = streakInfo(0);
      const hours = st.total / 3600;
      const ri = rankIndex(hours, st.count);
      const last7 = [];
      for (let i = 6; i >= 0; i--) last7.push(Math.round(daySec(dk(addDays(today, -i)))));
      return {
        name: (state.settings.name || '').slice(0, 32),
        today: Math.round(daySec(tk)), dayKey: tk,
        week: Math.round(rangeTotals(weekStart, tomorrow).sec), weekKey: dk(weekStart),
        month: Math.round(rangeTotals(monthStart, tomorrow).sec), monthKey: tk.slice(0, 7),
        total: Math.round(st.total), sessions: st.count,
        streak: sk.current, best: sk.best,
        level: levelInfo(hours).level, rank: ri >= 0 ? RANKS[ri].name : 'Unranked',
        goalMin: state.settings.dailyGoalMin, last7,
        achievements: ACH.filter((a) => state.earned[a.id]).length,
      };
    },
    keys() { const t = startOfDay(); return { dayKey: todayKey(), yKey: dk(addDays(t, -1)), weekKey: dk(addDays(t, -t.getDay())), monthKey: todayKey().slice(0, 7) }; },
    shortDay: (i) => WD_SHORT[addDays(startOfDay(), i - 6).getDay()],
  };
  window.dispatchEvent(new CustomEvent('ember:ready'));

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
