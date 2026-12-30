import {
  collection,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { rollPairRewardTypes, rollSingleRewardType } from './rewards';
import {
  EmergencyMissionDoc,
  GameSession,
  ItemDoc,
  MissionRewardType,
  NpcSquadDoc,
  TeamBuff,
  TeamDoc,
  TradeDoc,
} from '@/types/game';

/** 0. 팀 멤버 등록 (중복 방지) */
export async function joinTeamRosterTx(params: {
  teamId: string;
  memberId: string;
  name: string;
  role: 'player' | 'captain';
}) {
  const teamRef = doc(db, 'teams', params.teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) throw new Error('팀 정보를 찾을 수 없습니다.');
    const team = snap.data() as TeamDoc;
    const members = [...(team.members ?? [])];
    const existingIdx = members.findIndex((m) => m.name === params.name);
    if (existingIdx >= 0) {
      members[existingIdx] = { ...members[existingIdx], role: params.role };
      tx.update(teamRef, { members, updatedAt: serverTimestamp() });
      return members[existingIdx].memberId;
    }
    members.push({
      memberId: params.memberId,
      name: params.name,
      role: params.role,
      mvpVotesReceived: 0,
      contributedScore: 0,
    });
    tx.update(teamRef, { members, updatedAt: serverTimestamp() });
    return params.memberId;
  });
}

/** 1. NPC 조 발견 → 랜덤 2장 추첨 & 진입 (5분 공유 쿨타임 + 중복 진입 차단) */
export async function startNpcEncounterTx(params: {
  npcSquadId: string;
  teamId: string;
  teamName: string;
  qrToken?: string;
  bypassQrCheck?: boolean;
}) {
  const sessionRef = doc(db, 'game_sessions', 'current');
  const squadRef = doc(db, 'npc_squads', params.npcSquadId);

  return runTransaction(db, async (tx) => {
    const [sessionSnap, squadSnap] = await Promise.all([tx.get(sessionRef), tx.get(squadRef)]);
    if (!sessionSnap.exists() || !squadSnap.exists()) {
      throw new Error('게임 세션 또는 NPC 조 정보를 찾을 수 없습니다.');
    }

    const session = sessionSnap.data() as GameSession;
    const squad = squadSnap.data() as NpcSquadDoc;

    if (session.phase !== 'PLAYING') {
      throw new Error('현재는 본 게임 진행 시간이 아닙니다. (대기/쉬는 시간)');
    }

    if (!params.bypassQrCheck && params.qrToken && squad.qrToken !== params.qrToken.trim()) {
      throw new Error('유효하지 않은 NPC 체크인 코드입니다.');
    }

    if (squad.status === 'IN_MATCH' && squad.currentMatch?.teamId !== params.teamId) {
      throw new Error(`현재 [${squad.currentMatch?.teamName}]이(가) 미션을 진행 중입니다.`);
    }

    // 이미 내 팀이 진입해 있으면 기존 매치 반환
    if (squad.status === 'IN_MATCH' && squad.currentMatch?.teamId === params.teamId) {
      return {
        matchId: squad.currentMatch.matchId,
        drawnCardIds: squad.currentMatch.drawnCardIds,
      };
    }

    const nowMs = Date.now();
    const teamCooldownTs = squad.teamCooldowns?.[params.teamId];
    const cooldownMs = teamCooldownTs ? teamCooldownTs.toMillis() : 0;
    if (cooldownMs > nowMs) {
      const remainSec = Math.ceil((cooldownMs - nowMs) / 1000);
      const min = Math.floor(remainSec / 60);
      const sec = remainSec % 60;
      throw new Error(`우리 팀은 이 NPC 조에 재접근 쿨타임 중입니다. (${min}분 ${sec}초 남음)`);
    }

    if (!squad.cardPoolIds || squad.cardPoolIds.length < 2) {
      throw new Error('NPC 조에 등록된 게임 카드가 2장 미만입니다.');
    }

    const shuffled = [...squad.cardPoolIds].sort(() => Math.random() - 0.5);
    const drawnCardIds: [string, string] = [shuffled[0], shuffled[1]];
    const drawnRewards = rollPairRewardTypes();
    const matchId = doc(collection(db, 'match_logs')).id;

    tx.update(squadRef, {
      status: 'IN_MATCH',
      currentMatch: {
        matchId,
        teamId: params.teamId,
        teamName: params.teamName,
        drawnCardIds,
        drawnRewards,
        selectedCardId: null,
        selectedRewardType: null,
        lockedAt: null,
      },
    });

    return { matchId, drawnCardIds, drawnRewards };
  });
}

/** 2. 팀장이 2장 중 1장 확정 (잠금 후 변경 불가 → 연습 없이 즉시 본게임) */
export async function lockSelectedCardTx(npcSquadId: string, teamId: string, cardId: string) {
  const squadRef = doc(db, 'npc_squads', npcSquadId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(squadRef);
    const squad = snap.data() as NpcSquadDoc;
    if (!squad?.currentMatch || squad.currentMatch.teamId !== teamId) {
      throw new Error('현재 매치의 선택 권한이 없습니다.');
    }
    if (squad.currentMatch.selectedCardId) {
      throw new Error('이미 게임 카드가 확정되었습니다.');
    }
    const pickedIdx = squad.currentMatch.drawnCardIds.indexOf(cardId);
    if (pickedIdx === -1) {
      throw new Error('추첨된 2장의 카드 중에서만 선택할 수 있습니다.');
    }
    const pickedReward: MissionRewardType =
      squad.currentMatch.drawnRewards?.[pickedIdx] ?? rollSingleRewardType();
    tx.update(squadRef, {
      'currentMatch.selectedCardId': cardId,
      'currentMatch.selectedRewardType': pickedReward,
      'currentMatch.lockedAt': serverTimestamp(),
    });
  });
}

/** 3. NPC 결과 확정 → 점수/아이템 지급 + 5분 공유 쿨타임 + 활약 팀원 기여점수 반영 */
export async function completeMatchTx(params: {
  npcSquadId: string;
  cardTitle: string;
  result: 'WIN' | 'LOSE' | 'DRAW';
  baseScoreDelta: number;
  grantedItemIds: string[];
  grantedBuffs?: TeamBuff[];
  mvpMemberId: string | null;
  mvpMemberName: string | null;
  recordedBy: string;
  cooldownMinutes?: number;
}) {
  const squadRef = doc(db, 'npc_squads', params.npcSquadId);
  const cooldownMs = (params.cooldownMinutes ?? 5) * 60 * 1000;

  return runTransaction(db, async (tx) => {
    const squadSnap = await tx.get(squadRef);
    const squad = squadSnap.data() as NpcSquadDoc;
    if (!squad?.currentMatch || !squad.currentMatch.selectedCardId) {
      throw new Error('확정된 진행 중 매치가 없습니다.');
    }

    const { matchId, teamId, teamName, selectedCardId } = squad.currentMatch;
    const teamRef = doc(db, 'teams', teamId);
    const teamSnap = await tx.get(teamRef);
    if (!teamSnap.exists()) throw new Error('팀 정보를 찾을 수 없습니다.');
    const team = teamSnap.data() as TeamDoc;

    // 점수 버프 소비 및 계산
    let scoreDelta = params.baseScoreDelta;
    const updatedBuffs = (team.activeBuffs ?? [])
      .map((buff) => {
        if (buff.remainingUses > 0 && scoreDelta > 0) {
          scoreDelta = Math.round(scoreDelta * buff.multiplier);
          return { ...buff, remainingUses: buff.remainingUses - 1 };
        }
        return buff;
      })
      .filter((b) => b.remainingUses > 0);

    // 새로 획득한 버프 아이템 추가
    if (params.grantedBuffs?.length) {
      updatedBuffs.push(...params.grantedBuffs);
    }

    // 인벤토리 누적 (중복 조각도 보관)
    const nextInv = { ...(team.inventory ?? {}) };
    params.grantedItemIds.forEach((id) => {
      nextInv[id] = (nextInv[id] ?? 0) + 1;
    });

    // 매치 활약 팀원 기여점수 누적
    const updatedMembers = (team.members ?? []).map((m) =>
      params.mvpMemberId && m.memberId === params.mvpMemberId
        ? { ...m, contributedScore: (m.contributedScore ?? 0) + Math.max(10, scoreDelta) }
        : m
    );

    tx.update(teamRef, {
      baseScore: (team.baseScore ?? 0) + scoreDelta,
      inventory: nextInv,
      activeBuffs: updatedBuffs,
      members: updatedMembers,
      updatedAt: serverTimestamp(),
    });

    const nextTeamCooldowns: Record<string, Timestamp> = { ...(squad.teamCooldowns ?? {}) };
    nextTeamCooldowns[teamId] = Timestamp.fromMillis(Date.now() + cooldownMs);

    tx.update(squadRef, {
      status: 'AVAILABLE',
      currentMatch: null,
      cooldownUntil: null,
      teamCooldowns: nextTeamCooldowns,
      lastTeamId: teamId,
    });

    tx.set(doc(db, 'match_logs', matchId), {
      id: matchId,
      npcSquadId: params.npcSquadId,
      npcSquadName: squad.name,
      teamId,
      teamName,
      cardId: selectedCardId,
      cardTitle: params.cardTitle,
      result: params.result,
      scoreDelta,
      grantedItemIds: params.grantedItemIds,
      mvpMemberId: params.mvpMemberId,
      mvpMemberName: params.mvpMemberName,
      recordedBy: params.recordedBy,
      createdAt: serverTimestamp(),
    });
  });
}

/** NPC 매치 강제 취소 (현장 오류 복구용) */
export async function cancelNpcMatchTx(npcSquadId: string) {
  const squadRef = doc(db, 'npc_squads', npcSquadId);
  return runTransaction(db, async (tx) => {
    tx.update(squadRef, {
      status: 'AVAILABLE',
      currentMatch: null,
    });
  });
}

/** 4-1. 쉬는 시간(BREAK) 거래 요청 생성 */
export async function createTradeTx(params: {
  type: 'SWAP' | 'BUY';
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string;
  toTeamName: string;
  offerItemId: string | null;
  offerPoints: number;
  requestItemId: string;
}) {
  const sessionRef = doc(db, 'game_sessions', 'current');
  const fromRef = doc(db, 'teams', params.fromTeamId);
  const toRef = doc(db, 'teams', params.toTeamId);
  const tradeRef = doc(collection(db, 'trades'));

  return runTransaction(db, async (tx) => {
    const [sessionSnap, fromSnap, toSnap] = await Promise.all([
      tx.get(sessionRef),
      tx.get(fromRef),
      tx.get(toRef),
    ]);
    const session = sessionSnap.data() as GameSession;
    if (session?.phase !== 'BREAK') {
      throw new Error('거래는 중간 쉬는 시간(교회 복귀 시간)에만 생성할 수 있습니다.');
    }
    const fromTeam = fromSnap.data() as TeamDoc;
    const toTeam = toSnap.data() as TeamDoc;

    if ((toTeam.inventory?.[params.requestItemId] ?? 0) < 1) {
      throw new Error('상대 팀이 해당 아이템을 보유하고 있지 않습니다.');
    }
    if (params.type === 'SWAP') {
      if (!params.offerItemId || (fromTeam.inventory?.[params.offerItemId] ?? 0) < 1) {
        throw new Error('제안할 내 팀 아이템이 부족합니다.');
      }
    } else if (params.offerPoints <= 0 || (fromTeam.baseScore ?? 0) < params.offerPoints) {
      throw new Error('구매에 필요한 내 팀 기본 점수가 부족합니다.');
    }

    tx.set(tradeRef, {
      id: tradeRef.id,
      ...params,
      status: 'PENDING',
      createdAt: serverTimestamp(),
      resolvedAt: null,
    });
    return tradeRef.id;
  });
}

/** 4-2. 쉬는 시간(BREAK) 거래 수락 */
export async function acceptTradeTx(tradeId: string, acceptingTeamId: string) {
  const sessionRef = doc(db, 'game_sessions', 'current');
  const tradeRef = doc(db, 'trades', tradeId);

  return runTransaction(db, async (tx) => {
    const [sessionSnap, tradeSnap] = await Promise.all([tx.get(sessionRef), tx.get(tradeRef)]);
    const session = sessionSnap.data() as GameSession;
    const trade = tradeSnap.data() as TradeDoc;

    if (session?.phase !== 'BREAK') {
      throw new Error('거래소는 중간 쉬는 시간(교회 복귀 시간)에만 이용할 수 있습니다.');
    }
    if (!trade || trade.status !== 'PENDING') {
      throw new Error('이미 처리되었거나 만료된 거래 요청입니다.');
    }
    if (trade.toTeamId !== acceptingTeamId) {
      throw new Error('거래 대상 팀만 수락할 수 있습니다.');
    }

    const fromRef = doc(db, 'teams', trade.fromTeamId);
    const toRef = doc(db, 'teams', trade.toTeamId);
    const [fromSnap, toSnap] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
    const fromTeam = fromSnap.data() as TeamDoc;
    const toTeam = toSnap.data() as TeamDoc;

    const fromInv = { ...(fromTeam.inventory ?? {}) };
    const toInv = { ...(toTeam.inventory ?? {}) };

    if ((toInv[trade.requestItemId] ?? 0) < 1) {
      throw new Error('상대 팀이 요청한 아이템을 더 이상 보유하고 있지 않습니다.');
    }

    let fromScore = fromTeam.baseScore ?? 0;
    let toScore = toTeam.baseScore ?? 0;

    if (trade.type === 'SWAP') {
      if (!trade.offerItemId || (fromInv[trade.offerItemId] ?? 0) < 1) {
        throw new Error('제안한 팀의 아이템 수량이 부족합니다.');
      }
      fromInv[trade.offerItemId] -= 1;
      toInv[trade.offerItemId] = (toInv[trade.offerItemId] ?? 0) + 1;
    } else {
      if (trade.offerPoints <= 0 || fromScore < trade.offerPoints) {
        throw new Error('제안한 팀의 기본 점수가 부족합니다.');
      }
      fromScore -= trade.offerPoints;
      toScore += trade.offerPoints;
    }

    toInv[trade.requestItemId] -= 1;
    fromInv[trade.requestItemId] = (fromInv[trade.requestItemId] ?? 0) + 1;

    tx.update(fromRef, { baseScore: fromScore, inventory: fromInv, updatedAt: serverTimestamp() });
    tx.update(toRef, { baseScore: toScore, inventory: toInv, updatedAt: serverTimestamp() });
    tx.update(tradeRef, { status: 'ACCEPTED', resolvedAt: serverTimestamp() });
  });
}

export async function rejectTradeTx(tradeId: string) {
  await setDoc(
    doc(db, 'trades', tradeId),
    { status: 'REJECTED', resolvedAt: serverTimestamp() },
    { merge: true }
  );
}

/** 5. 긴급 특별 미션 ("목사님의 긴급 호출!!") 클리어 인증 */
export async function claimEmergencyMissionTx(params: {
  missionId: string;
  teamId: string;
  code: string;
  rewardItem?: ItemDoc | null;
}) {
  const missionRef = doc(db, 'emergency_missions', params.missionId);
  const teamRef = doc(db, 'teams', params.teamId);

  return runTransaction(db, async (tx) => {
    const [mSnap, tSnap] = await Promise.all([tx.get(missionRef), tx.get(teamRef)]);
    if (!mSnap.exists() || !tSnap.exists()) throw new Error('긴급 미션 또는 팀 정보가 없습니다.');
    const mission = mSnap.data() as EmergencyMissionDoc;
    const team = tSnap.data() as TeamDoc;

    if (!mission.active || mission.expiresAt.toMillis() < Date.now()) {
      throw new Error('긴급 미션 제한 시간이 종료되었습니다.');
    }
    if (mission.verificationCode.trim() !== params.code.trim()) {
      throw new Error('확인 코드가 일치하지 않습니다.');
    }
    if ((mission.completedTeamIds ?? []).includes(params.teamId)) {
      throw new Error('이미 긴급 미션 보상을 수령한 팀입니다!');
    }

    const nextInv = { ...(team.inventory ?? {}) };
    const nextBuffs = [...(team.activeBuffs ?? [])];

    if (mission.rewardItemId && params.rewardItem) {
      if (params.rewardItem.category === 'BUFF') {
        nextBuffs.push({
          itemId: params.rewardItem.id,
          name: params.rewardItem.name,
          multiplier: params.rewardItem.buffMultiplier ?? 1.5,
          remainingUses: 1,
        });
      } else {
        nextInv[mission.rewardItemId] = (nextInv[mission.rewardItemId] ?? 0) + 1;
      }
    }

    tx.update(missionRef, {
      completedTeamIds: [...(mission.completedTeamIds ?? []), params.teamId],
    });
    tx.update(teamRef, {
      baseScore: (team.baseScore ?? 0) + (mission.rewardScore ?? 0),
      inventory: nextInv,
      activeBuffs: nextBuffs,
      updatedAt: serverTimestamp(),
    });
  });
}

/** 6. 쉬는 시간 미니게임 보너스 점수 수동 지급 (관리자용) */
export async function grantBonusPointsTx(teamId: string, delta: number) {
  const teamRef = doc(db, 'teams', teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) throw new Error('팀이 없습니다.');
    const team = snap.data() as TeamDoc;
    tx.update(teamRef, {
      baseScore: Math.max(0, (team.baseScore ?? 0) + delta),
      updatedAt: serverTimestamp(),
    });
  });
}

/** 7. MVP 투표 (1인 1표) */
export async function castMvpVote(params: {
  voterMemberId: string;
  voterName: string;
  targetTeamId: string;
  targetMemberId: string;
  targetMemberName: string;
}) {
  await setDoc(doc(db, 'mvp_votes', params.voterMemberId), {
    id: params.voterMemberId,
    ...params,
    createdAt: serverTimestamp(),
  });
}


/** 내부 헬퍼: NpcSquadDoc에서 staffMembers 목록 추출 (구버전 staffNames 호환) */
function extractNpcStaffMembers(squad: NpcSquadDoc) {
  if (Array.isArray(squad.staffMembers)) {
    return [...squad.staffMembers];
  }
  const names = (squad.staffNames ?? []).filter((n) => n && !n.startsWith('운영진 '));
  const ids = squad.staffIds ?? [];
  return names.map((name, i) => ({
    memberId: ids[i] || `npc_${squad.id}_${i}`,
    name,
  }));
}

function buildNpcStaffUpdate(list: Array<{ memberId: string; name: string }>) {
  const staffNames: [string, string] = [
    list[0]?.name ?? '미배정',
    list[1]?.name ?? (list.length === 1 ? '' : '미배정'),
  ];
  const staffIds = list.map((m) => m.memberId);
  return {
    staffMembers: list,
    staffNames,
    staffIds,
  };
}

/** 8. 관리자 전용: 팀 인원 배정 (다른 팀/NPC 조에 있던 멤버면 자동 이동, 중복 방지) */
export async function assignMemberToTeamTx(params: {
  targetTeamId: string;
  allTeamIds: string[];
  allSquadIds?: string[];
  memberId: string;
  name: string;
  role: 'player' | 'captain';
}) {
  const cleanId =
    params.memberId.trim() || `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanName = params.name.trim();
  if (!cleanName) throw new Error('이름을 입력해 주세요.');

  const uniqueTeamIds = Array.from(new Set([...params.allTeamIds, params.targetTeamId]));
  const uniqueSquadIds = Array.from(new Set(params.allSquadIds ?? []));
  const teamRefs = uniqueTeamIds.map((id) => doc(db, 'teams', id));
  const squadRefs = uniqueSquadIds.map((id) => doc(db, 'npc_squads', id));

  return runTransaction(db, async (tx) => {
    const [teamSnaps, squadSnaps] = await Promise.all([
      Promise.all(teamRefs.map((r) => tx.get(r))),
      Promise.all(squadRefs.map((r) => tx.get(r))),
    ]);

    let preservedVotes = 0;
    let preservedScore = 0;

    // 1. 기존 NPC 조에 속해 있었다면 제거
    squadSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const sq = snap.data() as NpcSquadDoc;
      const cur = extractNpcStaffMembers(sq);
      const filtered = cur.filter(
        (m) => !(m.memberId === cleanId || (cleanName && m.name.trim() === cleanName))
      );
      if (filtered.length !== cur.length) {
        tx.update(squadRefs[idx], buildNpcStaffUpdate(filtered));
      }
    });

    // 2. 팀에서 기존 항목 제거 후 대상 팀에 추가
    teamSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const team = snap.data() as TeamDoc;
      const members = [...(team.members ?? [])];
      const filtered = members.filter((m) => {
        const isSame = m.memberId === cleanId || (cleanName && m.name.trim() === cleanName);
        if (isSame) {
          preservedVotes = Math.max(preservedVotes, m.mvpVotesReceived ?? 0);
          preservedScore = Math.max(preservedScore, m.contributedScore ?? 0);
        }
        return !isSame;
      });

      if (uniqueTeamIds[idx] === params.targetTeamId) {
        filtered.push({
          memberId: cleanId,
          name: cleanName,
          role: params.role,
          mvpVotesReceived: preservedVotes,
          contributedScore: preservedScore,
        });
        tx.update(teamRefs[idx], { members: filtered, updatedAt: serverTimestamp() });
      } else if (filtered.length !== members.length) {
        tx.update(teamRefs[idx], { members: filtered, updatedAt: serverTimestamp() });
      }
    });

    return cleanId;
  });
}

/** 8-2. 관리자 전용: 팀 인원 이름/TOV아이디 직접 수정 */
export async function editTeamMemberTx(params: {
  teamId: string;
  oldMemberId: string;
  newMemberId: string;
  newName: string;
}) {
  const cleanName = params.newName.trim();
  if (!cleanName) throw new Error('이름을 입력해 주세요.');
  const cleanId = params.newMemberId.trim() || params.oldMemberId;

  const teamRef = doc(db, 'teams', params.teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) throw new Error('팀 정보를 찾을 수 없습니다.');
    const team = snap.data() as TeamDoc;
    const next = (team.members ?? []).map((m) =>
      m.memberId === params.oldMemberId
        ? { ...m, memberId: cleanId, name: cleanName }
        : m
    );
    tx.update(teamRef, { members: next, updatedAt: serverTimestamp() });
  });
}

/** 9. 관리자 전용: 팀 인원 삭제 */
export async function removeMemberFromTeamTx(teamId: string, memberId: string) {
  const teamRef = doc(db, 'teams', teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) return;
    const team = snap.data() as TeamDoc;
    const next = (team.members ?? []).filter((m) => m.memberId !== memberId);
    tx.update(teamRef, { members: next, updatedAt: serverTimestamp() });
  });
}

/** 10. 관리자 전용: 팀장/팀원 역할 변경 */
export async function updateMemberRoleTx(teamId: string, memberId: string, role: 'player' | 'captain') {
  const teamRef = doc(db, 'teams', teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) return;
    const team = snap.data() as TeamDoc;
    const next = (team.members ?? []).map((m) =>
      m.memberId === memberId ? { ...m, role } : m
    );
    tx.update(teamRef, { members: next, updatedAt: serverTimestamp() });
  });
}

/** 10-2. 관리자 전용: NPC 조 인원 부여 (플레이어 팀이나 다른 NPC 조에서 자동 이동) */
export async function assignMemberToNpcTx(params: {
  targetSquadId: string;
  allSquadIds: string[];
  allTeamIds: string[];
  memberId: string;
  name: string;
}) {
  const cleanId =
    params.memberId.trim() || `npc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanName = params.name.trim();
  if (!cleanName) throw new Error('이름을 입력해 주세요.');

  const uniqueSquadIds = Array.from(new Set([...params.allSquadIds, params.targetSquadId]));
  const uniqueTeamIds = Array.from(new Set(params.allTeamIds));
  const squadRefs = uniqueSquadIds.map((id) => doc(db, 'npc_squads', id));
  const teamRefs = uniqueTeamIds.map((id) => doc(db, 'teams', id));

  return runTransaction(db, async (tx) => {
    const [squadSnaps, teamSnaps] = await Promise.all([
      Promise.all(squadRefs.map((r) => tx.get(r))),
      Promise.all(teamRefs.map((r) => tx.get(r))),
    ]);

    // 1. 플레이어 팀에 속해 있었다면 제거
    teamSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const team = snap.data() as TeamDoc;
      const members = [...(team.members ?? [])];
      const filtered = members.filter(
        (m) => !(m.memberId === cleanId || (cleanName && m.name.trim() === cleanName))
      );
      if (filtered.length !== members.length) {
        tx.update(teamRefs[idx], { members: filtered, updatedAt: serverTimestamp() });
      }
    });

    // 2. NPC 조에서 중복 제거 후 대상 NPC 조에 추가
    squadSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const sq = snap.data() as NpcSquadDoc;
      const cur = extractNpcStaffMembers(sq);
      const filtered = cur.filter(
        (m) => !(m.memberId === cleanId || (cleanName && m.name.trim() === cleanName))
      );

      if (uniqueSquadIds[idx] === params.targetSquadId) {
        filtered.push({ memberId: cleanId, name: cleanName });
        tx.update(squadRefs[idx], buildNpcStaffUpdate(filtered));
      } else if (filtered.length !== cur.length) {
        tx.update(squadRefs[idx], buildNpcStaffUpdate(filtered));
      }
    });

    return cleanId;
  });
}

/** 10-3. 관리자 전용: NPC 인원 이름/TOV아이디 직접 수정 */
export async function editNpcMemberTx(params: {
  squadId: string;
  oldMemberId: string;
  newMemberId: string;
  newName: string;
}) {
  const cleanName = params.newName.trim();
  if (!cleanName) throw new Error('이름을 입력해 주세요.');
  const cleanId = params.newMemberId.trim() || params.oldMemberId;

  const squadRef = doc(db, 'npc_squads', params.squadId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(squadRef);
    if (!snap.exists()) throw new Error('NPC 조 정보를 찾을 수 없습니다.');
    const sq = snap.data() as NpcSquadDoc;
    const cur = extractNpcStaffMembers(sq);
    const next = cur.map((m) =>
      m.memberId === params.oldMemberId
        ? { memberId: cleanId, name: cleanName }
        : m
    );
    tx.update(squadRef, buildNpcStaffUpdate(next));
  });
}

/** 10-4. 관리자 전용: NPC 인원 삭제 */
export async function removeMemberFromNpcTx(squadId: string, memberId: string) {
  const squadRef = doc(db, 'npc_squads', squadId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(squadRef);
    if (!snap.exists()) return;
    const sq = snap.data() as NpcSquadDoc;
    const cur = extractNpcStaffMembers(sq);
    const next = cur.filter((m) => m.memberId !== memberId);
    tx.update(squadRef, buildNpcStaffUpdate(next));
  });
}

/** 11. NPC 수동 미션 부여 (팀을 만났을 때 NPC가 직접 미션 카드를 골라 즉시 부여) */
export async function manualAssignMissionTx(params: {
  npcSquadId: string;
  teamId: string;
  teamName: string;
  cardId: string;
  rewardType?: MissionRewardType;
  ignoreCooldown?: boolean;
}) {
  const squadRef = doc(db, 'npc_squads', params.npcSquadId);

  return runTransaction(db, async (tx) => {
    const squadSnap = await tx.get(squadRef);
    if (!squadSnap.exists()) throw new Error('NPC 조 정보를 찾을 수 없습니다.');
    const squad = squadSnap.data() as NpcSquadDoc;

    if (squad.status === 'IN_MATCH' && squad.currentMatch) {
      throw new Error(`이미 [${squad.currentMatch.teamName}] 미션이 진행 중입니다. 먼저 완료하거나 취소해 주세요.`);
    }

    if (!params.ignoreCooldown) {
      const nowMs = Date.now();
      const teamCooldownTs = squad.teamCooldowns?.[params.teamId];
      const cooldownMs = teamCooldownTs ? teamCooldownTs.toMillis() : 0;
      if (cooldownMs > nowMs) {
        const remainSec = Math.ceil((cooldownMs - nowMs) / 1000);
        throw new Error(
          `[${params.teamName}]은(는) 쿨타임 대기 중입니다. (${Math.floor(remainSec / 60)}분 ${remainSec % 60}초 남음)`
        );
      }
    }

    const matchId = doc(collection(db, 'match_logs')).id;
    const assignedReward: MissionRewardType = params.rewardType ?? rollSingleRewardType();
    tx.update(squadRef, {
      status: 'IN_MATCH',
      cooldownUntil: null,
      currentMatch: {
        matchId,
        teamId: params.teamId,
        teamName: params.teamName,
        drawnCardIds: [params.cardId, params.cardId],
        drawnRewards: [assignedReward, assignedReward],
        selectedCardId: params.cardId,
        selectedRewardType: assignedReward,
        lockedAt: serverTimestamp(),
      },
    });
    return { matchId, rewardType: assignedReward };
  });
}


/** 12. 관리자 전용: 미션 로그(match_logs) 전체 초기화 */
export async function clearMatchLogsTx(): Promise<number> {
  const snap = await getDocs(collection(db, 'match_logs'));
  if (snap.empty) return 0;

  const docs = snap.docs;
  const CHUNK_SIZE = 450;
  for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    docs.slice(i, i + CHUNK_SIZE).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return docs.length;
}

/** 13. 관리자 테스트용: 특정 팀 인벤토리에 아이템 1개 지급 */
export async function grantTestItemTx(teamId: string, itemId: string) {
  const teamRef = doc(db, 'teams', teamId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) throw new Error('팀 정보를 찾을 수 없습니다.');
    const team = snap.data() as TeamDoc;
    const nextInv = { ...(team.inventory ?? {}) };
    nextInv[itemId] = (nextInv[itemId] ?? 0) + 1;
    tx.update(teamRef, {
      inventory: nextInv,
      updatedAt: serverTimestamp(),
    });
  });
}

/** 14. 팀 인벤토리 아이템 사용 (BUFF → 활성 버프 발동, NORMAL → 소모 및 사용 로그 기록) */
export async function useTeamItemTx(params: {
  teamId: string;
  item: ItemDoc;
  usedBy: string;
}): Promise<{ message: string }> {
  const teamRef = doc(db, 'teams', params.teamId);

  if (params.item.category === 'SET_PIECE') {
    throw new Error('세트 조각은 수집용 아이템입니다. 모아서 세트 보너스를 받거나 쉬는 시간에 거래하세요!');
  }

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef);
    if (!snap.exists()) throw new Error('팀 정보를 찾을 수 없습니다.');
    const team = snap.data() as TeamDoc;
    const nextInv = { ...(team.inventory ?? {}) };
    const currentQty = nextInv[params.item.id] ?? 0;

    if (currentQty < 1) {
      throw new Error('보유 중인 아이템 수량이 부족합니다.');
    }

    nextInv[params.item.id] = currentQty - 1;
    if (nextInv[params.item.id] <= 0) {
      delete nextInv[params.item.id];
    }

    const nextBuffs = [...(team.activeBuffs ?? [])];
    let message = '';

    if (params.item.category === 'BUFF') {
      const mult = params.item.buffMultiplier ?? 2;
      nextBuffs.push({
        itemId: params.item.id,
        name: params.item.name,
        multiplier: mult,
        remainingUses: 1,
      });
      message = `${params.item.icon} [${params.item.name}] 발동! 다음 미션 승리 점수가 ${mult}배로 적용됩니다.`;
    } else {
      message = `${params.item.icon} [${params.item.name}] 사용 완료! 운영진에게 이 화면을 보여주세요.`;
    }

    tx.update(teamRef, {
      inventory: nextInv,
      activeBuffs: nextBuffs,
      updatedAt: serverTimestamp(),
    });

    // 사용 내역을 미션 로그에 함께 기록해 관리자가 실시간 확인 가능
    const logRef = doc(collection(db, 'match_logs'));
    tx.set(logRef, {
      id: logRef.id,
      npcSquadId: 'item_use',
      npcSquadName: '아이템 사용',
      teamId: team.id,
      teamName: team.name,
      cardId: params.item.id,
      cardTitle: `${params.item.icon} ${params.item.name} 사용`,
      result: 'WIN',
      scoreDelta: 0,
      grantedItemIds: [],
      mvpMemberId: null,
      mvpMemberName: params.usedBy,
      recordedBy: params.usedBy,
      createdAt: serverTimestamp(),
    });

    return { message };
  });
}
