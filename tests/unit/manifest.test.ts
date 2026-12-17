import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import manifest from '@/app/manifest';

describe('manifest', () => {
  const m = manifest();
  it('describes an installable standalone app', () => {
    expect(m).toMatchObject({
      name: 'SeatShare',
      short_name: 'SeatShare',
      description: 'Share rides to work across Lagos.',
      start_url: '/search',
      display: 'standalone',
      background_color: '#f6f8f7',
      theme_color: '#0e5e4a',
    });
  });
  it('lists any and maskable PNG icons that exist in public/', () => {
    const icons = m.icons ?? [];
    expect(icons.map((i) => [i.sizes, i.purpose])).toEqual([
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ]);
    for (const i of icons) {
      expect(i.type).toBe('image/png');
      expect(fs.existsSync(path.join(process.cwd(), 'public', i.src))).toBe(true);
    }
    expect(fs.existsSync(path.join(process.cwd(), 'public/apple-touch-icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), 'public/icon.svg'))).toBe(true);
  });
});
