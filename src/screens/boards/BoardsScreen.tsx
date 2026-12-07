/* Boards (UC-06, FR-19) and read-only share links (FR-20). */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, ListPlus, Plus, Share2, Trash2 } from "lucide-react";
import { api, type Board, type BoardType, type PlannerItem } from "../../lib/api";
import { fmtEvent } from "../../lib/time";
import { useData } from "../../app/data";
import { ConfirmDialog, Dialog, DialogActions } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { Btn, Dot, Empty, Field, PageHead, Spinner } from "../../ui/primitives";
import { BoardView } from "./BoardView";
import {
  BOARD_TYPES,
  boardSummary,
  cardFromItem,
  cols,
  convertBoard,
  lanes,
  newBoard,
  uid,
  type CalEvent,
} from "./model";

export function BoardsScreen() {
  const { earn, completed } = useData();
  const { toast } = useToast();
  const [boards, setBoards] = useState<Board[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    api
      .boards()
      .then(setBoards)
      .catch((e) => toast((e as Error).message, { error: true }))
      .finally(() => setLoaded(true));
  }, [toast]);

  /** Local update + debounced save (each keystroke edits the board). */
  const update = useCallback(
    (b: Board) => {
      setBoards((list) => list.map((x) => (x.id === b.id ? b : x)));
      const t = timers.current.get(b.id);
      if (t) clearTimeout(t);
      if (!b.name.trim()) return; // a board needs a name; save once one is typed
      timers.current.set(
        b.id,
        setTimeout(() => {
          api
            .putBoard(b)
            .then((saved) =>
              setBoards((list) =>
                list.map((x) =>
                  x.id === saved.id ? { ...x, updatedAt: saved.updatedAt, share: saved.share } : x,
                ),
              ),
            )
            .catch((e) =>
              toast(`Couldn't save the board: ${(e as Error).message}`, { error: true }),
            );
        }, 500),
      );
    },
    [toast],
  );

  async function create(type: BoardType, name: string) {
    const b = newBoard(type, name);
    try {
      const saved = await api.putBoard(b);
      setBoards((l) => [saved, ...l]);
      setOpenId(saved.id);
      setCreating(false);
      earn("board-builder");
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteBoard(id);
      setBoards((l) => l.filter((b) => b.id !== id));
      setOpenId(null);
      toast("Board deleted.");
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const open = boards.find((b) => b.id === openId);
  if (open)
    return (
      <BoardDetail
        board={open}
        onBack={() => setOpenId(null)}
        onChange={update}
        onDelete={() => remove(open.id)}
        onShareChange={(share) =>
          setBoards((l) => l.map((b) => (b.id === open.id ? { ...b, share } : b)))
        }
        onCardAdded={() => earn("idea-sprout")}
        onCompleted={completed}
      />
    );

  const focusId = [...boards].sort(
    (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
  )[0]?.id;
  return (
    <div className="page">
      <PageHead
        title="Boards"
        sub="Arrange planner items your way"
        right={
          <Btn variant="primary" icon={Plus} onClick={() => setCreating(true)}>
            New board
          </Btn>
        }
      />
      {!loaded ? (
        <Spinner label="Loading boards" />
      ) : !boards.length ? (
        <section className="tile tile-w">
          <Empty
            glyph="[#]"
            title="No boards yet"
            action={<Btn onClick={() => setCreating(true)}>Create a board</Btn>}
          >
            Kanban, table, roadmap, calendar, checklist or notes. Add cards yourself or straight
            from your planner.
          </Empty>
        </section>
      ) : (
        <div className="boards">
          {boards.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`tile boardcard${b.id === focusId ? " tile-w" : ""}`}
              onClick={() => setOpenId(b.id)}
            >
              <span className="row">
                <span className="grow truncate" style={{ fontSize: 17, fontWeight: 600 }}>
                  {b.name}
                </span>
                {b.share?.active && (
                  <span className="label">
                    <Dot kind="live" /> Shared
                  </span>
                )}
              </span>
              <span className="label">
                {BOARD_TYPES.find((t) => t.id === b.type)?.name} · {boardSummary(b)}
              </span>
            </button>
          ))}
        </div>
      )}
      <NewBoardDialog open={creating} onClose={() => setCreating(false)} onCreate={create} />
    </div>
  );
}

function NewBoardDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (t: BoardType, name: string) => void;
}) {
  const [type, setType] = useState<BoardType>("kanban");
  const [name, setName] = useState("");
  return (
    <Dialog open={open} onClose={onClose} title="New board" icon={Plus} wide>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onCreate(type, name.trim());
        }}
      >
        <Field
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Tech Fest 2026"
          required
          maxLength={120}
          autoFocus
        />
        <div className="field">
          <span className="flabel" id="bt-l">
            Layout
          </span>
          <div className="boardtypes" role="group" aria-labelledby="bt-l">
            {BOARD_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                className="boardtype"
                aria-pressed={type === t.id}
                onClick={() => setType(t.id)}
              >
                <b>{t.name}</b>
                <span className="meta">{t.blurb}</span>
              </button>
            ))}
          </div>
        </div>
        <DialogActions>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary" disabled={!name.trim()}>
            Create board
          </Btn>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function BoardDetail({
  board,
  onBack,
  onChange,
  onDelete,
  onShareChange,
  onCardAdded,
  onCompleted,
}: {
  board: Board;
  onBack: () => void;
  onChange: (b: Board) => void;
  onDelete: () => void;
  onShareChange: (s: Board["share"]) => void;
  onCardAdded: () => void;
  onCompleted: () => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [picking, setPicking] = useState(false);
  const typeName = BOARD_TYPES.find((t) => t.id === board.type)?.name;

  return (
    <div className="page">
      <div className="ph">
        <div className="stack" style={{ gap: 6, minWidth: 0 }}>
          <div className="row">
            <Btn variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>
              All boards
            </Btn>
          </div>
          <label className="sr" htmlFor="board-name">
            Board name
          </label>
          <input
            id="board-name"
            className="input"
            value={board.name}
            maxLength={120}
            onChange={(e) => onChange({ ...board, name: e.target.value })}
            style={{
              fontSize: 26,
              fontWeight: 600,
              height: 52,
              background: "transparent",
              borderColor: "transparent",
              paddingLeft: 4,
            }}
          />
          <p className="ph-sub" style={{ marginTop: 0, paddingLeft: 4 }}>
            {typeName}
            {board.share?.active ? " · shared read-only" : ""}
          </p>
        </div>
        <div className="row wrap">
          <label className="sr" htmlFor="layout">
            Layout
          </label>
          <select
            id="layout"
            className="select"
            value={board.type}
            onChange={(e) => onChange(convertBoard(board, e.target.value as BoardType))}
          >
            {BOARD_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {board.type !== "notes" && board.type !== "table" && (
            <Btn size="sm" icon={ListPlus} onClick={() => setPicking(true)}>
              Add from planner
            </Btn>
          )}
          <Btn size="sm" icon={Share2} onClick={() => setSharing(true)}>
            Share
          </Btn>
          <Btn size="sm" variant="danger" icon={Trash2} onClick={() => setDeleting(true)}>
            Delete
          </Btn>
        </div>
      </div>
      <BoardView
        board={board}
        onChange={onChange}
        onCardAdded={onCardAdded}
        onCompleted={onCompleted}
      />
      <ShareDialog
        board={board}
        open={sharing}
        onClose={() => setSharing(false)}
        onShareChange={onShareChange}
      />
      <PickFromPlanner
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(it) => {
          onChange(addItemToBoard(board, it));
          onCardAdded();
          setPicking(false);
        }}
      />
      <ConfirmDialog
        open={deleting}
        icon={Trash2}
        danger
        title={`Delete “${board.name}”?`}
        consequence="The board and its cards are deleted for good, and any share link stops working."
        actionLabel="Delete board"
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false);
          onDelete();
        }}
      />
    </div>
  );
}

function addItemToBoard(board: Board, it: PlannerItem): Board {
  const title = it.type === "meeting" ? it.title : it.type === "task" ? it.description : it.text;
  const due = it.type === "meeting" ? it.datetime : it.type === "task" ? it.due : "";
  const card = cardFromItem({
    type: it.type,
    id: it.id,
    title,
    due,
    assignee: it.type === "task" ? it.assignee : "",
    priority: it.type === "task" ? it.priority : "medium",
  });
  if (board.type === "kanban") {
    const c = cols(board);
    return {
      ...board,
      columns: c.map((x, i) => (i === 0 ? { ...x, cards: [card, ...x.cards] } : x)),
    };
  }
  if (board.type === "roadmap") {
    const l = lanes(board);
    return {
      ...board,
      lanes: l.map((x, i) => (i === 0 ? { ...x, items: [card, ...x.items] } : x)),
    };
  }
  if (board.type === "checklist")
    return { ...board, items: [card, ...((board.items || []) as unknown[])] };
  if (board.type === "calendar") {
    const ev: CalEvent = {
      id: uid(),
      title,
      date: (due || new Date().toISOString()).slice(0, 10),
      time: due.length > 10 ? due.slice(11, 16) : "",
      note: "",
      sourceItem: card.sourceItem,
    };
    return { ...board, events: [...((board.events || []) as CalEvent[]), ev] };
  }
  return board;
}

function PickFromPlanner({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (it: PlannerItem) => void;
}) {
  const { planner } = useData();
  const items = [
    ...planner.tasks.filter((t) => !t.done),
    ...planner.meetings.filter((m) => !m.done),
  ] as PlannerItem[];
  return (
    <Dialog open={open} onClose={onClose} title="Add from planner" icon={ListPlus} wide>
      <p className="muted">The card keeps a link back to the planner item it came from.</p>
      {items.length ? (
        <ul className="list" style={{ maxHeight: 360, overflow: "auto" }}>
          {items.map((it) => (
            <li key={it.id}>
              <div className="li-main">
                <b>{it.type === "meeting" ? it.title : it.type === "task" ? it.description : ""}</b>
                <span className="meta">
                  {it.type === "meeting" ? "Meeting" : "Task"} · {it.author} in {it.chatName}
                </span>
              </div>
              <Btn size="sm" icon={Plus} onClick={() => onPick(it)}>
                Add
              </Btn>
            </li>
          ))}
        </ul>
      ) : (
        <p className="meta">No open tasks or meetings in your planner.</p>
      )}
      <DialogActions>
        <Btn onClick={onClose}>Close</Btn>
      </DialogActions>
    </Dialog>
  );
}

function ShareDialog({
  board,
  open,
  onClose,
  onShareChange,
}: {
  board: Board;
  open: boolean;
  onClose: () => void;
  onShareChange: (s: Board["share"]) => void;
}) {
  const { toast } = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = !!board.share?.active;

  async function create() {
    setBusy(true);
    try {
      const r = await api.shareBoard(board.id);
      setUrl(r.url);
      onShareChange({ active: true, createdAt: r.createdAt });
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    setBusy(true);
    try {
      await api.unshareBoard(board.id);
      setUrl(null);
      onShareChange({ active: false, createdAt: null });
      toast("Share link revoked. It stops working straight away.");
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied.");
    } catch {
      toast("Couldn't copy. Select the link and copy it yourself.", { error: true });
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={`Share “${board.name}”`} icon={Share2}>
      <p className="consequence">
        Anyone with this link can view the board. They can't edit it and never see the chat messages
        behind it.
      </p>
      {url ? (
        <>
          <div className="sharebox">
            <span title={url}>{url.replace(/^https?:\/\//, "")}</span>
            <Btn size="sm" icon={Copy} onClick={copy}>
              Copy
            </Btn>
          </div>
          <p className="meta">Shown once — copy it now. Creating a new link replaces this one.</p>
        </>
      ) : active ? (
        <p className="meta">
          A link is active
          {board.share?.createdAt ? ` (created ${fmtEvent(board.share.createdAt)})` : ""}. For
          security we only show a link once; create a new one to copy it again (the old one stops
          working).
        </p>
      ) : (
        <p className="meta">No link yet.</p>
      )}
      <DialogActions>
        {active && (
          <Btn variant="danger" onClick={revoke} disabled={busy}>
            Revoke link
          </Btn>
        )}
        <Btn onClick={create} disabled={busy}>
          {active ? "Create a new link" : "Create link"}
        </Btn>
        <Btn variant="primary" onClick={onClose}>
          Done
        </Btn>
      </DialogActions>
    </Dialog>
  );
}
