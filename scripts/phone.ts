import { existsSync } from 'node:fs';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import qrcode from 'qrcode-terminal';
import { chooseCloudflared, parseTunnelUrl, phoneEnv, refuseReason } from './phone-core';
import { loadEnvLocal } from './env-file';

const SUPABASE_LOCAL = 'http://127.0.0.1:54321';
const APP_LOCAL = 'http://localhost:3000';
const TUNNEL_TIMEOUT_MS = 60_000;

const children: ChildProcess[] = [];
let stopping = false;

function killChildren(): void {
  for (const c of children) if (c.exitCode === null && !c.killed) c.kill('SIGTERM');
}

function stop(code: number): never {
  if (!stopping) {
    stopping = true;
    killChildren();
  }
  process.exit(code);
}

async function databaseIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_LOCAL}/auth/v1/health`, { signal: AbortSignal.timeout(5000) });
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Returns the cloudflared command to run, or null if there is none. Each step is tried at most once. */
async function ensureCloudflared(): Promise<string | null> {
  const onPath = () => spawnSync('cloudflared', ['--version'], { stdio: 'ignore' }).status === 0;
  let bin: string | undefined;
  let installTried = false;
  try {
    // Imported lazily: pnpm skips dependency install scripts, so the binary is fetched here on first use.
    const pkg = await import('cloudflared');
    bin = pkg.bin;
    if (chooseCloudflared({ binExists: existsSync(bin), installTried, onPath: false }) === 'install') {
      installTried = true;
      await pkg.install(bin);
    }
  } catch {
    installTried = true;
  }
  const choice = chooseCloudflared({
    binExists: bin !== undefined && existsSync(bin),
    installTried: true,
    onPath: onPath(),
  });
  if (choice === 'package') return bin!;
  if (choice === 'path') return 'cloudflared';
  console.error("Install Cloudflare's tunnel: brew install cloudflared");
  return null;
}

function openTunnel(cmd: string, target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, ['tunnel', '--url', target], { stdio: ['ignore', 'ignore', 'pipe'] });
    children.push(child);
    let buffer = '';
    let found = false;
    let lastLine = '';
    child.stderr!.on('data', (chunk: Buffer) => {
      if (found) return;
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) lastLine = line.trim();
        const url = parseTunnelUrl(line);
        if (url) {
          found = true;
          resolve(url);
          return;
        }
      }
    });
    child.on('error', reject);
    child.on('exit', () => {
      if (!found) reject(new Error(`The tunnel to ${target} stopped before it got an address.${lastLine ? ` Last message: ${lastLine}` : ''}`));
      else stop(1);
    });
  });
}

async function main(): Promise<void> {
  // APP_ENV is normally set in .env.local, so load it before checking (real environment variables still win).
  loadEnvLocal();
  const refusal = refuseReason(process.env);
  if (refusal) {
    console.error(refusal);
    stop(1);
  }
  if (!(await databaseIsUp())) {
    console.error('Start the database first: pnpm db:start');
    stop(1);
  }
  const cmd = await ensureCloudflared();
  if (!cmd) stop(1);

  console.log('Opening secure tunnels (this takes a few seconds)...');
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The tunnels did not start within 60 seconds. Check your internet connection and try again.')),
      TUNNEL_TIMEOUT_MS,
    );
  });
  let appUrl: string;
  let supabaseUrl: string;
  try {
    [appUrl, supabaseUrl] = await Promise.race([
      Promise.all([openTunnel(cmd!, APP_LOCAL), openTunnel(cmd!, SUPABASE_LOCAL)]),
      timeout,
    ]);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    stop(1);
  } finally {
    clearTimeout(timer);
  }

  // Pinned to 3000 (where the tunnel points): fails fast instead of moving to another port.
  const dev = spawn('pnpm', ['dev', '--port', '3000'], { stdio: 'inherit', env: phoneEnv(process.env, appUrl, supabaseUrl) });
  children.push(dev);
  dev.on('error', (e) => {
    console.error(`Could not start the app: ${e.message}`);
    stop(1);
  });
  dev.on('exit', () => stop(0));

  console.log(`\nOpen on your phone: ${appUrl}\n`);
  qrcode.generate(appUrl, { small: true });
  console.log('\nLog in with a test number (0800 000 0001–0006), code 123456. Press Ctrl+C to stop.');
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
process.on('SIGHUP', () => stop(0));
// Last resort for any other way out (uncaught error, normal exit): never leave a tunnel or the dev server running.
process.on('exit', killChildren);
main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  stop(1);
});
