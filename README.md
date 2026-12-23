# TechSphere

**One World. Every Technology. Every Language.**

TechSphere is a production-ready, AI-powered global technology news aggregation and publishing platform. It collects technology news from trusted global RSS feeds and APIs, deduplicates stories, generates concise AI summaries and metadata using Google Gemini, translates summaries into 17+ international languages (with full RTL support for Arabic and Urdu), and publishes them to a fast, responsive React 19 web application.

## Architecture

- `shared/` — Shared TypeScript types, 16 technology categories, and 17+ language configurations.
- `backend/` — Node.js, Express.js, TypeScript, Firebase Admin (Firestore + Auth), Google Gemini (`@google/genai`), `rss-parser`, `node-cron`, Helmet, CORS, rate limiting, and Zod validation.
- `frontend/` — React 19, TypeScript, Vite, Tailwind CSS v4, React Router, TanStack Query, Lucide React, and Firebase Web Auth.
- `docs/` — API documentation, Firebase setup guide, and Vercel/Render deployment guide.

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` (and `frontend/.env` for Vite variables if desired) and fill in your Firebase and Gemini API credentials.

3. **Run development servers:**
   ```bash
   # Terminal 1: Backend API (http://localhost:5000)
   npm run dev:backend

   # Terminal 2: Frontend App (http://localhost:5173)
   npm run dev:frontend
   ```

4. **Build, Lint, and Test:**
   ```bash
   npm run build
   npm run lint
   npm test
   ```

## Documentation

- [API Documentation](docs/API.md)
- [Firebase Setup Guide](docs/FIREBASE_SETUP.md)
- [Deployment Guide (Vercel + Render)](docs/DEPLOYMENT.md)
