/* The signature: every planner item carries a source receipt (FR-17).
 * White dot = AI · hollow ring + outline = keyword match (FR-14) ·
 * dotted + "deleted" = original message purged (FR-21) · accent = just arrived. */
import type { ItemBase } from "../lib/api";
import { Avatar, Dot, cx } from "./primitives";

const RETENTION_MS = 24 * 3_600_000;

export function looksPurged(item: Pick<ItemBase, "messageId" | "createdAt">, now = Date.now()) {
  return !item.messageId || now - item.createdAt > RETENTION_MS;
}

export function Receipt({
  item,
  fresh,
  onOpen,
}: {
  item: ItemBase;
  fresh?: boolean;
  onOpen: () => void;
}) {
  const kw = item.source === "keyword";
  const purged = looksPurged(item);
  const who = item.author || "Someone";
  const chat = item.chatName || "a chat";
  return (
    <button
      type="button"
      className={cx("receipt", kw && "is-kw", purged && "is-purged", fresh && "is-new")}
      onClick={onOpen}
      aria-label={`Source: ${who} in ${chat}. ${kw ? "Sorted by keyword match." : "Sorted by AI."} ${purged ? "Original message deleted." : "View original message."}`}
    >
      <Avatar name={who} size="xs" />
      <span className="receipt-txt">
        <b>{who}</b> in {chat}
      </span>
      <span className="receipt-meta">
        <Dot kind={fresh ? "live" : purged || kw ? "idle" : "ok"} />
        {kw ? "keyword match" : "AI"}
        {purged ? " · deleted" : ""}
      </span>
    </button>
  );
}
