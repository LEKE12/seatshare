'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { submitVerification } from '@/features/identity/actions';
import { resizeToJpeg } from '@/lib/files/resize';
import { Button, fieldClass, labelClass } from '@/components/ui';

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
    <form onSubmit={onSubmit} className="mt-5">
      <label htmlFor="nin" className={labelClass}>NIN (11 digits)</label>
      <input id="nin" inputMode="numeric" maxLength={11} autoComplete="off"
        className={fieldClass}
        value={nin} onChange={(e) => setNin(e.target.value.replace(/\D/g, ''))} />
      <label htmlFor="selfie" className={`${labelClass} mt-4`}>Selfie</label>
      <input id="selfie" type="file" accept="image/*" capture="user" className="w-full rounded-xl border border-dashed border-line bg-page p-3 text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:font-semibold file:text-brand"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Button type="submit" full disabled={busy} className="mt-5">
        {busy ? 'Checking…' : 'Verify'}
      </Button>
      {message && <p role="alert" className="mt-4 text-sm font-medium text-danger">{message}</p>}
    </form>
  );
}
