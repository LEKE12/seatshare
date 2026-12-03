import { describe, expect, it } from 'vitest';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { LAGOS_PLACES } from '@/features/maps/places';

const p = new FakeMapsProvider();
const pt = (id: string) => LAGOS_PLACES.find((x) => x.id === id)!;

describe('FakeMapsProvider', () => {
  it('searches by name', async () => {
    expect((await p.searchPlaces('gba')).map((x) => x.id)).toEqual(['gbagada-2']);
    expect((await p.searchPlaces('  IKEJA ')).map((x) => x.id)).toEqual(['ikeja']);
    expect(await p.searchPlaces('')).toEqual([]);
    expect((await p.searchPlaces('a')).length).toBeLessThanOrEqual(8);
  });
  it('search gives id and name only, like the Google autocomplete (coordinates come from getPlace)', async () => {
    expect(await p.searchPlaces('gba')).toEqual([{ id: 'gbagada-2', name: 'Gbagada Phase 2' }]);
  });
  it('getPlace', async () => {
    expect((await p.getPlace('yaba'))?.name).toBe('Yaba (Sabo)');
    expect(await p.getPlace('nope')).toBeNull();
    expect(await p.getPlace('constructor')).toBeNull();
    expect(await p.getPlace('__proto__')).toBeNull();
  });
  it('routes', async () => {
    const legs = await p.route([pt('ikeja'), pt('obalende')]);
    expect(legs).toHaveLength(1);
    const { distanceM, durationS } = legs[0];
    expect(distanceM).toBeGreaterThan(22_000);
    expect(distanceM).toBeLessThan(25_000);
    expect(durationS).toBe(Math.round(distanceM / (20000 / 3600)));
    expect(await p.route([pt('ikeja'), pt('yaba'), pt('obalende')])).toHaveLength(2);
    expect(await p.route([pt('ikeja')])).toEqual([]);
  });
});
