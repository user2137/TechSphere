import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { env } from './env';
import { logEvent } from '../utils/logger';

const SECONDARY_APP_NAME = 'secondary-articles';

let firestoreDb: admin.firestore.Firestore | null = null;
let firebaseAuth: admin.auth.Auth | null = null;
let firebaseReady = false;

let secondaryFirestoreDb: admin.firestore.Firestore | null = null;
let secondaryFirebaseReady = false;

function initSecondaryFirebase(): void {
  const existing = admin.apps.find((a) => a?.name === SECONDARY_APP_NAME);
  if (existing) {
    secondaryFirestoreDb = admin.firestore(existing);
    secondaryFirebaseReady = true;
    return;
  }

  if (
    !env.SECONDARY_FIREBASE_PROJECT_ID ||
    !env.SECONDARY_FIREBASE_CLIENT_EMAIL ||
    !env.SECONDARY_FIREBASE_PRIVATE_KEY
  ) {
    return;
  }

  try {
    const secondaryApp = admin.initializeApp(
      {
        credential: admin.credential.cert({
          projectId: env.SECONDARY_FIREBASE_PROJECT_ID,
          clientEmail: env.SECONDARY_FIREBASE_CLIENT_EMAIL,
          privateKey: env.SECONDARY_FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
      },
      SECONDARY_APP_NAME
    );
    secondaryFirestoreDb = admin.firestore(secondaryApp);
    secondaryFirestoreDb.settings({ ignoreUndefinedProperties: true });
    secondaryFirebaseReady = true;
    logEvent('info', 'api', 'Secondary Firebase (articles backup) initialized.');
  } catch (err) {
    logEvent('error', 'api', 'Failed to initialize Secondary Firebase Admin SDK.', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function initFirebase(): void {
  if (admin.apps.some((a) => a?.name === '[DEFAULT]')) {
    firestoreDb = admin.firestore();
    firebaseAuth = admin.auth();
    firebaseReady = true;
    initSecondaryFirebase();
    return;
  }

  try {
    if (env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      const candidates = [
        path.resolve(process.cwd(), env.FIREBASE_SERVICE_ACCOUNT_PATH),
        path.resolve(process.cwd(), '..', env.FIREBASE_SERVICE_ACCOUNT_PATH),
      ];
      const resolvedPath = candidates.find((p) => fs.existsSync(p));
      if (resolvedPath) {
        const serviceAccount = JSON.parse(fs.readFileSync(resolvedPath, 'utf-8'));
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
        firestoreDb = admin.firestore();
        firestoreDb.settings({ ignoreUndefinedProperties: true });
        firebaseAuth = admin.auth();
        firebaseReady = true;
        logEvent('info', 'api', 'Firebase Admin initialized from service account file.');
        initSecondaryFirebase();
        return;
      }
    }

    if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
      });
      firestoreDb = admin.firestore();
      firestoreDb.settings({ ignoreUndefinedProperties: true });
      firebaseAuth = admin.auth();
      firebaseReady = true;
      logEvent('info', 'api', 'Firebase Admin initialized from environment credentials.');
      initSecondaryFirebase();
      return;
    }

    logEvent(
      'warn',
      'api',
      'Firebase credentials not configured. Running with local in-memory data store.'
    );
  } catch (err) {
    logEvent('error', 'api', 'Failed to initialize Firebase Admin SDK.', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  initSecondaryFirebase();
}

export function isFirebaseReady(): boolean {
  return firebaseReady;
}

export function getDb(): admin.firestore.Firestore | null {
  return firestoreDb;
}

export function getAuth(): admin.auth.Auth | null {
  return firebaseAuth;
}

export function isSecondaryFirebaseReady(): boolean {
  return secondaryFirebaseReady;
}

export function getSecondaryDb(): admin.firestore.Firestore | null {
  return secondaryFirestoreDb;
}
