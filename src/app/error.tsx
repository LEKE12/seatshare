'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-col items-start p-6">
      <h1 className="text-2xl font-semibold">Something went wrong.</h1>
      <button onClick={reset} className="mt-4 w-full rounded bg-black p-3 text-white">Try again</button>
    </main>
  );
}
