import { ItemDoc, MvpVoteDoc, TeamDoc, TeamMember } from '@/types/game';

export interface SetProgress {
  setId: string;
  setName: string;
  ownedUniqueIds: string[];
  requiredIds: string[];
  completed: boolean;
  bonusScore: number;
}

export interface TeamScoreBreakdown {
  baseScore: number;
  validPieceScore: number;
  setBonusScore: number;
  totalScore: number;
  duplicateExcludedCount: number;
  setProgressList: SetProgress[];
}

export function calculateTeamScore(
  team: TeamDoc,
  itemCatalog: Record<string, ItemDoc>
): TeamScoreBreakdown {
  const inventory = team.inventory ?? {};
  let validPieceScore = 0;
  let duplicateExcludedCount = 0;

  const ownedUniqueItemIds = new Set<string>();
  for (const [itemId, qty] of Object.entries(inventory)) {
    if (qty <= 0) continue;
    const item = itemCatalog[itemId];
    if (!item) continue;

    ownedUniqueItemIds.add(itemId);
    if (item.category === 'SET_PIECE') {
      validPieceScore += item.pieceScore;
      if (qty > 1) duplicateExcludedCount += qty - 1;
    }
  }

  const setMetaMap = new Map<
    string,
    { setName: string; requiredIds: string[]; bonusScore: number }
  >();

  Object.values(itemCatalog).forEach((item) => {
    if (
      item.category === 'SET_PIECE' &&
      item.setId &&
      item.setRequiredItemIds?.length &&
      !setMetaMap.has(item.setId)
    ) {
      setMetaMap.set(item.setId, {
        setName: item.setName ?? item.setId,
        requiredIds: item.setRequiredItemIds,
        bonusScore: item.setBonusScore ?? 0,
      });
    }
  });

  let setBonusScore = 0;
  const setProgressList: SetProgress[] = [];

  setMetaMap.forEach((meta, setId) => {
    const ownedUniqueIds = meta.requiredIds.filter((id) => ownedUniqueItemIds.has(id));
    const completed = ownedUniqueIds.length === meta.requiredIds.length;
    if (completed) setBonusScore += meta.bonusScore;

    setProgressList.push({
      setId,
      setName: meta.setName,
      ownedUniqueIds,
      requiredIds: meta.requiredIds,
      completed,
      bonusScore: meta.bonusScore,
    });
  });

  const baseScore = team.baseScore ?? 0;
  return {
    baseScore,
    validPieceScore,
    setBonusScore,
    totalScore: baseScore + validPieceScore + setBonusScore,
    duplicateExcludedCount,
    setProgressList,
  };
}

export interface MvpCandidateSummary {
  memberId: string;
  name: string;
  teamId: string;
  teamName: string;
  votes: number;
  contributedScore: number;
  mvpIndex: number; // 투표 1표 = 30점 가중치 + 기여 점수
}

export function computeMvpAwards(teams: TeamDoc[], votes: MvpVoteDoc[]) {
  const voteCountMap = new Map<string, number>();
  votes.forEach((v) => {
    voteCountMap.set(v.targetMemberId, (voteCountMap.get(v.targetMemberId) ?? 0) + 1);
  });

  const allCandidates: MvpCandidateSummary[] = [];
  const teamMvps: Record<string, MvpCandidateSummary | null> = {};

  teams.forEach((team) => {
    const list: MvpCandidateSummary[] = (team.members ?? []).map((m: TeamMember) => {
      const vCount = (m.mvpVotesReceived ?? 0) + (voteCountMap.get(m.memberId) ?? 0);
      const contrib = m.contributedScore ?? 0;
      return {
        memberId: m.memberId,
        name: m.name,
        teamId: team.id,
        teamName: team.name,
        votes: vCount,
        contributedScore: contrib,
        mvpIndex: vCount * 30 + contrib,
      };
    });
    list.sort((a, b) => b.mvpIndex - a.mvpIndex || b.votes - a.votes);
    teamMvps[team.id] = list[0] ?? null;
    allCandidates.push(...list);
  });

  allCandidates.sort((a, b) => b.mvpIndex - a.mvpIndex || b.votes - a.votes);
  return {
    overallMvp: allCandidates[0] ?? null,
    teamMvps,
    allCandidates,
  };
}
