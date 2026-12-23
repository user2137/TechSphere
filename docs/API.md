# TechSphere REST API Documentation

Base URL: `http://localhost:5000/api` (or your Render deployment URL + `/api`)

## Public Endpoints

### `GET /api/health`
Returns server health, Firebase readiness, and Gemini configuration status.

### `GET /api/categories`
Returns the 16 supported technology categories.

### `GET /api/languages`
Returns the 17+ supported languages with `direction` (`ltr` or `rtl`) and `bcp47` codes.

### `GET /api/articles`
Query parameters:
- `category` (optional): Category slug (e.g. `artificial-intelligence`)
- `search` (optional): Search query across titles, summaries, keywords, and entities
- `sort` (optional): `latest` | `trending` | `popular`
- `page` (default `1`)
- `pageSize` (default `12`, max `50`)

### `GET /api/articles/:slug`
Fetches a single published article by slug and increments view count.
- Optional query: `?lang=hi` — If the translation is not cached, generates and caches it via Gemini.

### `POST /api/articles/:id/translate`
Body: `{ "languageCode": "ja" }`
Generates and caches an article translation in Firestore.

### `POST /api/newsletter/subscribe`
Body: `{ "email": "reader@example.com" }`

## Authenticated User Endpoints (`Authorization: Bearer <Firebase_ID_Token>`)

- `GET /api/users/me` — Get or initialize user profile
- `PATCH /api/users/me/preferences` — Update `preferredLanguage`, `preferredCategories`, `displayName`
- `POST /api/users/me/bookmarks/:articleId` — Toggle article bookmark
- `POST /api/users/me/history` — Record reading history

## Admin Endpoints (`Authorization: Bearer <Admin_Firebase_ID_Token>`)

Enforced server-side via `ADMIN_EMAILS`, Firebase custom claim `admin: true`, or Firestore `users/{uid}.role === 'admin'`.

- `GET /api/admin/stats` — Dashboard metrics
- `GET /api/admin/articles?status=all|published|pending_review|rejected`
- `PATCH /api/admin/articles/:id/status` — Approve, reject, or toggle `isBreaking` / `isFeatured`
- `GET /api/admin/sources` — List configured RSS/API sources
- `POST /api/admin/sources` — Add a new source
- `PATCH /api/admin/sources/:id` — Enable/pause source or toggle `trustedForAutoPublish`
- `POST /api/admin/collect` — Trigger an immediate RSS collection & AI processing run
- `GET /api/admin/logs` — Recent system logs

## SEO Endpoints

- `GET /robots.txt`
- `GET /sitemap.xml`
