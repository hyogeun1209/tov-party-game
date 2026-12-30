'use client';

import { useEffect, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { formatCountdown } from '@/lib/geo';
import { getRewardBadgeMeta, rollSingleRewardType } from '@/lib/rewards';
import {
  cancelNpcMatchTx,
  completeMatchTx,
  lockSelectedCardTx,
  manualAssignMissionTx,
  startNpcEncounterTx,
} from '@/lib/transactions';
import { GameCardDoc, ItemDoc, MissionRewardType, NpcSquadDoc, TeamBuff, TeamDoc } from '@/types/game';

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
  const cardList = Object.values(cards);
  const [manualTeamId, setManualTeamId] = useState('');
  const [manualCardId, setManualCardId] = useState('');
  const [ignoreCooldown, setIgnoreCooldown] = useState(true);
  const [selectedMvpId, setSelectedMvpId] = useState('');
  const [customItemId, setCustomItemId] = useState('');
  const [customScore, setCustomScore] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [pendingManualReward, setPendingManualReward] = useState<MissionRewardType>('SCORE_ONLY');

  useEffect(() => {
    setPendingManualReward(rollSingleRewardType());
  }, []);

  const activeTeamId = manualTeamId || teams[0]?.id || '';
  const activeCardId = manualCardId || cardList[0]?.id || '';

  // 팀별 재접근 쿨타임 계산 (각 팀별로 독립 적용, 다른 팀은 즉시 진행 가능)
  const activeTeamCooldowns = teams
    .map((t) => {
      const ts = squad.teamCooldowns?.[t.id];
      const ms = ts ? ts.toMillis() : 0;
      return { team: t, ms, isCooling: ms > nowMs };
    })
    .filter((x) => x.isCooling);

  const selectedTeamCooldownMs =
    activeTeamId && squad.teamCooldowns?.[activeTeamId]
      ? squad.teamCooldowns[activeTeamId].toMillis()
      : 0;
  const isSelectedTeamCooling = selectedTeamCooldownMs > nowMs;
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

  /** NPC 수동 미션 즉시 부여 */
  async function handleManualAssign() {
    const t = teams.find((x) => x.id === activeTeamId);
    const c = cards[activeCardId];
    if (!t || !c) return setNotice('팀과 부여할 미션을 먼저 선택해 주세요.');
    setBusy(true);
    setNotice('');
    try {
      const rewardMeta = getRewardBadgeMeta(pendingManualReward, c.winReward.baseScore);
      await manualAssignMissionTx({
        npcSquadId: squad.id,
        teamId: t.id,
        teamName: t.name,
        cardId: c.id,
        rewardType: pendingManualReward,
        ignoreCooldown,
      });
      setNotice(
        `🎯 [${t.name}]에 [${c.title}] 미션을 바로 부여했습니다! (승리 보상: ${rewardMeta.shortLabel})`
      );
      setPendingManualReward(rollSingleRewardType());
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '미션 부여 실패');
    } finally {
      setBusy(false);
    }
  }

  /** 기존 방식: 랜덤 2장 뽑기 */
  async function handleRandomDrawStart() {
    const t = teams.find((x) => x.id === activeTeamId);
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
      setNotice(`🎲 [${t.name}] 랜덤 게임 카드 2장이 뽑혔습니다!`);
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
      const rewardType: MissionRewardType = activeMatch.selectedRewardType ?? 'SET_ITEM';
      const grantedItemIds: string[] = [];
      const grantedBuffs: TeamBuff[] = [];
      let baseScoreDelta = selectedCard.loseReward.baseScore;
      const grantedNames: string[] = [];

      const grantOneItem = (pickedItem: ItemDoc | undefined) => {
        if (!pickedItem) return;
        grantedNames.push(`${pickedItem.icon} ${pickedItem.name}`);
        if (pickedItem.category === 'BUFF') {
          grantedBuffs.push({
            itemId: pickedItem.id,
            name: pickedItem.name,
            multiplier: pickedItem.buffMultiplier ?? 2,
            remainingUses: 1,
          });
        } else {
          grantedItemIds.push(pickedItem.id);
        }
      };

      if (result === 'WIN') {
        if (customItemId) {
          // NPC가 수동으로 아이템을 지정한 경우
          baseScoreDelta = rewardType === 'SCORE_ONLY' ? selectedCard.winReward.baseScore : 0;
          grantOneItem(items[customItemId]);
        } else if (rewardType === 'SCORE_ONLY') {
          // 1. 점수만 부여
          baseScoreDelta = selectedCard.winReward.baseScore;
        } else if (rewardType === 'NORMAL_ITEM') {
          // 2. 일반/버프 아이템 획득
          baseScoreDelta = 0;
          const normalPool = Object.values(items).filter(
            (it) => it.category === 'NORMAL' || it.category === 'BUFF'
          );
          if (normalPool.length > 0) {
            grantOneItem(normalPool[Math.floor(Math.random() * normalPool.length)]);
          }
        } else {
          // 3. 세트 아이템 획득
          baseScoreDelta = 0;
          const cardSetPool = (selectedCard.winReward.randomSetPiecePool ?? [])
            .map((id) => items[id])
            .filter(Boolean);
          const fallbackSetPool = Object.values(items).filter((it) => it.category === 'SET_PIECE');
          const pool = cardSetPool.length > 0 ? cardSetPool : fallbackSetPool;
          if (pool.length > 0) {
            grantOneItem(pool[Math.floor(Math.random() * pool.length)]);
          }
        }
      } else if (result === 'DRAW') {
        baseScoreDelta = Math.round(selectedCard.winReward.baseScore * 0.5);
      }

      if (customScore.trim() !== '' && !Number.isNaN(Number(customScore))) {
        baseScoreDelta = Number(customScore);
      }

      const mvpMember = matchedTeam?.members?.find((m) => m.memberId === selectedMvpId);
      await completeMatchTx({
        npcSquadId: squad.id,
        cardTitle: selectedCard.title,
        result,
        baseScoreDelta,
        grantedItemIds,
        grantedBuffs,
        mvpMemberId: mvpMember?.memberId ?? null,
        mvpMemberName: mvpMember?.name ?? null,
        recordedBy: staffName,
        cooldownMinutes,
      });

      setSelectedMvpId('');
      setCustomItemId('');
      setCustomScore('');
      setPendingManualReward(rollSingleRewardType());
      setNotice(
        `🎉 정산 완료! [${activeMatch.teamName}] ${
          baseScoreDelta > 0 ? `+${baseScoreDelta}점` : ''
        }${baseScoreDelta > 0 && grantedNames.length ? ' · ' : ''}${
          grantedNames.length ? `획득: ${grantedNames.join(', ')}` : baseScoreDelta === 0 ? '보상 없음' : ''
        } → [${activeMatch.teamName}] 5분 재접근 쿨타임 시작!`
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

      {/* 팀별 재접근 쿨타임 현황 (다른 팀은 대기 없이 바로 진행 가능) */}
      {activeTeamCooldowns.length > 0 && !activeMatch && (
        <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold text-amber-900">
              ⏳ 팀별 재접근 쿨타임 현황
            </p>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10.5px] font-extrabold text-emerald-700">
              다른 팀은 바로 진행 가능
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeTeamCooldowns.map(({ team, ms }) => (
              <div
                key={team.id}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-extrabold text-amber-900"
              >
                <span>{team.name}</span>
                <span className="font-mono text-rose-600">{formatCountdown(ms, nowMs)}</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-amber-800">
            각 팀별로 적용되는 쿨타임입니다. 쿨타임 중인 팀도 아래 [쿨타임 무시]를 체크하면 바로 부여할 수 있습니다.
          </p>
        </div>
      )}

      {/* 대기 중: NPC 수동 미션 부여 (메인) + 랜덤 2장 뽑기 (보조) */}
      {!activeMatch && (
        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 space-y-4 shadow-sm">
          <div>
            <h3 className="text-sm font-extrabold text-[#232F34]">🎯 만난 팀에게 수동으로 미션 부여하기</h3>
            <p className="mt-0.5 text-xs text-[#5F6F75]">
              현장에서 팀을 만났을 때 팀과 미션을 직접 골라 바로 시작할 수 있습니다.
            </p>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">1. 만난 팀 선택</label>
              <select
                value={activeTeamId}
                onChange={(e) => setManualTeamId(e.target.value)}
                className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2.5 text-xs font-extrabold"
              >
                {teams.map((t) => {
                  const tMs = squad.teamCooldowns?.[t.id]?.toMillis?.() ?? 0;
                  const tCooling = tMs > nowMs;
                  return (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.members?.length ?? 0}명)
                      {tCooling ? ` · ⏳ 쿨타임 ${formatCountdown(tMs, nowMs)}` : ' · ✅ 가능'}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">2. 부여할 미션 선택</label>
              <select
                value={activeCardId}
                onChange={(e) => {
                  setManualCardId(e.target.value);
                  setPendingManualReward(rollSingleRewardType());
                }}
                className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2.5 text-xs font-extrabold"
              >
                {cardList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({c.durationSec}초)
                  </option>
                ))}
              </select>
              {cards[activeCardId] && (
                <p className="mt-1.5 rounded-xl bg-[#FDFBF5] px-3 py-2 text-[11px] text-[#5F6F75] border border-[#E8E2D0]">
                  📝 {cards[activeCardId].summary}
                </p>
              )}
            </div>

            {/* 랜덤 배정된 이번 미션 승리 보상 미리보기 */}
            {(() => {
              const previewMeta = getRewardBadgeMeta(
                pendingManualReward,
                cards[activeCardId]?.winReward.baseScore
              );
              return (
                <div className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${previewMeta.boxClass}`}>
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-bold opacity-80">🎲 이번 미션 랜덤 승리 보상</p>
                    <p className="text-xs font-extrabold mt-0.5">{previewMeta.shortLabel}</p>
                    <p className="text-[10.5px] opacity-90 mt-0.5">{previewMeta.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingManualReward(rollSingleRewardType())}
                    className="shrink-0 rounded-xl bg-white/90 px-2.5 py-1.5 text-[11px] font-extrabold text-[#232F34] shadow-sm border border-black/10 active:scale-95"
                  >
                    🎲 다시 뽑기
                  </button>
                </div>
              );
            })()}

            <label className="inline-flex items-center gap-2 text-xs font-bold text-[#5F6F75] cursor-pointer">
              <input
                type="checkbox"
                checked={ignoreCooldown}
                onChange={(e) => setIgnoreCooldown(e.target.checked)}
                className="h-4 w-4 accent-[#3D8E96]"
              />
              <span>해당 팀 쿨타임 무시하고 바로 부여</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy || !activeTeamId || !activeCardId}
              onClick={handleManualAssign}
              className="rounded-2xl bg-[#3D8E96] py-3.5 text-xs font-extrabold text-white shadow active:scale-95 disabled:opacity-50"
            >
              🎯 이 미션 바로 부여하기
            </button>
            <button
              type="button"
              disabled={busy || !activeTeamId || isSelectedTeamCooling}
              onClick={handleRandomDrawStart}
              className="rounded-2xl border border-[#84CCD3] bg-[#E4F4F6] py-3.5 text-xs font-extrabold text-[#3D8E96] active:scale-95 disabled:opacity-50"
            >
              🎲 랜덤 2장 뽑기 (팀장 선택)
            </button>
          </div>
        </div>
      )}

      {/* 매치 진행 중 */}
      {activeMatch && (
        <div className="rounded-3xl border-2 border-[#3D8E96] bg-white p-5 space-y-4 shadow-md">
          <div className="flex items-center justify-between">
            <div>
              <span className="rounded-full bg-[#E4F4F6] px-2.5 py-0.5 text-[11px] font-extrabold text-[#3D8E96]">
                미션 진행 중인 팀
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

          {!selectedCard ? (
            <div className="space-y-2.5">
              <p className="text-xs font-bold text-[#3D8E96]">
                🎴 랜덤 추첨된 게임 카드 2장 (팀장 폰에서 선택하거나 NPC가 대신 확정)
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {activeMatch.drawnCardIds.map((cid, idx) => {
                  const c = cards[cid];
                  const rMeta = getRewardBadgeMeta(
                    activeMatch.drawnRewards?.[idx],
                    c?.winReward.baseScore
                  );
                  return (
                    <button
                      key={`${cid}_${idx}`}
                      type="button"
                      disabled={busy}
                      onClick={() => handleForceSelectCard(cid)}
                      className="rounded-2xl border-2 border-[#E8E2D0] bg-[#FDFBF5] p-3.5 text-left hover:border-[#3D8E96] space-y-1.5 transition"
                    >
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${rMeta.pillClass}`}>
                        {rMeta.shortLabel}
                      </span>
                      <p className="text-sm font-extrabold text-[#232F34]">{c?.title ?? cid}</p>
                      <p className="text-xs text-[#5F6F75]">{c?.summary}</p>
                      <p className="text-[11px] font-extrabold text-[#3D8E96]">
                        {rMeta.detail} · 확정 →
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {(() => {
                const lockedRewardMeta = getRewardBadgeMeta(
                  activeMatch.selectedRewardType,
                  selectedCard.winReward.baseScore
                );
                return (
                  <div className="rounded-2xl bg-[#E4F4F6] p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[#3D8E96]">🔒 부여된 본게임 (연습 없음!)</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${lockedRewardMeta.pillClass}`}>
                          {lockedRewardMeta.shortLabel}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-[#232F34]">⏱ {selectedCard.durationSec}초</span>
                    </div>
                    <h4 className="text-base font-extrabold text-[#232F34]">{selectedCard.title}</h4>
                    <p className="rounded-xl bg-white/80 px-3 py-1.5 text-[11px] font-extrabold text-[#232F34]">
                      🏆 승리 시 지급: {lockedRewardMeta.detail}
                    </p>
                    <ul className="list-disc pl-4 text-xs text-[#232F34] space-y-1">
                      {selectedCard.rules.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                    지급 아이템 (승리 시)
                  </label>
                  <select
                    value={customItemId}
                    onChange={(e) => setCustomItemId(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2.5 py-2 text-xs font-bold"
                  >
                    <option value="">✨ 확정된 랜덤 보상대로 자동 지급</option>
                    {Object.values(items).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.icon} {it.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                    직접 점수 입력 (선택)
                  </label>
                  <input
                    type="number"
                    value={customScore}
                    onChange={(e) => setCustomScore(e.target.value)}
                    placeholder={activeMatch.selectedRewardType === 'SCORE_ONLY' ? `자동 +${selectedCard.winReward.baseScore}점` : '자동 0점 (아이템 지급)'}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2.5 py-2 text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                    활약 팀원 (MVP)
                  </label>
                  <select
                    value={selectedMvpId}
                    onChange={(e) => setSelectedMvpId(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2.5 py-2 text-xs font-bold"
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
