import { requireAdmin } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { lagosDate, lagosTime } from "@/lib/time/lagos";
import { listFlaggedSenders } from "@/features/chat/chat";

export const dynamic = "force-dynamic";

export default async function ChatFlagsPage() {
  await requireAdmin();
  const rows = await listFlaggedSenders(createAdminSupabase());
  return (
    <main className="mx-auto w-full max-w-3xl p-4">
      <h1 className="text-2xl font-semibold">Chat flags</h1>
      <p className="mt-1 text-sm text-gray-600">
        People with 3 or more flagged messages in the last 7 days.
      </p>
      {rows.length === 0 ? (
        <p className="mt-4">No one flagged.</p>
      ) : (
        <ul className="mt-4 divide-y rounded border">
          {rows.map((r) => (
            <li key={r.userId} className="grid grid-cols-3 gap-3 p-3">
              <span className="font-medium">{r.name}</span>
              <span>{r.count} flagged</span>
              <span className="text-sm text-gray-600">
                {lagosDate(r.lastAt)} {lagosTime(r.lastAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
