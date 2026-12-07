/* Board data shapes (compatible with the prototype's saved boards) — FR-19. */
import type { Board, BoardType, Card, ItemType } from "../../lib/api";

export type Column = { id: string; name: string; cards: Card[] };
export type Lane = { id: string; name: string; items: Card[] };
export type Row = { id: string; values: string[] };
export type CalEvent = {
  id: string;
  title: string;
  date: string;
  time?: string;
  note?: string;
  sourceItem?: Card["sourceItem"];
};
export type CheckItem = Card;
export type NoteDoc = { id: string; text: string };

export const BOARD_TYPES: { id: BoardType; name: string; blurb: string }[] = [
  { id: "kanban", name: "Kanban", blurb: "Columns of cards." },
  { id: "table", name: "Table", blurb: "Rows and columns." },
  { id: "roadmap", name: "Roadmap", blurb: "Now · Next · Later." },
  { id: "calendar", name: "Calendar", blurb: "Month view." },
  { id: "checklist", name: "Checklist", blurb: "Simple to-dos." },
  { id: "notes", name: "Notes", blurb: "Free-form notes." },
];

export function uid() {
  const c = globalThis.crypto;
  return c && "randomUUID" in c
    ? c.randomUUID().replace(/-/g, "").slice(0, 16)
    : Math.random().toString(36).slice(2, 14);
}

export function newBoard(type: BoardType, name: string): Board {
  const base: Board = { id: uid(), name, type, createdAt: Date.now() };
  if (type === "kanban")
    return {
      ...base,
      columns: [
        { id: uid(), name: "To do", cards: [] },
        { id: uid(), name: "Doing", cards: [] },
        { id: uid(), name: "Done", cards: [] },
      ],
    };
  if (type === "table") return { ...base, columns: ["Title", "Owner", "Status"], rows: [] };
  if (type === "roadmap")
    return {
      ...base,
      lanes: [
        { id: uid(), name: "Now", items: [] },
        { id: uid(), name: "Next", items: [] },
        { id: uid(), name: "Later", items: [] },
      ],
    };
  if (type === "calendar") return { ...base, events: [] };
  if (type === "checklist") return { ...base, items: [] };
  return { ...base, notes: [] };
}

export const cols = (b: Board) => (b.columns || []) as Column[];
export const lanes = (b: Board) => (b.lanes || []) as Lane[];
export const rows = (b: Board) => (b.rows || []) as Row[];
export const tableCols = (b: Board) => (b.columns || []) as string[];
export const events = (b: Board) => (b.events || []) as CalEvent[];
export const checklist = (b: Board) => (b.items || []) as CheckItem[];
export const notes = (b: Board) => (b.notes || []) as NoteDoc[];

/** Every card-like entry, normalized (for counts and conversion). */
export function boardCards(b: Board): Card[] {
  if (b.type === "kanban")
    return cols(b).flatMap((c) =>
      c.cards.map((k) => ({ ...k, done: !!k.done || c.name.toLowerCase() === "done" })),
    );
  if (b.type === "roadmap") return lanes(b).flatMap((l) => l.items);
  if (b.type === "checklist") return checklist(b);
  if (b.type === "calendar")
    return events(b).map((e) => ({
      id: e.id,
      title: e.title,
      due: e.date,
      description: e.note,
      sourceItem: e.sourceItem,
    }));
  if (b.type === "table")
    return rows(b).map((r) => ({
      id: r.id,
      title: r.values[0] || "Row",
      assignee: r.values[1] || "",
    }));
  return notes(b).map((n) => ({
    id: n.id,
    title: (n.text || "Note").split("\n")[0].slice(0, 60) || "Note",
    description: n.text,
  }));
}

export function boardSummary(b: Board) {
  const n = boardCards(b).length;
  if (b.type === "kanban") return `${n} card${n === 1 ? "" : "s"}`;
  if (b.type === "checklist") return `${checklist(b).filter((i) => i.done).length} of ${n} done`;
  if (b.type === "table") return `${n} row${n === 1 ? "" : "s"}`;
  if (b.type === "roadmap")
    return (
      lanes(b)
        .map((l) => l.name)
        .join(" · ") || "No lanes"
    );
  if (b.type === "calendar") return `${n} event${n === 1 ? "" : "s"}`;
  return `${n} note${n === 1 ? "" : "s"}`;
}

/** Convert a board to another layout, keeping its cards where possible. */
export function convertBoard(b: Board, to: BoardType): Board {
  if (b.type === to) return b;
  const items = boardCards(b);
  const fresh = newBoard(to, b.name);
  const base = { ...fresh, id: b.id, createdAt: b.createdAt, share: b.share };
  const card = (k: Card): Card => ({
    id: uid(),
    title: k.title,
    done: !!k.done,
    description: k.description || "",
    due: k.due || "",
    assignee: k.assignee || "",
    priority: k.priority || "medium",
    sourceItem: k.sourceItem || null,
  });
  if (to === "kanban") {
    const c = cols(base);
    for (const k of items) (k.done || k.status === "done" ? c[2] : c[0]).cards.push(card(k));
    return { ...base, columns: c };
  }
  if (to === "roadmap") {
    const l = lanes(base);
    for (const k of items) (k.done ? l[2] : l[0]).items.push(card(k));
    return { ...base, lanes: l };
  }
  if (to === "checklist") return { ...base, items: items.map(card) };
  if (to === "calendar")
    return {
      ...base,
      events: items
        .filter((k) => k.due)
        .map((k) => ({
          id: uid(),
          title: k.title,
          date: String(k.due).slice(0, 10),
          note: k.description || "",
          sourceItem: k.sourceItem || null,
        })),
    };
  if (to === "table")
    return {
      ...base,
      rows: items.map((k) => ({
        id: uid(),
        values: [k.title, k.assignee || "", k.done ? "Done" : "Open"],
      })),
    };
  return {
    ...base,
    notes: items.map((k) => ({
      id: uid(),
      text: [k.title, k.description].filter(Boolean).join("\n"),
    })),
  };
}

/** A card made from a planner item keeps a link back to it (FR-19). */
export function cardFromItem(it: {
  type: ItemType;
  id: string;
  title: string;
  due?: string;
  assignee?: string;
  priority?: Card["priority"];
}): Card {
  return {
    id: uid(),
    title: it.title,
    done: false,
    description: "",
    due: it.due || "",
    assignee: it.assignee || "",
    priority: it.priority || "medium",
    status: "todo",
    sourceItem: { type: it.type, id: it.id },
  };
}
