# Deploy on Vercel (frontend + backend, one project)

1. Push this folder to GitHub, then Vercel > Add New Project. Keep Root Directory as the repo root.
2. Add environment variables:
   - `NODE_ENV=production`, `FRONTEND_URL` and `VITE_SITE_URL` (your site URL)
   - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (required)
   - `GEMINI_API_KEY`
   - `CRON_SECRET` (long random string)
   - All `VITE_FIREBASE_*` values
   - Do NOT set `VITE_API_URL` or `FIREBASE_SERVICE_ACCOUNT_PATH`.
3. Deploy. Add your domain in Firebase > Authentication > Authorized domains.
4. First news: Vercel > Settings > Cron Jobs > Run.

News then updates daily (Hobby plan: once a day, around 6-7 AM IST).

## Optional admin login
Set `ADMIN_USERNAME` (no @), `ADMIN_SESSION_SECRET` (random) and `ADMIN_PASSWORD_HASH`:

    node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex');console.log(s+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" 'YourStrongPassword'

## Global Persistent Snapshot & Rollback
`frontend/public/news-snapshot.json` stores the latest validated public articles in Git and is updated automatically by `.github/workflows/techsphere-cron.yml` (`[skip ci]` commits only when article content changes).

To roll back to a previous known-good snapshot:
1. View snapshot history: `git log -n 10 --oneline -- frontend/public/news-snapshot.json`
2. Restore a prior commit: `git checkout <commit-hash> -- frontend/public/news-snapshot.json`
3. Commit and push to `main`: `git commit -m "chore(snapshot): rollback news-snapshot.json" && git push origin main`
