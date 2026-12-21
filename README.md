# Ember · Study Timer

A minimalist dark study timer. Plain HTML, CSS and JavaScript, no build step.
All data stays in the browser's `localStorage` on each device.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page structure |
| `styles.css` | Dark theme, layout, animations |
| `app.js` | Timers, data, stats, achievements, sound |
| `account.js` | Login page, guest mode and cloud sync (optional, uses Firebase) |
| `social.js` | Friends and leaderboard (needs accounts) |
| `firebase-config.js` | Your Firebase keys. Empty = guest mode only |
| `firestore.rules` | Database rules to paste into Firebase |
| `manifest.json` | Lets you install it as an app |
| `sw.js` | Service worker that makes it work offline |
| `icons/` | App icons |

## Try it locally

Opening `index.html` directly works, but installing and offline mode need a web server.
From this folder run `python -m http.server 8000` and open http://localhost:8000.

## Deploy for free (pick one)

### GitHub Pages
1. Create a new repository on github.com (for example `study-timer`). It can be public, or private on a paid plan.
2. Click **Add file → Upload files**, drag in everything from this folder (keep the `icons` folder), and click **Commit changes**.
3. Go to **Settings → Pages**. Under **Build and deployment**, set Source to **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. After a minute or two your app is live at `https://<your-username>.github.io/study-timer/`.

### Cloudflare Pages
1. Sign in at dash.cloudflare.com and open **Workers & Pages → Create → Pages → Upload assets**.
2. Name the project, drag this folder in, and click **Deploy**.
3. It goes live at `https://<project-name>.pages.dev`.

### Vercel
1. Sign in at vercel.com, click **Add New → Project**, and import the GitHub repository from above.
2. Keep Framework Preset as **Other** with no build command, then click **Deploy**.

## Install it as an app

- **Windows / macOS (Chrome or Edge):** open the site and click the install icon in the address bar.
- **Android (Chrome):** menu → **Add to Home screen** or **Install app**.
- **iPad / iPhone (Safari):** Share → **Add to Home Screen**.

## Updating later

Edit the files, upload them again, and change `VERSION` in `sw.js` (for example `ember-v2`)
so installed copies pick up the new version.

## Accounts (login, guest mode, sync)

Accounts are off until you add Firebase keys. Without them the app works exactly as before.
Once on, the first visit shows a login page with **Sign in**, **Create account** (username + password),
**Continue with Google** and **Continue as guest**. Guest mode is the normal app on local data.
When a guest signs in or signs up, everything they did on that device is merged into the account.
In **avatar → Account** people can link an email (needed for "Forgot password") or a Google account,
and sign out. Signing out leaves the device as a fresh guest.

Turn it on (free Firebase "Spark" plan, about 10 minutes):
1. Go to console.firebase.google.com → **Create a project** (Google Analytics not needed).
2. **Build → Authentication → Get started.** On **Sign-in method**, enable **Email/Password** and **Google**.
3. **Authentication → Settings → Authorized domains → Add domain:** `heroicwarg.github.io`.
4. **Build → Firestore Database → Create database** (production mode, any region). Open the **Rules** tab,
   paste the contents of `firestore.rules`, and click **Publish**.
5. **Project settings (gear) → Your apps → Web (`</>`)**, register an app, and copy the `firebaseConfig`
   values into `firebase-config.js`. Commit and push. (These keys are meant to be public; the rules protect the data.)

Notes: a username is turned into a placeholder login email behind the scenes, so password reset only
works after an email is linked. Anyone who knows an exact username can look up the email linked to it
(that's how username sign-in works without a server). Each account's data is stored in one Firestore
document, which holds roughly 4,000+ sessions; export a backup now and then.

## Friends and leaderboard

Needs accounts (above). Open the **Leaderboard** tab at the top (shortcut: L).
- **Add a friend** by typing their username. They get a request (with a badge on the Leaderboard tab) and can
  accept or decline. Only after they accept can you see each other's stats: tap a friend to see today, this week,
  this month, all time, streak, level and the last 7 days, next to your own numbers.
- **Leaderboard** ranks you and your friends by Today, Week, Month or All time. **Everyone** shows people who
  turned on "Show me on the global leaderboard" (off by default).
- Removing a friend (tap × twice) stops sharing both ways.
- If you set up Firebase before this feature, paste the new `firestore.rules` into the Rules tab again and publish.
- Stats are a summary each person's app uploads, so a determined person could fake their own numbers.

## Your data

As a guest, data is stored per browser and per device. Signed in, it syncs to your account.
Use **avatar → Export backup** to save a JSON file and **Import backup** to restore it on another device.
**Reset / Clear all data** wipes everything.
