"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { sendMessageAction } from "@/features/chat/actions";
import { QUICK_MESSAGES } from "@/features/tripday/quick-texts";
import { OFF_APP_WARNING } from "@/features/chat/mask";

// The thread does not know the viewer's role, so offer the shared quick replies for both.
const QUICK = Array.from(new Set([...QUICK_MESSAGES.passenger, ...QUICK_MESSAGES.driver]));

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
        {messages.map((m) => {
          const mine = m.senderId === userId;
          return (
            <li key={m.id} className={mine ? "flex flex-col items-end" : "flex flex-col items-start"}>
              <span
                className={`max-w-[80%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 ${mine ? "rounded-br-sm bg-brand text-white" : "rounded-bl-sm border border-line bg-white"}`}
              >
                {m.body}
              </span>
              {mine && m.flagged && (
                <p className="mt-1 max-w-[80%] text-xs text-accent-ink">{OFF_APP_WARNING}</p>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-danger">
          {error}
        </p>
      )}
      <div className="fixed inset-x-0 bottom-14 z-30 border-t border-line bg-white md:bottom-0">
        <div className="mx-auto max-w-md space-y-2 p-3">
          <div className="flex gap-2 overflow-x-auto">
            {QUICK.map((t) => (
              <button
                key={t}
                type="button"
                disabled={pending}
                onClick={() => setText(t)}
                className="shrink-0 rounded-full border border-line bg-page px-3 py-1.5 text-sm font-medium disabled:opacity-50"
              >
                {t}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              aria-label="Message"
              className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-3 text-[15px] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
            <Button type="submit" disabled={pending}>Send</Button>
          </form>
        </div>
      </div>
    </div>
  );
}
