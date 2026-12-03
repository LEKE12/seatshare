import { z } from 'zod';

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  NIN_HASH_SECRET: z.string().min(16),
  IDENTITY_PROVIDER: z.enum(['fake']).default('fake'),
  BANK_RESOLVER: z.enum(['fake']).default('fake'),
  MAPS_PROVIDER: z.enum(['fake']).default('fake'),
  PAYMENT_PROVIDER: z.enum(['fake']).default('fake'),
  NOTIFIER: z.enum(['fake']).default('fake'),
  MAILER: z.enum(['fake']).default('fake'),
  PAYMENT_SECRET_KEY: z.string().min(16),
  APP_URL: z.string().url().default('http://localhost:3000'),
  APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CRON_SECRET: z.string().min(32).optional(),
});

export type Env = z.infer<typeof schema>;

const PROVIDER_KEYS = ['IDENTITY_PROVIDER', 'BANK_RESOLVER', 'MAPS_PROVIDER', 'PAYMENT_PROVIDER', 'NOTIFIER', 'MAILER'] as const;

/** Production must run real providers and have a cron secret. Independent of which real values exist. */
export function assertProductionSafe(e: Env): void {
  if (e.APP_ENV !== 'production') return;
  const fakes = PROVIDER_KEYS.filter((k) => e[k] === 'fake');
  if (fakes.length) throw new Error(`Production cannot use fake providers: ${fakes.join(', ')}`);
  if (!e.CRON_SECRET) throw new Error('Invalid environment: CRON_SECRET is required in production');
}

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const r = schema.safeParse(raw);
  if (!r.success) {
    throw new Error(`Invalid environment: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}. Run 'pnpm db:env' to generate .env.local and .env.test.`);
  }
  if (r.data.APP_ENV === 'production' && !r.data.CRON_SECRET) {
    throw new Error('Invalid environment: CRON_SECRET is required in production');
  }
  assertProductionSafe(r.data);
  return r.data;
}

// NEXT_PUBLIC_* values must be referenced literally so Next can inline them in the browser bundle.
export const env: Env = parseEnv({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  NIN_HASH_SECRET: process.env.NIN_HASH_SECRET,
  IDENTITY_PROVIDER: process.env.IDENTITY_PROVIDER,
  BANK_RESOLVER: process.env.BANK_RESOLVER,
  MAPS_PROVIDER: process.env.MAPS_PROVIDER,
  PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
  NOTIFIER: process.env.NOTIFIER,
  MAILER: process.env.MAILER,
  PAYMENT_SECRET_KEY: process.env.PAYMENT_SECRET_KEY,
  APP_URL: process.env.APP_URL,
  APP_ENV: process.env.APP_ENV,
  CRON_SECRET: process.env.CRON_SECRET,
});

export function isDevToolsEnabled(): boolean {
  return env.APP_ENV !== 'production';
}


