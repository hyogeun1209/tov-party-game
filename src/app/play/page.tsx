'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import CameraRadarView from '@/components/ar/CameraRadarView';
import QrFallbackModal from '@/components/ar/QrFallbackModal';
import EmergencyModal from '@/components/game/EmergencyModal';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { formatCountdown } from '@/lib/geo';
import { getRewardBadgeMeta } from '@/lib/rewards';
import { calculateTeamScore } from '@/lib/scoring';
import { clearLocalSession, exitAdminTestMode, getAdminBackupSession, getLocalSession } from '@/lib/session-store';
import {
  castMvpVote,
  claimEmergencyMissionTx,
  lockSelectedCardTx,
  startNpcEncounterTx,
} from '@/lib/transactions';
import {
  EmergencyMissionDoc,
  GameCardDoc,
  GameSession,
  ItemDoc,
  LocalUserSession,
  NpcSquadDoc,
  TeamDoc,
} from '@/types/game';

export default function PlayerMainPage() {
  const router = useRouter();
  const [user, setUser] = useState<LocalUserSession | null>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [squads, setSquads] = useState<NpcSquadDoc[]>([]);
  const [cards, setCards] = useState<Record<string, GameCardDoc>>({});
  const [items, setItems] = useState<Record<string, ItemDoc>>({});
  const [emergency, setEmergency] = useState<EmergencyMissionDoc | null>(null);
  const [dismissedEmId, setDismissedEmId] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [toast, setToast] = useState('');
  const [votedTarget, setVotedTarget] = useState('');
  const [isAdminTest, setIsAdminTest] = useState(false);

  useEffect(() => {
    const local = getLocalSession();
    if (!local || !local.teamId) {
      router.replace('/');
      return;
    }
    setUser(local);
    setIsAdminTest(Boolean(getAdminBackupSession()));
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

  // 긴급 미션 실시간 구독
  useEffect(() => {
    if (!session?.activeEmergencyId) {
      setEmergency(null);
      return;
    }
    return onSnapshot(doc(db, 'emergency_missions', session.activeEmergencyId), (s) => {
      if (s.exists()) setEmergency({ id: s.id, ...(s.data() as Omit<EmergencyMissionDoc, 'id'>) });
      else setEmergency(null);
    });
  }, [session?.activeEmergencyId]);

  const myTeam = useMemo(() => teams.find((t) => t.id === user?.teamId) ?? null, [teams, user]);
  const myScore = useMemo(
    () => (myTeam ? calculateTeamScore(myTeam, items) : null),
    [myTeam, items]
  );

  // 현재 내 팀이 진행 중인 NPC 매치 감지
  const activeNpcMatchSquad = useMemo(
    () => squads.find((sq) => sq.status === 'IN_MATCH' && sq.currentMatch?.teamId === user?.teamId),
    [squads, user]
  );

  async function handleNpcCheckIn(squad: NpcSquadDoc, qrToken?: string) {
    if (!myTeam) return;
    try {
      await startNpcEncounterTx({
        npcSquadId: squad.id,
        teamId: myTeam.id,
        teamName: myTeam.name,
        qrToken,
        bypassQrCheck: !qrToken,
      });
      setToast(`🎴 ${squad.name} 발견! 랜덤 게임 카드 2장이 열렸습니다.`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : '체크인 실패');
    }
  }

  async function handleCaptainPick(cardId: string) {
    if (!activeNpcMatchSquad || !myTeam) return;
    try {
      await lockSelectedCardTx(activeNpcMatchSquad.id, myTeam.id, cardId);
      setToast('🔒 게임 선택 완료! 연습 없이 즉시 본게임을 시작하세요!');
    } catch (err) {
      setToast(err instanceof Error ? err.message : '선택 실패');
    }
  }

  async function handleMvpVote(targetTeamId: string, targetMemberId: string, targetMemberName: string) {
    if (!user) return;
    await castMvpVote({
      voterMemberId: user.memberId,
      voterName: user.name,
      targetTeamId,
      targetMemberId,
      targetMemberName,
    });
    setVotedTarget(targetMemberName);
    setToast(`🗳️ ${targetMemberName}님에게 MVP 투표 완료!`);
  }

  if (!user) return null;

  const isBreak = session?.phase === 'BREAK';
  const isSettlement = session?.phase === 'SETTLEMENT';
  const isFinished = session?.phase === 'FINISHED';

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col pb-24">
      {isAdminTest && (
        <div className="flex items-center justify-between gap-2 bg-amber-300 px-4 py-2 text-xs font-extrabold text-[#232F34]">
          <span>🧪 관리자 테스트 모드 (플레이어)</span>
          <button
            type="button"
            onClick={() => {
              exitAdminTestMode();
              router.replace('/admin');
            }}
            className="rounded-lg bg-[#232F34] px-2.5 py-1 text-[11px] font-extrabold text-white"
          >
            ← 관리자로 복귀
          </button>
        </div>
      )}
      {/* 상단 고정 헤더 */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#E8E2D0] bg-[#F5F1E3]/95 px-4 py-3 backdrop-blur-md">
        <div>
          <p className="text-[11px] font-extrabold text-[#3D8E96]">
            {myTeam?.name ?? '팀 불러오는 중'} · {user.name} ({user.role === 'captain' ? '팀장' : '팀원'})
          </p>
          <p className="text-sm font-extrabold text-[#232F34]">
            🏆 {myScore ? myScore.totalScore.toLocaleString() : 0}점 · ⏱{' '}
            {formatCountdown(session?.phaseEndsAt?.toMillis?.(), nowMs)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            clearLocalSession();
            router.replace('/');
          }}
          className="rounded-full border border-[#E8E2D0] bg-white px-3 py-1.5 text-[11px] font-bold text-[#5F6F75]"
        >
          로그아웃
        </button>
      </header>

      <main className="flex-1 space-y-3.5 px-4 pt-3.5">
        {toast && (
          <div className="flex items-center justify-between rounded-2xl bg-[#232F34] px-4 py-2.5 text-xs font-bold text-white">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast('')} className="ml-2 opacity-70">
              ✕
            </button>
          </div>
        )}

        {/* 쉬는 시간 복귀 안내 배너 */}
        {isBreak && (
          <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2">
            <p className="text-sm font-extrabold text-amber-900">
              ☕ 중간 쉬는 시간! 전 인원 교회로 복귀하세요!
            </p>
            <p className="text-xs text-amber-800">
              쉬는 시간 동안 미니게임과 <strong>팀 간 아이템 거래소</strong>가 열립니다.
            </p>
            <Link
              href="/play/inventory"
              className="inline-block rounded-xl bg-[#3D8E96] px-4 py-2 text-xs font-extrabold text-white"
            >
              🤝 거래소 바로가기 →
            </Link>
          </div>
        )}

        {/* 긴급 호출 접혀 있을 때 재오픈 배너 */}
        {emergency && emergency.active && emergency.expiresAt.toMillis() > nowMs && dismissedEmId === emergency.id && (
          <button
            type="button"
            onClick={() => setDismissedEmId(null)}
            className="w-full rounded-2xl bg-rose-500 px-4 py-3 text-left text-xs font-extrabold text-white shadow"
          >
            🚨 [{emergency.title}] 진행 중 ({formatCountdown(emergency.expiresAt.toMillis(), nowMs)}) · 눌러서 확인 →
          </button>
        )}

        {/* 정산/MVP 투표 화면 */}
        {isSettlement && (
          <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-3 shadow-sm">
            <h2 className="text-base font-extrabold text-[#232F34]">🗳️ 오늘의 MVP 투표!</h2>
            <p className="text-xs text-[#5F6F75]">
              오늘 가장 멋진 활약을 보여준 청년 1명을 선택해 주세요. {votedTarget && `(현재 선택: ${votedTarget})`}
            </p>
            <div className="space-y-2.5">
              {teams.map((t) => (
                <div key={t.id} className="rounded-2xl bg-[#FDFBF5] p-3 border border-[#E8E2D0]">
                  <p className="mb-2 text-xs font-extrabold text-[#3D8E96]">{t.name}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(t.members ?? []).map((m) => (
                      <button
                        key={m.memberId}
                        type="button"
                        onClick={() => handleMvpVote(t.id, m.memberId, m.name)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                          votedTarget === m.name
                            ? 'bg-[#3D8E96] text-white'
                            : 'bg-white border border-[#E8E2D0] text-[#232F34]'
                        }`}
                      >
                        {m.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {isFinished && (
          <div className="rounded-3xl bg-gradient-to-br from-amber-300 to-yellow-100 p-5 text-center space-y-2">
            <p className="text-lg font-extrabold">🎉 전체 게임 종료! 본당으로 집결해 주세요!</p>
            <Link
              href="/admin/awards"
              className="inline-block rounded-2xl bg-[#232F34] px-5 py-3 text-xs font-extrabold text-white"
            >
              🏆 최종 우승팀 & MVP 결과 보기
            </Link>
          </div>
        )}

        {/* 내 팀 매치 진행 중 (랜덤 2장 중 팀장 선택 → 규칙 즉시 표시) */}
        {activeNpcMatchSquad?.currentMatch && (
          <div className="rounded-3xl border-2 border-[#3D8E96] bg-white p-4 shadow-md space-y-3">
            <p className="text-xs font-extrabold text-[#3D8E96]">
              🎮 {activeNpcMatchSquad.name} 미션 진행 중!
            </p>
            {!activeNpcMatchSquad.currentMatch.selectedCardId ? (
              <div className="space-y-2.5">
                <p className="text-xs font-bold text-[#232F34]">
                  {user.role === 'captain'
                    ? '👑 팀장님! 아래 2장 중 1장을 선택하면 연습 없이 즉시 시작합니다.'
                    : '⏳ 팀장이 2장의 게임 카드 중 1장을 고르고 있습니다...'}
                </p>
                <div className="grid grid-cols-1 gap-2.5">
                  {activeNpcMatchSquad.currentMatch.drawnCardIds.map((cid, idx) => {
                    const card = cards[cid];
                    const rewardType = activeNpcMatchSquad.currentMatch?.drawnRewards?.[idx];
                    const rewardMeta = getRewardBadgeMeta(rewardType, card?.winReward.baseScore);
                    return (
                      <button
                        key={`${cid}_${idx}`}
                        type="button"
                        disabled={user.role !== 'captain'}
                        onClick={() => handleCaptainPick(cid)}
                        className="rounded-2xl border-2 border-[#E8E2D0] bg-[#FDFBF5] p-3.5 text-left disabled:opacity-85 hover:border-[#3D8E96] space-y-1.5 transition"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${rewardMeta.pillClass}`}>
                            {rewardMeta.shortLabel}
                          </span>
                          <span className="text-[11px] font-bold text-[#8D9B9F]">
                            ⏱ {card?.durationSec ?? 60}초
                          </span>
                        </div>
                        <p className="text-sm font-extrabold text-[#232F34]">{card?.title ?? cid}</p>
                        <p className="text-xs text-[#5F6F75]">{card?.summary}</p>
                        <p className="text-[11px] font-bold text-[#3D8E96]">{rewardMeta.detail}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              (() => {
                const c = cards[activeNpcMatchSquad.currentMatch.selectedCardId];
                const rewardMeta = getRewardBadgeMeta(
                  activeNpcMatchSquad.currentMatch.selectedRewardType,
                  c?.winReward.baseScore
                );
                return (
                  <div className="rounded-2xl bg-[#E4F4F6] p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[#3D8E96] px-2.5 py-0.5 text-[10.5px] font-extrabold text-white">
                        연습 없음 · 즉시 본게임!
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${rewardMeta.pillClass}`}>
                        {rewardMeta.shortLabel}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-[#232F34]">{c?.title}</h3>
                    <p className="rounded-xl bg-white/80 px-3 py-1.5 text-[11px] font-extrabold text-[#232F34]">
                      🏆 승리 보상: {rewardMeta.detail}
                    </p>
                    <ul className="list-disc pl-4 text-xs text-[#232F34] space-y-1">
                      {(c?.rules ?? []).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                );
              })()
            )}
          </div>
        )}

        {/* 메인 AR 카메라 방향 탐색 뷰 */}
        {!isSettlement && !isFinished && (
          <CameraRadarView
            squads={squads}
            myTeamId={user.teamId ?? ''}
            proximityRadius={session?.proximityRadiusMeters ?? 20}
            nowMs={nowMs}
            onCheckInClick={(sq) => handleNpcCheckIn(sq)}
            onOpenQrFallback={() => setQrOpen(true)}
          />
        )}
      </main>

      {/* 하단 네비게이션 */}
      <nav className="fixed bottom-0 left-1/2 z-40 grid w-full max-w-md -translate-x-1/2 grid-cols-2 border-t border-[#E8E2D0] bg-white/95 px-4 py-2.5 backdrop-blur-md">
        <Link
          href="/play"
          className="rounded-2xl bg-[#E4F4F6] py-2 text-center text-xs font-extrabold text-[#3D8E96]"
        >
          📷 NPC 탐색
        </Link>
        <Link
          href="/play/inventory"
          className="rounded-2xl py-2 text-center text-xs font-bold text-[#5F6F75]"
        >
          🎒 인벤토리 · 거래소
        </Link>
      </nav>

      {/* QR/코드 체크인 폴백 모달 */}
      <QrFallbackModal
        open={qrOpen}
        squads={squads}
        onClose={() => setQrOpen(false)}
        onSubmitCode={async (sq, code) => handleNpcCheckIn(sq, code)}
      />

      {/* 목사님의 긴급 호출!! 모달 */}
      <EmergencyModal
        mission={emergency && dismissedEmId !== emergency.id ? emergency : null}
        teamId={user.teamId ?? ''}
        rewardItem={emergency?.rewardItemId ? items[emergency.rewardItemId] : null}
        nowMs={nowMs}
        onDismiss={() => emergency && setDismissedEmId(emergency.id)}
        onClaim={async (code) => {
          if (!emergency || !user.teamId) return;
          await claimEmergencyMissionTx({
            missionId: emergency.id,
            teamId: user.teamId,
            code,
            rewardItem: emergency.rewardItemId ? items[emergency.rewardItemId] : null,
          });
          setToast('🎉 긴급 미션 클리어! 보상이 팀에 지급되었습니다!');
        }}
      />
    </div>
  );
}
