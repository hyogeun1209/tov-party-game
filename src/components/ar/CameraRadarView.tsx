'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateBearingDeg,
  calculateDistanceMeters,
  formatApproxDistance,
  formatCountdown,
  getRelativeAngleDeg,
} from '@/lib/geo';
import { NpcSquadDoc } from '@/types/game';

interface Props {
  squads: NpcSquadDoc[];
  myTeamId: string;
  proximityRadius: number;
  nowMs: number;
  onCheckInClick: (squad: NpcSquadDoc) => void;
  onOpenQrFallback: () => void;
}

type OrientationEventWithCompass = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
};

export default function CameraRadarView({
  squads,
  myTeamId,
  proximityRadius,
  nowMs,
  onCheckInClick,
  onOpenQrFallback,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraOk, setCameraOk] = useState(false);
  const [sensorReady, setSensorReady] = useState(false);
  const [needsIosSensorBtn, setNeedsIosSensorBtn] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [heading, setHeading] = useState<number>(0);
  const [selectedId, setSelectedId] = useState<string>('');

  const activeSelectedId = selectedId || squads[0]?.id || '';

  // 1. 후면 카메라(WebRTC) 연결 (권한 거부 시 2D 레이더 폴백)
  useEffect(() => {
    let stream: MediaStream | null = null;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          setCameraOk(true);
        }
      } catch {
        setCameraOk(false);
      }
    })();
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);

  // 2. GPS + 나침반 센서 연결
  useEffect(() => {
    const orientCleanup: Array<() => void> = [];

    const bindOrientation = () => {
      const handler: EventListener = (ev) => {
        const e = ev as OrientationEventWithCompass;
        const h =
          typeof e.webkitCompassHeading === 'number'
            ? e.webkitCompassHeading
            : typeof e.alpha === 'number'
            ? (360 - e.alpha) % 360
            : null;
        if (h !== null && !Number.isNaN(h)) {
          setHeading(h);
          setSensorReady(true);
        }
      };
      window.addEventListener('deviceorientationabsolute', handler, true);
      window.addEventListener('deviceorientation', handler, true);
      orientCleanup.push(() => {
        window.removeEventListener('deviceorientationabsolute', handler, true);
        window.removeEventListener('deviceorientation', handler, true);
      });
    };

    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })
        .requestPermission === 'function'
    ) {
      queueMicrotask(() => setNeedsIosSensorBtn(true));
    } else {
      bindOrientation();
    }

    let watchId: number | null = null;
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
      );
    }

    return () => {
      orientCleanup.forEach((fn) => fn());
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  async function requestIosSensors() {
    try {
      const req = (
        DeviceOrientationEvent as unknown as { requestPermission: () => Promise<string> }
      ).requestPermission;
      const res = await req();
      if (res === 'granted') {
        const handler: EventListener = (ev) => {
          const e = ev as OrientationEventWithCompass;
          const h = typeof e.webkitCompassHeading === 'number' ? e.webkitCompassHeading : 0;
          setHeading(h);
          setSensorReady(true);
        };
        window.addEventListener('deviceorientation', handler, true);
      }
    } catch {
      // ignore
    } finally {
      setNeedsIosSensorBtn(false);
    }
  }

  const trackedList = useMemo(() => {
    return squads.map((sq) => {
      const teamCooldownTs = myTeamId ? sq.teamCooldowns?.[myTeamId] : null;
      const cooldownMs = teamCooldownTs ? teamCooldownTs.toMillis() : 0;
      const isCooling = cooldownMs > nowMs;
      if (!coords) {
        return {
          sq,
          distance: null as number | null,
          relAngle: 0,
          isNearby: false,
          label: 'GPS 대기 중',
          isCooling,
          cooldownText: formatCountdown(cooldownMs, nowMs),
        };
      }
      const dist = calculateDistanceMeters(coords.lat, coords.lng, sq.location.lat, sq.location.lng);
      const bearing = calculateBearingDeg(coords.lat, coords.lng, sq.location.lat, sq.location.lng);
      const relAngle = getRelativeAngleDeg(bearing, heading);
      const { label, isNearby } = formatApproxDistance(dist, proximityRadius);
      return {
        sq,
        distance: dist,
        relAngle,
        isNearby,
        label,
        isCooling,
        cooldownText: formatCountdown(cooldownMs, nowMs),
      };
    });
  }, [squads, myTeamId, coords, heading, proximityRadius, nowMs]);

  const target = trackedList.find((t) => t.sq.id === activeSelectedId) ?? trackedList[0];
  const nearbySquad = trackedList.find((t) => t.isNearby && !t.isCooling);

  return (
    <div className="relative h-[66dvh] min-h-[470px] w-full overflow-hidden rounded-3xl bg-[#16343B] text-white shadow-lg">
      {cameraOk ? (
        <video ref={videoRef} autoPlay playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(61,142,150,0.45), rgba(16,36,42,0.98) 72%)',
          }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/15 to-black/75" />

      {/* 상단 NPC 조 선택 탭 & 근접 알림 */}
      <div className="relative z-10 space-y-2 p-3.5">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {trackedList.map(({ sq, isNearby, isCooling }) => (
            <button
              key={sq.id}
              type="button"
              onClick={() => setSelectedId(sq.id)}
              className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-extrabold transition ${
                target?.sq.id === sq.id
                  ? 'bg-[#84CCD3] text-[#16343B]'
                  : 'border border-white/25 bg-black/50 text-white'
              }`}
            >
              {sq.name.split('(')[0].trim()} {isNearby ? '📍' : isCooling ? '⏳' : sq.status === 'IN_MATCH' ? '🎮' : ''}
            </button>
          ))}
        </div>

        {/* 반경 접근 시 근접 알림 */}
        {nearbySquad && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-300 px-4 py-3 text-[#232F34] shadow-lg">
            <span className="text-xs font-extrabold sm:text-sm">
              🎉 주변에 NPC가 있습니다! ({nearbySquad.sq.name})
            </span>
            <button
              type="button"
              onClick={() => onCheckInClick(nearbySquad.sq)}
              className="shrink-0 rounded-xl bg-[#232F34] px-3 py-1.5 text-xs font-extrabold text-white"
            >
              발견 체크인
            </button>
          </div>
        )}

        {needsIosSensorBtn && (
          <button
            type="button"
            onClick={requestIosSensors}
            className="w-full rounded-xl bg-white/95 py-2.5 text-xs font-extrabold text-[#3D8E96] shadow"
          >
            🧭 iPhone 나침반 방향 센서 켜기
          </button>
        )}
      </div>

      {/* 중앙 AR 방향 화살표 + 상태 표시 */}
      {target && (
        <div className="relative z-10 flex h-[54%] flex-col items-center justify-center px-6 text-center">
          <div className="relative flex h-48 w-48 items-center justify-center rounded-full border-2 border-dashed border-[#84CCD3]/65 bg-black/30 backdrop-blur-sm">
            <div
              className="absolute inset-0 flex items-start justify-center transition-transform duration-150"
              style={{ transform: `rotate(${target.relAngle}deg)` }}
            >
              <div className="-mt-3.5 text-4xl text-[#84CCD3] drop-shadow-[0_0_12px_rgba(132,204,211,0.95)]">
                ▲
              </div>
            </div>
            <div className="px-3">
              <p className="text-xl font-extrabold">{target.label}</p>
              <p className="mt-1 text-xs font-bold text-[#E4F4F6]">{target.sq.name}</p>
              <p className="mt-0.5 text-[11px] text-white/80">{target.sq.location.hintText}</p>
              {target.isCooling && (
                <span className="mt-1.5 inline-block rounded-full bg-amber-400/90 px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#232F34]">
                  ⏳ 우리 팀 쿨타임 {target.cooldownText}
                </span>
              )}
              {target.sq.status === 'IN_MATCH' && (
                <span className="mt-1.5 inline-block rounded-full bg-rose-500/90 px-2.5 py-0.5 text-[10.5px] font-extrabold text-white">
                  🎮 다른 팀 진행 중
                </span>
              )}
            </div>
          </div>

          {!sensorReady && (
            <p className="mt-3 rounded-full bg-black/50 px-3 py-1 text-[11px] text-white/85">
              실내이거나 센서가 안 잡힐 땐 아래 [현장 QR · 코드 체크인]을 눌러주세요
            </p>
          )}
        </div>
      )}

      {/* 하단 대형 터치 버튼 */}
      <div className="absolute inset-x-0 bottom-0 z-10 grid grid-cols-2 gap-2.5 p-4">
        <button
          type="button"
          onClick={onOpenQrFallback}
          className="rounded-2xl bg-white py-3.5 text-xs font-extrabold text-[#232F34] shadow-md active:scale-95 sm:text-sm"
        >
          📷 현장 QR · 코드 체크인
        </button>
        <button
          type="button"
          disabled={!target || !target.isNearby || target.isCooling}
          onClick={() => target && onCheckInClick(target.sq)}
          className="rounded-2xl bg-[#84CCD3] py-3.5 text-xs font-extrabold text-[#16343B] shadow-md active:scale-95 disabled:bg-white/25 disabled:text-white/65 sm:text-sm"
        >
          {target?.isCooling
            ? `쿨타임 ${target.cooldownText}`
            : target?.isNearby
            ? '✨ NPC 미션 시작'
            : '접근 대기 중'}
        </button>
      </div>
    </div>
  );
}
