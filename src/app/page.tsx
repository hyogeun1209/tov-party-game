'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { getLocalSession, setLocalSession } from '@/lib/session-store';
import { assignMemberToTeamTx } from '@/lib/transactions';
import { GameSession, NpcSquadDoc, TeamDoc, UserRole } from '@/types/game';

const SUPER_ADMIN_ID = '0212096227';

export default function OnboardingPage() {
  const router = useRouter();
  const [role, setRole] = useState<UserRole>('player');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [npcSquadId, setNpcSquadId] = useState('npc_squad_1');
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [squads, setSquads] = useState<NpcSquadDoc[]>([]);
  const [session, setSession] = useState<GameSession | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [authWarning, setAuthWarning] = useState('');

  // 기존 TOV 앱에서 자동 전달된 사용자 정보
  const [tovAutoUser, setTovAutoUser] = useState<{ id: string; name: string } | null>(null);
  const [checkingAuto, setCheckingAuto] = useState(true);
  const [showManualForm, setShowManualForm] = useState(false);

  const tryAutoLoginWithTovId = useCallback(
    async (
      tovId: string,
      tovName: string,
      tovRole: string,
      tovSquad: string,
      tovTeam: string,
      tovTeamRole: string,
      loadedSession: GameSession | null,
      loadedTeams: TeamDoc[],
      loadedSquads: NpcSquadDoc[]
    ): Promise<boolean> => {
      // 0-A. 기존 TOV 앱에서 [총괄 관리자] 역할을 부여받은 경우 즉시 관리자 콘솔 입장
      if (tovRole === 'admin') {
        setLocalSession({
          memberId: tovId,
          name: tovName || '총괄 관리자',
          role: 'admin',
        });
        router.replace('/admin');
        return true;
      }

      // 0-B. 기존 TOV 앱에서 [매니저(NPC)] 역할을 부여받은 경우 즉시 NPC 콘솔 입장
      if (tovRole === 'npc') {
        const matchedSquad =
          loadedSquads.find((sq) => sq.id === tovSquad) ||
          loadedSquads.find(
            (sq) =>
              sq.staffMembers?.some(
                (st) => st.memberId === tovId || (tovName && st.name.trim() === tovName.trim())
              ) ||
              sq.staffIds?.includes(tovId)
          );
        setLocalSession({
          memberId: tovId,
          name: tovName || '매니저(NPC)',
          role: 'npc',
          npcSquadId: matchedSquad?.id || tovSquad || 'npc_squad_1',
        });
        router.replace('/npc');
        return true;
      }

      // 0-C. 기존 TOV 앱 매니저에서 플레이어 팀을 직접 배정받은 경우 자동 팀 동기화 후 입장
      if (tovTeam && loadedTeams.some((t) => t.id === tovTeam)) {
        const resolvedRole: 'player' | 'captain' = tovTeamRole === 'captain' ? 'captain' : 'player';
        const targetTeam = loadedTeams.find((t) => t.id === tovTeam);
        const alreadyInTarget = targetTeam?.members?.some(
          (m) => m.memberId === tovId && m.role === resolvedRole
        );
        if (!alreadyInTarget) {
          try {
            await assignMemberToTeamTx({
              targetTeamId: tovTeam,
              allTeamIds: loadedTeams.map((t) => t.id),
              allSquadIds: loadedSquads.map((s) => s.id),
              memberId: tovId,
              name: tovName || '회원',
              role: resolvedRole,
            });
          } catch {
            // Firestore 동기화 실패 시에도 로컬 세션으로 입장 허용
          }
        }
        setLocalSession({
          memberId: tovId,
          name: tovName || '회원',
          role: resolvedRole,
          teamId: tovTeam,
        });
        router.replace('/play');
        return true;
      }

      // 1. 관리자가 팀에 배정한 플레이어/팀장 매칭 (TOV ID 우선, 없으면 이름 매칭)
      for (const team of loadedTeams) {
        const matched = (team.members ?? []).find(
          (m) => m.memberId === tovId || (tovName && m.name.trim() === tovName.trim())
        );
        if (matched) {
          setLocalSession({
            memberId: matched.memberId,
            name: matched.name,
            role: matched.role,
            teamId: team.id,
          });
          router.replace('/play');
          return true;
        }
      }

      // 2. NPC 담당자 매칭 (staffMembers 우선 → staffIds/staffNames 호환)
      const matchedNpc = loadedSquads.find(
        (sq) =>
          sq.staffMembers?.some(
            (st) => st.memberId === tovId || (tovName && st.name.trim() === tovName.trim())
          ) ||
          sq.staffIds?.includes(tovId) ||
          (tovName && sq.staffNames?.some((sn) => sn.trim() === tovName.trim()))
      );
      if (matchedNpc) {
        setLocalSession({
          memberId: tovId,
          name: tovName || 'NPC 운영진',
          role: 'npc',
          npcSquadId: matchedNpc.id,
        });
        router.replace('/npc');
        return true;
      }

      // 3. 대표 관리자 / 지정 관리자 자동 입장
      if (tovId === SUPER_ADMIN_ID || loadedSession?.adminIds?.includes(tovId)) {
        setLocalSession({
          memberId: tovId,
          name: tovName || '관리자',
          role: 'admin',
        });
        router.replace('/admin');
        return true;
      }

      return false;
    },
    [router]
  );

  const loadAndCheckAuto = useCallback(async () => {
    setCheckingAuto(true);
    setError('');
    try {
      const authRes = await ensureFirebaseAuth();
      if (!authRes.ok) {
        setAuthWarning(
          'Firebase 콘솔 > Authentication > Sign-in method에서 [익명(Anonymous)] 로그인을 켜주세요.'
        );
      }

      const [sSnap, tSnap, nSnap] = await Promise.all([
        getDoc(doc(db, 'game_sessions', 'current')),
        getDocs(collection(db, 'teams')),
        getDocs(collection(db, 'npc_squads')),
      ]);

      const loadedSession = sSnap.exists() ? (sSnap.data() as GameSession) : null;
      const loadedTeams = tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) }));
      const loadedSquads = nSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NpcSquadDoc, 'id'>) }));

      setSession(loadedSession);
      setTeams(loadedTeams);
      setSquads(loadedSquads);

      // URL 파라미터 또는 sessionStorage에서 TOV 앱 전달 정보 확인
      let incomingId = '';
      let incomingName = '';
      let incomingRole = '';
      let incomingSquad = '';
      let incomingTeam = '';
      let incomingTeamRole = '';
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        incomingId = (sp.get('tovId') || '').replace(/[^0-9]/g, '');
        incomingName = (sp.get('tovName') || '').trim();
        incomingRole = (sp.get('tovRole') || '').trim();
        incomingSquad = (sp.get('tovSquad') || '').trim();
        incomingTeam = (sp.get('tovTeam') || '').trim();
        incomingTeamRole = (sp.get('tovTeamRole') || '').trim();

        if (incomingId) {
          window.sessionStorage.setItem('tov_auto_id', incomingId);
          window.sessionStorage.setItem('tov_auto_name', incomingName);
          window.sessionStorage.setItem('tov_auto_role', incomingRole);
          window.sessionStorage.setItem('tov_auto_squad', incomingSquad);
          window.sessionStorage.setItem('tov_auto_team', incomingTeam);
          window.sessionStorage.setItem('tov_auto_team_role', incomingTeamRole);
          window.history.replaceState({}, '', '/');
        } else {
          incomingId = window.sessionStorage.getItem('tov_auto_id') || '';
          incomingName = window.sessionStorage.getItem('tov_auto_name') || '';
          incomingRole = window.sessionStorage.getItem('tov_auto_role') || '';
          incomingSquad = window.sessionStorage.getItem('tov_auto_squad') || '';
          incomingTeam = window.sessionStorage.getItem('tov_auto_team') || '';
          incomingTeamRole = window.sessionStorage.getItem('tov_auto_team_role') || '';
        }
      }

      if (incomingId) {
        setTovAutoUser({ id: incomingId, name: incomingName || '회원' });
        setName(incomingName || '');
        const loggedIn = await tryAutoLoginWithTovId(
          incomingId,
          incomingName,
          incomingRole,
          incomingSquad,
          incomingTeam,
          incomingTeamRole,
          loadedSession,
          loadedTeams,
          loadedSquads
        );
        if (loggedIn) return;
      } else {
        const saved = getLocalSession();
        if (saved) setName(saved.name);
        setShowManualForm(true);
      }
    } catch {
      setShowManualForm(true);
    } finally {
      setCheckingAuto(false);
    }
  }, [tryAutoLoginWithTovId]);

  useEffect(() => {
    loadAndCheckAuto();
  }, [loadAndCheckAuto]);

  async function handleEnter(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('이름을 입력해 주세요.');
    setLoading(true);

    try {
      await ensureFirebaseAuth();
      const memberId = tovAutoUser?.id || `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      if (role === 'admin') {
        const expected = session?.adminPin ?? '0000';
        if (code.trim() !== expected) throw new Error('관리자 PIN이 일치하지 않습니다. (초기값: 0000)');
        setLocalSession({ memberId, name: name.trim(), role: 'admin' });
        router.push('/admin');
        return;
      }

      if (role === 'npc') {
        const expected = session?.npcPin ?? '2027';
        if (code.trim() !== expected) throw new Error('NPC PIN이 일치하지 않습니다. (초기값: 2027)');
        setLocalSession({ memberId, name: name.trim(), role: 'npc', npcSquadId });
        router.push('/npc');
        return;
      }

      // 플레이어/팀장: 관리자가 배정한 명단에서 이름 또는 TOV ID로 조회
      const cleanInput = code.trim();
      for (const team of teams) {
        const found = (team.members ?? []).find(
          (m) =>
            (cleanInput && m.memberId === cleanInput) ||
            m.name.trim() === name.trim()
        );
        if (found) {
          setLocalSession({
            memberId: found.memberId,
            name: found.name,
            role: found.role,
            teamId: team.id,
          });
          router.push('/play');
          return;
        }
      }

      throw new Error(
        '아직 관리자가 팀에 배정하지 않은 이름/아이디입니다. 관리자에게 팀 배정을 요청해 주세요!'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '입장 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-45px)] max-w-md flex-col justify-center px-5 py-8">
      <div className="mb-6 text-center space-y-1.5">
        <span className="inline-block rounded-full bg-[#3D8E96] px-3.5 py-1 text-[11px] font-extrabold text-white">
          성남 성결교회 TOV 청년부
        </span>
        <h1 className="text-3xl font-extrabold tracking-tight text-[#232F34]">
          TOV 미션 파티 🎉
        </h1>
        <p className="text-xs font-medium text-[#5F6F75]">
          카메라로 NPC를 찾고 팀 미션 · 세트 아이템으로 우승하세요!
        </p>
      </div>

      {authWarning && (
        <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[11.5px] font-bold text-amber-900">
          ⚠️ {authWarning}
        </div>
      )}

      {checkingAuto ? (
        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-8 text-center shadow-md space-y-3">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-[#84CCD3]/30 border-t-[#3D8E96]" />
          <p className="text-sm font-extrabold text-[#232F34]">TOV 회원 정보로 자동 로그인 중...</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* TOV 앱에서 넘어왔지만 아직 관리자가 팀을 배정하지 않은 상태 */}
          {tovAutoUser && (
            <div className="rounded-3xl border-2 border-amber-300 bg-white p-5 text-center shadow-md space-y-3">
              <p className="text-xs font-extrabold text-[#3D8E96]">
                ✓ TOV 앱 계정 연동됨 ({tovAutoUser.name} · {tovAutoUser.id})
              </p>
              <h2 className="text-base font-extrabold text-[#232F34]">팀 배정 대기 중입니다</h2>
              <p className="text-xs leading-relaxed text-[#5F6F75]">
                관리자가 아직 회원님을 팀에 배정하지 않았습니다.
                <br />
                배정이 완료되면 아래 버튼을 눌러 바로 입장하세요!
              </p>
              <button
                type="button"
                onClick={loadAndCheckAuto}
                className="w-full rounded-2xl bg-[#3D8E96] py-3 text-sm font-extrabold text-white shadow active:scale-95"
              >
                ↻ 팀 배정 상태 다시 확인
              </button>
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="text-xs font-bold text-[#5F6F75] underline"
              >
                {showManualForm ? '운영진/수동 입장 닫기' : '운영진(NPC · 관리자) PIN 입장 열기'}
              </button>
            </div>
          )}

          {/* 수동 입장 폼 (직접 접속 또는 운영진 PIN 입장) */}
          {showManualForm && (
            <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 shadow-md space-y-4">
              <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[#F5F1E3] p-1">
                {(
                  [
                    ['player', '플레이어'],
                    ['npc', 'NPC조'],
                    ['admin', '관리자'],
                  ] as Array<[UserRole, string]>
                ).map(([r, label]) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setRole(r);
                      setError('');
                    }}
                    className={`rounded-xl py-2 text-xs font-extrabold transition ${
                      role === r ? 'bg-white text-[#3D8E96] shadow-sm' : 'text-[#5F6F75]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleEnter} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#5F6F75]">이름</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="실명을 입력하세요"
                    className="w-full rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] px-4 py-3 text-sm font-bold focus:border-[#3D8E96] focus:outline-none"
                  />
                </div>

                {role === 'npc' && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[#5F6F75]">담당 NPC 조 선택</label>
                    <select
                      value={npcSquadId}
                      onChange={(e) => setNpcSquadId(e.target.value)}
                      className="w-full rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] px-4 py-3 text-sm font-bold"
                    >
                      {(squads.length > 0
                        ? squads
                        : [
                            { id: 'npc_squad_1', name: '솔로몬의 지혜조' },
                            { id: 'npc_squad_2', name: '미리암의 리듬조' },
                            { id: 'npc_squad_3', name: '기드온의 용사조' },
                            { id: 'npc_squad_4', name: '바나바의 위로조' },
                          ]
                      ).map((sq) => (
                        <option key={sq.id} value={sq.id}>
                          {sq.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-bold text-[#5F6F75]">
                    {role === 'admin'
                      ? '관리자 PIN (초기 0000)'
                      : role === 'npc'
                      ? 'NPC 운영진 PIN (초기 2027)'
                      : 'TOV 아이디 10자리 (선택 — 관리자가 배정한 팀으로 자동 입장)'}
                  </label>
                  <input
                    type={role === 'player' ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={role === 'player' ? 10 : 4}
                    required={role !== 'player'}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder={role === 'player' ? '예: 0205121234 (비워두면 이름으로 조회)' : '숫자 4자리'}
                    className="w-full rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] px-4 py-3 text-center font-mono text-base font-extrabold tracking-widest focus:border-[#3D8E96] focus:outline-none"
                  />
                </div>

                {error && (
                  <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-600">{error}</p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl bg-[#3D8E96] py-3.5 text-sm font-extrabold text-white shadow-md active:scale-[0.98] disabled:opacity-50"
                >
                  {loading ? '입장 중...' : '파티 게임 입장하기 →'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
