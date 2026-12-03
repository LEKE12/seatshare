import { Button, EmptyState } from '@/components/ui';

export default function TripNotFound() {
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <EmptyState title="This ride isn't available." action={<Button href="/search">Find a ride</Button>}>
        It may be full, have left, or be open to company staff only.
      </EmptyState>
    </main>
  );
}
