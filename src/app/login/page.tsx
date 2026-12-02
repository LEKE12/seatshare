'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createBrowserSupabase } from '@/lib/supabase/browser';
import { normalizeNigerianPhone } from '@/lib/phone';

function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/profile';
}

function LoginForm() {
  const next = safeNext(useSearchParams().get('next'));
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

  const input = 'mt-1 w-full rounded border border-gray-300 p-3 text-lg';
  const button = 'mt-4 w-full rounded bg-black p-3 text-white disabled:opacity-50';

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="text-2xl font-semibold">SeatShare</h1>
      <p className="mt-1 text-gray-600">Log in with your phone number</p>
      {phone === null ? (
        <form onSubmit={sendCode} className="mt-6">
          <label htmlFor="phone">Phone number</label>
          <input id="phone" type="tel" inputMode="tel" autoComplete="tel" className={input}
            value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} placeholder="0803 123 4567" />
          <button type="submit" disabled={busy} className={button}>Send code</button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-6">
          <p className="mb-2 text-sm text-gray-600">We sent a 6-digit code to {phone}</p>
          <label htmlFor="code">6-digit code</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={input}
            value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" disabled={busy} className={button}>Log in</button>
          <button type="button" className="mt-2 w-full text-sm text-gray-600 underline"
            onClick={() => { setPhone(null); setCode(''); setError(null); }}>Use a different number</button>
        </form>
      )}
      {error && <p role="alert" className="mt-4 text-red-700">{error}</p>}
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
