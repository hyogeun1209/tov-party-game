'use client';

import { useEffect, useRef, useState } from 'react';
import { NpcSquadDoc } from '@/types/game';

interface Props {
  open: boolean;
  squads: NpcSquadDoc[];
  onClose: () => void;
  onSubmitCode: (squad: NpcSquadDoc, code: string) => Promise<void>;
}

export default function QrFallbackModal({ open, squads, onClose, onSubmitCode }: Props) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [qrScanning, setQrScanning] = useState(false);
  const scannerRef = useRef<{ stop: () => Promise<void> } | null>(null);

  useEffect(() => {
    if (!open) {
      setCode('');
      setError('');
      stopQrScanner();
    }
    return () => {
      stopQrScanner();
    };
  }, [open]);

  async function stopQrScanner() {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
      } catch {
        // ignore
      }
      scannerRef.current = null;
    }
    setQrScanning(false);
  }

  async function startQrScanner() {
    setError('');
    setQrScanning(true);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const qr = new Html5Qrcode('tov-qr-reader');
      scannerRef.current = qr;
      await qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        async (decodedText) => {
          await stopQrScanner();
          const extracted = decodedText.replace(/[^0-9]/g, '').slice(-4);
          if (extracted.length === 4) {
            await handleVerify(extracted);
          } else {
            setError('QR 코드에서 4자리 NPC 코드를 읽지 못했습니다. 직접 입력해 주세요.');
          }
        },
        () => {}
      );
    } catch {
      setQrScanning(false);
      setError('카메라 QR 스캔을 시작할 수 없습니다. 아래 4자리 코드를 직접 입력해 주세요.');
    }
  }

  async function handleVerify(inputCode: string) {
    setError('');
    const matched = squads.find((sq) => sq.qrToken.trim() === inputCode.trim());
    if (!matched) {
      setError('일치하는 NPC 조 코드가 없습니다. 현장 NPC에게 4자리 코드를 확인하세요.');
      return;
    }
    setLoading(true);
    try {
      await onSubmitCode(matched, inputCode.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '체크인에 실패했습니다.');
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-3xl border border-[#E8E2D0] bg-white p-5 text-[#232F34] shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">📷 현장 QR · 코드 체크인</h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F1E3] text-sm font-bold text-[#5F6F75]"
          >
            ✕
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[#5F6F75]">
          실내이거나 GPS 오차가 클 때, NPC 조가 보여주는 <strong>QR 코드를 스캔</strong>하거나{' '}
          <strong>4자리 체크인 코드</strong>를 입력해 바로 미션에 입장하세요!
        </p>

        {/* QR 스캔 영역 */}
        {qrScanning ? (
          <div className="space-y-2">
            <div id="tov-qr-reader" className="overflow-hidden rounded-2xl border border-[#84CCD3]" />
            <button
              type="button"
              onClick={stopQrScanner}
              className="w-full rounded-xl bg-gray-100 py-2 text-xs font-bold text-gray-600"
            >
              QR 스캔 닫기
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={startQrScanner}
            className="w-full rounded-2xl border-2 border-dashed border-[#84CCD3] bg-[#E4F4F6]/60 py-3 text-xs font-extrabold text-[#3D8E96]"
          >
            📸 카메라로 NPC QR 코드 스캔하기
          </button>
        )}

        {/* 4자리 수동 코드 입력 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleVerify(code);
          }}
          className="space-y-3"
        >
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="4자리 코드 (예: 1001)"
            className="w-full rounded-2xl border-2 border-[#E8E2D0] bg-[#FDFBF5] py-3 text-center text-2xl font-extrabold tracking-[0.4em] focus:border-[#3D8E96] focus:outline-none"
          />
          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-center text-xs font-bold text-rose-600">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading || code.length !== 4}
            className="w-full rounded-2xl bg-[#3D8E96] py-3.5 text-sm font-extrabold text-white shadow disabled:opacity-40"
          >
            {loading ? '확인 중...' : 'NPC 체크인 & 카드 뽑기'}
          </button>
        </form>
      </div>
    </div>
  );
}
