'use client';

import { useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { formatCountdown } from '@/lib/geo';
import {
  cancelNpcMatchTx,
  completeMatchTx,
  lockSelectedCardTx,
  startNpcEncounterTx,
} from '@/lib/transactions';
import { GameCardDoc, ItemDoc, NpcSquadDoc, TeamDoc } from '@/types/game';

interface Props {
  squad: NpcSquadDoc;
  teams: TeamDoc[];
  cards: Record<string, GameCardDoc>;
  items: Record<string, ItemDoc>;
  staffName: string;
  cooldownMinutes: number;
  nowMs: number;
}

export default function NpcConsole({
  squad,
  teams,
  cards,
  items,
  staffName,
  cooldownMinutes,
  nowMs,
}: Props) {
  const [manualTeamId, setManualTeamId] = useState(teams[0]?.id ?? '');
  const [selectedMvpId, setSelectedMvpId] = useState('');
  const [customItemId, setCustomItemId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const cooldownMs = squad.cooldownUntil ? squad.cooldownUntil.toMillis() : 0;
  const isCooling = cooldownMs > nowMs;
  const activeMatch = squad.currentMatch;
  const matchedTeam = activeMatch ? teams.find((t) => t.id === activeMatch.teamId) : null;
  const selectedCard = activeMatch?.selectedCardId ? cards[activeMatch.selectedCardId] : null;

  async function updateMyGpsLocation() {
    if (!navigator.geolocation) return setNotice('이 기기는 GPS를 지원하지 않습니다.');
    setNotice('GPS 위치를 읽는 중...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await setDoc(
          doc(db, 'npc_squads', squad.id),
          {
            location: {
              ...squad.location,
              lat: Number(pos.coords.latitude.toFixed(6)),
              lng: Number(pos.coords.longitude.toFixed(6)),
              accuracy: Math.round(pos.coords.accuracy),
            },
          },
          { merge: true }
        );
        setNotice(`📍 현재 위치로 갱신 완료! (오차 ±${Math.round(pos.coords.accuracy)}m)`);
      },
      (err) => setNotice('GPS 오류: ' + err.message),
      { enableHighAccuracy: true }
    );
  }

  async function handleManualStart() {
    const t = teams.find((x) => x.id === manualTeamId);
    if (!t) return;
    setBusy(true);
    setNotice('');
    try {
      await startNpcEncounterTx({
        npcSquadId: squad.id,
        teamId: t.id,
        teamName: t.name,
        bypassQrCheck: true,
      });
      setNotice(`✅ [${t.name}] 입장 완료! 랜덤 게임 카드 2장이 뽑혔습니다.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '입장 실패');
    } finally {
      setBusy(false);
    }
  }

  async function handleForceSelectCard(cardId: string) {
    if (!activeMatch) return;
    setBusy(true);
    try {
      await lockSelectedCardTx(squad.id, activeMatch.teamId, cardId);
      setNotice('🔒 게임 카드가 확정되었습니다. 연습 없이 즉시 본게임을 진행하세요!');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '선택 실패');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordResult(result: 'WIN' | 'LOSE' | 'DRAW') {
    if (!activeMatch || !selectedCard) return;
    setBusy(true);
    setNotice('');
    try {
      const grantedItemIds: string[] = [];
      let baseScoreDelta = selectedCard.loseReward.baseScore;

      if (result === 'WIN') {
        baseScoreDelta = selectedCard.winReward.baseScore;
        if (customItemId) {
          grantedItemIds.push(customItemId);
        } else if (selectedCard.winReward.randomSetPiecePool?.length) {
          const pool = selectedCard.winReward.randomSetPiecePool;
          grantedItemIds.push(pool[Math.floor(Math.random() * pool.length)]);
        }
        if (selectedCard.winReward.guaranteedItemIds?.length) {
          grantedItemIds.push(...selectedCard.winReward.guaranteedItemIds);
        }
      } else if (result === 'DRAW') {
        baseScoreDelta = Math.round(selectedCard.winReward.baseScore * 0.6);
      }

      const mvpMember = matchedTeam?.members?.find((m) => m.memberId === selectedMvpId);
      await completeMatchTx({
        npcSquadId: squad.id,
        cardTitle: selectedCard.title,
        result,
        baseScoreDelta,
        grantedItemIds,
        mvpMemberId: mvpMember?.memberId ?? null,
        mvpMemberName: mvpMember?.name ?? null,
        recordedBy: staffName,
        cooldownMinutes,
      });

      setSelectedMvpId('');
      setCustomItemId('');
      setNotice(
        `🎉 정산 완료! [${activeMatch.teamName}] +${baseScoreDelta}점${
          grantedItemIds.length ? ` · 아이템 ${grantedItemIds.length}개 지급` : ''
        } → 5분 쿨타임 시작!`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '결과 저장 실패');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* NPC 조 상태 헤더 */}
      <div className="rounded-3xl bg-gradient-to-br from-[#232F34] to-[#3D8E96] p-5 text-white shadow-md space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-[#84CCD3]">NPC 진행 콘솔 (2인 1조)</p>
            <h2 className="text-xl font-extrabold">{squad.name}</h2>
          </div>
          <div className="rounded-2xl bg-white/15 px-3.5 py-2 text-center">
            <p className="text-[10px] opacity-80">현장 체크인 코드</p>
            <p className="font-mono text-xl font-extrabold tracking-widest">{squad.qrToken}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>📍 {squad.location.hintText}</span>
          <button
            type="button"
            onClick={updateMyGpsLocation}
            className="rounded-xl bg-white/20 px-3 py-1.5 font-bold hover:bg-white/30"
          >
            📡 내 폰 GPS로 위치 갱신
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-2xl border border-[#84CCD3] bg-[#E4F4F6] px-4 py-3 text-xs font-bold text-[#3D8E96]">
          {notice}
        </div>
      )}

      {/* 상태 1: 5분 공유 쿨타임 */}
      {isCooling && !activeMatch && (
        <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-6 text-center space-y-2">
          <p className="text-xs font-extrabold text-amber-800">⏳ NPC 조 5분 공유 쿨타임 대기 중</p>
          <p className="font-mono text-5xl font-extrabold text-amber-900">
            {formatCountdown(cooldownMs, nowMs)}
          </p>
          <p className="text-xs text-amber-800">
            직전 진행 팀 재진입 방지 및 다음 팀 맞이 준비 시간입니다.
          </p>
        </div>
      )}

      {/* 상태 2: 대기 중 (팀 체크인 수동 승인) */}
      {!isCooling && !activeMatch && (
        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 space-y-3 shadow-sm">
          <h3 className="text-sm font-extrabold text-[#232F34]">✅ 다음 팀 입장 대기 중</h3>
          <p className="text-xs text-[#5F6F75]">
            플레이어 팀이 체크인 코드(<strong>{squad.qrToken}</strong>)를 입력하거나, 아래에서 직접 팀을 선택해 입장시킬 수 있습니다.
          </p>
          <div className="flex gap-2">
            <select
              value={manualTeamId}
              onChange={(e) => setManualTeamId(e.target.value)}
              className="flex-1 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2.5 text-xs font-bold"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {squad.lastTeamId === t.id ? '(직전 진행)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleManualStart}
              className="rounded-xl bg-[#3D8E96] px-4 py-2.5 text-xs font-extrabold text-white disabled:opacity-50"
            >
              🎲 랜덤 2장 뽑기
            </button>
          </div>
        </div>
      )}

      {/* 상태 3: 매치 진행 중 */}
      {activeMatch && (
        <div className="rounded-3xl border-2 border-[#3D8E96] bg-white p-5 space-y-4 shadow-md">
          <div className="flex items-center justify-between">
            <div>
              <span className="rounded-full bg-[#E4F4F6] px-2.5 py-0.5 text-[11px] font-extrabold text-[#3D8E96]">
                진행 중인 팀
              </span>
              <h3 className="mt-1 text-lg font-extrabold text-[#232F34]">{activeMatch.teamName}</h3>
            </div>
            <button
              type="button"
              onClick={() => cancelNpcMatchTx(squad.id)}
              className="rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-bold text-gray-500"
            >
              진행 취소
            </button>
          </div>

          {/* 3-A. 랜덤 2장 중 팀장 선택 대기 */}
          {!selectedCard ? (
            <div className="space-y-2.5">
              <p className="text-xs font-bold text-[#3D8E96]">
                🎴 랜덤 추첨된 게임 카드 2장 (팀장 폰에서 선택하거나 NPC가 대신 확정)
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {activeMatch.drawnCardIds.map((cid) => {
                  const c = cards[cid];
                  return (
                    <button
                      key={cid}
                      type="button"
                      disabled={busy}
                      onClick={() => handleForceSelectCard(cid)}
                      className="rounded-2xl border-2 border-[#E8E2D0] bg-[#FDFBF5] p-3.5 text-left hover:border-[#3D8E96] transition"
                    >
                      <p className="text-sm font-extrabold text-[#232F34]">{c?.title ?? cid}</p>
                      <p className="mt-1 text-xs text-[#5F6F75]">{c?.summary}</p>
                      <p className="mt-2 text-[11px] font-extrabold text-[#3D8E96]">
                        승리 +{c?.winReward.baseScore}점 · 이 카드로 확정 →
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            /* 3-B. 선택 확정 → 연습 없이 즉시 본게임 + 결과 지급 */
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#E4F4F6] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#3D8E96]">🔒 확정된 본게임 (연습 없음!)</span>
                  <span className="text-xs font-bold text-[#232F34]">⏱ {selectedCard.durationSec}초</span>
                </div>
                <h4 className="text-base font-extrabold text-[#232F34]">{selectedCard.title}</h4>
                <ul className="list-disc pl-4 text-xs text-[#232F34] space-y-1">
                  {selectedCard.rules.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>

              {/* 추가/지정 보상 아이템 & 활약 팀원(MVP) 선택 */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                    승리 지급 아이템 (비우면 랜덤 조각)
                  </label>
                  <select
                    value={customItemId}
                    onChange={(e) => setCustomItemId(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
                  >
                    <option value="">🎲 랜덤 세트 조각 자동 지급</option>
                    {Object.values(items).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.icon} {it.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                    이번 매치 활약 팀원 (MVP 기록)
                  </label>
                  <select
                    value={selectedMvpId}
                    onChange={(e) => setSelectedMvpId(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
                  >
                    <option value="">선택 안 함</option>
                    {(matchedTeam?.members ?? []).map((m) => (
                      <option key={m.memberId} value={m.memberId}>
                        {m.name} ({m.role === 'captain' ? '팀장' : '팀원'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRecordResult('WIN')}
                  className="rounded-2xl bg-emerald-600 py-3.5 text-sm font-extrabold text-white shadow active:scale-95 disabled:opacity-50"
                >
                  🏆 승리
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRecordResult('DRAW')}
                  className="rounded-2xl bg-amber-400 py-3.5 text-sm font-extrabold text-[#232F34] shadow active:scale-95 disabled:opacity-50"
                >
                  🤝 무승부
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRecordResult('LOSE')}
                  className="rounded-2xl bg-rose-500 py-3.5 text-sm font-extrabold text-white shadow active:scale-95 disabled:opacity-50"
                >
                  💦 패배
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
