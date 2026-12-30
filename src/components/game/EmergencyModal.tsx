'use client';

import { useState } from 'react';
import { formatCountdown } from '@/lib/geo';
import { EmergencyMissionDoc, ItemDoc } from '@/types/game';

interface Props {
  mission: EmergencyMissionDoc | null;
  teamId: string;
  rewardItem?: ItemDoc | null;
  nowMs: number;
  onClaim: (code: string) => Promise<void>;
  onDismiss: () => void;
}

export default function EmergencyModal({
  mission,
  teamId,
  rewardItem,
  nowMs,
  onClaim,
  onDismiss,
}: Props) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!mission || !mission.active) return null;
  const expiresMs = mission.expiresAt?.toMillis?.() ?? 0;
  if (expiresMs <= nowMs) return null;

  const alreadyCleared = (mission.completedTeamIds ?? []).includes(teamId);

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      await onClaim(code);
      setCode('');
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : '인증에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-3xl border-4 border-amber-300 bg-white p-5 text-[#232F34] shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <span className="rounded-full bg-rose-500 px-3 py-1 text-[11px] font-extrabold text-white animate-pulse">
            🚨 긴급 특별 미션
          </span>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-800">
            ⏱ {formatCountdown(expiresMs, nowMs)}
          </span>
        </div>

        <div className="space-y-1.5 text-center">
          <h2 className="text-xl font-extrabold text-[#232F34]">{mission.title}</h2>
          <p className="rounded-2xl bg-[#FDFBF5] border border-[#E8E2D0] p-3.5 text-xs font-semibold leading-relaxed text-[#232F34]">
            {mission.description}
          </p>
        </div>

        <div className="rounded-2xl bg-[#E4F4F6] p-3 text-center text-xs font-bold text-[#3D8E96]">
          🎁 클리어 보상: +{mission.rewardScore}점
          {rewardItem ? ` & ${rewardItem.icon} ${rewardItem.name}` : ''}
        </div>

        {alreadyCleared ? (
          <div className="space-y-2.5 text-center">
            <p className="rounded-2xl bg-emerald-50 py-3 text-xs font-extrabold text-emerald-700">
              ✅ 우리 팀 긴급 미션 클리어 완료!
            </p>
            <button
              type="button"
              onClick={onDismiss}
              className="w-full rounded-2xl bg-[#3D8E96] py-3 text-sm font-extrabold text-white"
            >
              창 닫기
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2.5">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="목사님/운영진 확인 코드 입력"
              required
              className="w-full rounded-2xl border-2 border-[#E8E2D0] bg-[#FDFBF5] px-4 py-3 text-center text-base font-extrabold focus:border-[#3D8E96] focus:outline-none"
            />
            {err && <p className="text-center text-xs font-bold text-rose-600">{err}</p>}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={onDismiss}
                className="rounded-2xl bg-[#F5F1E3] py-3 text-xs font-bold text-[#5F6F75]"
              >
                잠시 접기
              </button>
              <button
                type="submit"
                disabled={submitting || !code.trim()}
                className="col-span-2 rounded-2xl bg-rose-500 py-3 text-sm font-extrabold text-white shadow disabled:opacity-50"
              >
                {submitting ? '확인 중...' : '미션 클리어 인증!'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
