const KM_PER_MILE = 1.609344;
const distanceFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const tenths = Math.floor(safe * 10 + 1e-6);
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  const whole = Math.floor(rest / 10);
  return `${minutes}:${String(whole).padStart(2, '0')}.${rest % 10}`;
}

export function formatDistance(km: number, units: 'km' | 'mi'): string {
  const safe = Number.isFinite(km) && km > 0 ? km : 0;
  const value = units === 'mi' ? safe / KM_PER_MILE : safe;
  return `${distanceFormat.format(value)} ${units}`;
}

export function flagEmoji(countryCode: string | undefined): string {
  if (!countryCode || !/^[A-Za-z]{2}$/.test(countryCode)) {
    return '';
  }
  const base = 0x1f1e6;
  const upper = countryCode.toUpperCase();
  return String.fromCodePoint(base + upper.charCodeAt(0) - 65, base + upper.charCodeAt(1) - 65);
}

export function formatCoordinates(lat: number, lng: number): string {
  const latLabel = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
  const lngLabel = `${Math.abs(lng).toFixed(2)}°${lng >= 0 ? 'E' : 'W'}`;
  return `${latLabel} ${lngLabel}`;
}
