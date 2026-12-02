import Link from "next/link";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { listConversations } from "@/features/chat/chat";
import { messageForCode } from "@/features/chat/messages";

export const dynamic = "force-dynamic";

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { userId } = await requireUser();
  const { error } = await searchParams;
  const err = messageForCode(error);
  const list = await listConversations(createAdminSupabase(), userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Messages</h1>
      {err && (
        <p role="alert" className="mt-2 text-red-700">
          {err}
        </p>
      )}
      {list.length === 0 ? (
        <p className="mt-4 text-gray-600">No conversations yet.</p>
      ) : (
        <ul className="mt-4 divide-y rounded border">
          {list.map((c) => (
            <li key={c.id}>
              <Link
                href={`/messages/${c.id}`}
                className="block p-3 hover:bg-gray-50"
              >
                <p className="font-medium">{c.otherName}</p>
                <p className="text-sm text-gray-700">{c.route}</p>
                <p className="truncate text-sm text-gray-600">
                  {c.lastMessage ?? "No messages yet."}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
