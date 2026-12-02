"use client";

import { useEffect, useState, useTransition } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { sendMessageAction } from "@/features/chat/actions";
import { OFF_APP_WARNING } from "@/features/chat/mask";

type Msg = { id: string; senderId: string; body: string; flagged: boolean };

export function Thread({
  conversationId,
  userId,
  initial,
}: {
  conversationId: string;
  userId: string;
  initial: Msg[];
}) {
  const [messages, setMessages] = useState<Msg[]>(initial);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    // The browser client carries the user's session, so RLS limits events to this conversation's participants.
    const supabase = createBrowserSupabase();
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let cancelled = false;
    void (async () => {
      // Make sure Realtime uses the logged-in user's access token so RLS filters the events.
      const { data } = await supabase.auth.getSession();
      if (data.session)
        await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      channel = supabase
        .channel(`messages:${conversationId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "messages",
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => {
            const m = payload.new as {
              id: string;
              sender_id: string;
              body: string;
              flagged: boolean;
            };
            setMessages((cur) =>
              cur.some((x) => x.id === m.id)
                ? cur
                : [
                    ...cur,
                    {
                      id: m.id,
                      senderId: m.sender_id,
                      body: m.body,
                      flagged: m.flagged,
                    },
                  ],
            );
          },
        )
        .subscribe();
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [conversationId]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = text;
    start(async () => {
      const r = await sendMessageAction(conversationId, body);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      setError(null);
      setText("");
      // Fallback when realtime is not connected: fetch (RLS-limited) and merge by id.
      const { data } = await createBrowserSupabase()
        .from("messages")
        .select("id, sender_id, body, flagged")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (data) {
        const all = [...data].reverse().map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          body: m.body,
          flagged: m.flagged,
        }));
        setMessages((cur) => [
          ...all,
          ...cur.filter((c) => !all.some((a) => a.id === c.id)),
        ]);
      }
    });
  }

  return (
    <div className="mt-4">
      <ul className="space-y-2">
        {messages.map((m) => (
          <li key={m.id} className={m.senderId === userId ? "text-right" : ""}>
            <span
              className={`inline-block rounded px-3 py-2 ${m.senderId === userId ? "bg-black text-white" : "bg-gray-100"}`}
            >
              {m.body}
            </span>
            {m.senderId === userId && m.flagged && (
              <p className="mt-1 text-xs text-yellow-800">{OFF_APP_WARNING}</p>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="mt-4 flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          aria-label="Message"
          className="min-w-0 flex-1 rounded border p-2"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-black px-4 text-white"
        >
          Send
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
