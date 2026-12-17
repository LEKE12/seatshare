import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SeatShare',
    short_name: 'SeatShare',
    description: 'Share rides to work across Lagos.',
    start_url: '/search',
    display: 'standalone',
    background_color: '#f6f8f7',
    theme_color: '#0e5e4a',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
