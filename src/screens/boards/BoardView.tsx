/* The six board layouts (FR-19). `readOnly` renders the guest view (FR-20):
 * no edit controls and no link back to planner items or messages. */
import { useMemo, useState, type FormEvent } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Link2,
  Plus,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import type { Board, Card } from "../../lib/api";
import { fmtWhen, isoDay, month, sameDay } from "../../lib/time";
import { Dialog, DialogActions } from "../../ui/Dialog";
import { Btn, Check, Dot, Field, Icon, IconBtn } from "../../ui/primitives";
import {
  cols,
  events,
  lanes,
  notes,
  rows,
  tableCols,
  checklist,
  uid,
  type CalEvent,
  type Column,
  type Lane,
} from "./model";

type Props = {
  board: Board;
  readOnly?: boolean;
  onChange?: (b: Board) => void;
  onCardAdded?: () => void;
  onCompleted?: () => void;
};

export function BoardView(p: Props) {
  if (p.board.type === "kanban") return <KanbanView {...p} />;
  if (p.board.type === "table") return <TableView {...p} />;
  if (p.board.type === "roadmap") return <RoadmapView {...p} />;
  if (p.board.type === "calendar") return <CalendarView {...p} />;
  if (p.board.type === "checklist") return <ChecklistView {...p} />;
  return <NotesView {...p} />;
}

/* ---------- shared card bits ---------- */
function CardMeta({ c, readOnly }: { c: Card; readOnly?: boolean }) {
  if (!c.assignee && !c.due && !(c.sourceItem && !readOnly)) return null;
  return (
    <div className="meta">
      {c.assignee && (
        <span>
          <Icon as={UserIcon} size="sm" /> {c.assignee}
        </span>
      )}
      {c.due && (
        <span>
          <Icon as={CalendarDays} size="sm" /> {fmtWhen(c.due)}
        </span>
      )}
      {c.sourceItem && !readOnly && (
        <span>
          <Icon as={Link2} size="sm" /> from Planner
        </span>
      )}
    </div>
  );
}

function InlineAdd({
  placeholder,
  onAdd,
  label = "Add card",
}: {
  placeholder: string;
  onAdd: (t: string) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  if (!open)
    return (
      <button type="button" className="addcard" onClick={() => setOpen(true)}>
        <Icon as={Plus} />
        {label}
      </button>
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (v.trim()) onAdd(v.trim());
    setV("");
  };
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 8 }}>
      <label className="sr" htmlFor={`add-${placeholder}`}>
        {placeholder}
      </label>
      <input
        id={`add-${placeholder}`}
        className="input"
        autoFocus
        placeholder={placeholder}
        value={v}
        onChange={(e) => setV(e.target.value)}
        maxLength={200}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      />
      <div className="row">
        <Btn size="sm" type="submit" variant="primary">
          Add
        </Btn>
        <Btn size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Done
        </Btn>
      </div>
    </form>
  );
}

function CardDialog({
  card,
  places,
  placeId,
  onSave,
  onDelete,
  onClose,
}: {
  card: Card;
  places: { id: string; name: string }[];
  placeId: string;
  onSave: (c: Card, placeId: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [c, setC] = useState<Card>(card);
  const [place, setPlace] = useState(placeId);
  return (
    <Dialog open onClose={onClose} title="Edit card">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(c, place);
        }}
      >
        <Field
          label="Title"
          value={c.title}
          onChange={(e) => setC({ ...c, title: e.target.value })}
          required
          maxLength={200}
        />
        <div className="field">
          <label htmlFor="card-desc">Notes</label>
          <textarea
            id="card-desc"
            className="textarea"
            value={c.description || ""}
            onChange={(e) => setC({ ...c, description: e.target.value })}
            maxLength={2000}
          />
        </div>
        <div className="row wrap" style={{ alignItems: "flex-start" }}>
          <div className="grow" style={{ minWidth: 160 }}>
            <Field
              label="Owner"
              value={c.assignee || ""}
              onChange={(e) => setC({ ...c, assignee: e.target.value })}
              maxLength={80}
            />
          </div>
          <div className="grow" style={{ minWidth: 160 }}>
            <Field
              label="Due"
              type="date"
              value={(c.due || "").slice(0, 10)}
              onChange={(e) => setC({ ...c, due: e.target.value })}
            />
          </div>
        </div>
        <div className="row wrap">
          <div className="field grow">
            <label htmlFor="card-place">Column</label>
            <select
              id="card-place"
              className="select"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            >
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="card-prio">Priority</label>
            <select
              id="card-prio"
              className="select"
              value={c.priority || "medium"}
              onChange={(e) => setC({ ...c, priority: e.target.value as Card["priority"] })}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={!!c.done}
            onChange={(e) => setC({ ...c, done: e.target.checked })}
          />{" "}
          <span>Done</span>
        </label>
        {c.sourceItem && (
          <p className="meta">
            Made from a planner {c.sourceItem.type}. The link back stays even if you edit the card.
          </p>
        )}
        <DialogActions>
          <Btn variant="danger" icon={Trash2} onClick={onDelete}>
            Remove card
          </Btn>
          <span className="grow" />
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary">
            Save
          </Btn>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/* ---------- kanban ---------- */
function KanbanView({ board, readOnly, onChange, onCardAdded, onCompleted }: Props) {
  const columns = cols(board);
  const [editing, setEditing] = useState<{ card: Card; colId: string } | null>(null);
  const set = (c: Column[]) => onChange?.({ ...board, columns: c });
  const focusId = columns[1]?.cards[0]?.id || columns[0]?.cards[0]?.id;

  return (
    <>
      <div className="kanban">
        {columns.map((col) => (
          <section key={col.id} className="tile col" aria-label={col.name}>
            <div className="col-h">
              {readOnly ? (
                <span className="label grow">{col.name}</span>
              ) : (
                <>
                  <label className="sr" htmlFor={`col-${col.id}`}>
                    Column name
                  </label>
                  <input
                    id={`col-${col.id}`}
                    className="input label grow"
                    value={col.name}
                    maxLength={40}
                    onChange={(e) =>
                      set(
                        columns.map((x) => (x.id === col.id ? { ...x, name: e.target.value } : x)),
                      )
                    }
                  />
                </>
              )}
              <span className="label">{col.cards.length}</span>
              {!readOnly && columns.length > 1 && !col.cards.length && (
                <IconBtn
                  small
                  icon={Trash2}
                  label={`Remove column ${col.name}`}
                  onClick={() => set(columns.filter((x) => x.id !== col.id))}
                />
              )}
            </div>
            {col.cards.map((c) => {
              const focus = c.id === focusId;
              const inner = (
                <>
                  {focus && (
                    <span className="label">
                      <Dot kind="live" /> Focus
                    </span>
                  )}
                  <h4
                    style={
                      c.done ? { textDecoration: "line-through", color: "var(--dim)" } : undefined
                    }
                  >
                    {c.title}
                  </h4>
                  <CardMeta c={c} readOnly={readOnly} />
                </>
              );
              return readOnly ? (
                <article key={c.id} className={`kcard${focus ? " tile-w" : ""}`}>
                  {inner}
                </article>
              ) : (
                <button
                  key={c.id}
                  type="button"
                  className={`kcard${focus ? " tile-w" : ""}`}
                  onClick={() => setEditing({ card: c, colId: col.id })}
                >
                  {inner}
                </button>
              );
            })}
            {!readOnly && (
              <InlineAdd
                placeholder={`New card in ${col.name}`}
                onAdd={(t) => {
                  set(
                    columns.map((x) =>
                      x.id === col.id
                        ? {
                            ...x,
                            cards: [
                              ...x.cards,
                              { id: uid(), title: t, done: false, status: "todo" },
                            ],
                          }
                        : x,
                    ),
                  );
                  onCardAdded?.();
                }}
              />
            )}
          </section>
        ))}
        {!readOnly && (
          <div>
            <button
              type="button"
              className="addcard"
              onClick={() => set([...columns, { id: uid(), name: "New column", cards: [] }])}
            >
              <Icon as={Plus} />
              Add column
            </button>
          </div>
        )}
      </div>
      {editing && (
        <CardDialog
          card={editing.card}
          places={columns.map((c) => ({ id: c.id, name: c.name }))}
          placeId={editing.colId}
          onClose={() => setEditing(null)}
          onDelete={() => {
            set(
              columns.map((x) => ({
                ...x,
                cards: x.cards.filter((k) => k.id !== editing.card.id),
              })),
            );
            setEditing(null);
          }}
          onSave={(card, to) => {
            if (card.done && !editing.card.done) onCompleted?.();
            const without = columns.map((x) => ({
              ...x,
              cards: x.cards.filter((k) => k.id !== card.id),
            }));
            set(
              without.map((x) =>
                x.id === to
                  ? {
                      ...x,
                      cards:
                        to === editing.colId
                          ? columns
                              .find((c) => c.id === to)!
                              .cards.map((k) => (k.id === card.id ? card : k))
                          : [...x.cards, card],
                    }
                  : x,
              ),
            );
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/* ---------- roadmap ---------- */
function RoadmapView({ board, readOnly, onChange, onCardAdded, onCompleted }: Props) {
  const ls = lanes(board);
  const [editing, setEditing] = useState<{ card: Card; laneId: string } | null>(null);
  const set = (l: Lane[]) => onChange?.({ ...board, lanes: l });
  return (
    <>
      <div className="lanes">
        {ls.map((l) => (
          <section key={l.id} className="tile lane" aria-label={l.name}>
            <div className="stack" style={{ gap: 6 }}>
              {readOnly ? (
                <span className="label">{l.name}</span>
              ) : (
                <>
                  <label className="sr" htmlFor={`lane-${l.id}`}>
                    Lane name
                  </label>
                  <input
                    id={`lane-${l.id}`}
                    className="input"
                    value={l.name}
                    maxLength={40}
                    onChange={(e) =>
                      set(ls.map((x) => (x.id === l.id ? { ...x, name: e.target.value } : x)))
                    }
                  />
                </>
              )}
              <span className="meta">
                {l.items.length} item{l.items.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="lane-items">
              {l.items.map((c) =>
                readOnly ? (
                  <article key={c.id} className="kcard">
                    <h4>{c.title}</h4>
                    <CardMeta c={c} readOnly />
                  </article>
                ) : (
                  <button
                    key={c.id}
                    type="button"
                    className="kcard"
                    onClick={() => setEditing({ card: c, laneId: l.id })}
                  >
                    <h4
                      style={
                        c.done ? { textDecoration: "line-through", color: "var(--dim)" } : undefined
                      }
                    >
                      {c.title}
                    </h4>
                    <CardMeta c={c} />
                  </button>
                ),
              )}
              {!readOnly && (
                <InlineAdd
                  placeholder={`New item in ${l.name}`}
                  label="Add item"
                  onAdd={(t) => {
                    set(
                      ls.map((x) =>
                        x.id === l.id
                          ? { ...x, items: [...x.items, { id: uid(), title: t, done: false }] }
                          : x,
                      ),
                    );
                    onCardAdded?.();
                  }}
                />
              )}
            </div>
          </section>
        ))}
        {!readOnly && (
          <div>
            <button
              type="button"
              className="addcard"
              onClick={() => set([...ls, { id: uid(), name: "New phase", items: [] }])}
            >
              <Icon as={Plus} />
              Add lane
            </button>
          </div>
        )}
      </div>
      {editing && (
        <CardDialog
          card={editing.card}
          places={ls.map((l) => ({ id: l.id, name: l.name }))}
          placeId={editing.laneId}
          onClose={() => setEditing(null)}
          onDelete={() => {
            set(ls.map((x) => ({ ...x, items: x.items.filter((k) => k.id !== editing.card.id) })));
            setEditing(null);
          }}
          onSave={(card, to) => {
            if (card.done && !editing.card.done) onCompleted?.();
            const without = ls.map((x) => ({
              ...x,
              items: x.items.filter((k) => k.id !== card.id),
            }));
            set(
              without.map((x) =>
                x.id === to
                  ? {
                      ...x,
                      items:
                        to === editing.laneId
                          ? ls
                              .find((q) => q.id === to)!
                              .items.map((k) => (k.id === card.id ? card : k))
                          : [...x.items, card],
                    }
                  : x,
              ),
            );
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/* ---------- table ---------- */
function TableView({ board, readOnly, onChange, onCardAdded }: Props) {
  const head = tableCols(board);
  const body = rows(board);
  const set = (patch: Partial<Board>) => onChange?.({ ...board, ...patch });
  return (
    <section className="tile btable">
      <table className="t">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {readOnly ? (
                  h
                ) : (
                  <input
                    className="input label"
                    aria-label={`Column ${i + 1} name`}
                    value={h}
                    maxLength={40}
                    onChange={(e) =>
                      set({ columns: head.map((x, j) => (j === i ? e.target.value : x)) })
                    }
                  />
                )}
              </th>
            ))}
            {!readOnly && (
              <th>
                <IconBtn
                  small
                  icon={Plus}
                  label="Add column"
                  onClick={() =>
                    set({
                      columns: [...head, "New"],
                      rows: body.map((r) => ({ ...r, values: [...r.values, ""] })),
                    })
                  }
                />
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {body.map((r) => (
            <tr key={r.id}>
              {head.map((_, i) => (
                <td key={i}>
                  {readOnly ? (
                    r.values[i] || ""
                  ) : (
                    <input
                      className="input"
                      aria-label={`${head[i] || `Column ${i + 1}`} for row ${r.values[0] || ""}`}
                      value={r.values[i] || ""}
                      maxLength={200}
                      onChange={(e) =>
                        set({
                          rows: body.map((x) =>
                            x.id === r.id
                              ? {
                                  ...x,
                                  values: head.map((__, j) =>
                                    j === i ? e.target.value : x.values[j] || "",
                                  ),
                                }
                              : x,
                          ),
                        })
                      }
                    />
                  )}
                </td>
              ))}
              {!readOnly && (
                <td>
                  <IconBtn
                    small
                    icon={Trash2}
                    label={`Delete row ${r.values[0] || ""}`}
                    onClick={() => set({ rows: body.filter((x) => x.id !== r.id) })}
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!body.length && (
        <p className="meta" style={{ padding: "8px 0" }}>
          No rows yet.
        </p>
      )}
      {!readOnly && (
        <div style={{ marginTop: 10 }}>
          <button
            type="button"
            className="addcard"
            onClick={() => {
              set({ rows: [...body, { id: uid(), values: head.map(() => "") }] });
              onCardAdded?.();
            }}
          >
            <Icon as={Plus} />
            Add row
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------- calendar ---------- */
function CalendarView({ board, readOnly, onChange, onCardAdded }: Props) {
  const evs = events(board);
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [editing, setEditing] = useState<CalEvent | null>(null);
  const today = new Date();
  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7)); // Monday first
    return Array.from(
      { length: 42 },
      (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
    );
  }, [cursor]);
  const on = (d: Date) =>
    evs
      .filter((e) => e.date === isoDay(d))
      .sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  const set = (e: CalEvent[]) => onChange?.({ ...board, events: e });
  const shift = (n: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1));

  return (
    <section className="tile stack">
      <div className="row">
        <h2 className="grow" style={{ fontSize: 18 }}>
          {month(cursor)} {cursor.getFullYear()}
        </h2>
        <IconBtn small icon={ChevronLeft} label="Previous month" onClick={() => shift(-1)} />
        <IconBtn small icon={ChevronRight} label="Next month" onClick={() => shift(1)} />
      </div>
      <div className="cal" role="grid" aria-label={`${month(cursor)} ${cursor.getFullYear()}`}>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="label cal-h" role="columnheader">
            {d}
          </span>
        ))}
        {cells.map((d) => {
          const list = on(d);
          const out = d.getMonth() !== cursor.getMonth();
          const cls = `cal-d${out ? " out" : ""}${sameDay(d, today) ? " is-today" : ""}${list.length ? " has-ev" : ""}`;
          const label = `${d.getDate()} ${month(d)}${list.length ? `, ${list.length} event${list.length === 1 ? "" : "s"}: ${list.map((e) => e.title).join(", ")}` : ""}`;
          const content = (
            <>
              <span className="cal-n">{d.getDate()}</span>
              {list.slice(0, 3).map((e) => (
                <span key={e.id} className="cal-ev">
                  {e.time ? `${e.time} ` : ""}
                  {e.title}
                </span>
              ))}
              {list.length > 3 && <span className="meta">+{list.length - 3} more</span>}
            </>
          );
          return readOnly ? (
            <div key={d.toISOString()} className={cls} role="gridcell" aria-label={label}>
              {content}
            </div>
          ) : (
            <button
              key={d.toISOString()}
              type="button"
              className={cls}
              aria-label={`${label}. Add or edit`}
              onClick={() =>
                setEditing(list[0] || { id: uid(), title: "", date: isoDay(d), time: "", note: "" })
              }
            >
              {content}
            </button>
          );
        })}
      </div>
      {!readOnly && editing && (
        <EventDialog
          ev={editing}
          dayEvents={evs.filter((e) => e.date === editing.date)}
          onPick={setEditing}
          onClose={() => setEditing(null)}
          onSave={(e) => {
            const exists = evs.some((x) => x.id === e.id);
            set(exists ? evs.map((x) => (x.id === e.id ? e : x)) : [...evs, e]);
            if (!exists) onCardAdded?.();
            setEditing(null);
          }}
          onDelete={(id) => {
            set(evs.filter((x) => x.id !== id));
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

function EventDialog({
  ev,
  dayEvents,
  onPick,
  onSave,
  onDelete,
  onClose,
}: {
  ev: CalEvent;
  dayEvents: CalEvent[];
  onPick: (e: CalEvent) => void;
  onSave: (e: CalEvent) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const [e, setE] = useState(ev);
  const isNew = !dayEvents.some((x) => x.id === ev.id);
  return (
    <Dialog open onClose={onClose} title={isNew ? "New event" : "Edit event"} icon={CalendarDays}>
      {dayEvents.length > 0 && (
        <div className="row wrap">
          {dayEvents.map((x) => (
            <Btn
              key={x.id}
              size="sm"
              variant={x.id === ev.id ? "primary" : "default"}
              onClick={() => onPick(x)}
            >
              {x.title || "Untitled"}
            </Btn>
          ))}
          <Btn
            size="sm"
            icon={Plus}
            onClick={() => onPick({ id: uid(), title: "", date: ev.date, time: "", note: "" })}
          >
            New
          </Btn>
        </div>
      )}
      <form
        className="stack"
        key={ev.id}
        onSubmit={(x) => {
          x.preventDefault();
          if (e.title.trim()) onSave({ ...e, title: e.title.trim() });
        }}
      >
        <Field
          label="Title"
          value={e.title}
          onChange={(x) => setE({ ...e, title: x.target.value })}
          required
          maxLength={200}
          autoFocus
        />
        <div className="row wrap">
          <div className="grow">
            <Field
              label="Date"
              type="date"
              value={e.date}
              onChange={(x) => setE({ ...e, date: x.target.value })}
              required
            />
          </div>
          <div className="grow">
            <Field
              label="Time"
              type="time"
              value={e.time || ""}
              onChange={(x) => setE({ ...e, time: x.target.value })}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="ev-note">Note</label>
          <textarea
            id="ev-note"
            className="textarea"
            value={e.note || ""}
            onChange={(x) => setE({ ...e, note: x.target.value })}
            maxLength={1000}
          />
        </div>
        <DialogActions>
          {!isNew && (
            <Btn variant="danger" icon={Trash2} onClick={() => onDelete(e.id)}>
              Delete
            </Btn>
          )}
          <span className="grow" />
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary">
            Save
          </Btn>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/* ---------- checklist ---------- */
function ChecklistView({ board, readOnly, onChange, onCardAdded, onCompleted }: Props) {
  const items = checklist(board);
  const set = (i: Card[]) => onChange?.({ ...board, items: i });
  return (
    <section className="tile">
      <ul className="list">
        {items.map((it) => (
          <li key={it.id}>
            {readOnly ? (
              <span
                className={`sd${it.done ? "" : " sd-idle"}`}
                aria-label={it.done ? "Done" : "Open"}
              />
            ) : (
              <Check
                checked={!!it.done}
                label={`Mark ${it.title} ${it.done ? "not done" : "done"}`}
                onChange={(v) => {
                  if (v) onCompleted?.();
                  set(items.map((x) => (x.id === it.id ? { ...x, done: v } : x)));
                }}
              />
            )}
            <div className="li-main">
              {readOnly ? (
                <b
                  style={
                    it.done ? { textDecoration: "line-through", color: "var(--dim)" } : undefined
                  }
                >
                  {it.title}
                </b>
              ) : (
                <input
                  className="input"
                  aria-label="Item text"
                  value={it.title}
                  maxLength={200}
                  style={{
                    height: 38,
                    background: "transparent",
                    borderColor: "transparent",
                    textDecoration: it.done ? "line-through" : undefined,
                  }}
                  onChange={(e) =>
                    set(items.map((x) => (x.id === it.id ? { ...x, title: e.target.value } : x)))
                  }
                />
              )}
              {(it.due || (it.sourceItem && !readOnly)) && (
                <CardMeta c={{ ...it, assignee: "" }} readOnly={readOnly} />
              )}
            </div>
            {!readOnly && (
              <IconBtn
                small
                icon={Trash2}
                label={`Remove ${it.title}`}
                onClick={() => set(items.filter((x) => x.id !== it.id))}
              />
            )}
          </li>
        ))}
      </ul>
      {!items.length && <p className="meta">No items yet.</p>}
      {!readOnly && (
        <div style={{ marginTop: 10 }}>
          <InlineAdd
            placeholder="New checklist item"
            label="Add item"
            onAdd={(t) => {
              set([...items, { id: uid(), title: t, done: false }]);
              onCardAdded?.();
            }}
          />
        </div>
      )}
    </section>
  );
}

/* ---------- notes ---------- */
function NotesView({ board, readOnly, onChange, onCardAdded }: Props) {
  const list = notes(board);
  const set = (n: typeof list) => onChange?.({ ...board, notes: n });
  return (
    <div className="stack">
      {!readOnly && (
        <div>
          <Btn
            icon={Plus}
            onClick={() => {
              set([{ id: uid(), text: "" }, ...list]);
              onCardAdded?.();
            }}
          >
            New note
          </Btn>
        </div>
      )}
      <div className="notes-grid">
        {list.map((n, i) =>
          readOnly ? (
            <article
              key={n.id}
              className={`tile${i === 0 ? " tile-w" : ""}`}
              style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
            >
              {n.text || <span className="meta">Empty note</span>}
            </article>
          ) : (
            <div key={n.id} className="tile stack" style={{ gap: 8 }}>
              <label className="sr" htmlFor={`note-${n.id}`}>
                Note {i + 1}
              </label>
              <textarea
                id={`note-${n.id}`}
                className="textarea"
                value={n.text}
                placeholder="Write something…"
                maxLength={5000}
                onChange={(e) =>
                  set(list.map((x) => (x.id === n.id ? { ...x, text: e.target.value } : x)))
                }
              />
              <div className="row">
                <span className="meta grow">{n.text.length} characters</span>
                <IconBtn
                  small
                  icon={Trash2}
                  label={`Delete note ${i + 1}`}
                  onClick={() => set(list.filter((x) => x.id !== n.id))}
                />
              </div>
            </div>
          ),
        )}
      </div>
      {!list.length && <p className="meta">No notes yet.</p>}
    </div>
  );
}
