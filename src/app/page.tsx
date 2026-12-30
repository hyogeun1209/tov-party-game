'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { getLocalSession, setLocalSession } from '@/lib/session-store';
import { joinTeamRosterTx } from '@/lib/transactions';
import { GameSession, NpcSquadDoc, TeamDoc, UserRole } from '@/types/game';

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

  useEffect(() => {
    const saved = getLocalSession();
    if (saved) setName(saved.name);

    (async () => {
      const authRes = await ensureFirebaseAuth();
      if (!authRes.ok) {
        setAuthWarning(
          'Firebase 콘솔 > Authentication > Sign-in method에서 [익명(Anonymous)] 로그인을 켜주세요.'
        );
      }
      try {
        const [sSnap, tSnap, nSnap] = await Promise.all([
          getDoc(doc(db, 'game_sessions', 'current')),
          getDocs(collection(db, 'teams')),
          getDocs(collection(db, 'npc_squads')),
        ]);
        if (sSnap.exists()) setSession(sSnap.data() as GameSession);
        setTeams(tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) })));
        setSquads(nSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NpcSquadDoc, 'id'>) })));
      } catch {
        // 초기 세팅 전일 수 있음
      }
    })();
  }, []);

  async function handleEnter(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('이름을 입력해 주세요.');
    setLoading(true);

    try {
      await ensureFirebaseAuth();
      const memberId = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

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

      // 플레이어 또는 팀장: 팀 코드로 매칭
      const matchedTeam = teams.find((t) =>
        role === 'captain'
          ? t.captainCode === code.trim() || t.joinCode === code.trim()
          : t.joinCode === code.trim()
      );
      if (!matchedTeam) {
        throw new Error(
          teams.length === 0
            ? '아직 관리자가 초기 데이터를 생성하지 않았습니다. 관리자(PIN 0000)로 먼저 초기화해 주세요.'
            : '팀 입장 코드가 올바르지 않습니다. (예: 1팀 1111, 2팀 2222, 3팀 3333, 4팀 4444)'
        );
      }

      const savedMemberId = await joinTeamRosterTx({
        teamId: matchedTeam.id,
        memberId,
        name: name.trim(),
        role,
      });

      setLocalSession({
        memberId: savedMemberId,
        name: name.trim(),
        role,
        teamId: matchedTeam.id,
      });
      router.push('/play');
    } catch (err) {
      setError(err instanceof Error ? err.message : '입장 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-8">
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

      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 shadow-md space-y-4">
        <div className="grid grid-cols-4 gap-1 rounded-2xl bg-[#F5F1E3] p-1">
          {(
            [
              ['player', '플레이어'],
              ['captain', '팀장'],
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
                      { id: 'npc_squad_1', name: 'NPC 1조' },
                      { id: 'npc_squad_2', name: 'NPC 2조' },
                      { id: 'npc_squad_3', name: 'NPC 3조' },
                      { id: 'npc_squad_4', name: 'NPC 4조' },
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
                : '팀 입장 코드 (1팀 1111 · 2팀 2222 · 3팀 3333 · 4팀 4444)'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="숫자 4자리"
              className="w-full rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] px-4 py-3 text-center font-mono text-lg font-extrabold tracking-[0.4em] focus:border-[#3D8E96] focus:outline-none"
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
    </main>
  );
}
