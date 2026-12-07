/* Connect WhatsApp (UC-03): 1 privacy notice → 2 scan QR → 3 confirm number.
 * The QR reaches only this session (FR-06); new links are read-only (FR-08)
 * and AI reading starts off for every chat (FR-09). */
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, RefreshCw, Unlink } from "lucide-react";
import { api, ApiError, PRIVACY_VERSION } from "../../lib/api";
import { useAuth } from "../../app/auth";
import { useData } from "../../app/data";
import { fmtNumber } from "../../app/Shell";
import type { Route } from "../../app/route";
import { useConfirm } from "../../ui/StepUp";
import { useToast } from "../../ui/Toast";
import { Avatar, Btn, Dot, Note, PageHead, Spinner, TileHead } from "../../ui/primitives";
import { NoticeTiles, OthersNote } from "./PrivacyNotice";

function Stepper({ now }: { now: 1 | 2 | 3 }) {
  const steps = ["Privacy notice", "Scan QR code", "Confirm number"];
  return (
    <ol className="stepper" aria-label={`Link WhatsApp, step ${now} of 3`}>
      {steps.map((l, i) => (
        <li
          key={l}
          className={`label ${i + 1 === now ? "is-now" : i + 1 < now ? "is-done" : ""}`}
          aria-current={i + 1 === now ? "step" : undefined}
        >
          <span className="n">{i + 1 < now ? "✓" : i + 1}</span>
          {l}
        </li>
      ))}
    </ol>
  );
}

export function ConnectScreen({ go }: { go: (r: Route) => void }) {
  const { user, setUser } = useAuth();
  const { wa, setWa, refreshWa, chats } = useData();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const accepted = !!user?.privacyAcceptedAt;
  const [reviewed, setReviewed] = useState(false);

  useEffect(() => {
    void refreshWa();
  }, [refreshWa]);

  async function start() {
    setErr(null);
    setBusy(true);
    try {
      if (!accepted && user) {
        const r = await api.acceptPrivacy(PRIVACY_VERSION);
        setUser({ ...user, privacyAcceptedAt: r.privacyAcceptedAt });
      }
      setReviewed(true);
      setWa(await api.link());
    } catch (e) {
      const ae = e as ApiError;
      setErr(
        ae.code === "PRIVACY_REQUIRED" ? "Please accept the privacy notice first." : ae.message,
      );
    } finally {
      setBusy(false);
    }
  }

  async function unlinkNow() {
    const ok = await confirm({
      title: "Unlink WhatsApp?",
      consequence:
        "Unlinking signs WhatsPlan out of your WhatsApp and deletes its saved session from our server.",
      actionLabel: "Unlink WhatsApp",
      icon: Unlink,
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await api.unlink();
      toast(
        r.phoneCleanup
          ? "Unlinked. WhatsApp couldn't be reached — remove the device under Linked devices on your phone."
          : "WhatsApp unlinked.",
      );
      await refreshWa();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const status = wa.status;
  const inProgress = status === "starting" || status === "waiting_for_scan";

  // Step 3: linked — confirm the name + number (catches QRLJacking)
  if (status === "linked") {
    return (
      <div className="page">
        <div className="connect">
          <PageHead
            title="Connect WhatsApp"
            sub="Link WhatsApp as a device, the same way WhatsApp Web does. No password needed."
          />
          <Stepper now={3} />
          <section className="tile tile-w stack" style={{ gap: 16 }} aria-labelledby="ln-h">
            <TileHead title="WhatsApp linked as" id="ln-h" />
            <div className="row wrap" style={{ gap: 14 }}>
              <Avatar name={wa.me?.name || "WhatsApp"} />
              <div className="grow">
                <p style={{ fontSize: 22, fontWeight: 600 }}>{wa.me?.name || "Your WhatsApp"}</p>
                <p style={{ fontSize: 17, letterSpacing: ".02em" }}>
                  {fmtNumber(wa.me?.number) || "Number hidden"}
                </p>
              </div>
              <span className="label">
                <Dot kind="live" /> Linked
              </span>
            </div>
            <p style={{ fontSize: 16, fontWeight: 600 }}>Is this your WhatsApp number?</p>
            <div className="row wrap" style={{ justifyContent: "flex-end" }}>
              <Btn variant="danger-tile" onClick={unlinkNow}>
                No — unlink it now
              </Btn>
              <Btn onClick={() => go({ screen: "chats" })}>
                Yes, choose chats <ArrowRight className="ic" aria-hidden="true" />
              </Btn>
            </div>
          </section>
          <section className="tile">
            <ul className="list">
              <li>
                <Dot />
                <div className="li-main">
                  <b>{wa.readOnly ? "Read-only is on" : "Sending is on"}</b>
                  <span className="meta">
                    {wa.readOnly
                      ? "WhatsPlan can't send messages from this number."
                      : "WhatsPlan sends only what you type, at most 20 an hour."}
                  </span>
                </div>
              </li>
              <li>
                <Dot kind="idle" />
                <div className="li-main">
                  <b>
                    AI reading is off for{" "}
                    {chats.length ? `all ${chats.length} chats` : "every chat"} until you turn it on
                  </b>
                  <span className="meta">
                    Next, pick the chats you want sorted into your planner.
                  </span>
                </div>
              </li>
            </ul>
          </section>
        </div>
      </div>
    );
  }

  // Step 2: QR (only this session receives it)
  if ((inProgress || status === "reconnecting") && (accepted || reviewed)) {
    return (
      <div className="page">
        <div className="connect">
          <PageHead
            title="Connect WhatsApp"
            sub="Link WhatsApp as a device, the same way WhatsApp Web does. No password needed."
          />
          <Stepper now={2} />
          <section className="tile tile-w" aria-labelledby="qr-h">
            <div className="qr-wrap">
              {wa.qr ? (
                <img
                  className="qr"
                  src={wa.qr}
                  alt="QR code to link WhatsApp. Scan it with WhatsApp on your phone."
                />
              ) : (
                <div className="qr-wait">
                  <Spinner
                    label={status === "reconnecting" ? "Restoring your link" : "Preparing a code"}
                  />
                </div>
              )}
              <div className="stack" style={{ gap: 14 }}>
                <h2 id="qr-h" style={{ fontSize: 20 }}>
                  Scan with WhatsApp on your phone
                </h2>
                <ol className="howto">
                  <li>Open WhatsApp on your phone.</li>
                  <li>
                    Tap <b>Settings</b> › <b>Linked devices</b>.
                  </li>
                  <li>
                    Tap <b>Link a device</b> and point your phone at this code.
                  </li>
                </ol>
                <p className="label">
                  <Dot kind="live" blink />{" "}
                  {wa.qr
                    ? "Waiting for scan · codes refresh automatically"
                    : "Starting WhatsApp Web…"}
                </p>
                <p className="meta">
                  Only this browser can see this code. Linking stays read-only, and you'll confirm
                  the number before anything is read.
                </p>
                <div>
                  <Btn size="sm" onClick={unlinkNow}>
                    Cancel
                  </Btn>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // Step 1: privacy notice (blocked until accepted — NFR-23), or a failed attempt
  const failed = status === "disconnected" || !!wa.error;
  return (
    <div className="page">
      <div className="connect">
        <PageHead
          title="Connect WhatsApp"
          sub="Link WhatsApp as a device, the same way WhatsApp Web does. No password needed."
        />
        <Stepper now={1} />
        {failed && (wa.error || status === "disconnected") && (
          <Note icon={AlertTriangle} danger>
            {wa.error || "The link was disconnected."} You can try again.
          </Note>
        )}
        {err && (
          <Note icon={AlertTriangle} danger>
            {err}
          </Note>
        )}
        <NoticeTiles />
        <OthersNote />
        <div className="row wrap" style={{ justifyContent: "flex-end", marginTop: 4 }}>
          <span className="label grow">
            Notice v{PRIVACY_VERSION}
            {accepted ? " · accepted" : ""}
          </span>
          <Btn onClick={() => go({ screen: "planner" })}>Not now</Btn>
          <Btn
            variant="primary"
            onClick={start}
            disabled={busy}
            icon={failed ? RefreshCw : undefined}
          >
            {busy
              ? "Starting…"
              : accepted
                ? failed
                  ? "Try again"
                  : "Continue to QR code"
                : "Accept and continue"}
          </Btn>
        </div>
      </div>
    </div>
  );
}
