# Opex — Full Deployment Guide

Two separate repos. Two separate deployments. One URL each.

```
opex-frontend  →  Vercel  (free, static, CDN)
opex-backend   →  Railway (Node.js, Playwright, SQLite)
```

---

## Why Split?

- If someone attacks your frontend URL, your database is unreachable — it's on a different server
- Backend rejects all requests not coming from your Vercel domain (CORS lock)
- Frontend has zero server code — nothing to exploit there
- Railway handles Node.js, Playwright browsers, FFmpeg, cron jobs
- Vercel handles HTML/CSS/JS delivery at the edge — fast globally

---

## Step 1 — Push Both Repos to GitHub

You need two GitHub repos: `opex-backend` and `opex-frontend`.

### On your computer:

```bash
# ── Backend ────────────────────────────────────────────
cd opex-backend
git init
git add .
git commit -m "Initial Opex backend"
# Create repo on github.com/new named "opex-backend" (no README, no .gitignore)
git remote add origin https://github.com/YOUR_USERNAME/opex-backend.git
git branch -M main
git push -u origin main

# ── Frontend ───────────────────────────────────────────
cd ../opex-frontend
git init
git add .
git commit -m "Initial Opex frontend"
# Create repo on github.com/new named "opex-frontend" (no README, no .gitignore)
git remote add origin https://github.com/YOUR_USERNAME/opex-frontend.git
git branch -M main
git push -u origin main
```

---

## Step 2 — Deploy Backend on Railway

1. Go to **https://railway.app** → Sign up / Log in
2. Click **New Project → Deploy from GitHub repo**
3. Select **opex-backend**
4. Railway detects Node.js automatically

### Add a Persistent Volume (CRITICAL)

Without this, your database and browser sessions are wiped on every deploy.

- In your Railway project → click your service → **Volumes** tab
- Click **Add Volume**
- Mount path: `/data`
- Size: 5 GB (free tier allows this)

### Set Environment Variables on Railway

Go to your service → **Variables** tab → add these one by one:

| Variable | Value |
|----------|-------|
| `ANTHROPIC_API_KEY` | `sk-ant-api03-...` (from console.anthropic.com) |
| `JWT_SECRET` | Any random 40+ character string |
| `ADMIN_KEY` | Any secret string (for manual tier changes) |
| `NODE_ENV` | `production` |
| `DB_PATH` | `/data/opex.db` |
| `FREE_MONTHLY_LIMIT` | `50` |
| `PRO_MONTHLY_LIMIT` | `1000` |
| `RUNWAY_API_KEY` | Your RunwayML key (leave blank if not using AI video gen) |
| `FREEMIUS_SECRET_KEY` | Your Freemius webhook secret (leave blank for now) |
| `FRONTEND_URL` | Leave blank for now — fill in after Vercel deploy (Step 3) |

### Get Your Railway URL

After deploy: click your service → **Settings** → **Domains** → Generate Domain.
It will look like: `https://opex-backend.up.railway.app`

**Copy this URL — you need it for Step 3.**

---

## Step 3 — Deploy Frontend on Vercel

1. Go to **https://vercel.com** → Sign up / Log in with GitHub
2. Click **Add New Project**
3. Import **opex-frontend** repo
4. Framework Preset: **Other** (it's plain HTML, not a framework)
5. Root Directory: `/` (default)
6. Build Command: leave **blank**
7. Output Directory: leave **blank** (or set to `.`)
8. Click **Deploy**

Vercel gives you a URL like: `https://opex-frontend.vercel.app`

---

## Step 4 — Connect Frontend to Backend

### 4a. Update config.js

Open `opex-frontend/js/config.js` and replace the placeholder with your Railway URL:

```js
window.OPEX_CONFIG = {
  API:      'https://opex-backend.up.railway.app',  // ← your Railway URL
  WS:       'https://opex-backend.up.railway.app',  // ← same URL
  FREEMIUS: 'https://checkout.freemius.com/...'     // ← your Freemius link
};
```

Also update the socket.io script src in `index.html`:
```html
s.src = 'https://opex-backend.up.railway.app/socket.io/socket.io.js';
```

Then push:
```bash
cd opex-frontend
git add .
git commit -m "Set backend URL"
git push
```

Vercel auto-redeploys in ~30 seconds.

### 4b. Tell the Backend Your Frontend URL

Go back to Railway → your service → Variables → add:

| Variable | Value |
|----------|-------|
| `FRONTEND_URL` | `https://opex-frontend.vercel.app` |

Railway auto-redeploys. Now CORS is locked — only your Vercel URL can talk to the backend.

---

## Step 5 — Freemius Billing Setup

1. Go to **https://freemius.com** → Create account
2. Create a new **SaaS** product, name it Opex
3. Set a plan: $70/month
4. From your Freemius dashboard get:
   - Plugin/Product ID
   - Plan ID
   - Secret Key
5. Update `config.js` with your Freemius checkout URL
6. In Freemius dashboard → **Webhooks** → Add webhook URL:
   ```
   https://opex-backend.up.railway.app/api/billing/freemius/webhook
   ```
7. Add `FREEMIUS_SECRET_KEY` to Railway env vars

When someone pays, Freemius hits the webhook → backend upgrades their account to Pro → they get Opus 4.6 access.

---

## Step 6 — Test Everything

```
1. Open https://opex-frontend.vercel.app
2. Register an account
3. Go to Platforms → connect WhatsApp (scan QR with your phone)
4. Go to Tasks → type "build me a landing page" → Run
5. Watch the task complete and result appear
6. Go to Messages — incoming messages will appear here with AI draft replies
```

---

## Updating the App

**Backend changes:**
```bash
cd opex-backend
# make your changes
git add . && git commit -m "update" && git push
# Railway auto-redeploys
```

**Frontend changes:**
```bash
cd opex-frontend
# make your changes
git add . && git commit -m "update" && git push
# Vercel auto-redeploys in ~30 seconds
```

---

## Manual Tier Management (Admin)

Upgrade a user to Pro manually (useful for testing or comping a user):

```bash
curl -X POST https://opex-backend.up.railway.app/api/billing/manual-upgrade \
  -H "Authorization: Bearer USER_JWT_TOKEN" \
  -H "x-admin-key: YOUR_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"userId": "the-user-uuid"}'
```

You can find user UUIDs in your SQLite database on Railway.

---

## Security Summary

| Layer | Protection |
|-------|-----------|
| CORS | Backend rejects all origins except your Vercel URL |
| Helmet | Security headers on every response |
| Rate limiting | 200 req/15min global, 20 login attempts/15min, 60 tasks/15min |
| JWT | All protected routes require a valid token |
| Per-user credits | Each user's usage is isolated — no one can drain another user |
| No frontend secrets | API key never leaves the Railway server |
| Separate deployments | Frontend compromise cannot touch backend or database |

---

## File Structure

```
opex-backend/
├── server.js              ← Entry point (API only, no static files)
├── nixpacks.toml          ← Installs FFmpeg + Playwright on Railway
├── db/database.js
├── middleware/{auth,usage}.js
├── routes/{auth,billing,platforms,tasks}.js
├── services/
│   ├── ai.js              ← Anthropic API (Sonnet free / Opus pro)
│   ├── browser.js         ← Playwright session manager
│   ├── polling.js         ← 60s message reader
│   ├── usage.js           ← Credit management + monthly reset
│   ├── platforms/         ← WhatsApp, Telegram, Instagram, Gmail, Discord
│   └── tasks/             ← code.js, design.js, video.js

opex-frontend/
├── index.html             ← Single page app
├── vercel.json            ← SPA routing + security headers
├── css/style.css          ← All styles
└── js/
    ├── config.js          ← THE ONLY FILE TO EDIT FOR DEPLOYMENT
    └── app.js             ← All frontend logic
```
