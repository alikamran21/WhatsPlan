/* Edit a planner item (FR-16). Only the allowlisted fields are sent (NFR-10). */
import { useEffect, useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import type { PlannerItem } from "../../lib/api";
import { parseWhen, isoDay, isoLocal } from "../../lib/time";
import { Dialog, DialogActions } from "../../ui/Dialog";
import { Btn, Field } from "../../ui/primitives";

const toInput = (s: string) => {
  const p = parseWhen(s);
  if (!p) return "";
  return p.hasTime ? isoLocal(p.date) : `${isoDay(p.date)}T09:00`;
};

export function EditItemDialog({
  item,
  onClose,
  onSave,
}: {
  item: PlannerItem | null;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    if (item.type === "meeting")
      setF({
        title: item.title,
        datetime: toInput(item.datetime),
        location: item.location,
        link: item.link,
      });
    else if (item.type === "task")
      setF({
        description: item.description,
        assignee: item.assignee,
        due: toInput(item.due),
        priority: item.priority || "medium",
      });
    else setF({ text: item.text });
  }, [item]);

  if (!item) return null;
  const set = (k: string) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!item) return;
    const patch: Record<string, unknown> = {};
    if (item.type === "meeting") {
      patch.title = f.title.trim();
      patch.datetime = f.datetime || "";
      patch.location = f.location.trim();
      patch.link = f.link.trim();
      patch.incomplete = !f.datetime;
    } else if (item.type === "task") {
      patch.description = f.description.trim();
      patch.assignee = f.assignee.trim();
      patch.due = f.due || "";
      patch.priority = f.priority;
      patch.incomplete = false;
    } else {
      patch.text = f.text.trim();
    }
    setBusy(true);
    try {
      await onSave(patch);
      onClose();
    } catch {
      /* toast shown by the data layer */
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Edit ${item.type}`} icon={Pencil}>
      <form className="stack" onSubmit={submit}>
        {item.type === "meeting" && (
          <>
            <Field
              label="Title"
              value={f.title || ""}
              onChange={set("title")}
              required
              maxLength={200}
            />
            <Field
              label="Date and time"
              type="datetime-local"
              value={f.datetime || ""}
              onChange={set("datetime")}
              help="Leave empty if no time was given."
            />
            <Field
              label="Place"
              value={f.location || ""}
              onChange={set("location")}
              maxLength={200}
            />
            <Field
              label="Meeting link"
              type="url"
              value={f.link || ""}
              onChange={set("link")}
              help="Only links on approved meeting services become clickable."
              maxLength={500}
            />
          </>
        )}
        {item.type === "task" && (
          <>
            <Field
              label="Task"
              value={f.description || ""}
              onChange={set("description")}
              required
              maxLength={300}
            />
            <Field
              label="Assigned to"
              value={f.assignee || ""}
              onChange={set("assignee")}
              maxLength={80}
            />
            <Field label="Due" type="datetime-local" value={f.due || ""} onChange={set("due")} />
            <div className="field">
              <label htmlFor="prio">Priority</label>
              <select id="prio" className="select" value={f.priority} onChange={set("priority")}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </>
        )}
        {item.type === "announcement" && (
          <div className="field">
            <label htmlFor="ann">Announcement</label>
            <textarea
              id="ann"
              className="textarea"
              value={f.text || ""}
              onChange={set("text")}
              required
              maxLength={1000}
            />
          </div>
        )}
        <DialogActions>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Btn>
        </DialogActions>
      </form>
    </Dialog>
  );
}
