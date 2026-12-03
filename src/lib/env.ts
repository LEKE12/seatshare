import { z } from 'zod';

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  NIN_HASH_SECRET: z.string().min(16),
  IDENTITY_PROVIDER: z.enum(['fake', 'prembly']).default('fake'),
  BANK_RESOLVER: z.enum(['fake', 'paystack']).default('fake'),
  MAPS_PROVIDER: z.enum(['fake', 'google']).default('fake'),
  PAYMENT_PROVIDER: z.enum(['fake', 'paystack']).default('fake'),
  NOTIFIER: z.enum(['fake', 'live']).default('fake'),
  MAILER: z.enum(['fake', 'resend']).default('fake'),
  PAYMENT_SECRET_KEY: z.string().min(16),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  APP_URL: z.string().url().default('http://localhost:3000'),
  APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CRON_SECRET: z.string().min(32).optional(),
  TERMII_API_KEY: z.string().min(1).optional(),
  TERMII_SENDER_ID: z.string().min(1).optional(),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().startsWith('mailto:').optional(),
  // Supabase "Send SMS" auth hook secret, Standard Webhooks format (the format the Supabase CLI enforces).
  SUPABASE_SMS_HOOK_SECRET: z.string().regex(/^v1,whsec_[A-Za-z0-9+/=]{32,88}$/).optional(),
  PREMBLY_API_KEY: z.string().min(1).optional(),
  PREMBLY_APP_ID: z.string().min(1).optional(),
  PREMBLY_BASE_URL: z.string().url().default('https://api.prembly.com'),
  RESEND_API_KEY: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).optional(),
  GOOGLE_MAPS_SERVER_KEY: z.string().min(1).optional(),
  // Restrict this key by HTTP referrer in Google Cloud; StaticMap renders nothing without it.
  NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY: z.string().min(1).optional(),
}).superRefine((e, ctx) => {
  // A real provider's secret is required only when its enum selects it.
  if ((e.PAYMENT_PROVIDER === 'paystack' || e.BANK_RESOLVER === 'paystack') && !e.PAYSTACK_SECRET_KEY?.startsWith('sk_')) {
    ctx.addIssue({ code: 'custom', path: ['PAYSTACK_SECRET_KEY'], message: 'PAYSTACK_SECRET_KEY (sk_...) is required when Paystack is selected' });
  }
  const need = (keys: readonly (keyof typeof e)[], when: string) => {
    for (const k of keys) if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: `${k} is required when ${when}` });
  };
  if (e.NOTIFIER === 'live') {
    need(['TERMII_API_KEY', 'TERMII_SENDER_ID', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'SUPABASE_SMS_HOOK_SECRET'], 'NOTIFIER=live');
  }
  if (e.MAPS_PROVIDER === 'google') need(['GOOGLE_MAPS_SERVER_KEY'], 'MAPS_PROVIDER=google');
  if (e.IDENTITY_PROVIDER === 'prembly') need(['PREMBLY_API_KEY', 'PREMBLY_APP_ID'], 'IDENTITY_PROVIDER=prembly');
  if (e.MAILER === 'resend') need(['RESEND_API_KEY', 'MAIL_FROM'], 'MAILER=resend');
});

export type Env = z.infer<typeof schema>;

const PROVIDER_KEYS = ['IDENTITY_PROVIDER', 'BANK_RESOLVER', 'MAPS_PROVIDER', 'PAYMENT_PROVIDER', 'NOTIFIER', 'MAILER'] as const;

/** Production must run real providers and have a cron secret. Independent of which real values exist. */
export function assertProductionSafe(e: Env): void {
  if (e.APP_ENV !== 'production') return;
  const problems: string[] = [];
  const fakes = PROVIDER_KEYS.filter((k) => e[k] === 'fake');
  if (fakes.length) problems.push(`Production cannot use fake providers: ${fakes.join(', ')}`);
  if (!e.CRON_SECRET) problems.push('CRON_SECRET is required in production');
  if (problems.length) throw new Error(problems.join('; '));
}

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const r = schema.safeParse(raw);
  if (!r.success) {
    throw new Error(`Invalid environment: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}. Run 'pnpm db:env' to generate .env.local and .env.test.`);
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
  PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY,
  APP_URL: process.env.APP_URL,
  APP_ENV: process.env.APP_ENV,
  CRON_SECRET: process.env.CRON_SECRET,
  TERMII_API_KEY: process.env.TERMII_API_KEY,
  TERMII_SENDER_ID: process.env.TERMII_SENDER_ID,
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  SUPABASE_SMS_HOOK_SECRET: process.env.SUPABASE_SMS_HOOK_SECRET,
  PREMBLY_API_KEY: process.env.PREMBLY_API_KEY,
  PREMBLY_APP_ID: process.env.PREMBLY_APP_ID,
  PREMBLY_BASE_URL: process.env.PREMBLY_BASE_URL,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  MAIL_FROM: process.env.MAIL_FROM,
  GOOGLE_MAPS_SERVER_KEY: process.env.GOOGLE_MAPS_SERVER_KEY,
  NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY: process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY,
});

/** The key payment webhooks are signed with: Paystack signs with the secret key; the fake provider uses PAYMENT_SECRET_KEY. */
export function webhookSecret(e: Pick<Env, 'PAYMENT_PROVIDER' | 'PAYMENT_SECRET_KEY' | 'PAYSTACK_SECRET_KEY'> = env): string {
  return e.PAYMENT_PROVIDER === 'paystack' ? e.PAYSTACK_SECRET_KEY! : e.PAYMENT_SECRET_KEY;
}

export function isDevToolsEnabled(e: Pick<Env, 'APP_ENV'> = env): boolean {
  return e.APP_ENV !== 'production';
}
