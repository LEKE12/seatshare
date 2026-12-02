'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { submitVerification } from '@/features/identity/actions';
import { resizeToJpeg } from '@/lib/files/resize';

const MAX_SIDE = 1024;

export function VerifyForm() {
  const router = useRouter();
  const [nin, setNin] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!file) {
      setMessage('Please take a clear selfie.');
      return;
    }
    setBusy(true);
    let jpeg: Blob;
    try {
      jpeg = await resizeToJpeg(file, MAX_SIDE, 0.85);
    } catch {
      setMessage('Please take a clear selfie.');
      setBusy(false);
      return;
    }
    try {
      const fd = new FormData();
      fd.set('nin', nin);
      fd.set('selfie', new File([jpeg], 'selfie.jpg', { type: 'image/jpeg' }));
      const outcome = await submitVerification(fd);
      if (outcome.status === 'verified') {
        router.push('/profile');
        router.refresh();
        return;
      }
      setMessage(outcome.message);
    } catch {
      setMessage('Connection problem, please try again.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} className="mt-6">
      <label htmlFor="nin">NIN (11 digits)</label>
      <input id="nin" inputMode="numeric" maxLength={11} autoComplete="off"
        className="mt-1 w-full rounded border border-gray-300 p-3 text-lg"
        value={nin} onChange={(e) => setNin(e.target.value.replace(/\D/g, ''))} />
      <label htmlFor="selfie" className="mt-4 block">Selfie</label>
      <input id="selfie" type="file" accept="image/*" capture="user" className="mt-1 w-full"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <button type="submit" disabled={busy} className="mt-4 w-full rounded bg-black p-3 text-white disabled:opacity-50">
        {busy ? 'Checking…' : 'Verify'}
      </button>
      {message && <p role="alert" className="mt-4 text-red-700">{message}</p>}
    </form>
  );
}
