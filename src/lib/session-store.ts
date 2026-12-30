import { LocalUserSession } from '@/types/game';

const STORAGE_KEY = 'tov_party_user_session_v1';
const ADMIN_BACKUP_KEY = 'tov_party_admin_backup_v1';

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
  window.localStorage.removeItem(ADMIN_BACKUP_KEY);
}

/** 관리자 테스트 모드 진입: 현재 관리자 세션을 백업하고 테스트 세션으로 전환 */
export function enterAdminTestMode(testSession: LocalUserSession) {
  if (typeof window === 'undefined') return;
  const current = getLocalSession();
  if (current && current.role === 'admin' && !window.localStorage.getItem(ADMIN_BACKUP_KEY)) {
    window.localStorage.setItem(ADMIN_BACKUP_KEY, JSON.stringify(current));
  }
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(testSession));
}

/** 현재 관리자 테스트 모드인지 확인 */
export function getAdminBackupSession(): LocalUserSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_BACKUP_KEY);
    return raw ? (JSON.parse(raw) as LocalUserSession) : null;
  } catch {
    return null;
  }
}

/** 관리자 테스트 모드 종료: 백업된 관리자 세션으로 복원 */
export function exitAdminTestMode(): boolean {
  if (typeof window === 'undefined') return false;
  const backup = getAdminBackupSession();
  if (!backup) return false;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(backup));
  window.localStorage.removeItem(ADMIN_BACKUP_KEY);
  return true;
}
