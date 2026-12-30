'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, onSnapshot, orderBy, query } from 'firebase/firestore';
import AdminDashboard from '@/components/admin/AdminDashboard';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { clearLocalSession, getLocalSession } from '@/lib/session-store';
import {
  GameSession,
  ItemDoc,
  MatchLogDoc,
  MvpVoteDoc,
  NpcSquadDoc,
  TeamDoc,
} from '@/types/game';

export default function AdminPage() {
  const router = useRouter();
  const [session, setSession] = useState<GameSession | null>(null);
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [squads, setSquads] = useState<NpcSquadDoc[]>([]);
  const [items, setItems] = useState<Record<string, ItemDoc>>({});
  const [logs, setLogs] = useState<MatchLogDoc[]>([]);
  const [votes, setVotes] = useState<MvpVoteDoc[]>([]);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    const local = getLocalSession();
    if (!local || local.role !== 'admin') {
      router.replace('/');
      return;
    }
    ensureFirebaseAuth();

    const initTick = setTimeout(() => setNowMs(Date.now()), 0);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const unsubs = [
      onSnapshot(doc(db, 'game_sessions', 'current'), (s) => {
        if (s.exists()) setSession(s.data() as GameSession);
      }),
      onSnapshot(collection(db, 'teams'), (s) =>
        setTeams(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'npc_squads'), (s) =>
        setSquads(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NpcSquadDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'items'), (s) => {
        const map: Record<string, ItemDoc> = {};
        s.docs.forEach((d) => (map[d.id] = { id: d.id, ...(d.data() as Omit<ItemDoc, 'id'>) }));
        setItems(map);
      }),
      onSnapshot(query(collection(db, 'match_logs'), orderBy('createdAt', 'desc')), (s) =>
        setLogs(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MatchLogDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'mvp_votes'), (s) =>
        setVotes(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MvpVoteDoc, 'id'>) })))
      ),
    ];
    return () => {
      clearTimeout(initTick);
      clearInterval(tick);
      unsubs.forEach((u) => u());
    };
  }, [router]);

  return (
    <div className="mx-auto min-h-dvh max-w-4xl px-4 py-5 space-y-4">
      <header className="flex items-center justify-between">
        <div>
          <span className="rounded-full bg-[#3D8E96] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
            ADMIN CONSOLE
          </span>
          <h1 className="mt-1 text-xl font-extrabold text-[#232F34]">
            TOV 파티 게임 총괄 관리자 대시보드
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            clearLocalSession();
            router.replace('/');
          }}
          className="rounded-full border border-[#E8E2D0] bg-white px-3.5 py-2 text-xs font-bold text-[#5F6F75]"
        >
          로그아웃
        </button>
      </header>

      <AdminDashboard
        session={session}
        teams={teams}
        squads={squads}
        items={items}
        logs={logs}
        votes={votes}
        nowMs={nowMs}
      />
    </div>
  );
}
