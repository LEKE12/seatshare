'use client';

import { Button, Card } from '@/components/ui';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto w-full max-w-md px-4 py-8">
      <Card>
        <h1 className="text-xl font-bold">Something went wrong.</h1>
        <p className="mt-1 text-sm text-muted">Please try again. If it keeps happening, come back in a few minutes.</p>
        <Button onClick={reset} full className="mt-4">Try again</Button>
      </Card>
    </main>
  );
}
