'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFormStatus } from 'react-dom';
import { Button, labelClass } from '@/components/ui';
import { submitDocument } from '@/features/driver/actions';
import { codeForMessage } from '@/features/driver/messages';
import { resizeToJpeg } from '@/lib/files/resize';

const MAX_SIDE = 1600;
const QUALITY = 0.8;
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const TOO_LARGE_PDF = 'That file is too large (max 4 MB).';
const NOT_PHOTO = 'Please upload a JPG, PNG or WebP photo.';
const NOT_ALLOWED = 'Please upload a JPG, PNG, WebP or PDF file.';

function SubmitButton({ replace }: { replace: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" disabled={pending} className="mt-2 !px-3 !py-2">
      {pending ? 'Uploading…' : replace ? 'Replace' : 'Upload'}
    </Button>
  );
}

export function DocumentForm({ kind, label, pdf, uploaded, inputClass }: {
  kind: string; label: string; pdf: boolean; uploaded: boolean; inputClass: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);

  async function action(formData: FormData) {
    setMessage(null);
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      router.push(`/driver/apply?error=${codeForMessage('Please choose a file.')}&section=documents#documents`);
      return;
    }
    const isPdf = file.type === 'application/pdf';
    const fail = (m: string) => router.push(`/driver/apply?error=${codeForMessage(m)}&section=documents#documents`);
    if (isPdf) {
      if (!pdf) return fail(NOT_PHOTO);
      if (file.size > MAX_PDF_BYTES) return fail(TOO_LARGE_PDF);
    } else {
      try {
        const jpeg = await resizeToJpeg(file, MAX_SIDE, QUALITY);
        formData.set('file', new File([jpeg], `${kind}.jpg`, { type: 'image/jpeg' }));
      } catch {
        return fail(pdf ? NOT_ALLOWED : NOT_PHOTO);
      }
    }
    try {
      await submitDocument(formData);
    } catch (e) {
      // A server-action redirect is not a failure; Next handles it. Anything else is a network/server problem.
      if (e instanceof Error && e.message === 'NEXT_REDIRECT') throw e;
      setMessage('Connection problem, please try again.');
    }
  }

  return (
    <form action={action} className="mt-3 border-t border-line pt-3">
      <input type="hidden" name="kind" value={kind} />
      <label className={`${labelClass} mb-0`}>
        {label} <span className={uploaded ? 'text-brand' : 'text-muted'}>({uploaded ? 'uploaded' : 'missing'})</span>
        <input name="file" type="file" required
          accept={pdf ? 'image/jpeg,image/png,image/webp,application/pdf' : 'image/jpeg,image/png,image/webp'} className={inputClass} />
      </label>
      <SubmitButton replace={uploaded} />
      {message && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{message}</p>}
    </form>
  );
}
