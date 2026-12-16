import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { isEmbeddedApkHost } from './apiBase';
import { auth, type CloudUser, isFirebaseConfigured } from './firebase';

export const GOOGLE_DOCS_SCOPES = [
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/drive.file',
];

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

export const GOOGLE_WORKSPACE_SCOPES = [
  ...GOOGLE_DOCS_SCOPES,
  ...GMAIL_SCOPES,
];

let cachedAccessToken: string | null = null;

function mapFirebaseUser(user: FirebaseUser | null): CloudUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName || user.email?.split('@')[0] || '$coolZz.HooD',
    emailVerified: Boolean(user.emailVerified),
  };
}

export function formatGoogleAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();

  if (lower.includes('popup-closed-by-user') || lower.includes('cancelled-popup-request')) {
    return 'Anmelde-Fenster wurde geschlossen. Bitte erneut versuchen.';
  }
  if (lower.includes('popup-blocked')) {
    return 'Das Anmelde-Fenster wurde vom Browser blockiert. Bitte Popups für diese Seite erlauben.';
  }
  if (lower.includes('unauthorized-domain')) {
    return 'Diese Domain ist für Google-Login noch nicht freigeschaltet. Öffne die veröffentlichte Web-App im Browser.';
  }
  if (lower.includes('access_denied') || lower.includes('403') || lower.includes('überprüfung')) {
    return 'Google-Login blockiert (403 access_denied): Diese Google-Adresse muss in der Google Cloud Console als Testnutzer freigeschaltet sein (oder die App dort veröffentlicht werden). Tipp: Über den Sync-Code (z. B. PFA-26-27B) synchronisierst du Geräte ganz ohne Google-Login!';
  }
  if (lower.includes('network-request-failed') || lower.includes('failed to fetch')) {
    return 'Netzwerkfehler bei der Google-Anmeldung. Bitte Internetverbindung prüfen.';
  }
  if (msg) return msg;
  return 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.';
}

export const initAuth = (
  onAuthSuccess?: (user: CloudUser, token: string) => void,
  onAuthFailure?: (user: CloudUser | null) => void
) => {
  if (!isFirebaseConfigured()) {
    onAuthFailure?.(null);
    return () => {};
  }

  return onAuthStateChanged(auth, (firebaseUser) => {
    const mapped = mapFirebaseUser(firebaseUser);
    if (mapped) {
      if (cachedAccessToken) {
        onAuthSuccess?.(mapped, cachedAccessToken);
      } else {
        onAuthFailure?.(mapped);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
};

export const googleSignIn = async (withWorkspaceScopes = false): Promise<{
  user: CloudUser;
  accessToken: string;
} | null> => {
  if (isEmbeddedApkHost()) {
    throw new Error(
      'Google-Login benötigt den System-Browser. Öffne $coolZz.HooD in Chrome oder nutze direkt den Live-Server per Sync-Code.'
    );
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Keine Internetverbindung für die Anmeldung.');
  }

  if (!isFirebaseConfigured()) {
    throw new Error('Firebase-Konfiguration fehlt.');
  }

  const provider = new GoogleAuthProvider();
  if (withWorkspaceScopes) {
    for (const scope of GOOGLE_WORKSPACE_SCOPES) {
      provider.addScope(scope);
    }
  }
  provider.setCustomParameters({
    prompt: 'select_account',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken ?? '';
  if (withWorkspaceScopes && accessToken) {
    cachedAccessToken = accessToken;
  }

  const mapped = mapFirebaseUser(result.user);
  if (!mapped) {
    throw new Error('Anmeldung fehlgeschlagen.');
  }

  return {
    user: mapped,
    accessToken: withWorkspaceScopes ? accessToken : '',
  };
};

export const getAccessToken = (): string | null => cachedAccessToken;

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
};

export const logout = async () => {
  await signOut(auth);
  cachedAccessToken = null;
};
