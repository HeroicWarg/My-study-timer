/* ==========================================================================
   Ember · Friends & leaderboard
   - Add friends by username. They see the request and accept or decline it.
   - Once accepted, both people can see each other's study stats.
   - Leaderboard ranks you and your friends by today, this week, this month
     or all time. "Everyone" shows people who chose to be on the global board.
   - Uses the Firebase connection from account.js. Data model:
       stats/{uid}          summary of one person's progress (see EmberApp.publicStats)
       friendships/{a_b}    { from, to, users: [from, to], status: 'pending' | 'accepted' }
   ========================================================================== */
const App = () => window.EmberApp;
const Acc = () => window.EmberAccount;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pairId = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const NAME_RE = /^[a-z0-9_.]{3,20}$/;
const MAX_FRIENDS = 100;

const FLAME = '<svg class="lb-flame" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2c.9 3.3 5.9 5.6 5.9 11a5.9 5.9 0 0 1-11.8 0c0-2.5 1.3-4 2.5-5.1.2 1.7 1.1 2.7 2.2 3-.5-3.4.3-6.3 1.2-8.9Z"/></svg>';
const PERIODS = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['all', 'All time']];

let ctx = null;            // { F, db, user, username } while signed in
let unsubFriends = null;
let friendships = [];      // [{ id, from, to, users, status, fromName, toName }]
let friendsLoaded = false;
const friendStats = new Map(); // uid -> stats doc (or null if they have none yet)
let globalRows = null, globalAt = 0, globalErr = '';
let myPublic = false;
let lastPub = '', pubTimer = 0;
let seenIncoming = null;
const ui = { period: 'week', scope: 'friends' };
let root = null;           // the Progress > Leaderboard container while it is on screen

window.EmberSocial = { render };

/* ------------------------------------------------------------------------
   Auth + live data
   ------------------------------------------------------------------------ */
function onAuth() {
  const c = Acc() && Acc().ctx();
  if (!c) {
    if (unsubFriends) { unsubFriends(); unsubFriends = null; }
    ctx = null; friendships = []; friendsLoaded = false; friendStats.clear(); globalRows = null; seenIncoming = null;
    paintBadge(); repaint();
    return;
  }
  if (ctx && ctx.user.uid === c.user.uid) { ctx = c; return; }
  ctx = c;
  const { F, db, user } = c;
  F.getDoc(F.doc(db, 'stats', user.uid)).then((s) => { myPublic = !!(s.exists() && s.data().public); publish(true); repaint(); }).catch(() => publish(true));
  if (unsubFriends) unsubFriends();
  unsubFriends = F.onSnapshot(F.query(F.collection(db, 'friendships'), F.where('users', 'array-contains', user.uid)), (snap) => {
    friendships = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    friendsLoaded = true;
    const incoming = friendships.filter((f) => f.status === 'pending' && f.to === user.uid);
    if (seenIncoming) {
      const fresh = incoming.filter((f) => !seenIncoming.has(f.id));
      if (fresh.length) App().toast(`<b>@${esc(fresh[0].fromName)}</b> sent you a friend request`, 'check');
    }
    seenIncoming = new Set(incoming.map((f) => f.id));
    loadFriendStats();
    paintBadge(); repaint();
  }, () => { friendsLoaded = true; repaint(); });
}

// Stats docs are written by other people: keep only known fields, with the right types
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
const str = (v, n) => String(v ?? '').slice(0, n);
function clean(d) {
  if (!d) return null;
  return {
    uid: str(d.uid, 128), username: str(d.username, 20), name: str(d.name, 32), rank: str(d.rank, 20),
    today: num(d.today), dayKey: str(d.dayKey, 10), week: num(d.week), weekKey: str(d.weekKey, 10),
    month: num(d.month), monthKey: str(d.monthKey, 7), total: num(d.total), sessions: num(d.sessions),
    streak: num(d.streak), best: num(d.best), level: num(d.level), achievements: num(d.achievements),
    goalMin: num(d.goalMin), updatedAt: num(d.updatedAt), public: d.public === true,
    last7: Array.isArray(d.last7) ? d.last7.slice(-7).map(num) : [],
  };
}

const otherOf = (f) => (f.from === ctx.user.uid ? f.to : f.from);
const otherName = (f) => (f.from === ctx.user.uid ? f.toName : f.fromName);
const accepted = () => friendships.filter((f) => f.status === 'accepted');

async function loadFriendStats(force) {
  if (!ctx) return;
  const { F, db } = ctx;
  const ids = accepted().map(otherOf).filter((id) => force || !friendStats.has(id));
  await Promise.all(ids.map((id) => F.getDoc(F.doc(db, 'stats', id))
    .then((s) => friendStats.set(id, s.exists() ? clean({ ...s.data(), uid: id }) : null))
    .catch(() => friendStats.set(id, null))));
  repaint();
}

async function loadGlobal(force) {
  if (!ctx) return;
  if (!force && globalRows && Date.now() - globalAt < 60e3) return;
  const { F, db } = ctx;
  try {
    const snap = await F.getDocs(F.query(F.collection(db, 'stats'), F.where('public', '==', true), F.limit(300)));
    globalRows = snap.docs.map((d) => clean({ ...d.data(), uid: d.id })); globalAt = Date.now(); globalErr = '';
  } catch (e) { globalErr = 'Could not load the global leaderboard. Check your connection.'; }
  repaint();
}

// Share a summary of my progress so friends (and the global board, if on) can see it
function myStats() {
  return { ...App().publicStats(), uid: ctx.user.uid, username: ctx.username, public: myPublic };
}
async function publish(force) {
  if (!ctx) return;
  clearTimeout(pubTimer);
  const data = myStats();
  const key = JSON.stringify(data);
  if (!force && key === lastPub) return;
  try {
    await ctx.F.setDoc(ctx.F.doc(ctx.db, 'stats', ctx.user.uid), { ...data, updatedAt: Date.now() });
    lastPub = key;
  } catch (e) { /* offline: try again on the next save */ }
}

window.addEventListener('ember:auth', onAuth);
window.addEventListener('ember:saved', () => { if (ctx) { clearTimeout(pubTimer); pubTimer = setTimeout(publish, 3000); } });
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) publish();
  else { loadFriendStats(true); if (ui.scope === 'everyone') loadGlobal(); }
});
onAuth();

/* ------------------------------------------------------------------------
   Friend actions
   ------------------------------------------------------------------------ */
async function addFriend(raw) {
  const u = String(raw || '').trim().toLowerCase().replace(/^@/, '');
  if (!NAME_RE.test(u)) throw new Error('Type their username: 3 to 20 letters, numbers, dots or underscores.');
  if (u === ctx.username) throw new Error("That's your own username.");
  if (accepted().length >= MAX_FRIENDS) throw new Error(`You can have up to ${MAX_FRIENDS} friends.`);
  const { F, db, user } = ctx;
  const rec = await F.getDoc(F.doc(db, 'usernames', u));
  if (!rec.exists()) throw new Error(`No one has the username @${u}.`);
  const other = rec.data().uid;
  const id = pairId(user.uid, other);
  const ex = friendships.find((f) => f.id === id);
  if (ex && ex.status === 'accepted') throw new Error(`You and @${u} are already friends.`);
  if (ex && ex.to === user.uid) { await accept(ex); return `You and @${u} are now friends`; }
  if (ex) throw new Error(`You already sent @${u} a request. They need to accept it.`);
  await F.setDoc(F.doc(db, 'friendships', id), {
    from: user.uid, to: other, users: [user.uid, other], status: 'pending',
    fromName: ctx.username, toName: u, createdAt: Date.now(),
  });
  return `Friend request sent to @${u}`;
}
async function accept(f) {
  await ctx.F.updateDoc(ctx.F.doc(ctx.db, 'friendships', f.id), { status: 'accepted', acceptedAt: Date.now() });
  publish(true);
}
async function removeFs(f) {
  await ctx.F.deleteDoc(ctx.F.doc(ctx.db, 'friendships', f.id));
  friendStats.delete(otherOf(f));
}
async function setPublic(on) {
  myPublic = on;
  await publish(true);
  globalRows = null;
  loadGlobal(true);
}

/* ------------------------------------------------------------------------
   Numbers
   ------------------------------------------------------------------------ */
// Old summaries count as zero for periods that have moved on
function value(s, period) {
  if (!s) return 0;
  const k = App().keys();
  if (period === 'today') return s.dayKey === k.dayKey ? s.today || 0 : 0;
  if (period === 'week') return s.weekKey === k.weekKey ? s.week || 0 : 0;
  if (period === 'month') return s.monthKey === k.monthKey ? s.month || 0 : 0;
  return s.total || 0;
}
function streakOf(s) {
  if (!s) return 0;
  const k = App().keys();
  return s.dayKey === k.dayKey || s.dayKey === k.yKey ? s.streak || 0 : 0;
}
function last7Of(s) {
  // Shift the saved 7-day window so it lines up with today
  const arr = (s && s.last7) || [];
  if (!s || !s.dayKey) return [0, 0, 0, 0, 0, 0, 0];
  const lag = Math.round((Date.parse(App().keys().dayKey) - Date.parse(s.dayKey)) / 864e5);
  if (lag <= 0) return arr.slice(-7);
  return [...arr.slice(lag), ...Array(Math.min(7, lag)).fill(0)].slice(-7);
}
const fmt = (sec) => App().fmtHM(sec || 0);
const initials = (s) => String((s && s.username) || '?').replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || '?';
function ago(t) {
  if (!t) return 'not yet';
  const m = Math.round((Date.now() - t) / 60e3);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/* ------------------------------------------------------------------------
   UI
   ------------------------------------------------------------------------ */
function paintBadge() {
  const n = ctx ? friendships.filter((f) => f.status === 'pending' && f.to === ctx.user.uid).length : 0;
  document.querySelectorAll('[data-friend-badge]').forEach((b) => { b.hidden = !n; b.textContent = n; });
}

function repaint() {
  if (root && root.isConnected && root.classList.contains('active')) render(root);
}

function render(el) {
  root = el;
  const st = Acc() ? Acc().status() : 'off';
  if (st !== 'in' || !ctx) {
    el.dataset.built = '';
    const msg = {
      off: ['Leaderboard needs accounts', 'Accounts are not turned on for this app yet. Once they are, sign in to add friends and compete.'],
      offline: ['You are offline', 'The leaderboard comes back when you are online again. Your own progress is safe on this device.'],
      loading: ['Loading…', 'Connecting to your account.'],
      naming: ['Pick a username first', 'Friends find you by your username.'],
      out: ['Study with friends', 'Sign in to add friends, see each other’s stats and climb the leaderboard. Guest progress comes with you.'],
    }[st] || ['Loading…', ''];
    el.innerHTML = `<div class="card lb-gate"><div class="lb-gate-ico">${FLAME}</div><h2>${msg[0]}</h2><p class="cap">${msg[1]}</p>
      ${st === 'out' ? '<div class="row gap-s center"><button class="btn primary sm" type="button" data-lb="signin">Sign in</button><button class="btn ghost sm" type="button" data-lb="signup">Create account</button></div>' : ''}
      ${st === 'naming' ? '<button class="btn primary sm" type="button" data-lb="username">Pick username</button>' : ''}</div>`;
    el.onclick = (e) => { const b = e.target.closest('[data-lb]'); if (b) Acc().openLogin(b.dataset.lb); };
    el.onsubmit = null;
    return;
  }
  if (el.dataset.built !== ctx.user.uid) {
    el.dataset.built = ctx.user.uid;
    el.innerHTML = `
      <div class="card lb-card">
        <div class="lb-head">
          <span class="card-title">Leaderboard</span>
          <div class="pillbar lb-scope" role="tablist" aria-label="Who to rank">
            <button class="pill sm" type="button" data-scope="friends">Friends</button>
            <button class="pill sm" type="button" data-scope="everyone">Everyone</button>
          </div>
        </div>
        <div class="pillbar lb-period" role="tablist" aria-label="Time range">${PERIODS.map(([k, n]) => `<button class="pill sm" type="button" data-period="${k}">${n}</button>`).join('')}</div>
        <ol class="lb-list" id="lbList"></ol>
        <div id="lbFoot"></div>
      </div>
      <div class="card fr-card">
        <div class="lb-head"><span class="card-title">Friends</span><span class="cap">You are <b class="lb-me-name">@${esc(ctx.username)}</b></span></div>
        <form class="task-add fr-add" id="frAdd" autocomplete="off">
          <input name="u" placeholder="Add a friend by username" maxlength="21" autocapitalize="none" spellcheck="false" aria-label="Friend's username">
          <button class="pill solid sm" type="submit">Send request</button>
        </form>
        <p class="auth-err fr-err" id="frErr" role="alert"></p>
        <div id="frLists"></div>
      </div>`;
    el.onclick = onClick;
    el.onsubmit = onSubmit;
  }
  if (ui.scope === 'everyone') loadGlobal();
  el.querySelectorAll('[data-scope]').forEach((b) => b.classList.toggle('active', b.dataset.scope === ui.scope));
  el.querySelectorAll('[data-period]').forEach((b) => b.classList.toggle('active', b.dataset.period === ui.period));
  paintBoard(el);
  paintFriends(el);
}

function paintBoard(el) {
  const me = myStats();
  let rows, note = '';
  if (ui.scope === 'friends') {
    rows = [me, ...accepted().map((f) => friendStats.get(otherOf(f)) || { uid: otherOf(f), username: otherName(f), missing: friendStats.has(otherOf(f)) })];
    if (!accepted().length) note = friendsLoaded ? 'Add a friend below to start competing.' : 'Loading friends…';
  } else {
    if (globalErr) note = globalErr;
    else if (!globalRows) note = 'Loading…';
    rows = (globalRows || []).filter((r) => r.uid !== me.uid);
    rows.push(me);
  }
  rows.sort((a, b) => value(b, ui.period) - value(a, ui.period) || streakOf(b) - streakOf(a) || String(a.username).localeCompare(String(b.username)));
  if (ui.scope === 'everyone') rows = rows.slice(0, 100).concat(rows.slice(100).filter((r) => r.uid === me.uid));
  const list = el.querySelector('#lbList');
  let rank = 0, prev = null;
  list.innerHTML = rows.map((r, i) => {
    const v = value(r, ui.period);
    if (v !== prev) { rank = i + 1; prev = v; }
    const isMe = r.uid === me.uid;
    const medal = rank <= 3 && v > 0 ? ` m${rank}` : '';
    const sk = isMe ? me.streak : streakOf(r);
    const sub = r.missing ? 'Has not studied since joining' : isMe && ui.scope === 'everyone' && !myPublic ? 'Only you can see yourself here' : `${sk ? `${FLAME}${sk} day streak` : 'No streak'}${r.level ? ` · Level ${r.level}` : ''}`;
    return `<li><button class="lb-row${isMe ? ' me' : ''}" type="button" data-view="${esc(r.uid)}">
      <span class="lb-rank${medal}">${rank}</span>
      <span class="lb-av">${esc(initials(r))}</span>
      <span class="lb-who"><b>@${esc(r.username)}${isMe ? ' <em>(you)</em>' : ''}</b><small>${sub}</small></span>
      <span class="lb-val tnum">${fmt(v)}</span>
    </button></li>`;
  }).join('') + (note ? `<li class="empty lb-note">${esc(note)}</li>` : '');
  el.querySelector('#lbFoot').innerHTML = ui.scope === 'everyone'
    ? `<label class="switch lb-switch"><span>Show me on the global leaderboard<small class="cap">Anyone signed in can then see your hours, streak and level.</small></span><input type="checkbox" data-public ${myPublic ? 'checked' : ''}></label>`
    : '';
}

function paintFriends(el) {
  const me = ctx.user.uid;
  const inc = friendships.filter((f) => f.status === 'pending' && f.to === me);
  const out = friendships.filter((f) => f.status === 'pending' && f.from === me);
  const acc = accepted().sort((a, b) => otherName(a).localeCompare(otherName(b)));
  const row = (f, actions, sub) => `<li class="fr-row"><span class="lb-av">${esc(initials({ username: otherName(f) }))}</span>
    <span class="lb-who"><b>@${esc(otherName(f))}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="fr-act">${actions}</span></li>`;
  let html = '';
  if (inc.length) html += `<h3 class="fr-h">Requests <span class="badge">${inc.length}</span></h3><ul class="fr-list">${inc.map((f) => row(f,
    `<button class="btn primary sm" type="button" data-accept="${esc(f.id)}">Accept</button><button class="btn ghost sm" type="button" data-remove="${esc(f.id)}">Decline</button>`, 'Wants to be friends')).join('')}</ul>`;
  html += `<h3 class="fr-h">Your friends <span class="cap">${acc.length}</span></h3>`;
  html += acc.length ? `<ul class="fr-list">${acc.map((f) => {
    const s = friendStats.get(otherOf(f));
    const sub = s ? `${fmt(value(s, 'today'))} today · ${streakOf(s) ? `${FLAME}${streakOf(s)}` : 'no streak'} · active ${ago(s.updatedAt)}` : friendStats.has(otherOf(f)) ? 'No stats yet' : 'Loading…';
    return row(f, `<button class="btn ghost sm" type="button" data-view="${esc(otherOf(f))}">View stats</button><button class="icon-btn fr-x" type="button" data-remove="${esc(f.id)}" aria-label="Remove friend" title="Remove friend"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>`, sub);
  }).join('')}</ul>` : `<p class="cap fr-empty">${friendsLoaded ? 'No friends yet. Ask a friend for their username and send them a request. Once they accept, you can see each other’s stats.' : 'Loading…'}</p>`;
  if (out.length) html += `<h3 class="fr-h">Sent <span class="cap">waiting for them to accept</span></h3><ul class="fr-list">${out.map((f) => row(f,
    `<button class="btn ghost sm" type="button" data-remove="${esc(f.id)}">Cancel</button>`, 'Request sent')).join('')}</ul>`;
  el.querySelector('#frLists').innerHTML = html;
}

async function onClick(e) {
  const b = e.target.closest('button, input[data-public]');
  if (!b || !ctx) return;
  const find = (id) => friendships.find((f) => f.id === id);
  if (b.dataset.scope) { ui.scope = b.dataset.scope; render(root); }
  else if (b.dataset.period) { ui.period = b.dataset.period; render(root); }
  else if (b.dataset.public !== undefined) {
    b.disabled = true;
    try { await setPublic(b.checked); App().toast(b.checked ? 'You are on the global leaderboard' : 'You are hidden from the global leaderboard', 'check'); }
    catch (err) { b.checked = !b.checked; App().toast('Could not change that. Check your connection.'); }
    b.disabled = false;
  } else if (b.dataset.accept) {
    const f = find(b.dataset.accept); if (!f) return;
    b.disabled = true;
    try { await accept(f); App().toast(`You and @${esc(otherName(f))} are now friends`, 'check'); }
    catch (err) { b.disabled = false; App().toast('Could not accept. Check your connection.'); }
  } else if (b.dataset.remove) {
    const f = find(b.dataset.remove); if (!f) return;
    if (f.status === 'accepted' && !b.dataset.armed) {
      b.dataset.armed = '1'; b.classList.add('armed'); b.title = 'Tap again to remove';
      App().toast(`Tap × again to remove @${esc(otherName(f))}`);
      setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.classList.remove('armed'); } }, 4000);
      return;
    }
    b.disabled = true;
    try { await removeFs(f); if (f.status === 'accepted') App().toast(`Removed @${esc(otherName(f))}`); }
    catch (err) { b.disabled = false; App().toast('Could not do that. Check your connection.'); }
  } else if (b.dataset.view) openProfile(b.dataset.view);
}

async function onSubmit(e) {
  if (e.target.id !== 'frAdd') return;
  e.preventDefault();
  const f = e.target, btn = f.querySelector('[type=submit]'), err = root.querySelector('#frErr');
  err.textContent = ''; err.classList.remove('ok'); btn.disabled = true;
  try {
    const msg = await addFriend(f.u.value);
    f.u.value = '';
    err.classList.add('ok'); err.textContent = msg + '.';
  } catch (ex) {
    err.textContent = ex && ex.code === 'permission-denied' ? 'Could not send that request. Try again in a moment.' : ex && ex.code ? 'No connection. Try again.' : (ex && ex.message) || 'Something went wrong.';
  }
  btn.disabled = false;
}

function openProfile(uid) {
  const isMe = ctx && uid === ctx.user.uid;
  const s = isMe ? myStats() : friendStats.get(uid) || (globalRows || []).find((r) => r.uid === uid);
  const fr = friendships.find((f) => f.status === 'accepted' && otherOf(f) === uid);
  if (!s) {
    App().openModal(`<h2>@${esc(fr ? otherName(fr) : 'friend')}</h2><p class="sub-t">They have not shared any stats yet. Their numbers show up after they next open Ember while signed in.</p>
      <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Close</button></div>`, (m) => { m.querySelector('[data-close]').onclick = App().closeModal; });
    return;
  }
  const me = myStats();
  const days = last7Of(isMe ? me : s);
  const max = Math.max(1, ...days);
  const bars = `<div class="bars short" style="--gap:8px">${days.map((v, i) => `<div class="bar${i === 6 ? ' hl-orange' : ''}" data-tip="${esc(fmt(v))}"><i style="height:${Math.max(2, (v / max) * 100)}%"></i><small>${App().shortDay(i)}</small></div>`).join('')}</div>`;
  const k = (label, v, cmp) => `<div class="pf-kpi"><small>${label}</small><b class="tnum">${v}</b>${cmp ? `<em>${cmp}</em>` : ''}</div>`;
  const vs = (p) => (isMe ? '' : `You: ${fmt(value(me, p))}`);
  App().openModal(`
    <div class="pf-head"><span class="lb-av big-av">${esc(initials(s))}</span><div><h2>@${esc(s.username)}${isMe ? ' (you)' : ''}</h2>
      <p class="sub-t">${s.name ? `${esc(s.name)} · ` : ''}Level ${s.level || 1} · ${esc(s.rank || 'Unranked')}${isMe ? '' : ` · active ${ago(s.updatedAt)}`}</p></div></div>
    <div class="pf-grid">
      ${k('Today', fmt(value(s, 'today')), vs('today'))}
      ${k('This week', fmt(value(s, 'week')), vs('week'))}
      ${k('This month', fmt(value(s, 'month')), vs('month'))}
      ${k('All time', fmt(s.total), vs('all'))}
      ${k('Streak', `${isMe ? me.streak : streakOf(s)} days`, isMe ? '' : `You: ${me.streak}`)}
      ${k('Best streak', `${s.best || 0} days`, '')}
      ${k('Sessions', (s.sessions || 0).toLocaleString('en-US'), '')}
      ${k('Achievements', s.achievements || 0, '')}
      ${k('Daily goal', fmt((s.goalMin || 0) * 60), '')}
    </div>
    <div class="pf-chart"><span class="card-title">Last 7 days</span>${bars}</div>
    <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Close</button></div>`, (m) => { m.querySelector('[data-close]').onclick = App().closeModal; });
}

// app.js may have drawn the Leaderboard tab before this file loaded
if (App()) repaint(); else window.addEventListener('ember:ready', repaint);
setTimeout(() => { const el = document.getElementById('sub-leaderboard'); if (el && el.classList.contains('active')) render(el); }, 0);
