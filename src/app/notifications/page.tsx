import Link from "next/link";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  const { data } = await db
    .from("notifications")
    .select("id, title, body, url, created_at, read_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  const list = data ?? [];
  // Viewing marks everything read; the rows above were fetched first so unread ones still show as new.
  await db
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Notifications</h1>
      {list.length === 0 ? (
        <p className="mt-4 text-gray-600">Nothing yet.</p>
      ) : (
        <ul className="mt-4 divide-y rounded border">
          {list.map((n) => {
            const inner = (
              <>
                <p className={n.read_at ? "font-medium" : "font-semibold"}>
                  {n.title}
                  {!n.read_at && (
                    <span className="ml-2 rounded bg-black px-1.5 py-0.5 text-xs text-white">
                      New
                    </span>
                  )}
                </p>
                <p className="text-sm text-gray-700">{n.body}</p>
                <p className="text-xs text-gray-500">
                  {new Date(n.created_at).toLocaleString("en-NG", {
                    timeZone: "Africa/Lagos",
                  })}
                </p>
              </>
            );
            return (
              <li key={n.id}>
                {n.url ? (
                  <Link href={n.url} className="block p-3 hover:bg-gray-50">
                    {inner}
                  </Link>
                ) : (
                  <div className="p-3">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
