/* Planner (UC-05, FR-13 – FR-18). Every item wears its source receipt;
 * meeting links are clickable only when the server approved the domain. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  Check as CheckIcon,
  Clock,
  ExternalLink,
  Link2,
  MapPin,
  MessageSquareText,
  Pencil,
  Pin,
  Trash2,
  User as UserIcon,
  Video,
} from "lucide-react";
import {
  api,
  type Announcement,
  type ItemType,
  type Meeting,
  type PlannerItem,
  type SourceView,
  type Task,
} from "../../lib/api";
import {
  fmtEvent,
  fmtRelative,
  fmtWhen,
  hhmm,
  isoDay,
  month,
  parseWhen,
  sameDay,
  startOfDay,
  weekday,
} from "../../lib/time";
import { useData } from "../../app/data";
import type { Route } from "../../app/route";
import { ConfirmDialog, Drawer } from "../../ui/Dialog";
import { looksPurged, Receipt } from "../../ui/Receipt";
import {
  Btn,
  Check,
  Dot,
  Empty,
  Icon,
  IconBtn,
  PageHead,
  Pill,
  Seg,
  Spinner,
  TileHead,
} from "../../ui/primitives";
import { EditItemDialog } from "./EditItemDialog";

type Filter = "all" | "meetings" | "tasks" | "mine" | "announcements";
const isMine = (t: { assignee?: string }) => t.assignee === "You";
type Ref = { type: ItemType; id: string };

const titleOf = (it: PlannerItem) =>
  it.type === "meeting" ? it.title : it.type === "task" ? it.description : it.text;

export function PlannerScreen({
  go,
  openRef,
  clearOpenRef,
}: {
  go: (r: Route) => void;
  openRef: Ref | null;
  clearOpenRef: () => void;
}) {
  const { planner, plannerLoaded, freshIds, patchItem, deleteItem, chats, completed, earn } =
    useData();
  const [filter, setFilter] = useState<Filter>("all");
  const [chat, setChat] = useState("all");
  const [source, setSource] = useState<Ref | null>(null);
  const [edit, setEdit] = useState<Ref | null>(null);
  const [del, setDel] = useState<Ref | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (openRef) {
      setSource(openRef);
      clearOpenRef();
    }
  }, [openRef, clearOpenRef]);

  const byChat = <T extends PlannerItem>(list: T[]) =>
    chat === "all" ? list : list.filter((x) => x.chatId === chat);
  const meetings = byChat(planner.meetings);
  const allTasks = byChat(planner.tasks);
  const mineCount = allTasks.filter((t) => isMine(t) && !t.done).length;
  const tasks = filter === "mine" ? allTasks.filter(isMine) : allTasks;
  const anns = byChat(planner.announcements);
  const all = useMemo(
    () => [...planner.meetings, ...planner.tasks, ...planner.announcements] as PlannerItem[],
    [planner],
  );
  const find = (r: Ref | null) =>
    r ? all.find((x) => x.id === r.id && x.type === r.type) || null : null;

  const chatOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of chats) if (c.aiEnabled) m.set(c.id, c.name);
    for (const it of all) if (!m.has(it.chatId)) m.set(it.chatId, it.chatName);
    return [...m.entries()];
  }, [chats, all]);
  const reading = chats.filter((c) => c.aiEnabled).length;

  /* next up: the soonest meeting from now on (white tile) */
  const nextUp = useMemo(() => {
    const cutoff = now.getTime() - 60 * 60_000;
    return meetings
      .filter((m) => !m.done)
      .map((m) => ({ m, p: parseWhen(m.datetime) }))
      .filter((x) => x.p && x.p.hasTime && x.p.date.getTime() >= cutoff)
      .sort((a, b) => a.p!.date.getTime() - b.p!.date.getTime())[0];
  }, [meetings, now]);

  const days = useMemo(() => groupMeetings(meetings, now, nextUp?.m.id), [meetings, now, nextUp]);
  const openTasks = tasks.filter((t) => !t.done).sort(byDue);
  const doneTasks = tasks.filter((t) => t.done);
  const annSorted = [...anns].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt,
  );

  const openSource = (r: Ref) => {
    setSource(r);
    earn("source-checker");
  };
  const toggleDone = async (it: PlannerItem, v: boolean) => {
    await patchItem(it.type, it.id, { done: v }).catch(() => {});
    if (v) completed();
  };

  const actions = (it: PlannerItem) => {
    const label = titleOf(it);
    return (
      <div className="item-actions">
        <IconBtn
          small
          icon={Pencil}
          label={`Edit ${label}`}
          onClick={() => setEdit({ type: it.type, id: it.id })}
        />
        {it.type !== "task" && (
          <IconBtn
            small
            icon={CheckIcon}
            pressed={it.done}
            label={`${it.done ? "Mark not done" : "Mark done"}: ${label}`}
            onClick={() => toggleDone(it, !it.done)}
          />
        )}
        <IconBtn
          small
          icon={Pin}
          pressed={it.pinned}
          label={`${it.pinned ? "Unpin" : "Pin"} ${label}`}
          onClick={() => patchItem(it.type, it.id, { pinned: !it.pinned })}
        />
        <IconBtn
          small
          icon={Trash2}
          label={`Delete ${label}`}
          onClick={() => setDel({ type: it.type, id: it.id })}
        />
      </div>
    );
  };
  const receipt = (it: PlannerItem) => (
    <Receipt
      item={it}
      fresh={freshIds.has(it.id)}
      onOpen={() => openSource({ type: it.type, id: it.id })}
    />
  );

  const empty = plannerLoaded && !all.length;
  const showM = filter === "all" || filter === "meetings";
  // "For you" = tasks assigned to the account owner (mentioned, or asked in a 1-on-1 chat)
  const showT = filter === "all" || filter === "tasks" || filter === "mine";
  const showA = filter === "all" || filter === "announcements";

  return (
    <div className="page">
      <PageHead
        title="Planner"
        sub={
          reading
            ? `From ${reading} chat${reading === 1 ? "" : "s"} with AI reading on · updated live`
            : "Turn on AI reading for a chat to fill your planner"
        }
      />
      {empty ? (
        <section className="tile tile-w">
          <Empty
            glyph="[ ]"
            title="Nothing to plan yet"
            action={<Btn onClick={() => go({ screen: "chats" })}>Choose chats</Btn>}
          >
            Turn on AI reading for a chat. New meetings, tasks and announcements from it will appear
            here within seconds.
          </Empty>
        </section>
      ) : (
        <>
          <div className="toolbar">
            <Seg
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "meetings", label: "Meetings", count: meetings.length },
                { value: "tasks", label: "Tasks", count: openTasks.length },
                { value: "mine", label: "For you", count: mineCount },
                { value: "announcements", label: "Announcements", count: anns.length },
              ]}
            />
            <label className="sr" htmlFor="chatf">
              Filter by chat
            </label>
            <select
              id="chatf"
              className="select"
              value={chat}
              onChange={(e) => setChat(e.target.value)}
            >
              <option value="all">All chats{reading ? ` (${reading} reading)` : ""}</option>
              {chatOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {!plannerLoaded && !all.length ? (
            <Spinner label="Loading your planner" />
          ) : (
            <div className="planner-grid">
              {showM && (
                <div className="grid">
                  {showM && (
                    <NextUpTile
                      entry={nextUp}
                      now={now}
                      receipt={receipt}
                      onEdit={(r) => setEdit(r)}
                    />
                  )}
                  {showM && (
                    <section className="tile" aria-labelledby="h-m">
                      <TileHead
                        title="Meetings"
                        right={days.length ? "By day" : undefined}
                        id="h-m"
                      />
                      {!days.length && (
                        <p className="meta" style={{ padding: "8px 0" }}>
                          No meetings yet.
                        </p>
                      )}
                      {days.map((d) => (
                        <div className="day" key={d.key}>
                          <div className="daymark" aria-label={d.aria}>
                            {d.num ? (
                              <>
                                <span className="dm-num" aria-hidden="true">
                                  {d.num}
                                </span>
                                <span className="label" aria-hidden="true">
                                  {d.wd}
                                  <br />
                                  {d.mo}
                                </span>
                              </>
                            ) : (
                              <span className="label" aria-hidden="true">
                                {d.wd}
                              </span>
                            )}
                            {d.today && (
                              <span className="label today">
                                <Dot kind="live" />
                                Today
                              </span>
                            )}
                          </div>
                          <div className="day-items">
                            {d.items.map((m) => (
                              <MeetingRow
                                key={m.id}
                                m={m}
                                receipt={receipt(m)}
                                actions={actions(m)}
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              )}
              {(showT || showA) && (
                <div className="grid">
                  {showT && (
                    <section className="tile" aria-labelledby="h-t">
                      <TileHead
                        title="Tasks"
                        right={`${openTasks.length} open · ${doneTasks.length} done`}
                        id="h-t"
                      />
                      <div className="items">
                        {[...openTasks, ...doneTasks].map((t) => (
                          <TaskRow
                            key={t.id}
                            t={t}
                            receipt={receipt(t)}
                            actions={actions(t)}
                            onDone={(v) => toggleDone(t, v)}
                          />
                        ))}
                        {!tasks.length && <p className="meta">No tasks yet.</p>}
                      </div>
                    </section>
                  )}
                  {showA && (
                    <section className="tile" aria-labelledby="h-a">
                      <TileHead title="Announcements" right="Pinned first" id="h-a" />
                      <div className="items">
                        {annSorted.map((a) => (
                          <AnnRow key={a.id} a={a} receipt={receipt(a)} actions={actions(a)} />
                        ))}
                        {!anns.length && <p className="meta">No announcements yet.</p>}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <SourceDrawer
        item={find(source)}
        onClose={() => setSource(null)}
        onEdit={() => {
          setEdit(source);
          setSource(null);
        }}
        onDelete={() => {
          setDel(source);
          setSource(null);
        }}
      />
      <EditItemDialog
        item={find(edit)}
        onClose={() => setEdit(null)}
        onSave={(patch) => patchItem(edit!.type, edit!.id, patch)}
      />
      <ConfirmDialog
        open={!!del}
        icon={Trash2}
        danger
        title="Delete this item?"
        consequence="It's removed from your planner for good; the chat message itself isn't affected."
        actionLabel="Delete item"
        onCancel={() => setDel(null)}
        onConfirm={() => {
          if (del) void deleteItem(del.type, del.id);
          setDel(null);
        }}
      />
    </div>
  );
}

/* ---------- rows ---------- */

export function LinkView({ m }: { m: Pick<Meeting, "link" | "linkApproved"> }) {
  if (!m.link) return null;
  const host = hostOf(m.link);
  if (m.linkApproved && /^https?:\/\//i.test(m.link)) {
    return (
      <a className="mlink" href={m.link} target="_blank" rel="noopener noreferrer">
        <Icon as={Video} />
        Join on {serviceName(host)}
        <span className="mlink-domain">{host}</span>
        <Icon as={ExternalLink} size="sm" />
      </a>
    );
  }
  return (
    <span className="mlink-unsafe">
      <Icon as={Link2} />
      <span className="raw">{m.link}</span>
      <Pill icon={AlertTriangle} variant="danger">
        Not a known meeting service
      </Pill>
    </span>
  );
}

function MeetingRow({
  m,
  receipt,
  actions,
}: {
  m: Meeting;
  receipt: ReactNode;
  actions: ReactNode;
}) {
  const p = parseWhen(m.datetime);
  return (
    <article className={`item mtg${m.done ? " is-done" : ""}`}>
      <div className="item-time">
        {p?.hasTime ? (
          hhmm(p.date)
        ) : (
          <span className="none" aria-label="No time">
            --:--
          </span>
        )}
      </div>
      <div className="item-body">
        <h3 className="item-title">{m.title || "Untitled meeting"}</h3>
        <div className="item-facts">
          {m.location && (
            <span className="fact">
              <Icon as={MapPin} />
              {m.location}
            </span>
          )}
          <LinkView m={m} />
          {(m.incomplete || !p?.hasTime) && (
            <Pill icon={Clock} variant="dash">
              Incomplete — no time
            </Pill>
          )}
          {m.pinned && <Pill icon={Pin}>Pinned</Pill>}
        </div>
        <div className="item-foot">
          {receipt}
          {actions}
        </div>
      </div>
    </article>
  );
}

function TaskRow({
  t,
  receipt,
  actions,
  onDone,
}: {
  t: Task;
  receipt: ReactNode;
  actions: ReactNode;
  onDone: (v: boolean) => void;
}) {
  const label = t.description || "Untitled task";
  return (
    <article className={`item${t.done ? " is-done" : ""}`}>
      <Check
        checked={t.done}
        onChange={onDone}
        label={`Mark “${label}” ${t.done ? "not done" : "done"}`}
      />
      <div className="item-body">
        <h3 className="item-title">{label}</h3>
        <div className="item-facts">
          {t.due && (
            <span className="fact">
              <Icon as={CalendarDays} />
              Due {fmtWhen(t.due)}
            </span>
          )}
          {t.assignee && (
            <span className={isMine(t) ? "fact fact-you" : "fact"}>
              <Icon as={UserIcon} />
              {isMine(t) ? "Assigned to you" : t.assignee}
            </span>
          )}
          {t.priority === "high" && (
            <span className="prio">
              <Icon as={AlertTriangle} size="sm" />
              High priority
            </span>
          )}
          {t.priority === "low" && <span className="fact">Low priority</span>}
          {t.incomplete && !t.due && (
            <Pill icon={Clock} variant="dash">
              Incomplete — no time
            </Pill>
          )}
          {t.pinned && <Pill icon={Pin}>Pinned</Pill>}
        </div>
        <div className="item-foot">
          {receipt}
          {actions}
        </div>
      </div>
    </article>
  );
}

function AnnRow({
  a,
  receipt,
  actions,
}: {
  a: Announcement;
  receipt: ReactNode;
  actions: ReactNode;
}) {
  return (
    <article className={`item${a.done ? " is-done" : ""}`}>
      <span
        style={{
          width: 26,
          display: "grid",
          placeItems: "center",
          paddingTop: 2,
          color: "var(--muted)",
        }}
        aria-hidden="true"
      >
        <Icon as={a.pinned ? Pin : Bell} />
      </span>
      <div className="item-body">
        <h3 className="item-title">{a.text}</h3>
        {a.pinned && (
          <div className="item-facts">
            <Pill icon={Pin}>Pinned</Pill>
          </div>
        )}
        <div className="item-foot">
          {receipt}
          {actions}
        </div>
      </div>
    </article>
  );
}

function NextUpTile({
  entry,
  now,
  receipt,
  onEdit,
}: {
  entry: { m: Meeting; p: ReturnType<typeof parseWhen> } | undefined;
  now: Date;
  receipt: (it: PlannerItem) => ReactNode;
  onEdit: (r: Ref) => void;
}) {
  if (!entry || !entry.p) {
    return (
      <section className="tile tile-w nextup" aria-labelledby="nu-h">
        <TileHead title="Next up" id="nu-h" />
        <p className="fig" style={{ fontSize: 52 }} aria-hidden="true">
          --:--
        </p>
        <h3>No meetings coming up</h3>
        <p className="meta">
          Meetings with a time appear here as soon as they're posted in a chat you've turned AI
          reading on for.
        </p>
      </section>
    );
  }
  const { m, p } = entry;
  const today = sameDay(p.date, now);
  return (
    <section className="tile tile-w nextup" aria-labelledby="nu-h">
      <TileHead
        title={
          today
            ? "Next up · today"
            : `Next up · ${weekday(p.date)} ${p.date.getDate()} ${month(p.date)}`
        }
        id="nu-h"
      />
      <div className="when">
        <span className="fig" aria-label={hhmm(p.date)}>
          {hhmm(p.date)}
        </span>
        <span className="label">
          <Dot kind="live" blink /> {fmtRelative(p.date, now)} · {weekday(p.date)}{" "}
          {p.date.getDate()} {month(p.date)}
        </span>
      </div>
      <h3>{m.title || "Untitled meeting"}</h3>
      {(m.link || m.location || m.pinned) && (
        <div className="item-facts">
          {m.location && (
            <span className="fact">
              <Icon as={MapPin} />
              {m.location}
            </span>
          )}
          <LinkView m={m} />
          {m.pinned && <Pill icon={Pin}>Pinned</Pill>}
        </div>
      )}
      <div className="row wrap">
        {receipt(m)}
        <span className="grow" />
        <Btn size="sm" icon={Pencil} onClick={() => onEdit({ type: "meeting", id: m.id })}>
          Edit
        </Btn>
      </div>
    </section>
  );
}

/* ---------- source drawer (FR-17) ---------- */
function SourceDrawer({
  item,
  onClose,
  onEdit,
  onDelete,
}: {
  item: PlannerItem | null;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [src, setSrc] = useState<SourceView | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    setSrc(null);
    setErr(false);
    if (!item) return;
    api
      .source(item.type, item.id)
      .then(setSrc)
      .catch(() => setErr(true));
  }, [item?.id, item?.type]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return null;
  const purged = src ? src.purged || src.text === null : looksPurged(item);
  const unsafe = item.type === "meeting" && item.link && !item.linkApproved;
  const received = src?.receivedAt || item.createdAt;
  return (
    <Drawer open onClose={onClose} title="Where this came from" icon={MessageSquareText}>
      <div>
        <p className="label">Planner item</p>
        <p style={{ fontWeight: 600, fontSize: 16.5, marginTop: 6, overflowWrap: "anywhere" }}>
          {titleOf(item)}
        </p>
      </div>
      <dl className="kv">
        <dt>Chat</dt>
        <dd>{src?.chatName || item.chatName}</dd>
        <dt>Sender</dt>
        <dd>{src?.author || item.author || "Unknown"}</dd>
        <dt>Sorted by</dt>
        <dd>{item.source === "keyword" ? "Keyword match" : "AI (Groq)"}</dd>
        <dt>Received</dt>
        <dd>{fmtEvent(received)}</dd>
      </dl>
      {!src && !err ? (
        <Spinner label="Loading the original message" />
      ) : purged || err ? (
        <div className="tomb" role="note">
          <b>Original message deleted after 24 hours.</b>WhatsPlan keeps message text for 24 hours,
          then deletes it. The planner item stays until you delete it.
        </div>
      ) : (
        <div>
          <p className="flabel" style={{ marginBottom: 8 }}>
            Original message
          </p>
          <div className="bubble">
            <div className="who">{src?.author || item.author}</div>
            {src?.text}
            <span className="when">{hhmm(new Date(received))}</span>
          </div>
          <p className="meta" style={{ marginTop: 8 }}>
            Kept until {fmtEvent(received + 24 * 3_600_000)}, then deleted.
          </p>
        </div>
      )}
      {unsafe && (
        <div className="note note-danger">
          <Icon as={AlertTriangle} />
          <span>
            <b>This link isn't a known meeting service.</b> WhatsPlan shows it as plain text so it
            can't be opened by accident. Check with the sender before you visit it.
          </span>
        </div>
      )}
      <div className="row wrap">
        <Btn size="sm" icon={Pencil} onClick={onEdit}>
          Edit item
        </Btn>
        <Btn size="sm" variant="danger" icon={Trash2} onClick={onDelete}>
          Delete item
        </Btn>
      </div>
    </Drawer>
  );
}

/* ---------- helpers ---------- */
function hostOf(u: string) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}
function serviceName(host: string) {
  if (host.endsWith("zoom.us")) return "Zoom";
  if (host.endsWith("meet.google.com")) return "Google Meet";
  if (host.includes("teams.")) return "Teams";
  if (host.endsWith("webex.com")) return "Webex";
  if (host.endsWith("whereby.com")) return "Whereby";
  return host;
}
function byDue(a: Task, b: Task) {
  const pa = parseWhen(a.due)?.date.getTime() ?? Infinity;
  const pb = parseWhen(b.due)?.date.getTime() ?? Infinity;
  return (
    pa - pb ||
    (b.priority === "high" ? 1 : 0) - (a.priority === "high" ? 1 : 0) ||
    b.createdAt - a.createdAt
  );
}

type DayGroup = {
  key: string;
  num: string;
  wd: string;
  mo: string;
  today: boolean;
  aria: string;
  items: Meeting[];
};
function groupMeetings(ms: Meeting[], now: Date, skipId?: string): DayGroup[] {
  const today0 = startOfDay(now).getTime();
  const groups = new Map<string, DayGroup>();
  const undated: Meeting[] = [];
  const earlier: Meeting[] = [];
  for (const m of ms) {
    if (m.id === skipId) continue;
    const p = parseWhen(m.datetime);
    if (!p) {
      undated.push(m);
      continue;
    }
    if (p.date.getTime() < today0) {
      earlier.push(m);
      continue;
    }
    const key = isoDay(p.date);
    if (!groups.has(key))
      groups.set(key, {
        key,
        num: String(p.date.getDate()).padStart(2, "0"),
        wd: weekday(p.date),
        mo: month(p.date),
        today: sameDay(p.date, now),
        aria: `${weekday(p.date)} ${p.date.getDate()} ${month(p.date)}`,
        items: [],
      });
    groups.get(key)!.items.push(m);
  }
  const out = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
  for (const g of out)
    g.items.sort(
      (a, b) =>
        (parseWhen(a.datetime)?.date.getTime() ?? 0) - (parseWhen(b.datetime)?.date.getTime() ?? 0),
    );
  if (undated.length)
    out.push({
      key: "undated",
      num: "",
      wd: "No date yet",
      mo: "",
      today: false,
      aria: "No date yet",
      items: undated,
    });
  if (earlier.length)
    out.push({
      key: "earlier",
      num: "",
      wd: "Earlier",
      mo: "",
      today: false,
      aria: "Earlier",
      items: earlier.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20),
    });
  return out;
}
