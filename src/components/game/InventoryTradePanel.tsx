'use client';

import { useMemo, useState } from 'react';
import { calculateTeamScore } from '@/lib/scoring';
import { GamePhase, ItemDoc, TeamDoc, TradeDoc } from '@/types/game';

interface Props {
  phase: GamePhase;
  myTeam: TeamDoc;
  otherTeams: TeamDoc[];
  catalog: Record<string, ItemDoc>;
  trades: TradeDoc[];
  onCreateTrade: (params: {
    type: 'SWAP' | 'BUY';
    toTeamId: string;
    toTeamName: string;
    offerItemId: string | null;
    offerPoints: number;
    requestItemId: string;
  }) => Promise<void>;
  onAcceptTrade: (tradeId: string) => Promise<void>;
  onRejectTrade: (tradeId: string) => Promise<void>;
  onUseItem?: (item: ItemDoc) => Promise<string | void>;
}

export default function InventoryTradePanel({
  phase,
  myTeam,
  otherTeams,
  catalog,
  trades,
  onCreateTrade,
  onAcceptTrade,
  onRejectTrade,
  onUseItem,
}: Props) {
  const breakdown = useMemo(() => calculateTeamScore(myTeam, catalog), [myTeam, catalog]);
  const isBreakTime = phase === 'BREAK';

  const [showForm, setShowForm] = useState(false);
  const [tradeType, setTradeType] = useState<'SWAP' | 'BUY'>('SWAP');
  const [targetTeamId, setTargetTeamId] = useState(otherTeams[0]?.id ?? '');
  const [requestItemId, setRequestItemId] = useState('');
  const [offerItemId, setOfferItemId] = useState('');
  const [offerPoints, setOfferPoints] = useState(50);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [itemMsg, setItemMsg] = useState('');
  const [usingItemId, setUsingItemId] = useState<string | null>(null);

  async function handleUseItemClick(item: ItemDoc) {
    if (!onUseItem) return;
    if (!confirm(`${item.icon} [${item.name}] 아이템 1개를 지금 사용할까요?`)) return;
    setUsingItemId(item.id);
    setItemMsg('');
    try {
      const resMsg = await onUseItem(item);
      setItemMsg(resMsg || `✅ ${item.icon} [${item.name}] 사용 완료!`);
    } catch (err) {
      setItemMsg(err instanceof Error ? `⚠️ ${err.message}` : '⚠️ 아이템 사용에 실패했습니다.');
    } finally {
      setUsingItemId(null);
    }
  }

  const myOwnedEntries = Object.entries(myTeam.inventory ?? {}).filter(([, qty]) => qty > 0);
  const selectedTargetTeam = otherTeams.find((t) => t.id === targetTeamId) ?? otherTeams[0];
  const targetOwnedEntries = Object.entries(selectedTargetTeam?.inventory ?? {}).filter(
    ([, qty]) => qty > 0
  );

  const incomingTrades = trades.filter(
    (t) => t.status === 'PENDING' && t.toTeamId === myTeam.id
  );
  const outgoingTrades = trades.filter(
    (t) => t.status === 'PENDING' && t.fromTeamId === myTeam.id
  );

  async function handleSubmitTrade(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedTargetTeam || !requestItemId) return;
    setBusy(true);
    setMsg('');
    try {
      await onCreateTrade({
        type: tradeType,
        toTeamId: selectedTargetTeam.id,
        toTeamName: selectedTargetTeam.name,
        offerItemId: tradeType === 'SWAP' ? offerItemId : null,
        offerPoints: tradeType === 'BUY' ? offerPoints : 0,
        requestItemId,
      });
      setShowForm(false);
      setMsg('✅ 거래 요청을 보냈습니다! 상대 팀이 수락하면 즉시 교환됩니다.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '거래 생성 실패');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 팀 점수 요약 */}
      <div className="rounded-3xl bg-gradient-to-br from-[#3D8E96] to-[#84CCD3] p-5 text-white shadow-md">
        <p className="text-xs font-bold opacity-90">{myTeam.name} 실시간 유효 점수</p>
        <p className="mt-1 text-4xl font-extrabold">{breakdown.totalScore.toLocaleString()}점</p>
        <div className="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-white/15 p-2.5 text-center text-xs">
          <div>
            <p className="opacity-80">기본점수</p>
            <p className="font-extrabold">{breakdown.baseScore}</p>
          </div>
          <div>
            <p className="opacity-80">유효 조각</p>
            <p className="font-extrabold">{breakdown.validPieceScore}</p>
          </div>
          <div>
            <p className="opacity-80">세트 보너스</p>
            <p className="font-extrabold">+{breakdown.setBonusScore}</p>
          </div>
        </div>
        {breakdown.duplicateExcludedCount > 0 && (
          <p className="mt-2.5 rounded-xl bg-black/20 px-3 py-1.5 text-[11px] font-semibold">
            💡 중복 조각 {breakdown.duplicateExcludedCount}개는 점수에서 제외됩니다. 쉬는 시간에 타 팀과 교환해 보세요!
          </p>
        )}
      </div>

      {/* 활성 버프 */}
      {(myTeam.activeBuffs ?? []).length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs font-bold text-amber-900">
          ⚡ 적용 대기 중인 버프:{' '}
          {myTeam.activeBuffs.map((b) => `${b.name} (${b.multiplier}배 ×${b.remainingUses}회)`).join(', ')}
        </div>
      )}

      {/* 세트 아이템 진행률 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-3">
        <h3 className="text-sm font-extrabold text-[#232F34]">🧩 세트 아이템 수집 현황</h3>
        {breakdown.setProgressList.map((set) => (
          <div key={set.setId} className="rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] p-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>{set.setName}</span>
              <span className={set.completed ? 'text-emerald-600' : 'text-[#3D8E96]'}>
                {set.completed
                  ? `완성! (+${set.bonusScore}점)`
                  : `${set.ownedUniqueIds.length}/${set.requiredIds.length}`}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {set.requiredIds.map((pid) => {
                const qty = myTeam.inventory?.[pid] ?? 0;
                const item = catalog[pid];
                return (
                  <span
                    key={pid}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      qty > 0
                        ? 'border border-[#84CCD3] bg-[#E4F4F6] text-[#3D8E96]'
                        : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {item?.icon} {item?.name} {qty > 1 ? `(×${qty} · 1개 인정)` : ''}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* 보유 전체 인벤토리 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#232F34]">🎒 우리 팀 인벤토리 ({myOwnedEntries.length}종)</h3>
          <span className="text-[10.5px] font-bold text-[#8D9B9F]">일반·버프 아이템 사용 가능</span>
        </div>
        {itemMsg && (
          <div className="rounded-2xl border border-[#84CCD3] bg-[#E4F4F6] px-3.5 py-2.5 text-xs font-extrabold text-[#3D8E96]">
            {itemMsg}
          </div>
        )}
        {myOwnedEntries.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#8D9B9F]">아직 획득한 아이템이 없습니다.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {myOwnedEntries.map(([itemId, qty]) => {
              const item = catalog[itemId];
              const canUse = Boolean(
                onUseItem && item && (item.category === 'NORMAL' || item.category === 'BUFF')
              );
              return (
                <div
                  key={itemId}
                  className="flex flex-col justify-between rounded-2xl border border-[#E8E2D0] bg-[#FDFBF5] p-3 text-xs space-y-2"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xl">{item?.icon ?? '🎁'}</span>
                      <span className="rounded-full bg-[#E4F4F6] px-2 py-0.5 text-[11px] font-extrabold text-[#3D8E96]">
                        ×{qty}
                      </span>
                    </div>
                    <p className="mt-1.5 font-extrabold text-[#232F34]">{item?.name ?? itemId}</p>
                    <p className="mt-0.5 text-[10.5px] text-[#5F6F75] leading-snug">
                      {item?.category === 'SET_PIECE'
                        ? `기본 ${item.pieceScore}점 (중복 제외)`
                        : item?.description}
                    </p>
                  </div>
                  {canUse && item ? (
                    <button
                      type="button"
                      disabled={usingItemId === item.id}
                      onClick={() => handleUseItemClick(item)}
                      className="w-full rounded-xl bg-[#3D8E96] py-2 text-[11px] font-extrabold text-white shadow-sm active:scale-95 disabled:opacity-50"
                    >
                      {usingItemId === item.id
                        ? '사용 중...'
                        : item.category === 'BUFF'
                        ? '⚡ 버프 발동'
                        : '✨ 사용하기'}
                    </button>
                  ) : (
                    <span className="inline-block rounded-lg bg-white px-2 py-1 text-center text-[10px] font-bold text-[#8D9B9F] border border-[#E8E2D0]">
                      🧩 수집·거래용 조각
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 쉬는 시간 전용 팀 간 거래소 */}
      <div className="rounded-3xl border border-[#E8E2D0] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#232F34]">🤝 팀 간 거래소</h3>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
              isBreakTime ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'
            }`}
          >
            {isBreakTime ? '● 쉬는 시간 오픈' : '🔒 쉬는 시간에만 개방'}
          </span>
        </div>

        {msg && (
          <p className="rounded-xl bg-[#E4F4F6] px-3 py-2 text-xs font-bold text-[#3D8E96]">{msg}</p>
        )}

        <button
          type="button"
          disabled={!isBreakTime}
          onClick={() => setShowForm((v) => !v)}
          className="w-full rounded-2xl bg-[#3D8E96] py-3.5 text-sm font-extrabold text-white disabled:bg-gray-200 disabled:text-gray-400"
        >
          {isBreakTime
            ? showForm
              ? '거래 요청 폼 닫기'
              : '타 팀에 교환 · 구매 요청 보내기'
            : '교회 복귀 쉬는 시간에 거래가 열립니다'}
        </button>

        {isBreakTime && showForm && (
          <form onSubmit={handleSubmitTrade} className="space-y-3 rounded-2xl bg-[#FDFBF5] p-3.5 border border-[#E8E2D0]">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F5F1E3] p-1">
              <button
                type="button"
                onClick={() => setTradeType('SWAP')}
                className={`rounded-lg py-2 text-xs font-extrabold ${
                  tradeType === 'SWAP' ? 'bg-white text-[#3D8E96] shadow' : 'text-[#5F6F75]'
                }`}
              >
                🔄 아이템 교환
              </button>
              <button
                type="button"
                onClick={() => setTradeType('BUY')}
                className={`rounded-lg py-2 text-xs font-extrabold ${
                  tradeType === 'BUY' ? 'bg-white text-[#3D8E96] shadow' : 'text-[#5F6F75]'
                }`}
              >
                💰 점수로 구매
              </button>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">거래할 상대 팀</label>
              <select
                value={selectedTargetTeam?.id ?? ''}
                onChange={(e) => {
                  setTargetTeamId(e.target.value);
                  setRequestItemId('');
                }}
                className="w-full rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
              >
                {otherTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                상대 팀에게 받을 아이템
              </label>
              <select
                required
                value={requestItemId}
                onChange={(e) => setRequestItemId(e.target.value)}
                className="w-full rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
              >
                <option value="">아이템 선택...</option>
                {targetOwnedEntries.map(([id, qty]) => (
                  <option key={id} value={id}>
                    {catalog[id]?.icon} {catalog[id]?.name ?? id} (보유 ×{qty})
                  </option>
                ))}
              </select>
            </div>

            {tradeType === 'SWAP' ? (
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                  우리 팀이 줄 아이템
                </label>
                <select
                  required
                  value={offerItemId}
                  onChange={(e) => setOfferItemId(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="">내 아이템 선택...</option>
                  {myOwnedEntries.map(([id, qty]) => (
                    <option key={id} value={id}>
                      {catalog[id]?.icon} {catalog[id]?.name ?? id} (보유 ×{qty})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#5F6F75]">
                  제시할 구매 점수 (내 기본점수: {myTeam.baseScore}점)
                </label>
                <input
                  type="number"
                  min={10}
                  max={Math.max(10, myTeam.baseScore)}
                  step={10}
                  value={offerPoints}
                  onChange={(e) => setOfferPoints(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E2D0] bg-white px-3 py-2 text-sm font-extrabold"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-[#3D8E96] py-3 text-xs font-extrabold text-white disabled:opacity-50"
            >
              {busy ? '전송 중...' : '거래 요청 보내기'}
            </button>
          </form>
        )}

        {/* 도착한 거래 요청 */}
        {isBreakTime && incomingTrades.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-extrabold text-amber-800">📩 우리 팀에 도착한 거래 요청</p>
            {incomingTrades.map((tr) => (
              <div
                key={tr.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-extrabold text-[#232F34]">
                    {tr.fromTeamName} →{' '}
                    {tr.type === 'BUY'
                      ? `${tr.offerPoints}점으로 구매`
                      : `${catalog[tr.offerItemId ?? '']?.name} 교환`}
                  </p>
                  <p className="text-[#5F6F75]">요청: {catalog[tr.requestItemId]?.name}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onAcceptTrade(tr.id)}
                    className="rounded-xl bg-[#3D8E96] px-3 py-2 font-extrabold text-white"
                  >
                    수락
                  </button>
                  <button
                    type="button"
                    onClick={() => onRejectTrade(tr.id)}
                    className="rounded-xl bg-white px-2.5 py-2 font-bold text-rose-500 border border-rose-200"
                  >
                    거절
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 보낸 대기 중 거래 */}
        {isBreakTime && outgoingTrades.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-bold text-[#5F6F75]">⏳ 응답 대기 중인 보낸 요청</p>
            {outgoingTrades.map((tr) => (
              <div key={tr.id} className="rounded-xl bg-[#FDFBF5] px-3 py-2 text-[11px] text-[#5F6F75]">
                {tr.toTeamName}에게 [{catalog[tr.requestItemId]?.name}] 요청 중...
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
