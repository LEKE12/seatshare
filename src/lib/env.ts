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
});

export type Env = z.infer<typeof schema>;

// NEXT_PUBLIC_* values must be referenced literally so Next can inline them in the browser bundle.
const parsed = schema.safeParse({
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
});

if (!parsed.success) {
  throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}. Run 'pnpm db:env' to generate .env.local and .env.test.`);
}

export const env: Env = parsed.data;
