/* ==========================================================================
   Ember · Accounts (optional)
   Login page, guest mode, and cloud sync through Firebase (Auth + Firestore).
   - Guest mode works exactly like before: everything stays in localStorage.
   - Sign up with a username + password. Under the hood the username becomes
     a placeholder email (<name>@ember-users.example.com), because Firebase
     signs people in by email. Linking a real email later replaces it, which
     is what makes "forgot password" possible.
   - On sign in, guest progress on this device is merged into the account.
   - Accounts stay off until firebase-config.js has an apiKey.
   ========================================================================== */
import { firebaseConfig } from './firebase-config.js?v=21';

const FB = 'https://www.gstatic.com/firebasejs/13.5.1';
const CHOICE_KEY = 'ember.authChoice';   // 'guest' once someone picks guest mode
const SYNC_KEY = 'ember.sync.v1';        // { uid, syncedAt, dirty }
const DATA_KEY = 'ember.v1';
const SYNTH_DOMAIN = 'ember-users.example.com';
const NAME_RE = /^[a-z0-9_.]{3,20}$/;

const configured = !!(firebaseConfig && firebaseConfig.apiKey);
const App = () => window.EmberApp;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let DEVICE = localStorage.getItem('ember.device');
if (!DEVICE) { DEVICE = Math.random().toString(36).slice(2, 12); localStorage.setItem('ember.device', DEVICE); }

let F = null;            // loaded Firebase functions
let auth = null, db = null;
let cur = null;          // signed-in Firebase user
let profile = null;      // { username, email }
let loadFailed = false;
let authResolved = false;
let busy = false;        // true while sign-up runs, so the auth listener waits
let unsub = null;
let syncState = '';      // shown in Settings

const getMeta = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; } };
const setMeta = (m) => localStorage.setItem(SYNC_KEY, JSON.stringify(m));
const normName = (s) => String(s || '').trim().toLowerCase().replace(/^@/, '');
const synth = (u) => `${u}@${SYNTH_DOMAIN}`;
const isSynth = (e) => !e || e.endsWith('@' + SYNTH_DOMAIN);
const hasGoogle = () => !!(cur && cur.providerData.some((p) => p.providerId === 'google.com'));
const realEmail = () => (cur && !isSynth(cur.email) ? cur.email : '');

/* ------------------------------------------------------------------------
   Public hooks used by app.js
   ------------------------------------------------------------------------ */
window.EmberAccount = {
  signedIn: () => !!cur,
  renderSettings,
  openLogin: (view) => showAuth(view || 'signin'),
  configured: () => configured,
  // Used by social.js (friends + leaderboard)
  ctx: () => (cur && db && profile && profile.username ? { F, db, user: cur, username: profile.username } : null),
  status: () => (!configured ? 'off' : loadFailed ? 'offline' : !F || !authResolved ? 'loading' : cur ? (profile && profile.username ? 'in' : 'naming') : 'out'),
};
const announce = () => window.dispatchEvent(new CustomEvent('ember:auth'));

if (configured) boot();

async function boot() {
  try {
    const [appM, authM, fsM] = await Promise.all([
      import(`${FB}/firebase-app.js`), import(`${FB}/firebase-auth.js`), import(`${FB}/firebase-firestore.js`),
    ]);
    F = { ...appM, ...authM, ...fsM };
  } catch (e) {
    // Offline or blocked: the app keeps working on local data
    loadFailed = true;
    announce();
    return;
  }
  const app = F.initializeApp(firebaseConfig);
  auth = F.getAuth(app);
  db = F.getFirestore(app);
  F.getRedirectResult(auth).catch((e) => App().toast(esc(errText(e))));

  F.onAuthStateChanged(auth, async (user) => {
    const first = !authResolved;
    authResolved = true;
    if (busy) return;
    if (user) {
      cur = user;
      hideAuth();
      await afterSignIn(user);
    } else {
      cur = null; profile = null;
      if (unsub) { unsub(); unsub = null; }
      if (first && !localStorage.getItem(CHOICE_KEY)) showAuth('signin');
    }
    paintAvatar();
    announce();
  });

  window.addEventListener('ember:saved', () => {
    if (!cur) return;
    saveSeq++;
    setMeta({ ...getMeta(), uid: cur.uid, dirty: true });
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushNow, 1500);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && cur && getMeta().dirty) pushNow();
    if (!document.hidden && cur) cur.reload().then(syncEmail).catch(() => {});
  });
}

/* ------------------------------------------------------------------------
   Sync
   ------------------------------------------------------------------------ */
let pushTimer = 0, saveSeq = 0;

async function pushNow() {
  if (!cur || !db) return;
  clearTimeout(pushTimer);
  const seq = saveSeq, now = Date.now();
  const data = JSON.stringify(App().getData());
  if (data.length > 950000) { syncState = 'Too much data to sync'; App().toast('Your history is too big to sync. Export a backup to keep it safe.'); return; }
  try {
    await F.setDoc(F.doc(db, 'users', cur.uid), { data, updatedAt: now, device: DEVICE }, { merge: true });
    setMeta({ uid: cur.uid, syncedAt: now, dirty: seq !== saveSeq });
    syncState = 'Synced';
  } catch (e) {
    syncState = 'Not synced yet (offline?)';
  }
}

// Combine two copies of the data. Sessions, tasks and labels are joined;
// settings come from `base` unless takeExtraSettings is true.
function merge(base, extra, takeExtraSettings) {
  const out = JSON.parse(JSON.stringify(base || {}));
  extra = extra || {};
  const join = (a = [], b = [], key) => {
    const seen = new Set(a.map(key)); const res = a.slice();
    for (const x of b) if (x && !seen.has(key(x))) { seen.add(key(x)); res.push(x); }
    return res;
  };
  out.sessions = join(out.sessions, extra.sessions, (s) => s.id).sort((a, b) => a.start - b.start);
  out.tasks = join(out.tasks, extra.tasks, (t) => t.id);
  out.labels = join(out.labels, extra.labels, (l) => String(l.name).toLowerCase());
  out.earned = { ...(extra.earned || {}), ...(out.earned || {}) };
  for (const k in extra.earned || {}) out.earned[k] = Math.min(out.earned[k], extra.earned[k]);
  out.tasksDone = Math.max(out.tasksDone || 0, extra.tasksDone || 0);
  if (takeExtraSettings && extra.settings) out.settings = extra.settings;
  return out;
}

async function afterSignIn(user) {
  const ref = F.doc(db, 'users', user.uid);
  let remote = null;
  try { const snap = await F.getDoc(ref); remote = snap.exists() ? snap.data() : null; }
  catch (e) { syncState = 'Not synced yet (offline?)'; return; }
  profile = { username: remote && remote.username, email: remote && remote.email };
  const remoteData = remote && remote.data ? JSON.parse(remote.data) : null;
  const meta = getMeta();
  const local = App().getData();
  let next = null, push = false;

  if (meta.uid !== user.uid) {
    // First time this account is used on this device: bring the guest progress along
    const guestHad = (local.sessions || []).length + (local.tasks || []).length;
    next = remoteData ? merge(remoteData, local, false) : local;
    push = true;
    if (guestHad) App().toast('Your guest progress was moved into your account', 'check');
  } else if (remoteData && (remote.updatedAt || 0) > (meta.syncedAt || 0)) {
    next = meta.dirty ? merge(remoteData, local, true) : remoteData;
    push = !!meta.dirty;
  } else {
    push = !!meta.dirty || !remoteData;
  }
  if (next) App().setData(next);
  setMeta({ uid: user.uid, syncedAt: remote ? remote.updatedAt || 0 : 0, dirty: push });
  localStorage.setItem(CHOICE_KEY, 'account');
  if (push) await pushNow(); else syncState = 'Synced';

  if (unsub) unsub();
  unsub = F.onSnapshot(ref, (snap) => {
    if (!snap.exists() || snap.metadata.hasPendingWrites) return;
    const r = snap.data(), m = getMeta();
    if (r.username) profile = { username: r.username, email: r.email };
    if (!r.data || r.device === DEVICE || (r.updatedAt || 0) <= (m.syncedAt || 0)) return;
    const rd = JSON.parse(r.data);
    App().setData(m.dirty ? merge(rd, App().getData(), true) : rd);
    setMeta({ ...m, syncedAt: r.updatedAt });
    if (m.dirty) pushNow();
  }, () => {});

  if (!profile.username) { showAuth('username'); return; }
  syncEmail();
}

// After someone confirms a new email, Firebase switches the login email.
// Keep the username lookup in step so username sign-in still works.
async function syncEmail() {
  if (!cur || !profile || !profile.username) return;
  const email = realEmail();
  if (!email || email === profile.email) return;
  try {
    await F.setDoc(F.doc(db, 'usernames', profile.username), { uid: cur.uid, email, pendingEmail: F.deleteField() }, { merge: true });
    await F.setDoc(F.doc(db, 'users', cur.uid), { email }, { merge: true });
    profile.email = email;
  } catch (e) { /* try again next time */ }
}

/* ------------------------------------------------------------------------
   Account actions
   ------------------------------------------------------------------------ */
function errText(e) {
  const c = (e && e.code) || '';
  const map = {
    'auth/invalid-credential': 'Wrong username or password.',
    'auth/wrong-password': 'Wrong username or password.',
    'auth/user-not-found': 'Wrong username or password.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/email-already-in-use': 'That email is already used by another account.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed.',
    'auth/cancelled-popup-request': 'Google sign-in was closed.',
    'auth/credential-already-in-use': 'That Google account is already linked to another Ember account.',
    'auth/provider-already-linked': 'Google is already linked to this account.',
    'auth/unauthorized-domain': 'This website is not allowed in Firebase yet (add it under Authentication > Settings > Authorized domains).',
    'auth/operation-not-allowed': 'This sign-in method is turned off in Firebase.',
  };
  return map[c] || (e && e.message && !c ? e.message : 'Something went wrong. Please try again.');
}

async function lookupName(u) {
  const snap = await F.getDoc(F.doc(db, 'usernames', u));
  return snap.exists() ? snap.data() : null;
}

async function signUp(username, password) {
  const u = normName(username);
  if (!NAME_RE.test(u)) throw new Error('Usernames are 3 to 20 characters: letters, numbers, dot or underscore.');
  if (password.length < 6) throw new Error('Use a password with at least 6 characters.');
  if (await lookupName(u)) throw new Error('That username is taken. Try another one.');
  busy = true;
  try {
    const cred = await F.createUserWithEmailAndPassword(auth, synth(u), password);
    try { await claimName(cred.user, u, null); }
    catch (e) { await F.deleteUser(cred.user).catch(() => {}); throw e; }
    F.updateProfile(cred.user, { displayName: u }).catch(() => {});
    cur = cred.user;
  } finally { busy = false; }
  hideAuth();
  await afterSignIn(cur);
  paintAvatar();
  announce();
  App().toast(`Welcome, @${esc(u)}`, 'check');
}

async function claimName(user, u, email) {
  const nameRef = F.doc(db, 'usernames', u);
  await F.runTransaction(db, async (tx) => {
    const s = await tx.get(nameRef);
    if (s.exists() && s.data().uid !== user.uid) throw new Error('That username is taken. Try another one.');
    tx.set(nameRef, { uid: user.uid, email: email || user.email });
    tx.set(F.doc(db, 'users', user.uid), { username: u, email: isSynth(email || user.email) ? null : (email || user.email), createdAt: Date.now() }, { merge: true });
  });
  profile = { username: u, email: isSynth(email || user.email) ? null : (email || user.email) };
}

async function signIn(id, password) {
  id = String(id || '').trim();
  let emails;
  if (id.includes('@')) emails = [id];
  else {
    const rec = await lookupName(normName(id));
    if (!rec) throw new Error('No account with that username.');
    emails = [rec.email, rec.pendingEmail].filter(Boolean);
  }
  let lastErr = null;
  for (const email of emails) {
    try { await F.signInWithEmailAndPassword(auth, email, password); return; }
    catch (e) { lastErr = e; if (e.code === 'auth/too-many-requests' || e.code === 'auth/network-request-failed') break; }
  }
  throw lastErr;
}

async function googleSignIn() {
  const provider = new F.GoogleAuthProvider();
  try { await F.signInWithPopup(auth, provider); }
  catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') await F.signInWithRedirect(auth, provider);
    else throw e;
  }
}

async function resetPassword(id) {
  id = String(id || '').trim();
  let email = id.includes('@') ? id : null;
  if (!email) {
    const rec = await lookupName(normName(id));
    if (!rec) throw new Error('No account with that username.');
    if (isSynth(rec.email)) throw new Error('This account has no email linked, so the password cannot be reset by email. If you linked Google, use "Continue with Google".');
    email = rec.email;
  }
  await F.sendPasswordResetEmail(auth, email);
  return email;
}

async function reauth(password) {
  if (password) await F.reauthenticateWithCredential(cur, F.EmailAuthProvider.credential(cur.email, password));
  else await F.reauthenticateWithPopup(cur, new F.GoogleAuthProvider());
}

async function linkEmail(email, password) {
  email = String(email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('That email address does not look right.');
  const go = () => F.verifyBeforeUpdateEmail(cur, email, { url: location.origin + location.pathname });
  try { await go(); }
  catch (e) {
    if (e.code !== 'auth/requires-recent-login') throw e;
    await reauth(password);
    await go();
  }
  if (profile && profile.username) await F.setDoc(F.doc(db, 'usernames', profile.username), { pendingEmail: email }, { merge: true }).catch(() => {});
}

async function linkGoogle() {
  await F.linkWithPopup(cur, new F.GoogleAuthProvider());
  await cur.reload();
  syncEmail();
}

async function signOutNow() {
  if (getMeta().dirty) await pushNow();
  if (unsub) { unsub(); unsub = null; }
  await F.signOut(auth);
  // Leave this device as a fresh guest, so the next person doesn't see this account's data
  localStorage.removeItem(DATA_KEY);
  localStorage.removeItem(SYNC_KEY);
  localStorage.removeItem(CHOICE_KEY);
  location.reload();
}

/* ------------------------------------------------------------------------
   UI: avatar, Settings section, login page
   ------------------------------------------------------------------------ */
function paintAvatar() {
  const a = document.getElementById('avatarBtn');
  if (!a) return;
  a.classList.toggle('signed-in', !!cur);
  a.title = cur ? `Signed in${profile && profile.username ? ' as @' + profile.username : ''}` : 'Guest mode';
}

function renderSettings(el) {
  if (!el || !configured) return;
  let html;
  if (loadFailed || !F) {
    html = `<p class="cap">${loadFailed ? 'Accounts are offline right now. Your progress is safe on this device.' : 'Loading account…'}</p>`;
  } else if (!cur) {
    html = `<div class="acct-row"><div><b>Guest mode</b><p class="cap">Progress stays on this device. Sign in to save it to an account and use it anywhere.</p></div></div>
      <div class="row gap-s"><button class="btn primary sm" type="button" data-a="signin">Sign in</button><button class="btn ghost sm" type="button" data-a="signup">Create account</button></div>`;
  } else {
    const email = realEmail();
    html = `<div class="acct-row"><div><b>@${esc(profile && profile.username || cur.displayName || 'account')}</b><p class="cap">${esc(syncState || 'Synced')}</p></div>
        <button class="btn ghost sm" type="button" data-a="signout">Sign out</button></div>
      <ul class="acct-links">
        <li><span>Email</span>${email ? `<em>${esc(email)}</em>` : `<button class="link-btn" type="button" data-a="email">Link email</button>`}</li>
        <li><span>Google</span>${hasGoogle() ? '<em>Linked</em>' : '<button class="link-btn" type="button" data-a="google">Link Google account</button>'}</li>
      </ul>
      ${email || hasGoogle() ? '' : '<p class="cap">Link an email so you can reset your password if you forget it.</p>'}`;
  }
  el.className = 'acct-sec';
  el.innerHTML = `<h3>Account</h3>${html}`;
  el.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'signin' || a === 'signup') { App().closeModal(); showAuth(a); }
    else if (a === 'signout') { b.disabled = true; b.textContent = 'Signing out…'; try { await signOutNow(); } catch (err) { App().toast(esc(errText(err))); b.disabled = false; } }
    else if (a === 'google') { try { await linkGoogle(); App().toast('Google account linked. You can sign in with Google now.', 'check'); renderSettings(el); } catch (err) { App().toast(esc(errText(err))); } }
    else if (a === 'email') openLinkEmail();
  };
}

function openLinkEmail() {
  const needsPw = !hasGoogle() || cur.providerData.some((p) => p.providerId === 'password');
  App().openModal(`
    <h2>Link your email</h2>
    <p class="sub-t">We'll send a link to confirm it. After that you can sign in with this email and reset your password if you forget it.</p>
    <form id="linkForm">
      <label class="field"><span>Email or Gmail address</span><input name="email" type="email" autocomplete="email" required></label>
      ${needsPw ? '<label class="field"><span>Your current password</span><input name="pw" type="password" autocomplete="current-password" required></label>' : ''}
      <p class="auth-err" id="linkErr" role="alert"></p>
      <div class="modal-actions"><button class="btn ghost sm" type="button" data-close>Cancel</button><button class="btn primary sm" type="submit">Send link</button></div>
    </form>`, (m) => {
    m.querySelector('[data-close]').onclick = App().closeModal;
    m.querySelector('#linkForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('[type=submit]'), err = m.querySelector('#linkErr');
      btn.disabled = true; err.textContent = '';
      try {
        if (needsPw) await reauth(f.pw.value);
        await linkEmail(f.email.value, needsPw ? f.pw.value : null);
        App().closeModal();
        App().toast(`Check ${esc(f.email.value)} and tap the link to finish.`, 'check');
      } catch (ex) { err.textContent = errText(ex); btn.disabled = false; }
    };
  });
}

let authEl = null;
function hideAuth() { if (authEl) { authEl.remove(); authEl = null; } }

function showAuth(view) {
  if (!configured) return;
  if (!F) { App().toast(loadFailed ? 'Accounts are offline right now.' : 'Still loading, try again in a second.'); return; }
  if (!authEl) {
    authEl = document.createElement('div');
    authEl.className = 'auth-screen';
    authEl.setAttribute('role', 'dialog');
    authEl.setAttribute('aria-modal', 'true');
    document.body.appendChild(authEl);
  }
  const brand = `<div class="auth-brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M16 9.5c.8 2.6 4.6 4.4 4.6 8.4a4.6 4.6 0 0 1-9.2 0c0-1.9 1-3 1.9-3.9.2 1.3.9 2 1.7 2.3-.4-2.6.2-4.9 1-6.8Z" fill="currentColor"/></svg><span>Ember</span></div>`;
  const google = `<button class="btn ghost auth-google" type="button" data-v="google"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2-1.9 3.2-4.7 3.2-8Z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1-3.7 1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8Z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4Z"/></svg>Continue with Google</button>`;
  const guest = `<button class="link-btn auth-guest" type="button" data-v="guest">Continue as guest</button>`;
  const views = {
    signin: `<h1>Welcome back</h1><p class="sub-t">Sign in to keep your streaks and progress in your account.</p>
      <form data-f="signin">
        <label class="field"><span>Username or email</span><input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
        <label class="field"><span>Password</span><input name="pw" type="password" autocomplete="current-password" required></label>
        <button class="link-btn auth-forgot" type="button" data-v="forgot">Forgot password?</button>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary auth-main" type="submit">Sign in</button>
      </form>
      <div class="auth-or"><span>or</span></div>${google}
      <p class="auth-switch">New here? <button class="link-btn" type="button" data-v="signup">Create an account</button></p>${guest}`,
    signup: `<h1>Create your account</h1><p class="sub-t">Pick a username and password. Anything you did as a guest comes with you.</p>
      <form data-f="signup">
        <label class="field"><span>Username</span><input name="u" autocomplete="username" autocapitalize="none" spellcheck="false" minlength="3" maxlength="20" pattern="[A-Za-z0-9_.]{3,20}" required></label>
        <label class="field"><span>Password (6+ characters)</span><input name="pw" type="password" autocomplete="new-password" minlength="6" required></label>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary auth-main" type="submit">Create account</button>
      </form>
      <div class="auth-or"><span>or</span></div>${google}
      <p class="auth-switch">Have an account? <button class="link-btn" type="button" data-v="signin">Sign in</button></p>${guest}`,
    forgot: `<h1>Reset your password</h1><p class="sub-t">Enter your username or the email you linked. We'll email you a reset link.</p>
      <form data-f="forgot">
        <label class="field"><span>Username or email</span><input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary auth-main" type="submit">Send reset link</button>
      </form>
      <p class="auth-switch"><button class="link-btn" type="button" data-v="signin">Back to sign in</button></p>`,
    username: `<h1>Pick a username</h1><p class="sub-t">This is how you'll sign in and how the app greets you.</p>
      <form data-f="username">
        <label class="field"><span>Username</span><input name="u" autocapitalize="none" spellcheck="false" minlength="3" maxlength="20" pattern="[A-Za-z0-9_.]{3,20}" required></label>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary auth-main" type="submit">Continue</button>
      </form>`,
  };
  authEl.innerHTML = `<div class="auth-card">${brand}${views[view] || views.signin}</div>`;
  const first = authEl.querySelector('input'); first && first.focus({ preventScroll: true });

  authEl.onclick = async (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const v = b.dataset.v;
    if (v === 'guest') { localStorage.setItem(CHOICE_KEY, 'guest'); hideAuth(); App().toast('Guest mode. Your progress stays on this device.'); }
    else if (v === 'google') {
      const err = authEl.querySelector('.auth-err');
      try { await googleSignIn(); } catch (ex) { if (err) err.textContent = errText(ex); }
    } else showAuth(v);
  };
  const form = authEl.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, err = f.querySelector('.auth-err'), btn = f.querySelector('[type=submit]');
    err.textContent = ''; btn.disabled = true;
    try {
      const kind = f.dataset.f;
      if (kind === 'signin') await signIn(f.id.value, f.pw.value);
      else if (kind === 'signup') await signUp(f.u.value, f.pw.value);
      else if (kind === 'forgot') {
        const to = await resetPassword(f.id.value);
        err.classList.add('ok');
        err.textContent = `Reset link sent to ${to.replace(/^(.).*(@.*)$/, '$1•••$2')}. Check your inbox and spam folder.`;
      } else if (kind === 'username') {
        const u = normName(f.u.value);
        if (!NAME_RE.test(u)) throw new Error('Usernames are 3 to 20 characters: letters, numbers, dot or underscore.');
        await claimName(cur, u, cur.email);
        hideAuth(); paintAvatar(); announce(); App().toast(`Welcome, @${esc(u)}`, 'check');
      }
    } catch (ex) { err.classList.remove('ok'); err.textContent = errText(ex); }
    if (btn.isConnected) btn.disabled = false;
  };
}
