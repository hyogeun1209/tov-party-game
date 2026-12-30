'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import NpcConsole from '@/components/game/NpcConsole';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { clearLocalSession, exitAdminTestMode, getAdminBackupSession, getLocalSession } from '@/lib/session-store';
import { GameCardDoc, GameSession, ItemDoc, LocalUserSession, NpcSquadDoc, TeamDoc } from '@/types/game';

export default function NpcPage() {
  const router = useRouter();
  const [user, setUser] = useState<LocalUserSession | null>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const [squad, setSquad] = useState<NpcSquadDoc | null>(null);
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [cards, setCards] = useState<Record<string, GameCardDoc>>({});
  const [items, setItems] = useState<Record<string, ItemDoc>>({});
  const [nowMs, setNowMs] = useState(0);
  const [isAdminTest, setIsAdminTest] = useState(false);

  useEffect(() => {
    const local = getLocalSession();
    if (!local || (local.role !== 'npc' && local.role !== 'admin')) {
      router.replace('/');
      return;
    }
    setUser(local);
    setIsAdminTest(Boolean(getAdminBackupSession()));
    ensureFirebaseAuth();

    const squadId = local.npcSquadId ?? 'npc_squad_1';
    const initTick = setTimeout(() => setNowMs(Date.now()), 0);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const unsubs = [
      onSnapshot(doc(db, 'game_sessions', 'current'), (s) => {
        if (s.exists()) setSession(s.data() as GameSession);
      }),
      onSnapshot(doc(db, 'npc_squads', squadId), (s) => {
        if (s.exists()) setSquad({ id: s.id, ...(s.data() as Omit<NpcSquadDoc, 'id'>) });
      }),
      onSnapshot(collection(db, 'teams'), (s) =>
        setTeams(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'game_cards'), (s) => {
        const map: Record<string, GameCardDoc> = {};
        s.docs.forEach((d) => (map[d.id] = { id: d.id, ...(d.data() as Omit<GameCardDoc, 'id'>) }));
        setCards(map);
      }),
      onSnapshot(collection(db, 'items'), (s) => {
        const map: Record<string, ItemDoc> = {};
        s.docs.forEach((d) => (map[d.id] = { id: d.id, ...(d.data() as Omit<ItemDoc, 'id'>) }));
        setItems(map);
      }),
    ];
    return () => {
      clearTimeout(initTick);
      clearInterval(tick);
      unsubs.forEach((u) => u());
    };
  }, [router]);

  return (
    <div className="mx-auto min-h-dvh max-w-lg px-4 py-4 space-y-4">
      {isAdminTest && (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-300 px-4 py-2.5 text-xs font-extrabold text-[#232F34] shadow-sm">
          <span>🧪 관리자 테스트 모드 (NPC)</span>
          <button
            type="button"
            onClick={() => {
              exitAdminTestMode();
              router.replace('/admin');
            }}
            className="rounded-lg bg-[#232F34] px-3 py-1 text-[11px] font-extrabold text-white"
          >
            ← 관리자로 복귀
          </button>
        </div>
      )}
      <header className="flex items-center justify-between">
        <h1 className="text-base font-extrabold text-[#232F34]">🧭 NPC 진행 콘솔</h1>
        <button
          type="button"
          onClick={() => {
            clearLocalSession();
            router.replace('/');
          }}
          className="rounded-full border border-[#E8E2D0] bg-white px-3 py-1.5 text-xs font-bold text-[#5F6F75]"
        >
          로그아웃
        </button>
      </header>

      {session?.phase === 'BREAK' && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs font-extrabold text-amber-900">
          ☕ 현재 쉬는 시간입니다! NPC 운영진도 모두 교회로 복귀해 주세요.
        </div>
      )}

      {squad && user ? (
        <NpcConsole
          squad={squad}
          teams={teams}
          cards={cards}
          items={items}
          staffName={user.name}
          cooldownMinutes={session?.cooldownMinutes ?? 5}
          nowMs={nowMs}
        />
      ) : (
        <p className="py-12 text-center text-xs text-[#8D9B9F]">
          NPC 조 정보를 불러오는 중... (관리자에서 초기 데이터 생성이 필요합니다)
        </p>
      )}
    </div>
  );
}
