import { initializeApp, deleteApp, getApps, FirebaseApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
  Auth,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  setDoc,
  Firestore,
} from 'firebase/firestore';
import { AppSettings, DEFAULT_SETTINGS, FirebaseConfig, HomeLocation, SavedRoute } from '../types';

const DB_NAME = 'apexroute_db';
const DB_VERSION = 1;
const STORE_ROUTES = 'routes';
const SETTINGS_KEY = 'apexroute_settings_v2';
const HOME_META_DOC_ID = '__home_location__';

export const FIREBASE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/routes/{routeId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}`;

export interface CloudUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

let activeApp: FirebaseApp | null = null;
let activeAuth: Auth | null = null;
let activeDb: Firestore | null = null;
let activeConfigHash = '';

export function isFirebaseConfigured(cfg?: FirebaseConfig): boolean {
  if (!cfg) return false;
  return Boolean(cfg.apiKey.trim() && cfg.authDomain.trim() && cfg.projectId.trim());
}

function configHash(cfg: FirebaseConfig): string {
  return `${cfg.apiKey}|${cfg.authDomain}|${cfg.projectId}|${cfg.appId}`;
}

export function ensureFirebaseSync(
  cfg: FirebaseConfig
): { auth: Auth; db: Firestore } | null {
  if (!isFirebaseConfigured(cfg)) return null;
  const h = configHash(cfg);
  if (activeApp && activeAuth && activeDb && activeConfigHash === h) {
    return { auth: activeAuth, db: activeDb };
  }

  // Reuse existing [DEFAULT] app if already initialized with same config
  const existing = getApps().find((a) => a.name === '[DEFAULT]');
  if (existing && activeConfigHash === h) {
    activeApp = existing;
    activeAuth = getAuth(existing);
    activeDb = getFirestore(existing);
    return { auth: activeAuth, db: activeDb };
  }

  if (existing) {
    // Config actually changed at runtime; delete old app in background and use a stable named app
    deleteApp(existing).catch(() => {});
  }

  const fbOpts = {
    apiKey: cfg.apiKey.trim(),
    authDomain: cfg.authDomain.trim(),
    projectId: cfg.projectId.trim(),
    storageBucket: cfg.storageBucket.trim() || undefined,
    messagingSenderId: cfg.messagingSenderId.trim() || undefined,
    appId: cfg.appId.trim() || undefined,
  };

  const app = existing ? initializeApp(fbOpts, 'apexroute') : initializeApp(fbOpts);
  activeApp = app;
  activeAuth = getAuth(app);
  activeDb = getFirestore(app);
  activeConfigHash = h;
  return { auth: activeAuth, db: activeDb };
}

export async function ensureFirebase(
  cfg: FirebaseConfig
): Promise<{ auth: Auth; db: Firestore } | null> {
  return ensureFirebaseSync(cfg);
}

function toCloudUser(u: User | null): CloudUser | null {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
  };
}

export async function subscribeFirebaseAuth(
  cfg: FirebaseConfig,
  onChange: (user: CloudUser | null) => void
): Promise<() => void> {
  const ctx = ensureFirebaseSync(cfg);
  if (!ctx) {
    onChange(null);
    return () => {};
  }
  // Complete any pending redirect login (e.g. on iOS PWA)
  getRedirectResult(ctx.auth).catch(() => {});
  return onAuthStateChanged(ctx.auth, (user) => {
    onChange(toCloudUser(user));
  });
}

export async function signInWithGoogleFirebase(
  cfg: FirebaseConfig,
  useRedirect = false
): Promise<{ ok: boolean; user?: CloudUser; message: string }> {
  // Synchronous init so Safari treats signInWithPopup as a direct user gesture
  const ctx = ensureFirebaseSync(cfg);
  if (!ctx) {
    return { ok: false, message: 'Bitte zuerst Firebase-Konfiguration in den Einstellungen eintragen.' };
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  if (useRedirect) {
    try {
      await signInWithRedirect(ctx.auth, provider, browserPopupRedirectResolver);
      return { ok: true, message: 'Weiterleitung zur Google-Anmeldung…' };
    } catch (redirErr: any) {
      return { ok: false, message: `Google-Weiterleitung fehlgeschlagen (${redirErr?.code || 'Fehler'}): ${redirErr?.message || ''}` };
    }
  }

  try {
    const cred = await signInWithPopup(ctx.auth, provider, browserPopupRedirectResolver);
    const u = toCloudUser(cred.user);
    return {
      ok: true,
      user: u || undefined,
      message: `Angemeldet als ${u?.displayName || u?.email || 'Google-Nutzer'}`,
    };
  } catch (err: any) {
    const code = err?.code || '';
    const host = window.location.hostname;
    if (code === 'auth/unauthorized-domain') {
      return {
        ok: false,
        message: `Domain „${host}“ ist in Firebase noch nicht autorisiert! Bitte in der Firebase Console → Authentication → Einstellungen → Autorisierte Domains genau „${host}“ hinzufügen.`,
      };
    }
    if (code === 'auth/popup-blocked') {
      return {
        ok: false,
        message: 'Popup wurde vom Browser blockiert. Bitte Popups erlauben oder E-Mail/Passwort-Login nutzen.',
      };
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return {
        ok: false,
        message: 'Anmeldefenster wurde geschlossen. Hinweis: In macOS Dock-Apps & iPhone-PWAs trennt Apple Google-Popups in Safari („requested action is invalid“) – nutze dort den E-Mail/Passwort-Login unten (ohne Popup!).',
      };
    }
    return { ok: false, message: `Google-Login Fehler (${code || 'unbekannt'}): ${err?.message || 'Unbekannter Fehler'}` };
  }
}

export async function signInWithEmailFirebase(
  cfg: FirebaseConfig,
  email: string,
  password: string,
  register = false
): Promise<{ ok: boolean; user?: CloudUser; message: string }> {
  const ctx = ensureFirebaseSync(cfg);
  if (!ctx) {
    return { ok: false, message: 'Firebase-Konfiguration fehlt.' };
  }
  const cleanEmail = email.trim();
  if (!cleanEmail || password.length < 6) {
    return { ok: false, message: 'Bitte gültige E-Mail und Passwort (mind. 6 Zeichen) eingeben.' };
  }
  try {
    const cred = register
      ? await createUserWithEmailAndPassword(ctx.auth, cleanEmail, password)
      : await signInWithEmailAndPassword(ctx.auth, cleanEmail, password);
    const u = toCloudUser(cred.user);
    return {
      ok: true,
      user: u || undefined,
      message: register
        ? `Konto erstellt & angemeldet als ${u?.email}`
        : `Angemeldet als ${u?.email}`,
    };
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/operation-not-allowed') {
      return {
        ok: false,
        message: 'Bitte in Firebase → Authentication → Anmeldemethode einmalig „E-Mail/Passwort“ aktivieren.',
      };
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return {
        ok: false,
        message: 'E-Mail oder Passwort nicht gefunden. Falls du das E-Mail-Konto noch nicht angelegt hast, klicke einmal auf „Neu registrieren“.',
      };
    }
    if (code === 'auth/email-already-in-use') {
      return {
        ok: false,
        message: 'Diese E-Mail existiert bereits – bitte auf „Anmelden“ klicken.',
      };
    }
    return { ok: false, message: `Anmeldung fehlgeschlagen (${code || 'Fehler'}): ${err?.message || ''}` };
  }
}

export async function signOutFirebase(cfg: FirebaseConfig): Promise<void> {
  const ctx = await ensureFirebase(cfg);
  if (ctx) {
    await signOut(ctx.auth);
  }
}

/**
 * IndexedDB Local Storage
 */
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROUTES)) {
        db.createObjectStore(STORE_ROUTES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllLocalRoutes(): Promise<SavedRoute[]> {
  try {
    const db = await openDB();
    return await new Promise<SavedRoute[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ROUTES, 'readonly');
      const req = tx.objectStore(STORE_ROUTES).getAll();
      req.onsuccess = () => {
        const items = (req.result as SavedRoute[]) || [];
        items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalRoute(route: SavedRoute): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ROUTES, 'readwrite');
    tx.objectStore(STORE_ROUTES).put(route);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteLocalRoute(id: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ROUTES, 'readwrite');
    tx.objectStore(STORE_ROUTES).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function cleanHomeLocation(hl: HomeLocation | null | undefined): HomeLocation | null {
  if (!hl) return null;
  const parts = String(hl.label || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const unique: string[] = [];
  for (const p of parts) {
    if (!unique.some((u) => u.toLowerCase() === p.toLowerCase())) {
      unique.push(p);
    }
  }
  return { ...hl, label: unique.join(', ') || hl.label };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, firebaseConfig: { ...DEFAULT_SETTINGS.firebaseConfig } };
    const parsed = JSON.parse(raw);
    const savedFb = parsed.firebaseConfig || {};
    const defFb = DEFAULT_SETTINGS.firebaseConfig;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      homeLocation: cleanHomeLocation(parsed.homeLocation),
      firebaseConfig: {
        apiKey: savedFb.apiKey?.trim() ? savedFb.apiKey : defFb.apiKey,
        authDomain: savedFb.authDomain?.trim() ? savedFb.authDomain : defFb.authDomain,
        projectId: savedFb.projectId?.trim() ? savedFb.projectId : defFb.projectId,
        storageBucket: savedFb.storageBucket?.trim() ? savedFb.storageBucket : defFb.storageBucket,
        messagingSenderId: savedFb.messagingSenderId?.trim() ? savedFb.messagingSenderId : defFb.messagingSenderId,
        appId: savedFb.appId?.trim() ? savedFb.appId : defFb.appId,
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, firebaseConfig: { ...DEFAULT_SETTINGS.firebaseConfig } };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/**
 * Parse pasted firebaseConfig snippet (JSON or JS object literal from Firebase Console)
 */
export function parseFirebaseConfigSnippet(raw: string): Partial<FirebaseConfig> | null {
  const text = raw.trim();
  if (!text) return null;
  const extract = (key: string): string | undefined => {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = text.match(re);
    return m ? m[1].trim() : undefined;
  };
  const apiKey = extract('apiKey');
  const authDomain = extract('authDomain');
  const projectId = extract('projectId');
  const storageBucket = extract('storageBucket');
  const messagingSenderId = extract('messagingSenderId');
  const appId = extract('appId');
  if (!apiKey && !projectId) return null;
  return {
    apiKey: apiKey || '',
    authDomain: authDomain || '',
    projectId: projectId || '',
    storageBucket: storageBucket || '',
    messagingSenderId: messagingSenderId || '',
    appId: appId || '',
  };
}

/**
 * Firestore Cloud Sync (protected per Google User UID under users/{uid}/routes/{id})
 */
export async function upsertRouteToCloud(
  route: SavedRoute,
  settings: AppSettings,
  user: CloudUser | null
): Promise<boolean> {
  if (!user) return false;
  const ctx = await ensureFirebase(settings.firebaseConfig);
  if (!ctx) return false;
  try {
    const ref = doc(ctx.db, 'users', user.uid, 'routes', route.id);
    await setDoc(ref, JSON.parse(JSON.stringify(route)), { merge: true });
    return true;
  } catch {
    return false;
  }
}

export async function deleteRouteFromCloud(
  id: string,
  settings: AppSettings,
  user: CloudUser | null
): Promise<boolean> {
  if (!user) return false;
  const ctx = await ensureFirebase(settings.firebaseConfig);
  if (!ctx) return false;
  try {
    const ref = doc(ctx.db, 'users', user.uid, 'routes', id);
    await deleteDoc(ref);
    return true;
  } catch {
    return false;
  }
}

export async function saveHomeLocationToCloud(
  homeLocation: HomeLocation | null,
  settings: AppSettings,
  user: CloudUser | null
): Promise<boolean> {
  if (!user) return false;
  const ctx = await ensureFirebase(settings.firebaseConfig);
  if (!ctx) return false;
  try {
    const ref = doc(ctx.db, 'users', user.uid, 'routes', HOME_META_DOC_ID);
    await setDoc(ref, {
      id: HOME_META_DOC_ID,
      isMeta: true,
      homeLocation,
      updatedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncRoutesWithCloud(
  settings: AppSettings,
  user: CloudUser | null
): Promise<{ ok: boolean; routes: SavedRoute[]; cloudHomeLocation?: HomeLocation | null; message: string }> {
  const local = await getAllLocalRoutes();
  if (!isFirebaseConfigured(settings.firebaseConfig)) {
    return {
      ok: false,
      routes: local,
      message: 'Firebase-Konfiguration in den Einstellungen eintragen, um Cloud-Sync zu aktivieren.',
    };
  }
  if (!user) {
    return {
      ok: false,
      routes: local,
      message: 'Bitte zuerst mit Google anmelden, um deine geschützten Routen zu synchronisieren.',
    };
  }

  const ctx = await ensureFirebase(settings.firebaseConfig);
  if (!ctx) return { ok: false, routes: local, message: 'Firebase konnte nicht initialisiert werden.' };

  try {
    const colRef = collection(ctx.db, 'users', user.uid, 'routes');
    const snap = await getDocs(colRef);

    const cloudMap = new Map<string, SavedRoute>();
    let cloudHomeLocation: HomeLocation | null | undefined = undefined;
    snap.forEach((docSnap) => {
      const data = docSnap.data() as any;
      if (docSnap.id === HOME_META_DOC_ID || data?.isMeta) {
        if ('homeLocation' in data) {
          cloudHomeLocation = data.homeLocation ?? null;
        }
        return;
      }
      if (data && data.id) {
        cloudMap.set(data.id, data as SavedRoute);
      }
    });

    // If local has homeLocation but cloud doesn't yet, upload it
    if (settings.homeLocation && cloudHomeLocation === undefined) {
      await saveHomeLocationToCloud(settings.homeLocation, settings, user);
    }

    const localMap = new Map<string, SavedRoute>();
    for (const r of local) localMap.set(r.id, r);

    const allIds = new Set([...localMap.keys(), ...cloudMap.keys()]);
    const merged: SavedRoute[] = [];
    const nowIso = new Date().toISOString();

    for (const id of allIds) {
      const loc = localMap.get(id);
      const cld = cloudMap.get(id);

      if (loc && !cld) {
        const updated = { ...loc, syncedAt: nowIso };
        await setDoc(doc(ctx.db, 'users', user.uid, 'routes', id), JSON.parse(JSON.stringify(updated)));
        await saveLocalRoute(updated);
        merged.push(updated);
      } else if (!loc && cld) {
        const updated = { ...cld, syncedAt: nowIso };
        await saveLocalRoute(updated);
        merged.push(updated);
      } else if (loc && cld) {
        const locTime = new Date(loc.updatedAt).getTime();
        const cldTime = new Date(cld.updatedAt).getTime();
        if (locTime > cldTime) {
          const updated = { ...loc, syncedAt: nowIso };
          await setDoc(doc(ctx.db, 'users', user.uid, 'routes', id), JSON.parse(JSON.stringify(updated)));
          await saveLocalRoute(updated);
          merged.push(updated);
        } else {
          const updated = { ...cld, syncedAt: nowIso };
          await saveLocalRoute(updated);
          merged.push(updated);
        }
      }
    }

    merged.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return {
      ok: true,
      routes: merged,
      cloudHomeLocation,
      message: `Firebase Cloud-Sync erfolgreich (${merged.length} Routen synchronisiert).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      routes: local,
      message: `Firebase-Sync fehlgeschlagen: ${err?.message || 'Berechtigung/Regeln prüfen'}`,
    };
  }
}
