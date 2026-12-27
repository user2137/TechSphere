import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  sendPasswordResetEmail,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import { UserProfile } from '@techsphere/shared';
import { auth, googleProvider, isFirebaseConfigured } from '../config/firebase';
import { adminLoginRequest } from '../services/newsApi';

const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000/api' : '/api');
const ADMIN_TOKEN_KEY = 'techsphere_admin_token';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  loading: boolean;
  isConfigured: boolean;
  getIdToken: () => Promise<string | null>;
  loginUnified: (identifier: string, password: string, rememberMe: boolean) => Promise<'admin' | 'user'>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  loginWithGoogle: () => Promise<'admin' | 'user'>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateDisplayNameLocal: (displayName: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getStoredAdminToken(): string | null {
  return localStorage.getItem(ADMIN_TOKEN_KEY) || sessionStorage.getItem(ADMIN_TOKEN_KEY);
}

function clearStoredAdminToken(): void {
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(() => getStoredAdminToken());
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchBackendProfile = async (user: User | null) => {
    if (!user) {
      return;
    }
    try {
      const token = await user.getIdToken();
      const res = await fetch(`${API_BASE}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { profile: UserProfile };
        setProfile(data.profile);
      }
    } catch {
      // Backend offline fallback
    }
  };

  useEffect(() => {
    let active = true;

    const verifyAdminSessionIfAny = async () => {
      const stored = getStoredAdminToken();
      if (!stored) return false;
      try {
        const res = await fetch(`${API_BASE}/auth/session`, {
          headers: { Authorization: `Bearer ${stored}` },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated: boolean;
            user?: { uid: string; email: string; role: 'admin'; displayName?: string };
          };
          if (data.authenticated && data.user && active) {
            const now = new Date().toISOString();
            setAdminToken(stored);
            setProfile({
              uid: data.user.uid,
              email: data.user.email,
              displayName: data.user.displayName || 'TechSphere Administrator',
              role: 'admin',
              preferredLanguage: 'en',
              preferredCategories: [],
              bookmarks: [],
              readingHistory: [],
              createdAt: now,
              updatedAt: now,
            });
            return true;
          }
        }
      } catch {
        // Ignore network errors
      }
      clearStoredAdminToken();
      if (active) setAdminToken(null);
      return false;
    };

    const init = async () => {
      const hasAdmin = await verifyAdminSessionIfAny();
      if (hasAdmin || !auth) {
        if (active) setLoading(false);
        return;
      }

      const unsub = onAuthStateChanged(auth, async (user) => {
        if (!active) return;
        setFirebaseUser(user);
        if (user) {
          await fetchBackendProfile(user);
        } else if (!getStoredAdminToken()) {
          setProfile(null);
        }
        setLoading(false);
      });

      return unsub;
    };

    let unsubscribe: (() => void) | undefined;
    init().then((u) => {
      if (typeof u === 'function') unsubscribe = u;
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const getIdToken = async () => {
    if (adminToken) return adminToken;
    if (!firebaseUser) return null;
    return firebaseUser.getIdToken();
  };

  const loginUnified = async (
    identifier: string,
    password: string,
    rememberMe: boolean
  ): Promise<'admin' | 'user'> => {
    const trimmed = identifier.trim();

    // Only usernames (no @) go to admin login, so user passwords never reach it
    if (!trimmed.includes('@')) {
      const adminRes = await adminLoginRequest(trimmed, password, rememberMe);
      clearStoredAdminToken();
      if (rememberMe) {
        localStorage.setItem(ADMIN_TOKEN_KEY, adminRes.token);
      } else {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, adminRes.token);
      }
      setAdminToken(adminRes.token);
      const now = new Date().toISOString();
      setProfile({
        uid: adminRes.user.uid,
        email: adminRes.user.email,
        displayName: adminRes.user.displayName,
        role: 'admin',
        preferredLanguage: 'en',
        preferredCategories: [],
        bookmarks: [],
        readingHistory: [],
        createdAt: now,
        updatedAt: now,
      });
      return 'admin';
    }

    // Normal Firebase user login
    if (!auth) throw new Error('Firebase Auth is not configured.');
    await setPersistence(
      auth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
    const cred = await signInWithEmailAndPassword(auth, trimmed, password);
    await fetchBackendProfile(cred.user);
    return 'user';
  };

  const registerWithEmail = async (email: string, password: string, displayName: string) => {
    if (!auth) throw new Error('Firebase Auth is not configured.');
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName });
    }
    await fetchBackendProfile(cred.user);
  };

  const loginWithGoogle = async (): Promise<'admin' | 'user'> => {
    if (!auth) throw new Error('Firebase Auth is not configured.');
    const cred = await signInWithPopup(auth, googleProvider);
    const token = await cred.user.getIdToken();
    try {
      const res = await fetch(`${API_BASE}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          authenticated: boolean;
          user?: { uid: string; email: string; role: 'admin' | 'user'; displayName?: string };
        };
        if (data.authenticated && data.user) {
          const u = data.user;
          const base: UserProfile =
            profile ?? {
              uid: u.uid,
              email: u.email,
              displayName: u.displayName ?? 'TechSphere User',
              role: 'user',
              preferredLanguage: 'en',
              preferredCategories: [],
              bookmarks: [],
              readingHistory: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
          setProfile({
            ...base,
            uid: u.uid,
            email: u.email,
            role: u.role,
            displayName: u.displayName ?? base.displayName,
          });
          if (u.role === 'admin') return 'admin';
        }
      }
    } catch {
      // fall through to profile fetch
    }
    await fetchBackendProfile(cred.user);
    return 'user';
  };

  const sendPasswordReset = async (email: string) => {
    if (!auth) throw new Error('Firebase Auth is not configured.');
    await sendPasswordResetEmail(auth, email);
  };

  const logout = async () => {
    clearStoredAdminToken();
    setAdminToken(null);
    if (auth && firebaseUser) {
      await signOut(auth);
    }
    setFirebaseUser(null);
    setProfile(null);
  };

  const refreshProfile = async () => {
    await fetchBackendProfile(firebaseUser);
  };

  const updateDisplayNameLocal = async (displayName: string) => {
    if (firebaseUser) {
      await updateProfile(firebaseUser, { displayName });
    }
    setProfile((prev) => (prev ? { ...prev, displayName } : prev));
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        isAuthenticated: Boolean(firebaseUser || adminToken),
        isAdmin: profile?.role === 'admin',
        loading,
        isConfigured: isFirebaseConfigured,
        getIdToken,
        loginUnified,
        registerWithEmail,
        loginWithGoogle,
        sendPasswordReset,
        logout,
        refreshProfile,
        updateDisplayNameLocal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
