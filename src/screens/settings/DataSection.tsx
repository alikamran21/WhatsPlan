/* Settings › Your data (UC-07): export (FR-22), retention (FR-21), deletion (FR-23). */
import { useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../app/auth";
import { useConfirm } from "../../ui/StepUp";
import { useToast } from "../../ui/Toast";
import { Btn, TileHead } from "../../ui/primitives";

export function DataSection() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { endLocally } = useAuth();
  const [busy, setBusy] = useState(false);

  async function exportData() {
    const ok = await confirm({
      title: "Download your data?",
      consequence:
        "This saves one file with everything WhatsPlan holds about you, so keep it somewhere private.",
      actionLabel: "Download my data",
      icon: Download,
      stepUp: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `whatsplan-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast("Your data was downloaded.");
    } catch (e) {
      toast(
        (e as ApiError).code === "STEP_UP_REQUIRED"
          ? "Please confirm it's you first."
          : (e as Error).message,
        { error: true },
      );
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    const ok = await confirm({
      title: "Delete your account?",
      consequence:
        "Deleting your account erases your planner, boards and WhatsApp link within an hour, and it can't be undone.",
      actionLabel: "Delete account",
      icon: Trash2,
      danger: true,
      stepUp: true,
      body: (setOk) => <TypeDelete onValid={setOk} />,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.deleteAccount();
      endLocally("Your account was deleted. Thanks for trying WhatsPlan.");
    } catch (e) {
      toast(
        (e as ApiError).code === "STEP_UP_REQUIRED"
          ? "Please confirm it's you first."
          : (e as Error).message,
        { error: true },
      );
      setBusy(false);
    }
  }

  return (
    <>
      <section className="tile" aria-labelledby="d-ex">
        <TileHead title="Download my data" id="d-ex" />
        <div className="stack">
          <p className="muted">
            One JSON file with your profile, chat settings, planner items, boards, reminders and
            security log — plus any message text still inside its 24-hour window. We'll ask you to
            confirm it's you first.
          </p>
          <div>
            <Btn icon={Download} onClick={exportData} disabled={busy}>
              Download my data
            </Btn>
          </div>
        </div>
      </section>
      <section className="tile tile-w" aria-labelledby="d-keep">
        <TileHead title="What we keep, and for how long" id="d-keep" />
        <table className="t t-stack">
          <thead>
            <tr>
              <th>Data</th>
              <th>Kept</th>
              <th>Shared with</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Message text</td>
              <td>24 hours, encrypted</td>
              <td>Groq — only chats with AI reading on</td>
            </tr>
            <tr>
              <td>Planner items and boards</td>
              <td>Until you delete them</td>
              <td>Nobody (unless you share a board)</td>
            </tr>
            <tr>
              <td>Email address</td>
              <td>Until you delete your account</td>
              <td>Brevo, to send codes</td>
            </tr>
            <tr>
              <td>Security log</td>
              <td>180 days</td>
              <td>Nobody</td>
            </tr>
            <tr>
              <td>WhatsApp session</td>
              <td>Until you unlink, encrypted</td>
              <td>Nobody</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="tile" aria-labelledby="d-del">
        <div className="tile-h">
          <h2 id="d-del" className="danger-title">
            Delete my account
          </h2>
        </div>
        <div className="stack">
          <p className="muted">
            Unlinks WhatsApp, signs you out everywhere and erases your planner, boards and settings
            within an hour. This can't be undone.
          </p>
          <div>
            <Btn variant="danger" icon={Trash2} onClick={deleteAccount} disabled={busy}>
              Delete my account…
            </Btn>
          </div>
        </div>
      </section>
    </>
  );
}

function TypeDelete({ onValid }: { onValid: (ok: boolean) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="field">
      <label htmlFor="type-delete">Type DELETE to confirm</label>
      <input
        id="type-delete"
        className="input"
        autoComplete="off"
        value={v}
        data-autofocus
        onChange={(e) => {
          setV(e.target.value);
          onValid(e.target.value === "DELETE");
        }}
      />
    </div>
  );
}
