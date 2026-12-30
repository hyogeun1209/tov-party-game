'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { collection, doc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { formatCountdown } from '@/lib/geo';
import { calculateTeamScore, computeMvpAwards } from '@/lib/scoring';
import { seedInitialPartyData } from '@/lib/seed';
import { enterAdminTestMode } from '@/lib/session-store';
import {
  assignMemberToNpcTx,
  assignMemberToTeamTx,
  clearMatchLogsTx,
  editNpcMemberTx,
  editTeamMemberTx,
  grantBonusPointsTx,
  grantTestItemTx,
  removeMemberFromNpcTx,
  removeMemberFromTeamTx,
  updateMemberRoleTx,
  useTeamItemTx,
} from '@/lib/transactions';
import {
  EmergencyMissionDoc,
  GamePhase,
  GameSession,
  ItemDoc,
  MatchLogDoc,
  MvpVoteDoc,
  NpcSquadDoc,
  TeamDoc,
} from '@/types/game';

interface Props {
  session: GameSession | null;
  teams: TeamDoc[];
  squads: NpcSquadDoc[];
  items: Record<string, ItemDoc>;
  logs: MatchLogDoc[];
  votes: MvpVoteDoc[];
  nowMs: number;
}

const PHASE_LIST: Array<{ key: GamePhase; label: string; desc: string }> = [
  { key: 'LOBBY', label: '⏳ 대기', desc: '입장 대기' },
  { key: 'PLAYING', label: '▶️ 본게임', desc: 'NPC 탐색' },
  { key: 'BREAK', label: '☕ 쉬는시간', desc: '복귀·거래소 오픈' },
  { key: 'SETTLEMENT', label: '🗳️ 정산·투표', desc: 'MVP 투표' },
  { key: 'FINISHED', label: '🏆 종료·시상', desc: '우승 발표' },
];

export default function AdminDashboard({
  session,
  teams,
  squads,
  items,
  logs,
  votes,
  nowMs,
}: Props) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'ops' | 'test'>('ops');
  const [clearingLogs, setClearingLogs] = useState(false);

  // 테스트 탭 상태
  const [testTeamId, setTestTeamId] = useState('');
  const [testPlayerRole, setTestPlayerRole] = useState<'captain' | 'player'>('captain');
  const [testNpcSquadId, setTestNpcSquadId] = useState('');
  const [testItemId, setTestItemId] = useState('');
  const [testBusy, setTestBusy] = useState(false);

  const [timerMin, setTimerMin] = useState(30);
  const [emTitle, setEmTitle] = useState('목사님의 긴급 호출!!');
  const [emDesc, setEmDesc] = useState('10분 안에 교회 2층 본당으로 집결해 목사님과 팀 단체 셀카를 찍고 코드를 받으세요!');
  const [emCode, setEmCode] = useState('7777');
  const [emMin, setEmMin] = useState(10);
  const [emScore, setEmScore] = useState(80);
  const [emRewardItemId, setEmRewardItemId] = useState('buff_double_score');
  const [bonusTeamId, setBonusTeamId] = useState(teams[0]?.id ?? 'team_1');
  const [bonusDelta, setBonusDelta] = useState(50);
  const [toastMsg, setToastMsg] = useState('');
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberTovId, setNewMemberTovId] = useState('');
  const [newMemberTarget, setNewMemberTarget] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'player' | 'captain'>('player');
  const [rosterBusy, setRosterBusy] = useState(false);

  // 인라인 명단 수정 상태 (플레이어 & NPC 공용)
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editTovId, setEditTovId] = useState('');

  const selectedAssignTarget = newMemberTarget || (teams[0] ? `team:${teams[0].id}` : 'team:team_1');
  const isAssigningNpc = selectedAssignTarget.startsWith('npc:');

  const rankedTeams = useMemo(() => {
    return teams
      .map((team) => ({ team, score: calculateTeamScore(team, items) }))
      .sort((a, b) => b.score.totalScore - a.score.totalScore);
  }, [teams, items]);

  const mvpAwards = useMemo(() => computeMvpAwards(teams, votes), [teams, votes]);

  async function handleSeed() {
    if (!confirm('4팀, NPC 4조, 게임 카드 8장, 세트 아이템 10종 초기 데이터를 생성/초기화할까요?')) return;
    await seedInitialPartyData();
    setToastMsg('✅ 초기 데이터가 생성되었습니다!');
  }

  async function switchPhase(phase: GamePhase) {
    const endsAt =
      phase === 'PLAYING' || phase === 'BREAK'
        ? Timestamp.fromMillis(Date.now() + timerMin * 60 * 1000)
        : null;
    await setDoc(
      doc(db, 'game_sessions', 'current'),
      {
        phase,
        phaseEndsAt: endsAt,
        mvpVotingOpen: phase === 'SETTLEMENT',
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    setToastMsg(`✅ 진행 단계가 [${phase}]로 전환되었습니다.`);
  }

  async function launchEmergency(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const ref = doc(collection(db, 'emergency_missions'));
    const payload: EmergencyMissionDoc = {
      id: ref.id,
      title: emTitle.trim() || '목사님의 긴급 호출!!',
      description: emDesc.trim(),
      verificationCode: emCode.trim(),
      rewardItemId: emRewardItemId || null,
      rewardScore: Number(emScore) || 0,
      expiresAt: Timestamp.fromMillis(Date.now() + Math.max(1, emMin) * 60 * 1000),
      completedTeamIds: [],
      active: true,
    };
    await setDoc(ref, { ...payload, startsAt: serverTimestamp() });
    await setDoc(
      doc(db, 'game_sessions', 'current'),
      { activeEmergencyId: ref.id, updatedAt: serverTimestamp() },
      { merge: true }
    );
    setToastMsg('🚨 전체 팀에 [목사님의 긴급 호출!!]이 발송되었습니다!');
  }

  async function closeEmergency() {
    if (session?.activeEmergencyId) {
      await setDoc(
        doc(db, 'emergency_missions', session.activeEmergencyId),
        { active: false },
        { merge: true }
      );
    }
    await setDoc(
      doc(db, 'game_sessions', 'current'),
      { activeEmergencyId: null, updatedAt: serverTimestamp() },
      { merge: true }
    );
    setToastMsg('긴급 미션을 종료했습니다.');
  }

  async function handleBonusGrant() {
    await grantBonusPointsTx(bonusTeamId, bonusDelta);
    setToastMsg(`✅ 보너스 점수 ${bonusDelta > 0 ? '+' : ''}${bonusDelta}점이 반영되었습니다.`);
  }

  function getNpcStaffList(sq: NpcSquadDoc) {
    if (Array.isArray(sq.staffMembers)) return sq.staffMembers;
    const names = (sq.staffNames ?? []).filter((n) => n && !n.startsWith('운영진 '));
    const ids = sq.staffIds ?? [];
    return names.map((name, i) => ({
      memberId: ids[i] || `npc_${sq.id}_${i}`,
      name,
    }));
  }

  async function handleAssignMember(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newMemberName.trim()) return;
    setRosterBusy(true);
    try {
      const cleanTovId = newMemberTovId.replace(/[^0-9]/g, '');
      if (selectedAssignTarget.startsWith('npc:')) {
        const targetSquadId = selectedAssignTarget.replace('npc:', '');
        await assignMemberToNpcTx({
          targetSquadId,
          allSquadIds: squads.map((s) => s.id),
          allTeamIds: teams.map((t) => t.id),
          memberId: cleanTovId,
          name: newMemberName.trim(),
        });
        setToastMsg(`🧭 [${newMemberName.trim()}]님에게 NPC 역할을 부여했습니다!`);
      } else {
        const targetTeamId = selectedAssignTarget.replace('team:', '');
        await assignMemberToTeamTx({
          targetTeamId,
          allTeamIds: teams.map((t) => t.id),
          allSquadIds: squads.map((s) => s.id),
          memberId: cleanTovId,
          name: newMemberName.trim(),
          role: newMemberRole,
        });
        setToastMsg(`✅ [${newMemberName.trim()}]님을 팀에 배정했습니다!`);
      }
      setNewMemberName('');
      setNewMemberTovId('');
      setNewMemberRole('player');
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '인원 배정 실패');
    } finally {
      setRosterBusy(false);
    }
  }

  async function handleMoveDestination(
    memberId: string,
    name: string,
    role: 'player' | 'captain',
    destValue: string
  ) {
    setRosterBusy(true);
    try {
      if (destValue.startsWith('npc:')) {
        const targetSquadId = destValue.replace('npc:', '');
        await assignMemberToNpcTx({
          targetSquadId,
          allSquadIds: squads.map((s) => s.id),
          allTeamIds: teams.map((t) => t.id),
          memberId,
          name,
        });
        setToastMsg(`🧭 [${name}]님에게 NPC 역할을 부여했습니다.`);
      } else {
        const targetTeamId = destValue.replace('team:', '');
        await assignMemberToTeamTx({
          targetTeamId,
          allTeamIds: teams.map((t) => t.id),
          allSquadIds: squads.map((s) => s.id),
          memberId,
          name,
          role,
        });
        setToastMsg(`✅ [${name}]님을 팀으로 이동했습니다.`);
      }
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '이동 실패');
    } finally {
      setRosterBusy(false);
    }
  }

  function startEditMember(key: string, currentName: string, currentMemberId: string) {
    setEditingKey(key);
    setEditName(currentName);
    setEditTovId(/^[0-9]{10}$/.test(currentMemberId) ? currentMemberId : '');
  }

  async function saveTeamMemberEdit(teamId: string, oldMemberId: string) {
    if (!editName.trim()) return;
    setRosterBusy(true);
    try {
      await editTeamMemberTx({
        teamId,
        oldMemberId,
        newMemberId: editTovId.replace(/[^0-9]/g, '') || oldMemberId,
        newName: editName.trim(),
      });
      setEditingKey(null);
      setToastMsg(`✏️ [${editName.trim()}]님 정보가 수정되었습니다.`);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '수정 실패');
    } finally {
      setRosterBusy(false);
    }
  }

  async function saveNpcMemberEdit(squadId: string, oldMemberId: string) {
    if (!editName.trim()) return;
    setRosterBusy(true);
    try {
      await editNpcMemberTx({
        squadId,
        oldMemberId,
        newMemberId: editTovId.replace(/[^0-9]/g, '') || oldMemberId,
        newName: editName.trim(),
      });
      setEditingKey(null);
      setToastMsg(`✏️ NPC [${editName.trim()}]님 정보가 수정되었습니다.`);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '수정 실패');
    } finally {
      setRosterBusy(false);
    }
  }

  async function handleToggleCaptain(teamId: string, memberId: string, currentRole: 'player' | 'captain') {
    await updateMemberRoleTx(teamId, memberId, currentRole === 'captain' ? 'player' : 'captain');
    setToastMsg('✅ 팀장/팀원 역할이 변경되었습니다.');
  }

  async function handleRemoveMember(teamId: string, memberId: string, name: string) {
    if (!confirm(`[${name}]님을 팀에서 제외할까요?`)) return;
    await removeMemberFromTeamTx(teamId, memberId);
    setToastMsg(`🗑️ [${name}]님을 팀에서 제외했습니다.`);
  }

  async function handleRemoveNpcMember(squadId: string, memberId: string, name: string) {
    if (!confirm(`NPC [${name}]님을 제외할까요?`)) return;
    await removeMemberFromNpcTx(squadId, memberId);
    setToastMsg(`🗑️ NPC [${name}]님을 제외했습니다.`);
  }

  const itemList = Object.values(items);
  const activeTestTeamId = testTeamId || teams[0]?.id || 'team_1';
  const activeTestTeam = teams.find((t) => t.id === activeTestTeamId) ?? teams[0] ?? null;
  const activeTestSquadId = testNpcSquadId || squads[0]?.id || 'npc_squad_1';
  const activeTestItemId = testItemId || itemList[0]?.id || 'buff_double_score';

  async function handleClearLogs() {
    if (logs.length === 0) return;
    if (
      !confirm(
        `기록된 미션 로그 ${logs.length}건을 모두 초기화(삭제)할까요?\n(팀 점수와 인벤토리는 유지됩니다)`
      )
    ) {
      return;
    }
    setClearingLogs(true);
    try {
      const deleted = await clearMatchLogsTx();
      setToastMsg(`🗑️ 미션 로그 ${deleted}건이 초기화되었습니다.`);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '미션 로그 초기화 실패');
    } finally {
      setClearingLogs(false);
    }
  }

  function launchPlayerTest(path: '/play' | '/play/inventory') {
    if (!activeTestTeam) return setToastMsg('테스트할 팀이 없습니다. 먼저 초기 데이터를 생성해 주세요.');
    enterAdminTestMode({
      memberId: `test_admin_${activeTestTeam.id}`,
      name: `관리자(테스트·${testPlayerRole === 'captain' ? '팀장' : '팀원'})`,
      role: testPlayerRole,
      teamId: activeTestTeam.id,
    });
    router.push(path);
  }

  function launchNpcTest() {
    const sq = squads.find((s) => s.id === activeTestSquadId);
    if (!sq) return setToastMsg('테스트할 NPC 조가 없습니다.');
    enterAdminTestMode({
      memberId: `test_admin_${sq.id}`,
      name: '관리자(NPC테스트)',
      role: 'npc',
      npcSquadId: sq.id,
    });
    router.push('/npc');
  }

  async function handleGrantTestItem() {
    if (!activeTestTeam || !activeTestItemId) return;
    setTestBusy(true);
    try {
      await grantTestItemTx(activeTestTeam.id, activeTestItemId);
      const it = items[activeTestItemId];
      setToastMsg(
        `🎁 [${activeTestTeam.name}] 인벤토리에 ${it?.icon ?? ''} ${it?.name ?? activeTestItemId} +1개 지급 완료!`
      );
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '테스트 아이템 지급 실패');
    } finally {
      setTestBusy(false);
    }
  }

  async function handleTestUseItem(item: ItemDoc) {
    if (!activeTestTeam) return;
    if (!confirm(`[${activeTestTeam.name}]의 ${item.icon} [${item.name}] 1개를 사용 테스트할까요?`)) {
      return;
    }
    setTestBusy(true);
    try {
      const res = await useTeamItemTx({
        teamId: activeTestTeam.id,
        item,
        usedBy: '관리자(테스트)',
      });
      setToastMsg(res.message);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : '아이템 사용 실패');
    } finally {
      setTestBusy(false);
    }
  }

  function exportCsvReport() {
    const header = ['순위', '팀명', '기본점수', '유효조각점수', '세트보너스', '최종총점', '팀MVP'];
    const rows = rankedTeams.map(({ team, score }, idx) => [
      idx + 1,
      team.name,
      score.baseScore,
      score.validPieceScore,
      score.setBonusScore,
      score.totalScore,
      mvpAwards.teamMvps[team.id]?.name ?? '-',
    ]);
    const csv =
      '\uFEFF' +
      [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `TOV_파티게임_정산리포트_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* 상단 탭 전환: 총괄 운영 / 플레이어·NPC·아이템 테스트 */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#E8E2D0] bg-white p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => setActiveTab('ops')}
          className={`rounded-xl py-2.5 text-xs font-extrabold transition sm:text-sm ${
            activeTab === 'ops'
              ? 'bg-[#3D8E96] text-white shadow'
              : 'text-[#5F6F75] hover:bg-[#FDFBF5]'
          }`}
        >
          🎛️ 총괄 운영 대시보드
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('test')}
          className={`rounded-xl py-2.5 text-xs font-extrabold transition sm:text-sm ${
            activeTab === 'test'
              ? 'bg-[#3D8E96] text-white shadow'
              : 'text-[#5F6F75] hover:bg-[#FDFBF5]'
          }`}
        >
          🧪 플레이어 · NPC · 아이템 테스트
        </button>
      </div>

      {toastMsg && (
        <div className="rounded-2xl border border-[#84CCD3] bg-[#E4F4F6] px-4 py-3 text-xs font-extrabold text-[#3D8E96]">
          {toastMsg}
        </div>
      )}

      {/* ========================================================= */}
      {/* 테스트 탭: 플레이어 / NPC 화면 전환 & 아이템 지급·사용 테스트 */}
      {/* ========================================================= */}
      {activeTab === 'test' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* 1. 플레이어 화면 테스트 */}
            <div className="rounded-3xl border-2 border-[#84CCD3]/70 bg-white p-5 shadow-sm space-y-3.5">
              <div>
                <h2 className="text-base font-extrabold text-[#232F34]">🎮 플레이어 화면 테스트</h2>
                <p className="text-xs text-[#5F6F75] mt-0.5">
                  원하는 팀·역할로 실제 플레이어 화면에 들어가 테스트하고, 상단 버튼으로 바로 관리자로 복귀할 수 있습니다.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">테스트할 팀</label>
                  <select
                    value={activeTestTeamId}
                    onChange={(e) => setTestTeamId(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
                  >
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">역할</label>
                  <select
                    value={testPlayerRole}
                    onChange={(e) => setTestPlayerRole(e.target.value as 'captain' | 'player')}
                    className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
                  >
                    <option value="captain">👑 팀장 (카드 선택 가능)</option>
                    <option value="player">팀원</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => launchPlayerTest('/play')}
                  className="rounded-2xl bg-[#3D8E96] py-3 text-xs font-extrabold text-white shadow active:scale-95"
                >
                  📷 탐색 화면 열기 →
                </button>
                <button
                  type="button"
                  onClick={() => launchPlayerTest('/play/inventory')}
                  className="rounded-2xl border border-[#84CCD3] bg-[#E4F4F6] py-3 text-xs font-extrabold text-[#3D8E96] active:scale-95"
                >
                  🎒 인벤토리 · 사용 →
                </button>
              </div>
            </div>

            {/* 2. NPC 진행 콘솔 테스트 */}
            <div className="rounded-3xl border-2 border-[#E8E2D0] bg-white p-5 shadow-sm space-y-3.5">
              <div>
                <h2 className="text-base font-extrabold text-[#232F34]">🧭 NPC 진행 콘솔 테스트</h2>
                <p className="text-xs text-[#5F6F75] mt-0.5">
                  선택한 NPC 조로 전환해 수동 미션 부여, 랜덤 보상, 팀별 5분 쿨타임을 직접 테스트해 보세요.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">테스트할 NPC 조</label>
                <select
                  value={activeTestSquadId}
                  onChange={(e) => setTestNpcSquadId(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
                >
                  {squads.map((sq) => (
                    <option key={sq.id} value={sq.id}>
                      {sq.name} (코드 {sq.qrToken})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={launchNpcTest}
                className="w-full rounded-2xl bg-[#232F34] py-3 text-xs font-extrabold text-white shadow active:scale-95"
              >
                🧭 선택한 NPC 콘솔 열기 →
              </button>
            </div>
          </div>

          {/* 3. 아이템 지급 & 즉시 사용 테스트 패널 */}
          <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 shadow-sm space-y-4">
            <div>
              <h2 className="text-base font-extrabold text-[#232F34]">🎁 아이템 지급 & 사용 테스트</h2>
              <p className="text-xs text-[#5F6F75] mt-0.5">
                선택한 팀에 테스트용 아이템을 지급하고, 바로 <strong>사용 / 버프 발동</strong>까지 확인해 볼 수 있습니다.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 rounded-2xl bg-[#FDFBF5] p-3.5 border border-[#E8E2D0]">
              <select
                value={activeTestTeamId}
                onChange={(e) => setTestTeamId(e.target.value)}
                className="sm:col-span-4 rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                value={activeTestItemId}
                onChange={(e) => setTestItemId(e.target.value)}
                className="sm:col-span-5 rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
              >
                {itemList.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.icon} {it.name} ({it.category === 'BUFF' ? '버프' : it.category === 'NORMAL' ? '일반' : '세트 조각'})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={testBusy}
                onClick={handleGrantTestItem}
                className="sm:col-span-3 rounded-xl bg-[#3D8E96] py-2 text-xs font-extrabold text-white shadow-sm disabled:opacity-50"
              >
                +1개 테스트 지급
              </button>
            </div>

            {activeTestTeam && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-extrabold text-[#232F34]">
                    🎒 [{activeTestTeam.name}] 현재 보유 아이템 & 활성 버프
                  </span>
                  <span className="font-bold text-[#3D8E96]">
                    기본점수 {activeTestTeam.baseScore}점
                  </span>
                </div>

                {(activeTestTeam.activeBuffs ?? []).length > 0 && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs font-extrabold text-amber-900">
                    ⚡ 활성화된 버프:{' '}
                    {activeTestTeam.activeBuffs
                      .map((b) => `${b.name} (${b.multiplier}배 ×${b.remainingUses}회)`)
                      .join(', ')}
                  </div>
                )}

                {(() => {
                  const entries = Object.entries(activeTestTeam.inventory ?? {}).filter(
                    ([, qty]) => qty > 0
                  );
                  if (entries.length === 0) {
                    return (
                      <p className="rounded-2xl bg-[#FDFBF5] py-5 text-center text-xs text-[#8D9B9F] border border-[#E8E2D0]">
                        보유 중인 아이템이 없습니다. 위에서 아이템을 +1개 지급해 테스트해 보세요!
                      </p>
                    );
                  }
                  return (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                      {entries.map(([iid, qty]) => {
                        const it = items[iid];
                        const usable = it && (it.category === 'NORMAL' || it.category === 'BUFF');
                        return (
                          <div
                            key={iid}
                            className="flex flex-col justify-between rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] p-3 text-xs space-y-2"
                          >
                            <div>
                              <div className="flex items-center justify-between">
                                <span className="text-lg">{it?.icon ?? '🎁'}</span>
                                <span className="rounded-full bg-[#E4F4F6] px-2 py-0.5 text-[11px] font-extrabold text-[#3D8E96]">
                                  ×{qty}
                                </span>
                              </div>
                              <p className="mt-1 font-extrabold text-[#232F34]">{it?.name ?? iid}</p>
                              <p className="text-[10.5px] text-[#5F6F75]">{it?.description}</p>
                            </div>
                            {usable && it ? (
                              <button
                                type="button"
                                disabled={testBusy}
                                onClick={() => handleTestUseItem(it)}
                                className="w-full rounded-xl bg-[#3D8E96] py-2 text-[11px] font-extrabold text-white shadow-sm active:scale-95 disabled:opacity-50"
                              >
                                {it.category === 'BUFF' ? '⚡ 버프 발동 테스트' : '✨ 사용 테스트'}
                              </button>
                            ) : (
                              <span className="rounded-lg bg-white px-2 py-1 text-center text-[10px] font-bold text-[#8D9B9F] border border-[#E8E2D0]">
                                🧩 세트 수집 조각
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'ops' && (
        <div className="space-y-5">

      {/* 1. 페이즈 & 타이머 제어 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-[#232F34]">🎛️ 전체 진행 단계 & 타이머</h2>
            <p className="text-xs text-[#5F6F75]">
              현재 상태: <strong className="text-[#3D8E96]">{session?.phase ?? '미초기화'}</strong> · 남은 시간:{' '}
              <strong className="font-mono">
                {formatCountdown(session?.phaseEndsAt?.toMillis?.(), nowMs)}
              </strong>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSeed}
              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-900"
            >
              ⚡ 초기 데이터 생성/리셋
            </button>
            <Link
              href="/admin/awards"
              className="rounded-xl bg-[#3D8E96] px-3.5 py-2 text-xs font-extrabold text-white"
            >
              🏆 시상 화면 열기 →
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-bold text-[#5F6F75]">단계 타이머(분):</label>
          <input
            type="number"
            min={1}
            max={120}
            value={timerMin}
            onChange={(e) => setTimerMin(Number(e.target.value))}
            className="w-20 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2.5 py-1.5 text-center text-xs font-extrabold"
          />
          <div className="flex flex-wrap gap-1.5">
            {PHASE_LIST.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => switchPhase(p.key)}
                className={`rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  session?.phase === p.key
                    ? 'bg-[#3D8E96] text-white shadow'
                    : 'border border-[#E8E2D0] bg-[#FDFBF5] text-[#232F34]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 1.5 명단 관리 · 팀 배정 · NPC 부여 (관리자 전용) */}
      <div className="rounded-3xl border-2 border-[#84CCD3]/70 bg-white p-5 shadow-sm space-y-4">
        <div>
          <h2 className="text-base font-extrabold text-[#232F34]">
            👥 명단 수정 · 팀 배정 · NPC 부여 (관리자 설정)
          </h2>
          <p className="text-xs text-[#5F6F75] mt-0.5">
            이름과 TOV 아이디(10자리)를 등록·수정해 두면, TOV 앱에서 넘어올 때 배정된{' '}
            <strong>팀(/play)</strong> 또는 <strong>NPC 콘솔(/npc)</strong>로 자동 로그인됩니다.
          </p>
        </div>

        {/* 신규 배정 폼 (플레이어 팀 + NPC 조 통합) */}
        <form
          onSubmit={handleAssignMember}
          className="grid grid-cols-1 gap-2 sm:grid-cols-12 bg-[#FDFBF5] p-3.5 rounded-2xl border border-[#E8E2D0]"
        >
          <input
            type="text"
            required
            value={newMemberName}
            onChange={(e) => setNewMemberName(e.target.value)}
            placeholder="이름 (예: 김민수)"
            className="sm:col-span-3 rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={10}
            value={newMemberTovId}
            onChange={(e) => setNewMemberTovId(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="TOV 아이디 10자리 (선택)"
            className="sm:col-span-3 rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 font-mono text-xs font-bold"
          />
          <select
            value={selectedAssignTarget}
            onChange={(e) => setNewMemberTarget(e.target.value)}
            className="sm:col-span-3 rounded-xl border border-[#E8E2D0] bg-white px-2.5 py-2 text-xs font-bold"
          >
            <optgroup label="👥 플레이어 팀">
              {teams.map((t) => (
                <option key={t.id} value={`team:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="🧭 NPC 부여 (2인 1조)">
              {squads.map((sq) => (
                <option key={sq.id} value={`npc:${sq.id}`}>
                  🧭 {sq.name}
                </option>
              ))}
            </optgroup>
          </select>

          {isAssigningNpc ? (
            <div className="sm:col-span-1 flex items-center justify-center rounded-xl bg-[#E4F4F6] text-[11px] font-extrabold text-[#3D8E96]">
              NPC
            </div>
          ) : (
            <select
              value={newMemberRole}
              onChange={(e) => setNewMemberRole(e.target.value as 'player' | 'captain')}
              className="sm:col-span-1 rounded-xl border border-[#E8E2D0] bg-white px-1.5 py-2 text-xs font-bold"
            >
              <option value="player">팀원</option>
              <option value="captain">👑팀장</option>
            </select>
          )}

          <button
            type="submit"
            disabled={rosterBusy}
            className="sm:col-span-2 rounded-xl bg-[#3D8E96] py-2 text-xs font-extrabold text-white shadow-sm disabled:opacity-50"
          >
            {isAssigningNpc ? '+ NPC 부여' : '+ 팀 배정'}
          </button>
        </form>

        {/* 플레이어 4팀 명단 */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold text-[#3D8E96]">👥 플레이어 팀 명단 (수정 · 팀장 · 팀/NPC 전환)</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {teams.map((t) => (
              <div key={t.id} className="rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-extrabold text-[#232F34] flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: t.color }}
                    />
                    {t.name}
                  </p>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#3D8E96] border border-[#E8E2D0]">
                    {(t.members ?? []).length}명
                  </span>
                </div>

                {(t.members ?? []).length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-[#8D9B9F]">배정된 인원이 없습니다.</p>
                ) : (
                  <div className="space-y-1.5">
                    {(t.members ?? []).map((m) => {
                      const rowKey = `team:${t.id}:${m.memberId}`;
                      const isEditing = editingKey === rowKey;
                      return (
                        <div
                          key={m.memberId}
                          className="rounded-xl bg-white px-2.5 py-2 text-xs border border-[#E8E2D0] space-y-1.5"
                        >
                          {isEditing ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="이름"
                                className="w-24 rounded-lg border border-[#3D8E96] px-2 py-1 text-xs font-bold"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={10}
                                value={editTovId}
                                onChange={(e) => setEditTovId(e.target.value.replace(/[^0-9]/g, ''))}
                                placeholder="TOV ID 10자리"
                                className="w-28 rounded-lg border border-[#3D8E96] px-2 py-1 font-mono text-[11px] font-bold"
                              />
                              <button
                                type="button"
                                disabled={rosterBusy}
                                onClick={() => saveTeamMemberEdit(t.id, m.memberId)}
                                className="rounded-lg bg-[#3D8E96] px-2.5 py-1 text-[10px] font-extrabold text-white"
                              >
                                저장
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                className="rounded-lg bg-gray-100 px-2 py-1 text-[10px] font-bold text-gray-500"
                              >
                                취소
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="min-w-0">
                                <span className="font-extrabold text-[#232F34]">
                                  {m.role === 'captain' ? '👑 ' : ''}
                                  {m.name}
                                </span>
                                {/^[0-9]{10}$/.test(m.memberId) && (
                                  <span className="ml-1.5 font-mono text-[10px] text-[#8D9B9F]">
                                    {m.memberId}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditMember(rowKey, m.name, m.memberId)}
                                  className="rounded-lg bg-[#E4F4F6] px-2 py-1 text-[10px] font-bold text-[#3D8E96]"
                                >
                                  ✏️ 수정
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleCaptain(t.id, m.memberId, m.role)}
                                  className={`rounded-lg px-2 py-1 text-[10px] font-bold ${
                                    m.role === 'captain'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-gray-100 text-gray-600'
                                  }`}
                                >
                                  {m.role === 'captain' ? '팀장 해제' : '팀장'}
                                </button>
                                <select
                                  aria-label="팀 또는 NPC로 이동"
                                  value={`team:${t.id}`}
                                  onChange={(e) =>
                                    handleMoveDestination(m.memberId, m.name, m.role, e.target.value)
                                  }
                                  className="rounded-lg border border-[#E8E2D0] bg-[#FDFBF5] px-1.5 py-1 text-[10px] font-bold"
                                >
                                  <optgroup label="팀 이동">
                                    {teams.map((opt) => (
                                      <option key={opt.id} value={`team:${opt.id}`}>
                                        {opt.name.split('·')[0].trim()}
                                      </option>
                                    ))}
                                  </optgroup>
                                  <optgroup label="NPC 부여">
                                    {squads.map((sq) => (
                                      <option key={sq.id} value={`npc:${sq.id}`}>
                                        🧭 {sq.name.split('(')[0].trim()}
                                      </option>
                                    ))}
                                  </optgroup>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveMember(t.id, m.memberId, m.name)}
                                  className="rounded-lg bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-500"
                                >
                                  삭제
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* NPC 4조 명단 */}
        <div className="space-y-2 pt-2 border-t border-[#E8E2D0]">
          <p className="text-xs font-extrabold text-[#232F34]">
            🧭 NPC 4조 인원 배정 (배정된 인원은 TOV 앱에서 넘어올 때 NPC 콘솔로 자동 로그인)
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {squads.map((sq) => {
              const staffList = getNpcStaffList(sq);
              return (
                <div
                  key={sq.id}
                  className="rounded-2xl border border-[#84CCD3]/50 bg-[#E4F4F6]/30 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-extrabold text-[#232F34]">🧭 {sq.name}</p>
                      <p className="text-[10.5px] text-[#5F6F75]">코드 {sq.qrToken}</p>
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#3D8E96] border border-[#84CCD3]/40">
                      {staffList.length}명
                    </span>
                  </div>

                  {staffList.length === 0 ? (
                    <p className="py-2.5 text-center text-[11px] text-[#8D9B9F]">
                      배정된 NPC가 없습니다. 위 폼이나 팀 명단에서 NPC를 부여해 주세요.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {staffList.map((st) => {
                        const rowKey = `npc:${sq.id}:${st.memberId}`;
                        const isEditing = editingKey === rowKey;
                        return (
                          <div
                            key={st.memberId}
                            className="rounded-xl bg-white px-2.5 py-2 text-xs border border-[#E8E2D0]"
                          >
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  placeholder="이름"
                                  className="w-24 rounded-lg border border-[#3D8E96] px-2 py-1 text-xs font-bold"
                                />
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={10}
                                  value={editTovId}
                                  onChange={(e) => setEditTovId(e.target.value.replace(/[^0-9]/g, ''))}
                                  placeholder="TOV ID 10자리"
                                  className="w-28 rounded-lg border border-[#3D8E96] px-2 py-1 font-mono text-[11px] font-bold"
                                />
                                <button
                                  type="button"
                                  disabled={rosterBusy}
                                  onClick={() => saveNpcMemberEdit(sq.id, st.memberId)}
                                  className="rounded-lg bg-[#3D8E96] px-2.5 py-1 text-[10px] font-extrabold text-white"
                                >
                                  저장
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingKey(null)}
                                  className="rounded-lg bg-gray-100 px-2 py-1 text-[10px] font-bold text-gray-500"
                                >
                                  취소
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="min-w-0">
                                  <span className="font-extrabold text-[#232F34]">🧭 {st.name}</span>
                                  {/^[0-9]{10}$/.test(st.memberId) && (
                                    <span className="ml-1.5 font-mono text-[10px] text-[#8D9B9F]">
                                      {st.memberId}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startEditMember(rowKey, st.name, st.memberId)}
                                    className="rounded-lg bg-[#E4F4F6] px-2 py-1 text-[10px] font-bold text-[#3D8E96]"
                                  >
                                    ✏️ 수정
                                  </button>
                                  <select
                                    aria-label="NPC 조 이동 또는 팀 전환"
                                    value={`npc:${sq.id}`}
                                    onChange={(e) =>
                                      handleMoveDestination(st.memberId, st.name, 'player', e.target.value)
                                    }
                                    className="rounded-lg border border-[#E8E2D0] bg-[#FDFBF5] px-1.5 py-1 text-[10px] font-bold"
                                  >
                                    <optgroup label="NPC 조 이동">
                                      {squads.map((optSq) => (
                                        <option key={optSq.id} value={`npc:${optSq.id}`}>
                                          🧭 {optSq.name.split('(')[0].trim()}
                                        </option>
                                      ))}
                                    </optgroup>
                                    <optgroup label="플레이어 팀 전환">
                                      {teams.map((optT) => (
                                        <option key={optT.id} value={`team:${optT.id}`}>
                                          {optT.name.split('·')[0].trim()}
                                        </option>
                                      ))}
                                    </optgroup>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveNpcMember(sq.id, st.memberId, st.name)}
                                    className="rounded-lg bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-500"
                                  >
                                    삭제
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. 목사님의 긴급 호출!! 발송 */}
      <form
        onSubmit={launchEmergency}
        className="rounded-3xl border-2 border-rose-200 bg-white p-5 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-rose-600">🚨 긴급 특별 미션 발송</h2>
          {session?.activeEmergencyId && (
            <button
              type="button"
              onClick={closeEmergency}
              className="rounded-xl bg-rose-100 px-3 py-1.5 text-xs font-extrabold text-rose-700"
            >
              진행 중인 긴급 호출 종료
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <input
            value={emTitle}
            onChange={(e) => setEmTitle(e.target.value)}
            className="sm:col-span-6 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-extrabold"
            placeholder="긴급 미션 제목"
          />
          <input
            value={emCode}
            onChange={(e) => setEmCode(e.target.value)}
            className="sm:col-span-2 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-center font-mono text-xs font-extrabold"
            placeholder="확인 코드"
          />
          <input
            type="number"
            value={emMin}
            onChange={(e) => setEmMin(Number(e.target.value))}
            className="sm:col-span-2 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-center text-xs font-bold"
            placeholder="제한(분)"
          />
          <input
            type="number"
            value={emScore}
            onChange={(e) => setEmScore(Number(e.target.value))}
            className="sm:col-span-2 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-center text-xs font-bold"
            placeholder="보상점수"
          />
          <textarea
            rows={2}
            value={emDesc}
            onChange={(e) => setEmDesc(e.target.value)}
            className="sm:col-span-8 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs"
            placeholder="긴급 미션 내용"
          />
          <select
            value={emRewardItemId}
            onChange={(e) => setEmRewardItemId(e.target.value)}
            className="sm:col-span-4 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-3 py-2 text-xs font-bold"
          >
            <option value="">아이템 보상 없음</option>
            {Object.values(items).map((it) => (
              <option key={it.id} value={it.id}>
                {it.icon} {it.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="w-full rounded-2xl bg-rose-500 py-3 text-sm font-extrabold text-white shadow hover:bg-rose-600"
        >
          📢 전 팀에 [{emTitle}] 즉시 발송하기
        </button>
      </form>

      {/* 3. 실시간 순위표 & 쉬는 시간 미니게임 보너스 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-[#232F34]">🏆 실시간 팀 순위표 (중복 조각 자동 제외)</h2>
          <button
            type="button"
            onClick={exportCsvReport}
            className="rounded-xl bg-[#E4F4F6] px-3 py-1.5 text-xs font-extrabold text-[#3D8E96]"
          >
            ⬇️ 정산 CSV 내보내기
          </button>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-[#E8E2D0]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FDFBF5] text-[#5F6F75] border-b border-[#E8E2D0]">
              <tr>
                <th className="px-3 py-2.5 text-center">순위</th>
                <th className="px-3 py-2.5">팀명</th>
                <th className="px-3 py-2.5 text-center">기본</th>
                <th className="px-3 py-2.5 text-center">유효조각</th>
                <th className="px-3 py-2.5 text-center">세트보너스</th>
                <th className="px-3 py-2.5 text-right">총점</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8E2D0]">
              {rankedTeams.map(({ team, score }, i) => (
                <tr key={team.id}>
                  <td className="px-3 py-2.5 text-center font-extrabold">{i + 1}위</td>
                  <td className="px-3 py-2.5 font-extrabold">
                    <span
                      className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: team.color }}
                    />
                    {team.name}
                  </td>
                  <td className="px-3 py-2.5 text-center">{score.baseScore}</td>
                  <td className="px-3 py-2.5 text-center">{score.validPieceScore}</td>
                  <td className="px-3 py-2.5 text-center text-emerald-600 font-bold">
                    +{score.setBonusScore}
                  </td>
                  <td className="px-3 py-2.5 text-right font-extrabold text-[#3D8E96]">
                    {score.totalScore.toLocaleString()}점
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 쉬는 시간 미니게임 보너스 지급 */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E8E2D0]">
          <span className="text-xs font-bold text-[#5F6F75]">☕ 쉬는 시간 미니게임 점수 지급:</span>
          <select
            value={bonusTeamId}
            onChange={(e) => setBonusTeamId(e.target.value)}
            className="rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2.5 py-1.5 text-xs font-bold"
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            step={10}
            value={bonusDelta}
            onChange={(e) => setBonusDelta(Number(e.target.value))}
            className="w-20 rounded-xl border border-[#E8E2D0] bg-[#FDFBF5] px-2 py-1.5 text-center text-xs font-extrabold"
          />
          <button
            type="button"
            onClick={handleBonusGrant}
            className="rounded-xl bg-[#3D8E96] px-3 py-1.5 text-xs font-extrabold text-white"
          >
            점수 반영
          </button>
        </div>
      </div>

      {/* 4. NPC 4조 현황 & 최근 로그 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#232F34]">🧭 NPC 4조 실시간 현황</h3>
          {squads.map((sq) => {
            const coolingTeams = teams
              .map((t) => {
                const ms = sq.teamCooldowns?.[t.id]?.toMillis?.() ?? 0;
                return { team: t, ms };
              })
              .filter((x) => x.ms > nowMs);
            return (
              <div
                key={sq.id}
                className="rounded-2xl bg-[#FDFBF5] p-3 text-xs border border-[#E8E2D0] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-extrabold">{sq.name}</p>
                    <p className="text-[11px] text-[#5F6F75]">코드 {sq.qrToken} · {sq.location.hintText}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold ${
                      sq.status === 'IN_MATCH'
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {sq.status === 'IN_MATCH'
                      ? `진행 중 (${sq.currentMatch?.teamName})`
                      : '대기 가능'}
                  </span>
                </div>
                {coolingTeams.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {coolingTeams.map(({ team, ms }) => (
                      <span
                        key={team.id}
                        className="rounded-lg bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900"
                      >
                        ⏳ {team.name.split('·')[0].trim()} {formatCountdown(ms, nowMs)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#232F34]">📜 최근 미션 로그 ({logs.length}건)</h3>
            <button
              type="button"
              disabled={clearingLogs || logs.length === 0}
              onClick={handleClearLogs}
              className="rounded-xl bg-rose-50 px-2.5 py-1 text-[11px] font-extrabold text-rose-600 border border-rose-200 hover:bg-rose-100 disabled:opacity-40"
            >
              {clearingLogs ? '초기화 중...' : '🗑️ 로그 초기화'}
            </button>
          </div>
          <div className="max-h-60 space-y-1.5 overflow-y-auto">
            {logs.slice(0, 12).map((l) => (
              <div key={l.id} className="rounded-xl bg-[#FDFBF5] px-3 py-2 text-xs">
                <span className="font-extrabold text-[#3D8E96]">[{l.teamName}]</span> {l.cardTitle} ·{' '}
                <strong>{l.result}</strong> (+{l.scoreDelta}점)
                {l.mvpMemberName ? ` · ⭐ ${l.mvpMemberName}` : ''}
              </div>
            ))}
            {logs.length === 0 && (
              <p className="py-6 text-center text-xs text-[#8D9B9F]">아직 기록된 매치가 없습니다.</p>
            )}
          </div>
        </div>
      </div>
        </div>
      )}
    </div>
  );
}
