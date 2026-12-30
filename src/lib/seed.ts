import { doc, serverTimestamp, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { GameCardDoc, GameSession, ItemDoc, NpcSquadDoc, TeamDoc } from '@/types/game';

const CHURCH_LAT = 37.4508;
const CHURCH_LNG = 127.1525;

export const SEED_SESSION: GameSession = {
  title: '2027 TOV 청년부 팀 미션 파티',
  phase: 'PLAYING',
  phaseEndsAt: null,
  cooldownMinutes: 5,
  proximityRadiusMeters: 20,
  churchLocation: { lat: CHURCH_LAT, lng: CHURCH_LNG, label: '성남 성결교회 본당' },
  activeEmergencyId: null,
  mvpVotingOpen: false,
  adminPin: '0000',
  npcPin: '2027',
};

export const SEED_ITEMS: ItemDoc[] = [
  // 세트 1: 천지창조 퍼즐 (4조각, 완성 +150점)
  {
    id: 'set_creation_1',
    name: '빛의 조각 (1/4)',
    category: 'SET_PIECE',
    setId: 'set_creation',
    setName: '천지창조 퍼즐 세트',
    setRequiredItemIds: ['set_creation_1', 'set_creation_2', 'set_creation_3', 'set_creation_4'],
    setBonusScore: 150,
    pieceScore: 40,
    tradePriceHint: 50,
    description: '천지창조 1~2일차 조각. 4조각을 모으면 +150점 보너스!',
    icon: '☀️',
  },
  {
    id: 'set_creation_2',
    name: '바다와 땅 조각 (2/4)',
    category: 'SET_PIECE',
    setId: 'set_creation',
    setName: '천지창조 퍼즐 세트',
    setRequiredItemIds: ['set_creation_1', 'set_creation_2', 'set_creation_3', 'set_creation_4'],
    setBonusScore: 150,
    pieceScore: 40,
    tradePriceHint: 50,
    description: '천지창조 3일차 조각. 중복 보유 시 1개만 점수 인정!',
    icon: '🌊',
  },
  {
    id: 'set_creation_3',
    name: '해와 별 조각 (3/4)',
    category: 'SET_PIECE',
    setId: 'set_creation',
    setName: '천지창조 퍼즐 세트',
    setRequiredItemIds: ['set_creation_1', 'set_creation_2', 'set_creation_3', 'set_creation_4'],
    setBonusScore: 150,
    pieceScore: 40,
    tradePriceHint: 50,
    description: '천지창조 4~5일차 조각. 쉬는 시간에 타 팀과 교환 가능!',
    icon: '🌟',
  },
  {
    id: 'set_creation_4',
    name: '토브(TOV) 조각 (4/4)',
    category: 'SET_PIECE',
    setId: 'set_creation',
    setName: '천지창조 퍼즐 세트',
    setRequiredItemIds: ['set_creation_1', 'set_creation_2', 'set_creation_3', 'set_creation_4'],
    setBonusScore: 150,
    pieceScore: 40,
    tradePriceHint: 60,
    description: '보시기에 심히 좋았더라! 천지창조 세트의 마지막 조각.',
    icon: '🕊️',
  },
  // 세트 2: 사복음서 챕터 (4조각, 완성 +180점)
  {
    id: 'set_gospel_1',
    name: '마태 챕터 (1/4)',
    category: 'SET_PIECE',
    setId: 'set_gospel',
    setName: '사복음서 챕터 세트',
    setRequiredItemIds: ['set_gospel_1', 'set_gospel_2', 'set_gospel_3', 'set_gospel_4'],
    setBonusScore: 180,
    pieceScore: 45,
    tradePriceHint: 60,
    description: '사복음서 첫 번째 챕터. 4권 완성 시 +180점!',
    icon: '📖',
  },
  {
    id: 'set_gospel_2',
    name: '마가 챕터 (2/4)',
    category: 'SET_PIECE',
    setId: 'set_gospel',
    setName: '사복음서 챕터 세트',
    setRequiredItemIds: ['set_gospel_1', 'set_gospel_2', 'set_gospel_3', 'set_gospel_4'],
    setBonusScore: 180,
    pieceScore: 45,
    tradePriceHint: 60,
    description: '사복음서 두 번째 챕터.',
    icon: '🦁',
  },
  {
    id: 'set_gospel_3',
    name: '누가 챕터 (3/4)',
    category: 'SET_PIECE',
    setId: 'set_gospel',
    setName: '사복음서 챕터 세트',
    setRequiredItemIds: ['set_gospel_1', 'set_gospel_2', 'set_gospel_3', 'set_gospel_4'],
    setBonusScore: 180,
    pieceScore: 45,
    tradePriceHint: 60,
    description: '사복음서 세 번째 챕터.',
    icon: '🌿',
  },
  {
    id: 'set_gospel_4',
    name: '요한 챕터 (4/4)',
    category: 'SET_PIECE',
    setId: 'set_gospel',
    setName: '사복음서 챕터 세트',
    setRequiredItemIds: ['set_gospel_1', 'set_gospel_2', 'set_gospel_3', 'set_gospel_4'],
    setBonusScore: 180,
    pieceScore: 45,
    tradePriceHint: 60,
    description: '사복음서 네 번째 챕터.',
    icon: '🦅',
  },
  // 버프 & 일반 아이템
  {
    id: 'buff_double_score',
    name: '은혜의 2배 점수권',
    category: 'BUFF',
    setId: null,
    pieceScore: 0,
    buffMultiplier: 2,
    description: '다음 미션 승리/획득 기본 점수를 2배로 적용합니다! (1회 자동 소모)',
    icon: '⚡',
  },
  {
    id: 'item_coffee_coupon',
    name: '간식 교환권',
    category: 'NORMAL',
    setId: null,
    pieceScore: 0,
    description: '쉬는 시간 교회 복귀 시 간식/음료와 교환 가능한 일반 아이템.',
    icon: '☕',
  },
];

export const SEED_CARDS: GameCardDoc[] = [
  {
    id: 'card_1',
    title: '몸으로 말해요 (성경 인물)',
    summary: '제한 시간 60초 안에 말 없이 성경 인물·사건 4개를 맞히세요!',
    rules: ['연습 없이 즉시 시작합니다.', '팀원 1명이 출제자, 나머지가 정답을 외칩니다.', '입 모양·글자 쓰기 금지, 패스 1회 가능.', '60초 내 4문제 이상 성공 시 승리!'],
    durationSec: 60,
    winReward: { baseScore: 100, randomSetPiecePool: ['set_creation_1', 'set_creation_2', 'set_gospel_1'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_2',
    title: '릴레이 찬양 가사 잇기',
    summary: 'NPC가 부르는 찬양의 다음 한 소절을 팀 전원이 합창!',
    rules: ['연습 없이 즉시 시작합니다.', 'NPC가 제시한 찬양 3곡 중 2곡 이상 가사를 정확히 이어 부르면 성공!', '음정보다 정확한 가사와 팀원 전원 참여가 기준입니다.'],
    durationSec: 90,
    winReward: { baseScore: 100, randomSetPiecePool: ['set_creation_2', 'set_creation_3', 'set_gospel_2'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_3',
    title: '인물 퀴즈 5연속 챌린지',
    summary: 'NPC가 보여주는 사진을 보고 3초 안에 이름을 맞히세요!',
    rules: ['연습 없이 팀원 순서대로 1명씩 답변합니다.', '3초 내 정답을 말하지 못하면 실패!', '5명 전원 연속 성공 시 승리!'],
    durationSec: 60,
    winReward: { baseScore: 110, randomSetPiecePool: ['set_creation_3', 'set_creation_4', 'set_gospel_2'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_4',
    title: '절대음감 성경 낱말 외치기',
    summary: '제시된 4글자 단어를 강조 위치에 맞춰 팀원 전체 통과!',
    rules: ['연습 없이 바로 본게임 진행.', 'NPC가 지정한 음절만 크게 발음합니다.', '팀 전원 1바퀴 무실수 통과 시 승리!'],
    durationSec: 60,
    winReward: { baseScore: 90, randomSetPiecePool: ['set_creation_1', 'set_creation_4', 'set_gospel_3'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_5',
    title: '텔레파시 이구동성 포즈',
    summary: '제시어를 듣고 팀원 전원이 같은 포즈를 취하면 성공!',
    rules: ['상호 상의·눈짓 금지, 3·2·1 카운트 후 즉시 포즈!', '총 3라운드 중 2라운드 이상 전원 일치 시 승리!'],
    durationSec: 60,
    winReward: { baseScore: 100, randomSetPiecePool: ['set_gospel_1', 'set_gospel_3', 'set_gospel_4'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_6',
    title: '초성 스피드 퀴즈',
    summary: '성경·교회 관련 초성을 보고 45초 내 5개 정답!',
    rules: ['연습 없이 즉시 시작합니다.', '팀원 누구나 자유롭게 정답을 외칠 수 있습니다.', '5문제 이상 성공 시 승리!'],
    durationSec: 45,
    winReward: { baseScore: 100, randomSetPiecePool: ['set_creation_1', 'set_gospel_2', 'set_gospel_4'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_7',
    title: '눈 감고 15초 맞추기',
    summary: '팀 대표 2명이 눈을 감고 정확히 15초(±1.5초)에 손 들기!',
    rules: ['시계·휴대폰 화면 보기 및 소리 내어 세기 금지.', '2명 평균 오차가 1.5초 이내면 승리!'],
    durationSec: 40,
    winReward: { baseScore: 110, randomSetPiecePool: ['set_creation_2', 'set_creation_4', 'set_gospel_3'] },
    loseReward: { baseScore: 30 },
  },
  {
    id: 'card_8',
    title: 'NPC와 가위바위보 단체전',
    summary: 'NPC 2명을 상대로 팀원 5명이 릴레이 3승 도전!',
    rules: ['연습 없이 바로 시작!', '팀원들이 번갈아 NPC와 대결해 총 3승을 먼저 달성하면 승리!'],
    durationSec: 60,
    winReward: { baseScore: 95, randomSetPiecePool: ['set_creation_3', 'set_gospel_1', 'set_gospel_4'] },
    loseReward: { baseScore: 30 },
  },
];

export const SEED_NPCS: NpcSquadDoc[] = [
  {
    id: 'npc_squad_1',
    name: '솔로몬의 지혜조 (북쪽 포인트)',
    staffNames: ['운영진 A', '운영진 B'],
    qrToken: '1001',
    location: { lat: CHURCH_LAT + 0.00045, lng: CHURCH_LNG, hintText: '교회 북쪽 정문 인근' },
    cardPoolIds: ['card_1', 'card_2', 'card_3'],
    status: 'AVAILABLE',
    currentMatch: null,
    cooldownUntil: null,
    teamCooldowns: {},
    lastTeamId: null,
  },
  {
    id: 'npc_squad_2',
    name: '미리암의 리듬조 (동쪽 포인트)',
    staffNames: ['운영진 C', '운영진 D'],
    qrToken: '2002',
    location: { lat: CHURCH_LAT, lng: CHURCH_LNG + 0.00055, hintText: '동쪽 골목 / 공원 입구' },
    cardPoolIds: ['card_3', 'card_4', 'card_5'],
    status: 'AVAILABLE',
    currentMatch: null,
    cooldownUntil: null,
    teamCooldowns: {},
    lastTeamId: null,
  },
  {
    id: 'npc_squad_3',
    name: '기드온의 용사조 (남쪽 포인트)',
    staffNames: ['운영진 E', '운영진 F'],
    qrToken: '3003',
    location: { lat: CHURCH_LAT - 0.00045, lng: CHURCH_LNG, hintText: '남쪽 카페 거리 / 1층 로비' },
    cardPoolIds: ['card_5', 'card_6', 'card_7'],
    status: 'AVAILABLE',
    currentMatch: null,
    cooldownUntil: null,
    teamCooldowns: {},
    lastTeamId: null,
  },
  {
    id: 'npc_squad_4',
    name: '바나바의 위로조 (서쪽 포인트)',
    staffNames: ['운영진 G', '운영진 H'],
    qrToken: '4004',
    location: { lat: CHURCH_LAT, lng: CHURCH_LNG - 0.00055, hintText: '서쪽 교육관 / 2층 복도' },
    cardPoolIds: ['card_2', 'card_7', 'card_8'],
    status: 'AVAILABLE',
    currentMatch: null,
    cooldownUntil: null,
    teamCooldowns: {},
    lastTeamId: null,
  },
];

export const SEED_TEAMS: TeamDoc[] = [
  {
    id: 'team_1',
    name: '1팀 · 다윗조',
    joinCode: '1111',
    captainCode: '1199',
    color: '#0EA5E9',
    baseScore: 0,
    inventory: {},
    activeBuffs: [],
    members: [],
  },
  {
    id: 'team_2',
    name: '2팀 · 에스더조',
    joinCode: '2222',
    captainCode: '2299',
    color: '#10B981',
    baseScore: 0,
    inventory: {},
    activeBuffs: [],
    members: [],
  },
  {
    id: 'team_3',
    name: '3팀 · 여호수아조',
    joinCode: '3333',
    captainCode: '3399',
    color: '#F59E0B',
    baseScore: 0,
    inventory: {},
    activeBuffs: [],
    members: [],
  },
  {
    id: 'team_4',
    name: '4팀 · 다니엘조',
    joinCode: '4444',
    captainCode: '4499',
    color: '#EC4899',
    baseScore: 0,
    inventory: {},
    activeBuffs: [],
    members: [],
  },
];

/** 관리자 원클릭 초기 데이터 시드 */
export async function seedInitialPartyData() {
  const batch = writeBatch(db);
  batch.set(doc(db, 'game_sessions', 'current'), {
    ...SEED_SESSION,
    phaseEndsAt: Timestamp.fromMillis(Date.now() + 45 * 60 * 1000),
    updatedAt: serverTimestamp(),
  });
  SEED_ITEMS.forEach((item) => batch.set(doc(db, 'items', item.id), item));
  SEED_CARDS.forEach((card) => batch.set(doc(db, 'game_cards', card.id), card));
  SEED_NPCS.forEach((npc) => batch.set(doc(db, 'npc_squads', npc.id), npc));
  SEED_TEAMS.forEach((team) =>
    batch.set(doc(db, 'teams', team.id), { ...team, updatedAt: serverTimestamp() })
  );
  await batch.commit();
}

/** 세션만 없을 때 안전하게 자동 생성 */
export async function ensureSeedIfEmpty() {
  await setDoc(
    doc(db, 'game_sessions', 'current'),
    { ...SEED_SESSION, phaseEndsAt: Timestamp.fromMillis(Date.now() + 45 * 60 * 1000), updatedAt: serverTimestamp() },
    { merge: true }
  );
}
