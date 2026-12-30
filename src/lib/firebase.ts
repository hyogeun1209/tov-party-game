import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

/** Firestore 규칙(request.auth != null) 통과를 위해 익명 세션 확보 */
export async function ensureFirebaseAuth(): Promise<{ ok: boolean; error?: string }> {
  if (auth.currentUser) return { ok: true };
  try {
    await signInAnonymously(auth);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Firebase 인증 실패';
    return { ok: false, error: message };
  }
}
