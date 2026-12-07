/* Design-system primitives (docs/design/DESIGN.md §5). One style, green accent. */
import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle } from "lucide-react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

export function Icon({
  as: I,
  size = "md",
  className,
}: {
  as: LucideIcon;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <I
      aria-hidden="true"
      focusable="false"
      strokeWidth={size === "sm" ? 1.8 : 1.6}
      className={cx("ic", size === "sm" && "ic-sm", size === "lg" && "ic-lg", className)}
    />
  );
}

/** Existing pixel-logo geometry on a dark tile; tick pixels use the accent. */
export function Logo({ className = "logo" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2" y="2" width="96" height="96" rx="26" fill="#1f1f1f" />
      <rect x="21" y="27" width="26" height="22" fill="#f2f2f2" />
      <rect x="53" y="27" width="26" height="22" fill="#f2f2f2" />
      <rect x="21" y="51" width="26" height="22" fill="#f2f2f2" />
      <rect x="53" y="51" width="26" height="22" fill="#f2f2f2" />
      <g fill="var(--accent-on-tile)">
        <rect x="27" y="38" width="4" height="4" />
        <rect x="31" y="42" width="4" height="4" />
        <rect x="35" y="38" width="4" height="4" />
        <rect x="39" y="34" width="4" height="4" />
        <rect x="59" y="62" width="4" height="4" />
        <rect x="63" y="66" width="4" height="4" />
        <rect x="67" y="62" width="4" height="4" />
        <rect x="71" y="58" width="4" height="4" />
      </g>
      <g fill="#0a0a0a">
        <rect x="57" y="34" width="18" height="4" opacity=".45" />
        <rect x="57" y="40" width="12" height="4" opacity=".3" />
        <rect x="25" y="58" width="18" height="4" opacity=".45" />
        <rect x="25" y="64" width="12" height="4" opacity=".3" />
      </g>
    </svg>
  );
}

export function Wordmark({ style }: { style?: React.CSSProperties }) {
  return (
    <span className="wordmark" style={style}>
      WhatsPlan
    </span>
  );
}

type DotKind = "ok" | "idle" | "live" | "fail";
export function Dot({ kind = "ok", blink = false }: { kind?: DotKind; blink?: boolean }) {
  return (
    <i
      aria-hidden="true"
      className={cx("sd", kind !== "ok" && `sd-${kind}`, blink && "sd-blink")}
    />
  );
}

export function Pill({
  children,
  icon,
  dot,
  variant,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  dot?: DotKind;
  variant?: "danger" | "dash";
}) {
  return (
    <span
      className={cx(
        "pill",
        variant === "danger" && "pill-danger",
        variant === "dash" && "pill-dash",
      )}
    >
      {dot && <Dot kind={dot} />}
      {icon && <Icon as={icon} />}
      {children}
    </span>
  );
}

export function initials(name: string | null | undefined) {
  const parts = String(name || "?")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  return (
    parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0][1] || "")
  ).toUpperCase();
}

export function Avatar({ name, size }: { name: string | null | undefined; size?: "sm" | "xs" }) {
  return (
    <span
      className={cx("av", size === "sm" && "av-sm", size === "xs" && "av-xs")}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "danger" | "ghost" | "danger-tile";
  size?: "sm" | "md";
  block?: boolean;
  icon?: LucideIcon;
};
export const Btn = forwardRef<HTMLButtonElement, BtnProps>(function Btn(
  { variant = "default", size = "md", block, icon, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "btn",
        variant === "primary" && "btn-primary",
        variant === "danger" && "btn-danger",
        variant === "ghost" && "btn-ghost",
        variant === "danger-tile" && "btn-danger-tile",
        size === "sm" && "btn-sm",
        block && "btn-block",
        className,
      )}
      {...rest}
    >
      {icon && <Icon as={icon} />}
      {children}
    </button>
  );
});

export function IconBtn({
  icon,
  label,
  small,
  pressed,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  small?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      className={cx("iconbtn", small && "iconbtn-sm", className)}
      {...rest}
    >
      <Icon as={icon} />
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  liveDot,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  liveDot?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track">
        <span className="switch-knob" />
      </span>
      <span className="switch-state" aria-hidden="true">
        {checked && liveDot && <Dot kind="live" />}
        {checked ? "On" : "Off"}
      </span>
    </label>
  );
}

export function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="check-box">
        <svg
          viewBox="0 0 24 24"
          className="ic"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      </span>
      <span className="sr">{label}</span>
    </label>
  );
}

export function TileHead({
  title,
  right,
  id,
}: {
  title: ReactNode;
  right?: ReactNode;
  id?: string;
}) {
  return (
    <div className="tile-h">
      <h2 id={id}>{title}</h2>
      {right != null &&
        (typeof right === "string" ? <span className="label">{right}</span> : right)}
    </div>
  );
}

export function PageHead({
  title,
  sub,
  right,
}: {
  title: string;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="ph">
      <div>
        <h1 className="ph-title">{title}</h1>
        {sub && <p className="ph-sub">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Note({
  icon,
  danger,
  children,
}: {
  icon: LucideIcon;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("note", danger && "note-danger")} role={danger ? "alert" : undefined}>
      <Icon as={icon} />
      <span>{children}</span>
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="err" id={id}>
      <Icon as={AlertTriangle} size="sm" />
      <span>{children}</span>
    </p>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string | null;
  help?: ReactNode;
  after?: ReactNode;
};
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, error, help, after, id, className, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id || auto;
  const errId = `${fid}-err`;
  const helpId = `${fid}-help`;
  return (
    <div className="field">
      <label htmlFor={fid}>{label}</label>
      <input
        ref={ref}
        id={fid}
        className={cx("input", error && "is-invalid", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          [error ? errId : null, help ? helpId : null].filter(Boolean).join(" ") || undefined
        }
        {...rest}
      />
      {after}
      {error && <FieldError id={errId}>{error}</FieldError>}
      {help && (
        <div className="help" id={helpId}>
          {help}
        </div>
      )}
    </div>
  );
});

/** Single 6-digit input with one-time-code autofill and paste support. */
export const OtpInput = forwardRef<
  HTMLInputElement,
  {
    value: string;
    onChange: (v: string) => void;
    label: string;
    error?: string | null;
    help?: ReactNode;
    autoFocus?: boolean;
    id?: string;
  }
>(function OtpInput({ value, onChange, label, error, help, autoFocus, id }, ref) {
  const auto = useId();
  const fid = id || auto;
  return (
    <div className="field">
      <label htmlFor={fid}>{label}</label>
      <input
        ref={ref}
        id={fid}
        className={cx("otp", error && "is-invalid")}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fid}-err` : help ? `${fid}-help` : undefined}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      {error && <FieldError id={`${fid}-err`}>{error}</FieldError>}
      {help && (
        <div className="help" id={`${fid}-help`}>
          {help}
        </div>
      )}
    </div>
  );
});

export function Seg<T extends string>({
  options,
  value,
  onChange,
  label,
  raised,
}: {
  options: { value: T; label: ReactNode; count?: number; icon?: LucideIcon }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  raised?: boolean;
}) {
  return (
    <div className={cx("seg", raised && "seg-raised")} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon as={o.icon} size="sm" />}
          {o.label}
          {o.count !== undefined && <span className="n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Phone-box dot meter: whole dots only; accent dots at ≥ 75% (needs attention). */
export function DotMeter({ value, max, label }: { value: number; max: number; label: string }) {
  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const pct = Math.round(frac * 100);
  return (
    <div
      className={cx("meter", frac >= 0.75 && "hot")}
      role="meter"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <i
        style={{ width: `${pct}%` }}
        ref={(el) => {
          // round the fill down to whole 10 px dots (DESIGN.md §5)
          if (!el || !el.parentElement) return;
          const w = el.parentElement.clientWidth * frac;
          if (w > 0) el.style.width = `${Math.floor(w / 10) * 10}px`;
        }}
      />
    </div>
  );
}

export function Empty({
  glyph,
  title,
  children,
  action,
}: {
  glyph: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="glyph" aria-hidden="true">
        {glyph}
      </span>
      <h3>{title}</h3>
      {children && <p className="meta">{children}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span className="label" role="status">
      <Dot kind="live" blink /> {label}
    </span>
  );
}
