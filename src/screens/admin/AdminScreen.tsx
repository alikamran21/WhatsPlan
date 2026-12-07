/* Administrator dashboard (UC-09, FR-27): service health and security events —
 * never any user's messages, planner or boards. Needs TOTP (FR-05). */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Lock, LogOut, Plus, RefreshCw, X } from "lucide-react";
import { api, ApiError, type AdminEvent, type AdminHealth } from "../../lib/api";
import { fmtEvent } from "../../lib/time";
import { useAuth } from "../../app/auth";
import { useToast } from "../../ui/Toast";
import {
  Btn,
  Dot,
  DotMeter,
  IconBtn,
  Logo,
  Note,
  PageHead,
  Pill,
  Seg,
  Spinner,
  TileHead,
  Wordmark,
} from "../../ui/primitives";
import { deviceName, eventLabel, TotpSetup } from "../settings/SecuritySection";

const FILTERS = [
  { value: "", label: "All" },
  { value: "account_locked", label: "Lockouts" },
  { value: "signin_failure", label: "Sign-in failures" },
  { value: "admin_access_denied", label: "Admin denied" },
] as const;

const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function AdminScreen() {
  const { user, signOut, refresh } = useAuth();
  const [needTotp, setNeedTotp] = useState(false);
  const [health, setHealth] = useState<AdminHealth | null>(null);
  const [updated, setUpdated] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setHealth(await api.adminHealth());
      setUpdated(Date.now());
      setNeedTotp(false);
    } catch (e) {
      if ((e as ApiError).code === "TOTP_SETUP_REQUIRED") setNeedTotp(true);
    }
  }, []);
  useEffect(() => {
    void load();
    const iv = setInterval(load, 15_000);
    return () => clearInterval(iv);
  }, [load]);

  return (
    <div className="adm">
      <header className="adm-top">
        <Logo />
        <Wordmark />
        <Pill>Operations</Pill>
        <span className="grow" />
        <span className="adm-who label">
          {user?.email} · authenticator {user?.totpEnabled ? "on" : "off"}
        </span>
        <IconBtn icon={LogOut} label="Sign out" onClick={() => signOut()} />
      </header>
      <main className="main">
        <div className="page solo-page" style={{ paddingTop: 8 }}>
          {needTotp ? (
            <>
              <PageHead
                title="Set up your authenticator"
                sub="Administrators must use an authenticator app before they can see the dashboard (FR-05)."
              />
              <div className="grid">
                <Note icon={KeyRound}>
                  Set up the authenticator below. From then on every administrator sign-in asks for
                  a code from it.
                </Note>
                {!user?.totpEnabled ? (
                  <TotpSetup
                    onDone={async () => {
                      await refresh();
                      void load();
                    }}
                    onCancel={() => signOut()}
                  />
                ) : (
                  <Note icon={KeyRound}>
                    This session was opened without the authenticator. Sign out and sign in again
                    with a code to open the dashboard.
                  </Note>
                )}
              </div>
            </>
          ) : !health ? (
            <Spinner label="Loading service health" />
          ) : (
            <Dashboard health={health} updated={updated} onRefresh={load} />
          )}
        </div>
      </main>
    </div>
  );
}

function Dashboard({
  health,
  updated,
  onRefresh,
}: {
  health: AdminHealth;
  updated: number | null;
  onRefresh: () => void;
}) {
  const { toast } = useToast();
  const [type, setType] = useState("");
  const [events, setEvents] = useState<AdminEvent[] | null>(null);
  const [domains, setDomains] = useState<string[] | null>(null);
  const [newDomain, setNewDomain] = useState("");
  const [domErr, setDomErr] = useState<string | null>(null);

  useEffect(() => {
    setEvents(null);
    api
      .adminEvents(type || undefined)
      .then(setEvents)
      .catch(() => setEvents([]));
  }, [type, updated]);
  useEffect(() => {
    api
      .adminDomains()
      .then((r) => setDomains(r.domains))
      .catch(() => setDomains([]));
  }, []);

  async function saveDomains(next: string[]) {
    try {
      const r = await api.adminSetDomains(next);
      setDomains(r.domains);
      toast("Approved meeting services updated. The change is logged.");
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }
  function add(e: FormEvent) {
    e.preventDefault();
    const d = newDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!DOMAIN_RE.test(d)) return setDomErr("Enter a domain like jitsi.org.");
    if (domains?.includes(d)) return setDomErr("That domain is already on the list.");
    setDomErr(null);
    setNewDomain("");
    void saveDomains([...(domains || []), d]);
  }

  const q = health.quota;
  const errTotal =
    health.errors.classifier + health.errors.email + health.errors.whatsapp + health.errors.api;
  return (
    <>
      <PageHead
        title="Service health"
        sub={`Updated ${updated ? fmtEvent(updated) : "just now"} · up ${Math.floor(health.uptimeSec / 3600)} h ${Math.floor((health.uptimeSec % 3600) / 60)} min · ${health.accounts} account${health.accounts === 1 ? "" : "s"}`}
        right={
          <Btn size="sm" icon={RefreshCw} onClick={onRefresh}>
            Refresh
          </Btn>
        }
      />
      <div className="grid">
        <section className="tile tile-w" aria-labelledby="af">
          <TileHead title="WhatsApp links" id="af" />
          <div className="stats">
            <div>
              <span className="fig">{health.whatsapp.activeLinks}</span>
              <p className="label" style={{ marginTop: 8 }}>
                Linked
              </p>
            </div>
            <div>
              <span className="fig">{health.whatsapp.reconnecting}</span>
              <p className="label" style={{ marginTop: 8 }}>
                {health.whatsapp.reconnecting > 0 && <Dot kind="live" />} Reconnecting
              </p>
            </div>
            <div>
              <span className="fig">{health.errors.whatsapp}</span>
              <p className="label" style={{ marginTop: 8 }}>
                Bridge errors
              </p>
            </div>
          </div>
        </section>
        <Note icon={Lock}>
          You can see service health and security events. You can't open any user's chats, planner
          or boards — those requests are refused and logged.
        </Note>
        <div className="adm-grid">
          <section className="tile" aria-labelledby="ah">
            <TileHead title="Status" id="ah" />
            <ul className="list">
              <li>
                <Dot />
                <div className="li-main">
                  <b>Classifier</b>
                  <span className="meta">
                    {health.classifier.mode === "ai"
                      ? `AI · ${health.classifier.model}`
                      : "Keyword classifier (no AI key configured)"}
                  </span>
                </div>
                <span className="li-meta">
                  {health.classifier.mode === "ai" ? "AI" : "Keyword"}
                </span>
              </li>
              <li>
                <Dot kind={health.whatsapp.reconnecting ? "live" : "ok"} />
                <div className="li-main">
                  <b>WhatsApp bridge</b>
                  <span className="meta">
                    {health.whatsapp.activeLinks} linked · {health.whatsapp.reconnecting}{" "}
                    reconnecting
                  </span>
                </div>
                <span className="li-meta">{health.whatsapp.reconnecting ? "Degraded" : "OK"}</span>
              </li>
              <li>
                <Dot kind={health.errors.email ? "fail" : "ok"} />
                <div className="li-main">
                  <b>Email (Brevo)</b>
                  <span className="meta">
                    {health.errors.email} error{health.errors.email === 1 ? "" : "s"} since start
                  </span>
                </div>
                <span className="li-meta">
                  {health.errors.email ? `${health.errors.email} failed` : "OK"}
                </span>
              </li>
              <li>
                <Dot kind={health.errors.classifier ? "fail" : "ok"} />
                <div className="li-main">
                  <b>Classifier errors</b>
                  <span className="meta">AI failures fall back to the keyword classifier</span>
                </div>
                <span className="li-meta">
                  {health.errors.classifier ? `${health.errors.classifier} failed` : "None"}
                </span>
              </li>
              <li>
                <Dot kind={health.errors.api ? "fail" : "ok"} />
                <div className="li-main">
                  <b>API errors</b>
                  <span className="meta">
                    Unexpected server errors · {errTotal} errors in total
                  </span>
                </div>
                <span className="li-meta">
                  {health.errors.api ? `${health.errors.api} failed` : "None"}
                </span>
              </li>
            </ul>
          </section>
          <section className="tile" aria-labelledby="aq">
            <TileHead title="Free-tier quota today" id="aq" />
            <div className="stack" style={{ gap: 18, marginTop: 6 }}>
              <div className="stack" style={{ gap: 8 }}>
                <div className="row">
                  <b className="grow">Groq requests</b>
                  <span>
                    {q.ai.today.toLocaleString()} / {q.ai.dailyLimit.toLocaleString()}
                  </span>
                </div>
                <DotMeter value={q.ai.today} max={q.ai.dailyLimit} label="Groq requests today" />
                <p className="meta">Last minute: {q.ai.lastMinute}</p>
              </div>
              <div className="stack" style={{ gap: 8 }}>
                <div className="row">
                  <b className="grow">Brevo emails</b>
                  <span>
                    {q.email.today.toLocaleString()} / {q.email.dailyLimit.toLocaleString()}
                  </span>
                </div>
                <DotMeter
                  value={q.email.today}
                  max={q.email.dailyLimit}
                  label="Brevo emails today"
                />
                <p className="meta">
                  {q.email.dailyLimit && q.email.today / q.email.dailyLimit >= 0.75 ? (
                    <>
                      <Dot kind="live" /> {Math.round((q.email.today / q.email.dailyLimit) * 100)}%
                      used. Codes fail once the limit is reached.
                    </>
                  ) : (
                    "Within the daily limit."
                  )}
                </p>
              </div>
            </div>
          </section>
        </div>
        <section className="tile" aria-labelledby="ae">
          <div className="tile-h">
            <h2 id="ae">Security events</h2>
            <Seg
              label="Filter events"
              raised
              value={type}
              onChange={setType}
              options={FILTERS.map((f) => ({ value: f.value, label: f.label }))}
            />
          </div>
          {!events ? (
            <Spinner label="Loading events" />
          ) : events.length ? (
            <table className="t t-stack">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Account</th>
                  <th>Event</th>
                  <th>IP</th>
                  <th>Device</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td>{fmtEvent(e.at)}</td>
                    <td>acc_{(e.accountId || "").replace(/-/g, "").slice(0, 6) || "—"}</td>
                    <td>{eventLabel(e.type)}</td>
                    <td>{e.ip}</td>
                    <td>{deviceName(e.userAgent || "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="meta">No events{type ? " of this kind" : ""} yet.</p>
          )}
        </section>
        <section className="tile" aria-labelledby="ad">
          <TileHead
            title="Approved meeting services"
            right="Links on these are clickable"
            id="ad"
          />
          <div className="stack" style={{ marginTop: 6 }}>
            <div className="chip-input">
              {(domains || []).map((d) => (
                <span key={d} className="domain">
                  {d}
                  <button
                    type="button"
                    aria-label={`Remove ${d}`}
                    onClick={() => saveDomains((domains || []).filter((x) => x !== d))}
                  >
                    <X className="ic ic-sm" aria-hidden="true" />
                  </button>
                </span>
              ))}
              {domains && !domains.length && (
                <span className="meta">
                  No approved services: every meeting link shows as plain text.
                </span>
              )}
            </div>
            <form className="row wrap" onSubmit={add}>
              <label className="sr" htmlFor="nd">
                Add a domain
              </label>
              <input
                id="nd"
                className="input input-pill"
                placeholder="e.g. jitsi.org"
                style={{ maxWidth: 280 }}
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
              />
              <Btn size="sm" type="submit" icon={Plus}>
                Add domain
              </Btn>
              <span className="meta">Changes are logged.</span>
            </form>
            {domErr && <p className="err">{domErr}</p>}
          </div>
        </section>
      </div>
    </>
  );
}
