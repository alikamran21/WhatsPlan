/* Dialogs, confirm dialogs and the drawer. Overlays trap focus, return it on
 * close, and Esc closes non-destructive ones (DESIGN.md §8). */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { X } from "lucide-react";
import { Btn, Icon, IconBtn, cx } from "./primitives";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useFocusTrap(active: boolean, onEscape?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current;
    const first =
      root?.querySelector<HTMLElement>("[data-autofocus]") ||
      root?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    function onKey(e: KeyboardEvent) {
      if (!root) return;
      if (e.key === "Escape" && escRef.current) {
        e.stopPropagation();
        escRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null,
      );
      if (!items.length) return;
      const a = items[0];
      const z = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [active]);
  return ref;
}

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  const host = document.querySelector(".wp") || document.body;
  return createPortal(children, host);
}

export function Dialog({
  open,
  onClose,
  title,
  icon,
  danger,
  alert,
  wide,
  children,
  closeOnEsc = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  icon?: LucideIcon;
  danger?: boolean;
  alert?: boolean;
  wide?: boolean;
  children: ReactNode;
  closeOnEsc?: boolean;
}) {
  const titleId = useId();
  const ref = useFocusTrap(open, closeOnEsc && !alert ? onClose : undefined);
  if (!open) return null;
  return (
    <Portal>
      <div
        className="overlay"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !alert) onClose();
        }}
      >
        <div
          ref={ref}
          className={cx("dialog", wide && "dialog-wide")}
          role={alert ? "alertdialog" : "dialog"}
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <div className="row">
            {icon && (
              <span className={cx("dialog-icon", danger && "danger")}>
                <Icon as={icon} />
              </span>
            )}
            <h2 id={titleId} className="grow">
              {title}
            </h2>
          </div>
          {children}
        </div>
      </div>
    </Portal>
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="dialog-actions">{children}</div>;
}

/** Security-consequence confirmation: the consequence in ONE sentence (SRS 4.4.1). */
export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  icon,
  danger,
  title,
  consequence,
  children,
  cancelLabel = "Cancel",
  actionLabel,
  busy,
  disabled,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  icon: LucideIcon;
  danger?: boolean;
  title: string;
  consequence: string;
  children?: ReactNode;
  cancelLabel?: string;
  actionLabel: string;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title} icon={icon} danger={danger} alert={danger}>
      <p className="consequence">{consequence}</p>
      {children}
      <DialogActions>
        <Btn onClick={onCancel}>{cancelLabel}</Btn>
        <Btn
          variant={danger ? "danger" : "primary"}
          onClick={onConfirm}
          disabled={busy || disabled}
        >
          {busy ? "Working…" : actionLabel}
        </Btn>
      </DialogActions>
    </Dialog>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  icon,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useFocusTrap(open, onClose);
  if (!open) return null;
  return (
    <Portal>
      <div className="drawer-scrim" onMouseDown={onClose} />
      <aside ref={ref} className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="drawer-h">
          <Icon as={icon} />
          <h2 id={titleId}>{title}</h2>
          <IconBtn icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="drawer-b">{children}</div>
      </aside>
    </Portal>
  );
}
