/* Chats (UC-04): AI reading is off for every chat by default (FR-09); turning
 * it on needs a step-up check (FR-10); off takes effect at once (FR-11). */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, Info, Link2, Lock, Send, ShieldCheck } from "lucide-react";
import { api, ApiError, type Chat, type Message } from "../../lib/api";
import { useSocketEvent } from "../../lib/socket";
import { fmtStamp, hhmm } from "../../lib/time";
import { useData } from "../../app/data";
import type { Route } from "../../app/route";
import { useConfirm } from "../../ui/StepUp";
import { useToast } from "../../ui/Toast";
import {
  Avatar,
  Btn,
  Empty,
  Icon,
  IconBtn,
  Note,
  Pill,
  Spinner,
  Switch,
} from "../../ui/primitives";

export function ChatsScreen({ go }: { go: (r: Route) => void }) {
  const { wa, chats, chatsLoaded, upsertChat } = useData();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? chats.filter((c) => c.name.toLowerCase().includes(s)) : chats;
  }, [chats, q]);
  const open = chats.find((c) => c.id === openId) || null;
  const anyOn = chats.some((c) => c.aiEnabled);

  async function toggle(c: Chat, on: boolean) {
    if (on) {
      const ok = await confirm({
        title: `Turn on AI reading for ${c.name}?`,
        consequence:
          "New messages in this chat will be sent to Groq, an AI service, to be sorted into your planner.",
        actionLabel: "Turn on AI reading",
        icon: ShieldCheck,
        stepUp: true,
      });
      if (!ok) return;
    }
    setBusy(c.id);
    try {
      upsertChat(await api.setChatAi(c.id, on));
      toast(on ? `AI reading on for ${c.name}` : `AI reading off for ${c.name}`);
    } catch (e) {
      toast(
        (e as ApiError).code === "STEP_UP_REQUIRED"
          ? "Please confirm it's you first."
          : (e as Error).message,
        { error: true },
      );
    } finally {
      setBusy(null);
    }
  }

  if (wa.status !== "linked" && !chats.length) {
    return (
      <div className="page">
        <section className="tile tile-w">
          <Empty
            glyph=":("
            title={
              wa.status === "reconnecting"
                ? "Restoring your WhatsApp link"
                : "WhatsApp isn't linked"
            }
            action={
              <Btn variant="default" icon={Link2} onClick={() => go({ screen: "connect" })}>
                Connect WhatsApp
              </Btn>
            }
          >
            Link WhatsApp as a device to see your chats here. Nothing is read until you turn on AI
            reading for a chat.
          </Empty>
        </section>
      </div>
    );
  }

  return (
    <div className={`chats${open ? " has-open" : ""}`}>
      <section className="tile chatlist" aria-label="Chats">
        <div className="chatlist-h">
          <h1>Chats</h1>
          <label className="sr" htmlFor="chat-search">
            Search chats
          </label>
          <input
            id="chat-search"
            className="input input-pill"
            placeholder="Search chats"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ background: "var(--card-hi)", borderColor: "transparent" }}
          />
          {!anyOn && chatsLoaded && chats.length > 0 && (
            <Note icon={Info}>
              AI reading is off for every chat. Turn it on for the groups you want sorted — you'll
              confirm with a code the first time.
            </Note>
          )}
        </div>
        <div className="colhead">
          <span className="label">Chat</span>
          <span className="label">AI reading</span>
        </div>
        {!chatsLoaded && !chats.length ? (
          <div style={{ padding: 16 }}>
            <Spinner label="Loading chats" />
          </div>
        ) : (
          <ul>
            {shown.map((c) => (
              <li key={c.id} className={`chatrow${c.id === openId ? " is-open" : ""}`}>
                <button
                  type="button"
                  className="chatrow-open"
                  aria-current={c.id === openId ? "true" : undefined}
                  onClick={() => setOpenId(c.id)}
                >
                  <Avatar name={c.name} />
                  <span className="chatrow-main">
                    <span className="chatrow-top">
                      <span className="chatrow-name">{c.name}</span>
                      <span className="chatrow-time">{fmtStamp(c.timestamp)}</span>
                    </span>
                    <span className="chatrow-bot">
                      <span className="chatrow-last">
                        {c.lastMessage ?? (c.isGroup ? "Group" : "Direct chat")}
                      </span>
                      {c.unread > 0 && (
                        <span className="unread" aria-label={`${c.unread} unread`}>
                          {c.unread}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                <Switch
                  checked={c.aiEnabled}
                  liveDot
                  label={`AI reading for ${c.name}`}
                  disabled={busy === c.id}
                  onChange={(v) => toggle(c, v)}
                />
              </li>
            ))}
            {!shown.length && (
              <li className="chatrow">
                <span className="meta">
                  {q
                    ? "No chats match your search."
                    : "Your chats will appear here once WhatsApp finishes syncing."}
                </span>
              </li>
            )}
          </ul>
        )}
      </section>
      {open ? (
        <Thread
          chat={open}
          readOnly={wa.readOnly}
          linked={wa.status === "linked"}
          onBack={() => setOpenId(null)}
          go={go}
        />
      ) : (
        <section className="tile tile-w thread thread-empty" style={{ background: "var(--tile)" }}>
          <Empty glyph=":)" title="Pick a chat to read it here">
            Messages stay on this server for 24 hours, encrypted, whether or not AI reading is on.
          </Empty>
        </section>
      )}
    </div>
  );
}

function Thread({
  chat,
  readOnly,
  linked,
  onBack,
  go,
}: {
  chat: Chat;
  readOnly: boolean;
  linked: boolean;
  onBack: () => void;
  go: (r: Route) => void;
}) {
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setMsgs([]);
    api
      .messages(chat.id)
      .then((m) => alive && setMsgs(m))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [chat.id]);

  useSocketEvent<Message>("message", (m) => {
    if (m.chatId !== chat.id) return;
    setMsgs((list) => (list.some((x) => x.id === m.id) ? list : [...list, m].sort((a, b) => a.timestamp - b.timestamp)));
  });

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    setSendErr(null);
    try {
      await api.send(chat.id, text);
      setText("");
    } catch (err) {
      const ae = err as ApiError;
      setSendErr(
        ae.code === "READ_ONLY"
          ? "Read-only is on, so WhatsPlan can't send messages."
          : ae.code === "RATE_LIMITED"
            ? ae.message
            : ae.message,
      );
    } finally {
      setSending(false);
    }
  }

  let lastDay = "";
  return (
    <section className="tile thread" aria-label={chat.name}>
      <div className="thread-h">
        <span className="back-only">
          <IconBtn icon={ChevronLeft} label="Back to chats" onClick={onBack} />
        </span>
        <Avatar name={chat.name} />
        <div className="grow">
          <h2 className="truncate">{chat.name}</h2>
          <p className="meta">{chat.isGroup ? "Group" : "Direct chat"}</p>
        </div>
        {chat.aiEnabled ? (
          <Pill dot="live">AI reading on</Pill>
        ) : (
          <Pill dot="idle">AI reading off</Pill>
        )}
        {readOnly && <Pill icon={Lock}>Read-only</Pill>}
      </div>
      <div className="msgs" role="log" aria-live="polite" aria-label={`Messages in ${chat.name}`}>
        {loading && !msgs.length && <Spinner label="Loading messages" />}
        {!loading && !msgs.length && (
          <p className="meta" style={{ alignSelf: "center" }}>
            No messages from the last 24 hours.
          </p>
        )}
        {msgs.map((m) => {
          const d = new Date(m.timestamp);
          const day = fmtStamp(m.timestamp).includes(":") ? "Today" : fmtStamp(m.timestamp);
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id} style={{ display: "contents" }}>
              {showDay && <span className="daychip label">{day}</span>}
              <div className={`bubble${m.fromMe ? " out" : ""}`}>
                {!m.fromMe && chat.isGroup && <div className="who">{m.fromName || "Member"}</div>}
                {m.body}
                <span className="when">{hhmm(d)}</span>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="composer">
        {readOnly || !linked ? (
          <span className="ro">
            <Icon as={Lock} />
            <span>
              {linked ? "Read-only: WhatsPlan can't send messages. " : "WhatsApp isn't linked. "}
              <button
                type="button"
                className="linkbtn"
                onClick={() =>
                  go(linked ? { screen: "settings", sub: "security" } : { screen: "connect" })
                }
              >
                {linked ? "Change this in Settings › Security" : "Connect WhatsApp"}
              </button>
            </span>
          </span>
        ) : (
          <form className="row grow" onSubmit={send}>
            <label className="sr" htmlFor="composer">
              Message {chat.name}
            </label>
            <input
              id="composer"
              className="input"
              placeholder="Type a message"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={4096}
            />
            <IconBtn icon={Send} label="Send" type="submit" disabled={sending || !text.trim()} />
          </form>
        )}
      </div>
      {sendErr && (
        <p className="err" style={{ padding: "0 16px 12px" }} role="alert">
          {sendErr}
        </p>
      )}
    </section>
  );
}
