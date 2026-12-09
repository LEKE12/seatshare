const TUNNEL_URL = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com/;

/** Finds a quick-tunnel address in a line of cloudflared output. The service's own api host is not a tunnel. */
export function parseTunnelUrl(line: string): string | null {
  const m = TUNNEL_URL.exec(line);
  return m && m[1] !== 'api' ? m[0] : null;
}

/** A copy of `base` pointing the app and the browser-side Supabase client at the tunnels. */
export function phoneEnv(base: NodeJS.ProcessEnv, appUrl: string, supabaseUrl: string): NodeJS.ProcessEnv {
  return { ...base, APP_URL: appUrl, NEXT_PUBLIC_SUPABASE_URL: supabaseUrl };
}

/** Why `pnpm phone` must not run here, or null when it may. */
export function refuseReason(env: NodeJS.ProcessEnv): string | null {
  return env.APP_ENV === 'production'
    ? 'pnpm phone is for local testing only and will not run with APP_ENV=production.'
    : null;
}

export type CloudflaredChoice = 'package' | 'install' | 'path' | 'none';

/** Which cloudflared to use: the package's binary if on disk, else try installing once, else the one on PATH, else none. */
export function chooseCloudflared(s: { binExists: boolean; installTried: boolean; onPath: boolean }): CloudflaredChoice {
  if (s.binExists) return 'package';
  if (!s.installTried) return 'install';
  return s.onPath ? 'path' : 'none';
}
