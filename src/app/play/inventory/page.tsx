'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import InventoryTradePanel from '@/components/game/InventoryTradePanel';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { getLocalSession } from '@/lib/session-store';
import { acceptTradeTx, createTradeTx, rejectTradeTx } from '@/lib/transactions';
import { GameSession, ItemDoc, LocalUserSession, TeamDoc, TradeDoc } from '@/types/game';

export default function InventoryPage() {
  const router = useRouter();
  const [user, setUser] = useState<LocalUserSession | null>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [items, setItems] = useState<Record<string, ItemDoc>>({});
  const [trades, setTrades] = useState<TradeDoc[]>([]);

  useEffect(() => {
    const local = getLocalSession();
    if (!local?.teamId) {
      router.replace('/');
      return;
    }
    setUser(local);
    ensureFirebaseAuth();

    const unsubs = [
      onSnapshot(doc(db, 'game_sessions', 'current'), (s) => {
        if (s.exists()) setSession(s.data() as GameSession);
      }),
      onSnapshot(collection(db, 'teams'), (s) =>
        setTeams(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'items'), (s) => {
        const map: Record<string, ItemDoc> = {};
        s.docs.forEach((d) => (map[d.id] = { id: d.id, ...(d.data() as Omit<ItemDoc, 'id'>) }));
        setItems(map);
      }),
      onSnapshot(collection(db, 'trades'), (s) =>
        setTrades(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TradeDoc, 'id'>) })))
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, [router]);

  const myTeam = teams.find((t) => t.id === user?.teamId);
  const otherTeams = teams.filter((t) => t.id !== user?.teamId);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col pb-24">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#E8E2D0] bg-[#F5F1E3]/95 px-4 py-3 backdrop-blur-md">
        <Link href="/play" className="text-xs font-bold text-[#3D8E96]">
          ← 탐색 화면
        </Link>
        <h1 className="text-sm font-extrabold">🎒 팀 인벤토리 & 거래소</h1>
        <span className="text-xs font-bold text-[#5F6F75]">{session?.phase ?? ''}</span>
      </header>

      <main className="flex-1 p-4">
        {myTeam ? (
          <InventoryTradePanel
            phase={session?.phase ?? 'PLAYING'}
            myTeam={myTeam}
            otherTeams={otherTeams}
            catalog={items}
            trades={trades}
            onCreateTrade={async (p) => {
              await createTradeTx({
                ...p,
                fromTeamId: myTeam.id,
                fromTeamName: myTeam.name,
              });
            }}
            onAcceptTrade={async (tradeId) => {
              await acceptTradeTx(tradeId, myTeam.id);
            }}
            onRejectTrade={async (tradeId) => {
              await rejectTradeTx(tradeId);
            }}
          />
        ) : (
          <p className="py-12 text-center text-xs text-[#8D9B9F]">팀 정보를 불러오는 중...</p>
        )}
      </main>

      <nav className="fixed bottom-0 left-1/2 z-40 grid w-full max-w-md -translate-x-1/2 grid-cols-2 border-t border-[#E8E2D0] bg-white/95 px-4 py-2.5 backdrop-blur-md">
        <Link href="/play" className="rounded-2xl py-2 text-center text-xs font-bold text-[#5F6F75]">
          📷 NPC 탐색
        </Link>
        <Link
          href="/play/inventory"
          className="rounded-2xl bg-[#E4F4F6] py-2 text-center text-xs font-extrabold text-[#3D8E96]"
        >
          🎒 인벤토리 · 거래소
        </Link>
      </nav>
    </div>
  );
}
