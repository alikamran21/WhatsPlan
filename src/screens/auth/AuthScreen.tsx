/* Sign in · Create account · Email code · Authenticator (UC-01, UC-02).
 * Screens are identical whether or not an account exists (SRS 4.4.1). */
import { useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { api, ApiError, PRIVACY_VERSION, type User } from "../../lib/api";
import { Btn, Dot, Field, Logo, Note, OtpInput, Wordmark } from "../../ui/primitives";
import { useAuth } from "../../app/auth";
import { PrivacyNoticeDialog } from "../connect/PrivacyNotice";

type Mode = "signin" | "signup" | "verify" | "totp";

const BAD_LOGIN = "Email or password is incorrect.";

export function AuthScreen() {
  const { setUser, notice } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [recovery, setRecovery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ email?: string; password?: string; code?: string }>(
    {},
  );
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [showNotice, setShowNotice] = useState(false);

  const done = (u: User) => setUser(u);
  const reset = (m: Mode) => {
    setMode(m);
    setError(null);
    setFieldErr({});
    setInfo(null);
    setCode("");
  };

  async function onSignIn(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await api.login({ email, password });
      if (r.user) return done(r.user);
      if (r.totpRequired) return reset("totp");
      if (r.verificationRequired) {
        reset("verify");
        setInfo("Your email isn't confirmed yet. We've sent a new code.");
      }
    } catch (err) {
      setError((err as ApiError).code === "OFFLINE" ? (err as Error).message : BAD_LOGIN);
    } finally {
      setBusy(false);
    }
  }

  async function onTotp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await api.login(
        useRecovery ? { email, password, recoveryCode: recovery } : { email, password, totp: code },
      );
      if (r.user) return done(r.user);
      setError("That code is not correct.");
    } catch (err) {
      // wrong codes count toward the lockout; the message stays generic (FR-02)
      setError(
        (err as ApiError).code === "OFFLINE"
          ? (err as Error).message
          : "That code is not correct, or sign-in is locked for a while.",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function onSignUp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErr({});
    if (password.length < 12) return setFieldErr({ password: "Use at least 12 characters." });
    if (password.length > 128) return setFieldErr({ password: "Use at most 128 characters." });
    if (!accept) return setError("Please read and accept the privacy notice to continue.");
    setBusy(true);
    try {
      await api.signup({ email, password, acceptPrivacy: true, privacyVersion: PRIVACY_VERSION });
      reset("verify");
    } catch (err) {
      const ae = err as ApiError;
      if (ae.field === "password")
        setFieldErr({
          password:
            ae.reason === "breached"
              ? "This password has appeared in a data leak. Choose one you haven't used anywhere else."
              : ae.message,
        });
      else if (ae.field === "email") setFieldErr({ email: "Enter a valid email address." });
      else setError(ae.message);
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6) return setFieldErr({ code: "Enter the 6-digit code." });
    setFieldErr({});
    setBusy(true);
    try {
      const r = await api.verifyEmail({ email, code, password });
      done(r.user);
    } catch (err) {
      const ae = err as ApiError;
      setFieldErr({
        code:
          ae.code === "CODE_EXPIRED"
            ? "That code has expired. Send a new one."
            : ae.code === "TOO_MANY_ATTEMPTS"
              ? "Too many wrong codes, so this one was cancelled. Send a new one."
              : "That code is incorrect. If the code doesn't work, start sign-up again.",
      });
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function onResend() {
    setInfo(null);
    try {
      await api.resend(email);
      setInfo("If this address is waiting for confirmation, a new code is on its way.");
    } catch (err) {
      setInfo((err as Error).message);
    }
  }

  let card: ReactNode;
  if (mode === "signin") {
    card = (
      <>
        <div>
          <h1>Sign in</h1>
          <p className="lead">Welcome back.</p>
        </div>
        {notice && <Note icon={Info}>{notice}</Note>}
        {error && (
          <Note icon={AlertTriangle} danger>
            {error}
          </Note>
        )}
        <form onSubmit={onSignIn} noValidate>
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={error ? "is-invalid" : undefined}
            required
          />
          <Btn type="submit" variant="primary" block disabled={busy || !email || !password}>
            {busy ? "Signing in…" : "Sign in"}
          </Btn>
        </form>
        <p className="auth-switch">
          New to WhatsPlan?{" "}
          <button type="button" className="linkbtn" onClick={() => reset("signup")}>
            Create an account
          </button>
        </p>
      </>
    );
  } else if (mode === "signup") {
    const len = password.length;
    card = (
      <>
        <div>
          <h1>Create account</h1>
          <p className="lead">You'll confirm your email with a 6-digit code.</p>
        </div>
        {error && (
          <Note icon={AlertTriangle} danger>
            {error}
          </Note>
        )}
        <form onSubmit={onSignUp} noValidate>
          <Field
            label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErr.email}
            required
          />
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldErr.password}
            maxLength={128}
            after={
              !fieldErr.password && (
                <div className="stack" style={{ gap: 6, marginTop: 4 }}>
                  <span className="rule">
                    <Dot kind={len >= 12 && len <= 128 ? "ok" : "idle"} />
                    12 to 128 characters{len ? ` (${len} so far)` : ""}
                  </span>
                  <span className="rule">
                    <Dot kind="idle" />
                    Not on a list of leaked passwords (checked when you continue)
                  </span>
                  <span className="help">
                    A few unrelated words make a strong, memorable password.
                  </span>
                </div>
              )
            }
          />
          <label className="check-row">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>
              I've read the{" "}
              <button type="button" className="linkbtn" onClick={() => setShowNotice(true)}>
                privacy notice
              </button>
              : what WhatsPlan reads, who it shares it with, and how long it keeps it.
            </span>
          </label>
          <Btn type="submit" variant="primary" block disabled={busy || !email || !password}>
            {busy ? "Creating…" : "Create account"}
          </Btn>
        </form>
        <p className="auth-switch">
          Already have an account?{" "}
          <button type="button" className="linkbtn" onClick={() => reset("signin")}>
            Sign in
          </button>
        </p>
      </>
    );
  } else if (mode === "verify") {
    card = (
      <>
        <div>
          <h1>Check your inbox</h1>
          <p className="lead">
            If {maskEmail(email)} can receive a new account, we've sent it a 6-digit code. It
            expires in 10 minutes.
          </p>
        </div>
        {info && <Note icon={Info}>{info}</Note>}
        <form onSubmit={onVerify} noValidate>
          <OtpInput
            label="6-digit code"
            value={code}
            onChange={setCode}
            error={fieldErr.code}
            autoFocus
          />
          <Btn type="submit" variant="primary" block disabled={busy || code.length !== 6}>
            {busy ? "Checking…" : "Confirm email"}
          </Btn>
        </form>
        <p className="auth-switch">
          No email after a minute?{" "}
          <button type="button" className="linkbtn" onClick={onResend}>
            Send a new code
          </button>{" "}
          ·{" "}
          <button type="button" className="linkbtn" onClick={() => reset("signup")}>
            Start sign-up again
          </button>
        </p>
      </>
    );
  } else {
    card = (
      <>
        <div>
          <h1>{useRecovery ? "Recovery code" : "Authenticator code"}</h1>
          <p className="lead">
            {useRecovery
              ? "Type one of the recovery codes you saved when you set up the authenticator. Each works once."
              : "Open your authenticator app and type the 6-digit code for WhatsPlan."}
          </p>
        </div>
        {error && (
          <Note icon={AlertTriangle} danger>
            {error}
          </Note>
        )}
        <form onSubmit={onTotp} noValidate>
          {useRecovery ? (
            <Field
              label="Recovery code"
              autoComplete="off"
              value={recovery}
              onChange={(e) => setRecovery(e.target.value)}
              autoFocus
            />
          ) : (
            <OtpInput label="6-digit code" value={code} onChange={setCode} autoFocus />
          )}
          <Btn
            type="submit"
            variant="primary"
            block
            disabled={busy || (useRecovery ? !recovery : code.length !== 6)}
          >
            {busy ? "Checking…" : "Continue"}
          </Btn>
        </form>
        <p className="auth-switch">
          {useRecovery ? "Have your phone?" : "Lost your phone?"}{" "}
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setError(null);
            }}
          >
            {useRecovery ? "Use the authenticator" : "Use a recovery code"}
          </button>{" "}
          ·{" "}
          <button type="button" className="linkbtn" onClick={() => reset("signin")}>
            Back
          </button>
        </p>
      </>
    );
  }

  return (
    <div className="auth">
      <aside className="tile tile-w auth-side" aria-label="About WhatsPlan">
        <div className="row">
          <Logo />
          <Wordmark style={{ fontSize: 24 }} />
        </div>
        <p className="big">Your group chats, sorted into one planner.</p>
        <ul className="auth-facts">
          <li>
            <Dot kind="idle" />
            <span>
              <b>Off until you choose</b>AI reading starts off for every chat. You turn it on one
              chat at a time.
            </span>
          </li>
          <li>
            <Dot />
            <span>
              <b>Messages gone in 24 hours</b>Message text is encrypted and deleted after a day.
              Your plans stay.
            </span>
          </li>
          <li>
            <Dot />
            <span>
              <b>Read-only</b>WhatsPlan never sends messages from your account unless you allow it.
            </span>
          </li>
        </ul>
        <p className="label">WhatsPlan 2.0</p>
      </aside>
      <div className="auth-main">
        <main className="auth-card">
          <div className="auth-logo">
            <Logo />
            <Wordmark />
          </div>
          {card}
        </main>
      </div>
      <PrivacyNoticeDialog open={showNotice} onClose={() => setShowNotice(false)} />
    </div>
  );
}

export function maskEmail(e: string) {
  const [l, d] = e.split("@");
  if (!d) return "your address";
  return `${l.slice(0, 1)}•••@${d}`;
}
