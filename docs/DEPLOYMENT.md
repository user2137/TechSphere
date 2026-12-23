# Deployment Guide (Vercel + Render)

## 1. Backend Deployment (Render)
1. Push this repository to GitHub (ensure `.env` and `*-firebase-adminsdk-*.json` are NOT committed — they are already in `.gitignore`).
2. In [Render](https://render.com/), create a **Blueprint** from your repo (uses `render.yaml`) or a **Web Service** with:
   - **Root Directory:** `.`
   - **Build Command:** `npm install && npm run build:backend`
   - **Start Command:** `npm --workspace=backend run start`
   - **Health Check Path:** `/api/health`
3. Configure Environment Variables in Render:
   - `NODE_ENV=production`
   - `PORT=5000`
   - `FRONTEND_URL=https://your-techsphere-app.vercel.app`
   - `GEMINI_API_KEY=<your-gemini-key>`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite,gemini-2.0-flash`
   - `FIREBASE_PROJECT_ID=<your-project-id>`
   - `FIREBASE_CLIENT_EMAIL=<your-client-email>`
   - `FIREBASE_PRIVATE_KEY=<your-private-key-with-\n>`
   - `ADMIN_EMAILS=<your-admin-email>`
   - `ENABLE_CRON=true`
   - `INGESTION_CRON=*/30 * * * *`

## 2. Frontend Deployment (Vercel)
1. Import the repository into [Vercel](https://vercel.com/) (or run `vercel --prod` from `frontend/`).
2. Configure:
   - **Framework Preset:** Vite
   - **Build Command:** `npm run build:frontend`
   - **Output Directory:** `frontend/dist`
   - SPA routing is handled automatically by `frontend/vercel.json`.
3. Configure Environment Variables in Vercel:
   - `VITE_API_URL=https://your-render-backend.onrender.com/api`
   - `VITE_SITE_URL=https://your-techsphere-app.vercel.app`
   - `VITE_FIREBASE_API_KEY=...`
   - `VITE_FIREBASE_AUTH_DOMAIN=...`
   - `VITE_FIREBASE_PROJECT_ID=...`
   - `VITE_FIREBASE_STORAGE_BUCKET=...`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID=...`
   - `VITE_FIREBASE_APP_ID=...`

## 3. Firebase Production Checklist
1. Deploy `firestore.rules` in Firebase Console > Firestore Database > Rules.
2. In Firebase Console > Authentication > Settings > Authorized domains, add your `*.vercel.app` (and custom) domain.

## 4. Post-Deployment Verification
1. Verify `GET https://your-render-backend.onrender.com/api/health` returns `firebaseReady: true` and `geminiConfigured: true`.
2. Verify `GET https://your-render-backend.onrender.com/api/articles` returns live published articles.
3. Open your Vercel URL, sign in to `/bookmarks` with your `ADMIN_EMAILS` account, and verify `/admin` loads stats, sources, logs, and manual collection.
