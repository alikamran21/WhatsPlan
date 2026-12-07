/* Toasts (status messages) and reminder notifications. */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { Btn, Dot, IconBtn } from "./primitives";

type Toast = {
  id: number;
  text: string;
  error?: boolean;
  action?: { label: string; run: () => void };
};
type Notif = { id: string; title: string; body: string };

const Ctx = createContext<{
  toast: (text: string, opts?: { error?: boolean; action?: Toast["action"]; ms?: number }) => void;
  notify: (n: Notif) => void;
} | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [notifs, setNotifs] = useState<Notif[]>([]);
  const seq = useRef(0);

  const toast = useCallback(
    (text: string, opts: { error?: boolean; action?: Toast["action"]; ms?: number } = {}) => {
      const id = ++seq.current;
      setToasts((t) => [...t.slice(-2), { id, text, error: opts.error, action: opts.action }]);
      setTimeout(
        () => setToasts((t) => t.filter((x) => x.id !== id)),
        opts.ms ?? (opts.error ? 7000 : 4500),
      );
    },
    [],
  );
  const notify = useCallback((n: Notif) => {
    setNotifs((list) => [...list.filter((x) => x.id !== n.id), n]);
  }, []);
  const value = useMemo(() => ({ toast, notify }), [toast, notify]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={t.error ? "toast toast-err" : "toast"}
            role={t.error ? "alert" : "status"}
          >
            <Dot kind={t.error ? "fail" : "live"} />
            <span className="toast-txt">{t.text}</span>
            {t.action ? (
              <Btn
                variant="ghost"
                size="sm"
                onClick={() => {
                  t.action?.run();
                  setToasts((l) => l.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </Btn>
            ) : (
              <span style={{ width: 8 }} />
            )}
          </div>
        ))}
      </div>
      {notifs.length > 0 && (
        <div className="notifs">
          {notifs.map((n) => (
            <div key={n.id} className="notif" role="status">
              <Dot kind="live" />
              <div>
                <b>{n.title}</b>
                <span className="muted">{n.body}</span>
              </div>
              <IconBtn
                icon={X}
                small
                label="Dismiss"
                onClick={() => setNotifs((l) => l.filter((x) => x.id !== n.id))}
              />
            </div>
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

export function useToast() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useToast outside ToastProvider");
  return v;
}
