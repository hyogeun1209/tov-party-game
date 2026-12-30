import { MissionRewardType } from '@/types/game';

export const ALL_REWARD_TYPES: MissionRewardType[] = ['SCORE_ONLY', 'NORMAL_ITEM', 'SET_ITEM'];

/** 3가지 보상 중 1개를 랜덤 추첨 */
export function rollSingleRewardType(): MissionRewardType {
  return ALL_REWARD_TYPES[Math.floor(Math.random() * ALL_REWARD_TYPES.length)];
}

/** 2장 추첨 카드용: 3가지 보상 중 서로 다른 2개를 랜덤 배정 (각 슬롯 동일 확률 1/3) */
export function rollPairRewardTypes(): [MissionRewardType, MissionRewardType] {
  const pool = [...ALL_REWARD_TYPES].sort(() => Math.random() - 0.5);
  return [pool[0], pool[1]];
}

export interface RewardBadgeMeta {
  type: MissionRewardType;
  icon: string;
  label: string;
  shortLabel: string;
  detail: string;
  pillClass: string;
  boxClass: string;
}

export function getRewardBadgeMeta(
  type: MissionRewardType | null | undefined,
  winScore = 100
): RewardBadgeMeta {
  switch (type) {
    case 'SCORE_ONLY':
      return {
        type: 'SCORE_ONLY',
        icon: '💰',
        label: '점수만 부여',
        shortLabel: `💰 점수만 (+${winScore}점)`,
        detail: `승리 시 기본 점수 +${winScore}점 획득 (아이템 없음)`,
        pillClass: 'bg-amber-100 text-amber-900 border border-amber-300',
        boxClass: 'bg-amber-50 border-amber-300 text-amber-900',
      };
    case 'NORMAL_ITEM':
      return {
        type: 'NORMAL_ITEM',
        icon: '🎁',
        label: '아이템 획득',
        shortLabel: '🎁 일반·버프 아이템 획득',
        detail: '승리 시 일반·버프 아이템 1개 랜덤 획득 (점수 없음)',
        pillClass: 'bg-sky-100 text-sky-900 border border-sky-300',
        boxClass: 'bg-sky-50 border-sky-300 text-sky-900',
      };
    case 'SET_ITEM':
    default:
      return {
        type: 'SET_ITEM',
        icon: '🧩',
        label: '세트 아이템 획득',
        shortLabel: '🧩 세트 아이템 획득',
        detail: '승리 시 세트 조각 1개 랜덤 획득 (완성 시 대량 보너스!)',
        pillClass: 'bg-violet-100 text-violet-900 border border-violet-300',
        boxClass: 'bg-violet-50 border-violet-300 text-violet-900',
      };
  }
}
