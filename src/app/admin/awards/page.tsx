'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db, ensureFirebaseAuth } from '@/lib/firebase';
import { calculateTeamScore, computeMvpAwards } from '@/lib/scoring';
import { ItemDoc, MvpVoteDoc, TeamDoc } from '@/types/game';

export default function AwardsPage() {
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [items, setItems] = useState<Record<string, ItemDoc>>({});
  const [votes, setVotes] = useState<MvpVoteDoc[]>([]);
  const [revealStep, setRevealStep] = useState(3); // 프로젝터 발표용 단계 공개 (1→2→3)

  useEffect(() => {
    ensureFirebaseAuth();
    const unsubs = [
      onSnapshot(collection(db, 'teams'), (s) =>
        setTeams(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeamDoc, 'id'>) })))
      ),
      onSnapshot(collection(db, 'items'), (s) => {
        const map: Record<string, ItemDoc> = {};
        s.docs.forEach((d) => (map[d.id] = { id: d.id, ...(d.data() as Omit<ItemDoc, 'id'>) }));
        setItems(map);
      }),
      onSnapshot(collection(db, 'mvp_votes'), (s) =>
        setVotes(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MvpVoteDoc, 'id'>) })))
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const ranked = useMemo(
    () =>
      teams
        .map((team) => ({ team, score: calculateTeamScore(team, items) }))
        .sort((a, b) => b.score.totalScore - a.score.totalScore),
    [teams, items]
  );

  const mvp = useMemo(() => computeMvpAwards(teams, votes), [teams, votes]);
  const winner = ranked[0];

  return (
    <div className="mx-auto min-h-dvh max-w-3xl px-4 py-6 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/admin"
          className="rounded-full border border-[#E8E2D0] bg-white px-3.5 py-2 text-xs font-bold text-[#5F6F75]"
        >
          ← 관리자 대시보드
        </Link>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setRevealStep(1)}
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold border border-[#E8E2D0]"
          >
            1. 팀 순위만
          </button>
          <button
            type="button"
            onClick={() => setRevealStep(2)}
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold border border-[#E8E2D0]"
          >
            2. +팀별 MVP
          </button>
          <button
            type="button"
            onClick={() => setRevealStep(3)}
            className="rounded-xl bg-[#3D8E96] px-3 py-1.5 text-xs font-extrabold text-white"
          >
            3. 전체 공개
          </button>
        </div>
      </div>

      <div className="text-center space-y-1">
        <p className="text-xs font-extrabold tracking-widest text-[#3D8E96]">TOV YOUTH PARTY AWARDS</p>
        <h1 className="text-3xl font-extrabold text-[#232F34]">🏆 최종 결과 & 시상식</h1>
      </div>

      {/* 우승팀 카드 */}
      {winner && (
        <div className="rounded-3xl border-4 border-amber-300 bg-gradient-to-br from-amber-200 via-yellow-100 to-white p-6 text-center shadow-lg space-y-2">
          <p className="text-xs font-extrabold text-amber-800">👑 영예의 최종 우승팀 👑</p>
          <p className="text-4xl font-extrabold text-[#232F34]">{winner.team.name}</p>
          <p className="text-2xl font-extrabold text-[#3D8E96]">
            {winner.score.totalScore.toLocaleString()}점
          </p>
          <p className="text-xs font-semibold text-[#5F6F75]">
            기본 {winner.score.baseScore} + 유효조각 {winner.score.validPieceScore} + 세트보너스{' '}
            {winner.score.setBonusScore}
          </p>
        </div>
      )}

      {/* 전체 팀 순위 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 space-y-2.5 shadow-sm">
        <h2 className="text-sm font-extrabold text-[#232F34]">📊 전체 팀 순위</h2>
        {ranked.map(({ team, score }, i) => (
          <div
            key={team.id}
            className="flex items-center justify-between rounded-2xl bg-[#FDFBF5] px-4 py-3 border border-[#E8E2D0]"
          >
            <div className="flex items-center gap-3">
              <span className="text-lg font-extrabold text-[#3D8E96]">{i + 1}위</span>
              <div>
                <p className="text-sm font-extrabold text-[#232F34]">{team.name}</p>
                <p className="text-[11px] text-[#5F6F75]">
                  기본 {score.baseScore} · 조각 {score.validPieceScore} · 세트 +{score.setBonusScore}
                </p>
              </div>
            </div>
            <span className="text-lg font-extrabold text-[#232F34]">
              {score.totalScore.toLocaleString()}점
            </span>
          </div>
        ))}
      </div>

      {/* 팀별 MVP */}
      {revealStep >= 2 && (
        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 space-y-3 shadow-sm">
          <h2 className="text-sm font-extrabold text-[#232F34]">🌟 팀별 MVP</h2>
          <div className="grid grid-cols-2 gap-3">
            {teams.map((t) => {
              const tm = mvp.teamMvps[t.id];
              return (
                <div key={t.id} className="rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] p-4 text-center">
                  <p className="text-xs font-bold text-[#3D8E96]">{t.name}</p>
                  <p className="mt-1 text-lg font-extrabold text-[#232F34]">{tm?.name ?? '집계 중'}</p>
                  {tm && (
                    <p className="mt-0.5 text-[11px] text-[#5F6F75]">
                      득표 {tm.votes}표 · 기여 {tm.contributedScore}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 전체 MVP */}
      {revealStep >= 3 && (
        <div className="rounded-3xl bg-gradient-to-br from-[#3D8E96] to-[#84CCD3] p-6 text-center text-white shadow-lg space-y-1">
          <p className="text-xs font-extrabold opacity-90">✨ 오늘의 전체 MVP ✨</p>
          <p className="text-3xl font-extrabold">{mvp.overallMvp?.name ?? '투표 집계 중'}</p>
          {mvp.overallMvp && (
            <p className="text-xs font-semibold opacity-90">
              {mvp.overallMvp.teamName} · 득표 {mvp.overallMvp.votes}표 · 기여점수{' '}
              {mvp.overallMvp.contributedScore}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
