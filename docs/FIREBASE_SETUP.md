# Firebase Setup Guide

TechSphere uses **Firebase Authentication** and **Cloud Firestore**.

## 1. Create a Firebase Project
1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Create a new project (e.g., `techsphere-prod`).
3. Enable **Cloud Firestore** in Production Mode.
4. Deploy the security rules from `firestore.rules` in the root of this repository.

## 2. Enable Authentication
1. Open **Build > Authentication > Sign-in method**.
2. Enable **Email/Password**.
3. Enable **Google** sign-in and add your authorized domains (`localhost`, your Vercel domain).

## 3. Configure Frontend Web Credentials
1. In Project Settings > General > Your apps, register a **Web App**.
2. Copy the config values into `.env` (or Vercel Environment Variables):
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`

## 4. Configure Backend Admin SDK
1. Go to **Project Settings > Service accounts**.
2. Click **Generate new private key**.
3. Either:
   - Save the JSON locally as `serviceAccountKey.json` (gitignored) and set `FIREBASE_SERVICE_ACCOUNT_PATH=./serviceAccountKey.json`, **or**
   - Set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in your `.env` / Render environment variables.

## 5. Grant Administrator Access
Add your admin email(s) to `ADMIN_EMAILS` in `.env`:
```env
ADMIN_EMAILS=you@yourdomain.com
```
Admin privileges are verified exclusively on the backend.
