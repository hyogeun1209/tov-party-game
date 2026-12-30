const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculateBearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function getRelativeAngleDeg(targetBearing: number, deviceHeading: number): number {
  return ((targetBearing - deviceHeading + 540) % 360) - 180;
}

export function formatApproxDistance(meters: number, radiusMeters = 20) {
  const isNearby = meters <= radiusMeters;
  if (meters < 10) return { label: '바로 코앞 (10m 이내)', isNearby };
  if (meters < 30) return { label: `약 ${Math.round(meters / 5) * 5}m`, isNearby };
  return { label: `약 ${Math.round(meters / 10) * 10}m`, isNearby };
}

export function formatCountdown(targetMs: number | null | undefined, nowMs: number): string {
  if (!targetMs || targetMs <= nowMs) return '00:00';
  const totalSec = Math.ceil((targetMs - nowMs) / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
