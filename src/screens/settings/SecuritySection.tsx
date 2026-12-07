/* Settings › Security (UC-08): WhatsApp link (FR-07, FR-08), sessions (FR-04),
 * authenticator app (FR-05) and the security log (FR-24). */
import { useCallback, useEffect, useState } from "react";
import {
  Copy,
  Download,
  KeyRound,
  Link2,
  Monitor,
  Puzzle,
  Smartphone,
  Unlink,
  Unlock,
} from "lucide-react";
import { api, ApiError, type AuditEvent, type Session } from "../../lib/api";
import { fmtDate, fmtEvent } from "../../lib/time";
import { useAuth } from "../../app/auth";
import { useData } from "../../app/data";
import { fmtNumber } from "../../app/Shell";
import type { Route } from "../../app/route";
import { useConfirm } from "../../ui/StepUp";
import { useToast } from "../../ui/Toast";
import { Avatar, Btn, Dot, Icon, OtpInput, Spinner, Switch, TileHead } from "../../ui/primitives";

export function deviceName(ua: string) {
  const b = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const o = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return o ? `${b} on ${o}` : b;
}

const EVENT_LABEL: Record<string, string> = {
  account_created: "Account created",
  signin_success: "Signed in",
  signin_failure: "Sign-in failed",
  account_locked: "Account locked for 15 minutes",
  signout: "Signed out",
  session_ended: "Session ended",
  code_requested: "Code requested",
  stepup_passed: "Identity confirmed",
  privacy_accepted: "Privacy notice accepted",
  whatsapp_linked: "WhatsApp linked",
  whatsapp_unlinked: "WhatsApp unlinked",
  read_only_changed: "Read-only changed",
  ai_reading_on: "AI reading turned on",
  ai_reading_off: "AI reading turned off",
  totp_enabled: "Authenticator app turned on",
  totp_disabled: "Authenticator app turned off",
  recovery_code_used: "Recovery code used",
  board_shared: "Board shared",
  board_unshared: "Board link revoked",
  data_exported: "Data downloaded",
  account_deleted: "Account deleted",
  admin_access_denied: "Admin access refused",
  meeting_domains_changed: "Meeting services changed",
};
export const eventLabel = (t: string) => EVENT_LABEL[t] || t.replace(/_/g, " ");
const SEVERE = new Set([
  "signin_failure",
  "account_locked",
  "recovery_code_used",
  "admin_access_denied",
]);

export function SecuritySection({ go }: { go: (r: Route) => void }) {
  const { user, refresh, endLocally } = useAuth();
  const { wa, setWa, refreshWa } = useData();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [log, setLog] = useState<AuditEvent[] | null>(null);
  const [more, setMore] = useState(true);
  const [totp, setTotp] = useState<"idle" | "setup">("idle");

  const loadSessions = useCallback(
    () =>
      api
        .sessions()
        .then(setSessions)
        .catch(() => setSessions([])),
    [],
  );
  const loadLog = useCallback(
    () =>
      api
        .audit()
        .then((l) => {
          setLog(l);
          setMore(l.length >= 50);
        })
        .catch(() => setLog([])),
    [],
  );
  useEffect(() => {
    void loadSessions();
    void loadLog();
  }, [loadSessions, loadLog]);

  async function olderLog() {
    if (!log?.length) return;
    const older = await api.audit(log[log.length - 1].at).catch(() => []);
    setLog([...log, ...older]);
    setMore(older.length >= 50);
  }

  async function endSession(s: Session) {
    try {
      await api.endSession(s.id);
      if (s.current) return endLocally("You ended this session.");
      toast("Session ended.");
      void loadSessions();
      void loadLog();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }
  async function endOthers() {
    try {
      const r = await api.endOtherSessions();
      toast(
        r.revoked
          ? `Ended ${r.revoked} other session${r.revoked === 1 ? "" : "s"}.`
          : "No other sessions to end.",
      );
      void loadSessions();
      void loadLog();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  async function setReadOnly(on: boolean) {
    if (!on) {
      const ok = await confirm({
        title: "Let WhatsPlan send messages?",
        consequence:
          "Turning off read-only lets WhatsPlan send the messages you type from your WhatsApp number.",
        body: () => (
          <p className="muted">
            WhatsPlan never sends anything you didn't type, and stops after 20 messages an hour.
          </p>
        ),
        actionLabel: "Turn off read-only",
        cancelLabel: "Keep read-only",
        icon: Unlock,
        stepUp: true,
      });
      if (!ok) return;
    }
    try {
      setWa(await api.setReadOnly(on));
      toast(
        on ? "Read-only is on." : "Read-only is off. Sending is limited to 20 messages an hour.",
      );
      void loadLog();
    } catch (e) {
      toast(
        (e as ApiError).code === "STEP_UP_REQUIRED"
          ? "Please confirm it's you first."
          : (e as Error).message,
        { error: true },
      );
    }
  }

  async function unlink() {
    const ok = await confirm({
      title: "Unlink WhatsApp?",
      consequence:
        "Unlinking signs WhatsPlan out of your WhatsApp and deletes its saved session from our server.",
      body: () => (
        <p className="muted">
          Your planner and boards stay. To use WhatsPlan with WhatsApp again you'll scan a new QR
          code.
        </p>
      ),
      actionLabel: "Unlink WhatsApp",
      icon: Unlink,
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await api.unlink();
      toast(
        r.phoneCleanup
          ? "Unlinked and deleted. WhatsApp couldn't be reached, so also remove the device under Settings › Linked devices on your phone."
          : "WhatsApp unlinked and its session deleted.",
        { ms: r.phoneCleanup ? 12000 : 5000 },
      );
      await refreshWa();
      void loadLog();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  async function disableTotp() {
    const ok = await confirm({
      title: "Turn off the authenticator app?",
      consequence: "Signing in will need only your password again, which is less secure.",
      actionLabel: "Turn it off",
      icon: KeyRound,
      danger: true,
      stepUp: true,
    });
    if (!ok) return;
    try {
      await api.totpDisable();
      await refresh();
      toast("Authenticator app turned off.");
      void loadLog();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const linked = wa.status === "linked";
  if (totp === "setup")
    return (
      <TotpSetup
        onDone={async () => {
          setTotp("idle");
          await refresh();
          void loadLog();
        }}
        onCancel={() => setTotp("idle")}
      />
    );

  return (
    <>
      <section className="tile tile-w" aria-labelledby="s-wa">
        <TileHead title="WhatsApp link" id="s-wa" />
        {linked ? (
          <>
            <div className="row wrap" style={{ marginTop: 6 }}>
              <Avatar name={wa.me?.name || "WhatsApp"} />
              <div className="grow">
                <b style={{ fontSize: 17 }}>{wa.me?.name || "Your WhatsApp"}</b>
                <p className="meta">{fmtNumber(wa.me?.number) || "Linked device"}</p>
              </div>
              <span className="label">
                <Dot kind="live" /> Linked
              </span>
            </div>
            <ul className="list" style={{ marginTop: 10 }}>
              <li>
                <div className="li-main">
                  <b>Read-only</b>
                  <span className="meta">
                    WhatsPlan can't send messages from your account while this is on.
                  </span>
                </div>
                <Switch checked={wa.readOnly} label="Read-only mode" onChange={setReadOnly} />
              </li>
              <li>
                <div className="li-main">
                  <b>Unlink WhatsApp</b>
                  <span className="meta">Signs WhatsPlan out and deletes its saved session.</span>
                </div>
                <Btn size="sm" variant="danger-tile" icon={Unlink} onClick={unlink}>
                  Unlink
                </Btn>
              </li>
            </ul>
          </>
        ) : (
          <div className="row wrap" style={{ marginTop: 6 }}>
            <p className="grow meta" style={{ minWidth: 220 }}>
              {wa.status === "reconnecting"
                ? "Restoring your link…"
                : wa.status === "waiting_for_scan"
                  ? "Waiting for you to scan the QR code."
                  : "WhatsApp isn't linked."}
            </p>
            <Btn icon={Link2} onClick={() => go({ screen: "connect" })}>
              {wa.status === "waiting_for_scan" ? "Show QR code" : "Connect WhatsApp"}
            </Btn>
            {(wa.status === "reconnecting" || wa.status === "disconnected") && (
              <Btn variant="danger-tile" icon={Unlink} onClick={unlink}>
                Unlink
              </Btn>
            )}
          </div>
        )}
      </section>

      <section className="tile" aria-labelledby="s-ses">
        <div className="tile-h">
          <h2 id="s-ses">Where you're signed in</h2>
          <Btn size="sm" onClick={endOthers}>
            End all other sessions
          </Btn>
        </div>
        {!sessions ? (
          <Spinner label="Loading sessions" />
        ) : (
          <ul className="list">
            {sessions.map((s) => (
              <li key={s.id}>
                <Dot kind={s.current ? "live" : "ok"} />
                <Icon
                  as={
                    s.kind === "extension"
                      ? Puzzle
                      : /Android|iPhone/.test(s.userAgent)
                        ? Smartphone
                        : Monitor
                  }
                />
                <div className="li-main">
                  <b>{s.kind === "extension" ? "WhatsPlan extension" : deviceName(s.userAgent)}</b>
                  {s.current && (
                    <span className="label" style={{ marginLeft: 8 }}>
                      This device
                    </span>
                  )}
                  <span className="meta">
                    {s.kind === "extension" ? "Extension" : "Browser"} · {s.ip || "unknown IP"} ·
                    signed in {fmtEvent(s.createdAt)}
                  </span>
                </div>
                <span className="li-meta">{s.current ? "active now" : fmtEvent(s.lastSeenAt)}</span>
                <Btn size="sm" onClick={() => endSession(s)}>
                  {s.current ? "Sign out" : "End"}
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="tile" aria-labelledby="s-totp">
        <div className="tile-h">
          <h2 id="s-totp">Authenticator app</h2>
          <span className="label">
            <Dot kind={user?.totpEnabled ? "ok" : "idle"} /> {user?.totpEnabled ? "On" : "Off"}
          </span>
        </div>
        <div className="row wrap" style={{ justifyContent: "space-between" }}>
          <p className="muted grow" style={{ minWidth: 240 }}>
            {user?.totpEnabled
              ? "Every sign-in asks for a 6-digit code from your authenticator app. Keep your recovery codes somewhere safe."
              : "Ask for a 6-digit code from an authenticator app every time you sign in. Stronger than email codes."}
          </p>
          {user?.totpEnabled ? (
            user.role !== "admin" && (
              <Btn variant="danger" onClick={disableTotp}>
                Turn off
              </Btn>
            )
          ) : (
            <Btn variant="primary" icon={KeyRound} onClick={() => setTotp("setup")}>
              Set up authenticator
            </Btn>
          )}
        </div>
      </section>

      <section className="tile" aria-labelledby="s-log">
        <TileHead title="Security log" right="Last 180 days" id="s-log" />
        {!log ? (
          <Spinner label="Loading the security log" />
        ) : (
          <ul className="list log">
            {log.map((e) => (
              <li key={e.id} className={SEVERE.has(e.type) ? "sev" : undefined}>
                <Dot />
                <div className="li-main">
                  <b>{eventLabel(e.type)}</b>
                  <span className="meta">
                    {[e.detail, deviceName(e.userAgent || ""), e.ip].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <span className="li-meta">{fmtEvent(e.at)}</span>
              </li>
            ))}
            {!log.length && <li className="meta">No events yet.</li>}
          </ul>
        )}
        {more && !!log?.length && (
          <div style={{ marginTop: 8 }}>
            <Btn variant="ghost" size="sm" onClick={olderLog}>
              Show older events
            </Btn>
          </div>
        )}
      </section>
    </>
  );
}

/* ---------- authenticator set-up (FR-05) ---------- */
export function TotpSetup({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .totpSetup()
      .then((r) => setSetup({ secret: r.secret, qr: r.qr }))
      .catch((e) => setErr((e as Error).message));
  }, []);

  async function verify() {
    if (code.length !== 6) return setErr("Enter the 6-digit code.");
    setBusy(true);
    setErr(null);
    try {
      const r = await api.totpEnable(code);
      setCodes(r.recoveryCodes);
    } catch (e) {
      setErr(
        (e as ApiError).code === "TOO_MANY_ATTEMPTS"
          ? "Too many wrong codes. Wait 15 minutes and try again."
          : "That code is not correct. Check your phone's clock and try the newest code.",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  const text = codes?.join("\n") || "";
  return (
    <>
      <section className="tile" aria-labelledby="t-h">
        <div className="tile-h">
          <h2 id="t-h">Set up an authenticator app</h2>
          {!codes && (
            <Btn variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Btn>
          )}
        </div>
        <ol className="steps" style={{ marginTop: 8 }}>
          <li className={codes ? "done" : "now"}>
            <div className="stack" style={{ gap: 10 }}>
              <b>Scan this code with your authenticator app</b>
              {setup ? (
                <div className="row wrap" style={{ alignItems: "flex-start", gap: 18 }}>
                  <img className="qr" src={setup.qr} alt="QR code for your authenticator app" />
                  <div className="stack" style={{ gap: 8 }}>
                    <p className="meta">Can't scan? Enter this key instead:</p>
                    <span className="secret">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</span>
                    <p className="meta">
                      Works with Google Authenticator, Microsoft Authenticator, 2FAS and Aegis.
                    </p>
                  </div>
                </div>
              ) : err ? (
                <p className="err">{err}</p>
              ) : (
                <Spinner />
              )}
            </div>
          </li>
          <li className={codes ? "done" : ""}>
            <div className="stack" style={{ gap: 8 }}>
              <b>Enter the 6-digit code it shows</b>
              {codes ? (
                <span className="label">
                  <Dot /> Code accepted
                </span>
              ) : (
                <form
                  className="row wrap"
                  style={{ alignItems: "flex-end" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void verify();
                  }}
                >
                  <OtpInput
                    label="Authenticator code"
                    value={code}
                    onChange={setCode}
                    error={setup ? err : null}
                  />
                  <Btn type="submit" variant="primary" disabled={busy || code.length !== 6}>
                    {busy ? "Checking…" : "Verify"}
                  </Btn>
                </form>
              )}
            </div>
          </li>
          <li className={codes ? "now" : ""}>
            <div className="stack" style={{ gap: 10 }}>
              <b>Save your recovery codes</b>
              <p className="muted">
                Each code works once. Use one if you lose your phone. This is the only time we show
                them.
              </p>
            </div>
          </li>
        </ol>
      </section>
      {codes && (
        <section className="tile tile-w" aria-labelledby="t-c">
          <TileHead title="Recovery codes · shown once" right={`${codes.length} codes`} id="t-c" />
          <div className="codes" style={{ margin: "10px 0 16px" }}>
            {codes.map((c) => (
              <span key={c}>{c.toUpperCase()}</span>
            ))}
          </div>
          <div className="row wrap">
            <Btn
              size="sm"
              icon={Download}
              onClick={() => {
                const blob = new Blob(
                  [
                    `WhatsPlan recovery codes (${fmtDate(Date.now())})\nEach code works once.\n\n${text.toUpperCase()}\n`,
                  ],
                  { type: "text/plain" },
                );
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "whatsplan-recovery-codes.txt";
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Download codes
            </Btn>
            <Btn
              size="sm"
              icon={Copy}
              onClick={() =>
                navigator.clipboard
                  .writeText(text.toUpperCase())
                  .then(() => toast("Codes copied."))
                  .catch(() => toast("Couldn't copy.", { error: true }))
              }
            >
              Copy
            </Btn>
            <span className="grow" />
            <Btn onClick={onDone}>I've saved my codes</Btn>
          </div>
        </section>
      )}
    </>
  );
}
