import { describe, expect, it } from 'vitest';
import { AREAS, AREA_RADIUS_M, OTHER_AREA, areaFor } from '@/features/metrics/areas';
import { LAGOS_PLACES } from '@/features/maps/places';

const M_PER_DEG_LAT = 111_195; // matches the haversine's 6,371 km earth radius

describe('areaFor', () => {
  it('maps every LAGOS_PLACES point to an area', () => {
    for (const p of LAGOS_PLACES) expect(areaFor(p.lat, p.lng), p.name).not.toBe(OTHER_AREA);
  });

  it('maps known points', () => {
    expect(areaFor(6.556, 3.388)).toBe('Gbagada');
    expect(areaFor(6.4517, 3.3896)).toBe('Marina');
    expect(areaFor(6.43, 3.421)).toBe('Victoria Island');
  });

  it('maps Ibadan to Other', () => {
    expect(areaFor(7.3775, 3.947)).toBe(OTHER_AREA);
  });

  it('applies the 4 km radius', () => {
    const ajah = AREAS.find((a) => a.name === 'Ajah')!;
    expect(AREA_RADIUS_M).toBe(4000);
    expect(areaFor(ajah.lat + 3900 / M_PER_DEG_LAT, ajah.lng)).toBe('Ajah');
    expect(areaFor(ajah.lat + 4100 / M_PER_DEG_LAT, ajah.lng)).toBe(OTHER_AREA);
  });

  it('has 15 to 22 uniquely named areas', () => {
    expect(AREAS.length).toBeGreaterThanOrEqual(15);
    expect(AREAS.length).toBeLessThanOrEqual(22);
    expect(new Set(AREAS.map((a) => a.name)).size).toBe(AREAS.length);
  });
});
