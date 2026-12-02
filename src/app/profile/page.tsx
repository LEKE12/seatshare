import { requireUser } from '@/lib/auth/guards';

// Placeholder: replaced by the real profile page in a later task.
export default async function ProfilePage() {
  const { phone } = await requireUser();
  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Your profile</h1>
      <p className="mt-2 text-gray-600">Signed in as {phone}</p>
    </main>
  );
}
