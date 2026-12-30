import { Timestamp } from 'firebase/firestore';

export type UserRole = 'player' | 'captain' | 'npc' | 'admin';
export type GamePhase = 'LOBBY' | 'PLAYING' | 'BREAK' | 'SETTLEMENT' | 'FINISHED';
export type MissionRewardType = 'SCORE_ONLY' | 'NORMAL_ITEM' | 'SET_ITEM';

export interface LocalUserSession {
  memberId: string;
  name: string;
  role: UserRole;
  teamId?: string;
  npcSquadId?: string;
}

/** 전역 게임 세션 (경로: game_sessions/current) */
export interface GameSession {
  title: string;
  phase: GamePhase;
  phaseEndsAt: Timestamp | null;
  cooldownMinutes: number;
  proximityRadiusMeters: number;
  churchLocation: { lat: number; lng: number; label: string };
  activeEmergencyId: string | null;
  mvpVotingOpen: boolean;
  adminPin: string;
  npcPin: string;
  adminIds?: string[];
  updatedAt?: Timestamp;
}

/** 1. teams (4팀 × 약 5명) */
export interface TeamMember {
  memberId: string;
  name: string;
  role: 'player' | 'captain';
  mvpVotesReceived: number;
  contributedScore: number;
}

export interface TeamBuff {
  itemId: string;
  name: string;
  multiplier: number;
  remainingUses: number;
}

export interface TeamDoc {
  id: string;
  name: string;
  joinCode: string;
  captainCode: string;
  color: string;
  baseScore: number;
  inventory: Record<string, number>;
  activeBuffs: TeamBuff[];
  members: TeamMember[];
  updatedAt?: Timestamp;
}

/** 2. npc_squads (2인 1팀 × 4조) */
export interface CurrentMatchState {
  matchId: string;
  teamId: string;
  teamName: string;
  drawnCardIds: [string, string];
  drawnRewards?: [MissionRewardType, MissionRewardType];
  selectedCardId: string | null;
  selectedRewardType?: MissionRewardType | null;
  lockedAt: Timestamp | null;
}

export interface NpcStaffMember {
  memberId: string;
  name: string;
}

export interface NpcSquadDoc {
  id: string;
  name: string;
  staffNames: [string, string];
  staffIds?: string[];
  staffMembers?: NpcStaffMember[];
  qrToken: string;
  location: {
    lat: number;
    lng: number;
    accuracy?: number;
    hintText: string;
  };
  cardPoolIds: string[];
  status: 'AVAILABLE' | 'IN_MATCH' | 'COOLDOWN';
  currentMatch: CurrentMatchState | null;
  cooldownUntil: Timestamp | null; // 구버전 호환용 (더 이상 전체 잠금에 사용하지 않음)
  teamCooldowns?: Record<string, Timestamp>; // 팀별 재접근 쿨타임 (teamId -> 만료 시각)
  lastTeamId: string | null;
}

/** 3. game_cards */
export interface GameCardDoc {
  id: string;
  title: string;
  summary: string;
  rules: string[];
  durationSec: number;
  winReward: {
    baseScore: number;
    guaranteedItemIds?: string[];
    randomSetPiecePool?: string[];
  };
  loseReward: {
    baseScore: number;
  };
}

/** 4. items */
export interface ItemDoc {
  id: string;
  name: string;
  category: 'NORMAL' | 'BUFF' | 'SET_PIECE';
  setId: string | null;
  setName?: string;
  setRequiredItemIds?: string[];
  setBonusScore?: number;
  pieceScore: number;
  tradePriceHint?: number;
  buffMultiplier?: number;
  description: string;
  icon: string;
}

/** 5. trades (중간 쉬는 시간 전용) */
export interface TradeDoc {
  id: string;
  type: 'SWAP' | 'BUY';
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string;
  toTeamName: string;
  offerItemId: string | null;
  offerPoints: number;
  requestItemId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
  createdAt?: Timestamp;
  resolvedAt?: Timestamp | null;
}

/** 6. emergency_missions ("목사님의 긴급 호출!!") */
export interface EmergencyMissionDoc {
  id: string;
  title: string;
  description: string;
  verificationCode: string;
  rewardItemId: string | null;
  rewardScore: number;
  startsAt?: Timestamp;
  expiresAt: Timestamp;
  completedTeamIds: string[];
  active: boolean;
}

/** 7. match_logs */
export interface MatchLogDoc {
  id: string;
  npcSquadId: string;
  npcSquadName: string;
  teamId: string;
  teamName: string;
  cardId: string;
  cardTitle: string;
  result: 'WIN' | 'LOSE' | 'DRAW';
  scoreDelta: number;
  grantedItemIds: string[];
  mvpMemberId: string | null;
  mvpMemberName?: string | null;
  recordedBy: string;
  createdAt?: Timestamp;
}

/** 8. mvp_votes */
export interface MvpVoteDoc {
  id: string; // voterMemberId
  voterMemberId: string;
  voterName: string;
  targetTeamId: string;
  targetMemberId: string;
  targetMemberName: string;
  createdAt?: Timestamp;
}
