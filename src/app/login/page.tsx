'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createBrowserSupabase } from '@/lib/supabase/browser';
import { normalizeNigerianPhone } from '@/lib/phone';
import { safeNextPath } from '@/lib/safe-next';
import { Button, Card, Logo, fieldClass, labelClass } from '@/components/ui';

function LoginForm() {
  const next = safeNextPath(useSearchParams().get('next'));
  const [phoneInput, setPhoneInput] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const normalized = normalizeNigerianPhone(phoneInput);
    if (!normalized) {
      setError('Enter a Nigerian mobile number, e.g. 0803 123 4567');
      return;
    }
    setBusy(true);
    const { error: err } = await createBrowserSupabase().auth.signInWithOtp({ phone: normalized });
    setBusy(false);
    if (err) setError('Could not send the code. Please try again.');
    else setPhone(normalized);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!phone) return;
    setError(null);
    setBusy(true);
    const { error: err } = await createBrowserSupabase().auth.verifyOtp({ phone, token: code.trim(), type: 'sms' });
    if (err) {
      setBusy(false);
      setError('That code is not right or has expired.');
      return;
    }
    window.location.assign(next);
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <div className="mb-6 flex justify-center text-3xl"><Logo /></div>
      <Card className="p-5">
        <h1 className="text-xl font-bold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-muted">Log in with your phone number</p>
        {phone === null ? (
          <form onSubmit={sendCode} className="mt-5">
            <label htmlFor="phone" className={labelClass}>Phone number</label>
            <input id="phone" type="tel" inputMode="tel" autoComplete="tel" className={fieldClass}
              value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} placeholder="0803 123 4567" />
            <Button type="submit" full disabled={busy} className="mt-4">Send code</Button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-5">
            <p className="mb-3 text-sm text-muted">We sent a 6-digit code to {phone}</p>
            <label htmlFor="code" className={labelClass}>6-digit code</label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${fieldClass} text-lg tracking-widest`}
              value={code} onChange={(e) => setCode(e.target.value)} />
            <Button type="submit" full disabled={busy} className="mt-4">Log in</Button>
            <Button variant="ghost" full className="mt-2"
              onClick={() => { setPhone(null); setCode(''); setError(null); }}>Use a different number</Button>
          </form>
        )}
        {error && <p role="alert" className="mt-4 text-sm font-medium text-danger">{error}</p>}
      </Card>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
