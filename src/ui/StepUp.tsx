/* Security-consequence confirmation + step-up check (FR-10, SRS 4.4.1).
 * `confirm({...})` opens ONE dialog that states the consequence in one
 * sentence; when `stepUp` is required and no check passed in the last
 * 5 minutes it also asks for an emailed code or the authenticator code. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LucideIcon } from "lucide-react";
import { Mail, ShieldCheck, Smartphone } from "lucide-react";
import { api, ApiError, type StepUpState } from "../lib/api";
import { Dialog, DialogActions } from "./Dialog";
import { Btn, OtpInput, Seg } from "./primitives";

export type ConfirmOpts = {
  title: string;
  consequence: string;
  actionLabel: string;
  icon?: LucideIcon;
  danger?: boolean;
  stepUp?: boolean;
  /** Extra content (e.g. the DELETE typing field); `canConfirm` gates the button. */
  body?: (setOk: (ok: boolean) => void) => ReactNode;
  cancelLabel?: string;
};

const Ctx = createContext<((o: ConfirmOpts) => Promise<boolean>) | null>(null);

export function StepUpProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback((o: ConfirmOpts) => {
    resolver.current?.(false);
    setOpts(o);
    return new Promise<boolean>((res) => {
      resolver.current = res;
    });
  }, []);
  const finish = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {opts && <ConfirmStepUpDialog opts={opts} onDone={finish} />}
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useConfirm outside StepUpProvider");
  return v;
}

function ConfirmStepUpDialog({
  opts,
  onDone,
}: {
  opts: ConfirmOpts;
  onDone: (ok: boolean) => void;
}) {
  const [state, setState] = useState<StepUpState | null>(null);
  const [method, setMethod] = useState<"email" | "totp">("email");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bodyOk, setBodyOk] = useState(!opts.body);

  const needCode = !!opts.stepUp && !!state && !state.active;

  useEffect(() => {
    if (!opts.stepUp) {
      setState({ active: true, expiresAt: null, methods: [] });
      return;
    }
    api
      .stepUp()
      .then((s) => {
        setState(s);
        if (!s.active && s.methods.includes("totp")) setMethod("totp");
      })
      .catch(() => setState({ active: false, expiresAt: null, methods: ["email"] }));
  }, [opts.stepUp]);

  async function sendEmail() {
    setError(null);
    setBusy(true);
    try {
      const r = await api.stepUpRequest();
      setSentTo(r.sentTo);
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "RATE_LIMITED"
          ? "Too many codes requested. Try again in an hour, or use your authenticator app."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (needCode && method === "email" && !sentTo) void sendEmail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needCode, method]);

  async function submit() {
    if (!needCode) return onDone(true);
    if (code.length !== 6) return setError("Enter the 6-digit code.");
    setBusy(true);
    setError(null);
    try {
      await api.stepUpVerify(method === "totp" ? { totp: code } : { code });
      onDone(true);
    } catch (e) {
      const err = e as ApiError;
      setError(
        err.code === "CODE_EXPIRED"
          ? "That code has expired. Send a new one."
          : err.code === "TOO_MANY_ATTEMPTS"
            ? method === "totp"
              ? "Too many wrong codes. Wait 15 minutes, or use an email code."
              : "Too many wrong codes. Send a new one."
            : "That code is not correct.",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => onDone(false)}
      title={opts.title}
      icon={opts.icon || ShieldCheck}
      danger={opts.danger}
      alert={opts.danger}
    >
      <p className="consequence">{opts.consequence}</p>
      {opts.body?.(setBodyOk)}
      {needCode && (
        <>
          {state?.methods.includes("totp") && (
            <Seg
              label="Confirm with"
              raised
              value={method}
              onChange={(m) => {
                setMethod(m);
                setCode("");
                setError(null);
              }}
              options={[
                { value: "email", label: "Email code", icon: Mail },
                { value: "totp", label: "Authenticator app", icon: Smartphone },
              ]}
            />
          )}
          <OtpInput
            label={
              method === "totp"
                ? "Code from your authenticator app"
                : sentTo
                  ? `Code we emailed to ${sentTo}`
                  : "Code we email you"
            }
            value={code}
            onChange={setCode}
            error={error}
            autoFocus
            help={
              <>
                Once confirmed, you won't be asked again for 5 minutes.{" "}
                {method === "email" && (
                  <button type="button" className="linkbtn" onClick={sendEmail} disabled={busy}>
                    Send a new code
                  </button>
                )}
              </>
            }
          />
        </>
      )}
      {!needCode && error && <p className="err">{error}</p>}
      <DialogActions>
        <Btn onClick={() => onDone(false)}>{opts.cancelLabel || "Cancel"}</Btn>
        <Btn
          variant={opts.danger ? "danger" : "primary"}
          onClick={submit}
          disabled={busy || !state || !bodyOk}
        >
          {busy ? "Checking…" : opts.actionLabel}
        </Btn>
      </DialogActions>
    </Dialog>
  );
}
