import { LAGOS_PLACES } from '@/features/maps/places';

export type Area = { id: string; name: string; lat: number; lng: number };

export const OTHER_AREA = 'Other';
export const AREA_RADIUS_M = 4000;

const place = (id: string) => {
  const p = LAGOS_PLACES.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown place ${id}`);
  return { lat: p.lat, lng: p.lng };
};

export const AREAS: readonly Area[] = [
  { id: 'ikeja', name: 'Ikeja', ...place('ikeja') },
  { id: 'maryland', name: 'Maryland', ...place('maryland') },
  { id: 'gbagada', name: 'Gbagada', ...place('gbagada-2') },
  { id: 'oshodi', name: 'Oshodi', ...place('oshodi') },
  { id: 'yaba', name: 'Yaba', ...place('yaba') },
  { id: 'surulere', name: 'Surulere', ...place('surulere') },
  { id: 'obalende', name: 'Obalende', ...place('obalende') },
  { id: 'marina', name: 'Marina', ...place('marina') },
  { id: 'ikoyi', name: 'Ikoyi', ...place('ikoyi') },
  { id: 'vi', name: 'Victoria Island', ...place('vi') },
  { id: 'lekki-1', name: 'Lekki Phase 1', ...place('lekki-1') },
  { id: 'ajah', name: 'Ajah', ...place('ajah') },
  { id: 'ikorodu', name: 'Ikorodu', ...place('ikorodu') },
  { id: 'festac', name: 'Festac', ...place('festac') },
  { id: 'magodo', name: 'Magodo', ...place('magodo') },
  { id: 'ojota', name: 'Ojota', lat: 6.5833, lng: 3.3833 },
  { id: 'ketu', name: 'Ketu', lat: 6.5964, lng: 3.3919 },
  { id: 'lekki-chevron', name: 'Lekki–Chevron', lat: 6.442, lng: 3.523 },
  { id: 'apapa', name: 'Apapa', lat: 6.4489, lng: 3.3589 },
];

const EARTH_RADIUS_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** The nearest area's name within AREA_RADIUS_M, else OTHER_AREA. On a tie the first listed area wins. */
export function areaFor(lat: number, lng: number): string {
  let best: string = OTHER_AREA;
  let bestD = Infinity;
  for (const a of AREAS) {
    const d = haversineM(lat, lng, a.lat, a.lng);
    if (d <= AREA_RADIUS_M && d < bestD) {
      best = a.name;
      bestD = d;
    }
  }
  return best;
}
