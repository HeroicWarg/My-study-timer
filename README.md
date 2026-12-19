# Ember · Study Timer

A minimalist dark study timer. Plain HTML, CSS and JavaScript, no build step.
All data stays in the browser's `localStorage` on each device.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page structure |
| `styles.css` | Dark theme, layout, animations |
| `app.js` | Timers, data, stats, achievements, sound |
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

## Your data

Data is stored per browser and per device; it does not sync between devices.
Use **avatar → Export backup** to save a JSON file and **Import backup** to restore it on another device.
**Clear sample data** removes only the demo sessions. **Reset / Clear all data** wipes everything.
