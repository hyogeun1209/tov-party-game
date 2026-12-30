import { LocalUserSession } from '@/types/game';

const STORAGE_KEY = 'tov_party_user_session_v1';

export function getLocalSession(): LocalUserSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LocalUserSession) : null;
  } catch {
    return null;
  }
}

export function setLocalSession(session: LocalUserSession) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearLocalSession() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
}
