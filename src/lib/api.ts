/* WhatsPlan 2.0 API client — mirrors docs/API.md.
 * Web auth is the HttpOnly `wp_session` cookie set by the server, so every
 * request uses credentials: "include" and nothing secret ever touches
 * localStorage. VITE_API_URL empty (the default) = same origin. */

export const API_BASE = String(import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

/* ---------- types (docs/API.md § Objects) ---------- */
export type Role = "user" | "admin";
export type User = {
  id: string;
  email: string;
  role: Role;
  totpEnabled: boolean;
  privacyAcceptedAt: number | null;
  createdAt: number;
};
export type WaStatus =
  | "not_linked"
  | "starting"
  | "waiting_for_scan"
  | "linked"
  | "reconnecting"
  | "disconnected";
export type WhatsAppState = {
  status: WaStatus;
  qr: string | null;
  readOnly: boolean;
  me: { name: string | null; number: string | null } | null;
  error: string | null;
};
export type Chat = {
  id: string;
  name: string;
  isGroup: boolean;
  lastMessage: string | null;
  timestamp: number;
  unread: number;
  aiEnabled: boolean;
};
export type Message = {
  id: string;
  chatId: string;
  fromName: string;
  body: string;
  timestamp: number;
  fromMe: boolean;
};
export type ItemType = "meeting" | "task" | "announcement";
export type ItemBase = {
  id: string;
  type: ItemType;
  chatId: string;
  chatName: string;
  author: string;
  messageId: string | null;
  source: "ai" | "keyword";
  confidence: number;
  incomplete: boolean;
  pinned: boolean;
  done: boolean;
  createdAt: number;
  updatedAt: number;
};
export type Meeting = ItemBase & {
  type: "meeting";
  title: string;
  datetime: string;
  location: string;
  link: string;
  linkApproved: boolean;
};
export type Task = ItemBase & {
  type: "task";
  description: string;
  assignee: string;
  due: string;
  priority: "low" | "medium" | "high";
};
export type Announcement = ItemBase & { type: "announcement"; text: string };
export type PlannerItem = Meeting | Task | Announcement;
export type BoardType = "kanban" | "table" | "roadmap" | "calendar" | "checklist" | "notes";
export type Card = {
  id: string;
  title: string;
  done?: boolean;
  description?: string;
  priority?: "low" | "medium" | "high";
  due?: string;
  status?: string;
  assignee?: string;
  sourceItem?: { type: ItemType; id: string } | null;
};
export type Board = {
  id: string;
  name: string;
  type: BoardType;
  createdAt: number;
  updatedAt?: number;
  columns?: unknown[];
  rows?: unknown[];
  lanes?: unknown[];
  events?: unknown[];
  items?: unknown[];
  notes?: unknown[];
  share?: { active: boolean; createdAt: number | null };
};
export type Session = {
  id: string;
  kind: "web" | "extension";
  ip: string;
  userAgent: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
};
export type AuditEvent = {
  id: string;
  type: string;
  at: number;
  ip: string;
  userAgent: string;
  detail: string | null;
};
export type Reminder = { id: string; text: string; at: number; fired: boolean; createdAt: number };
export type StepUpState = {
  active: boolean;
  expiresAt: number | null;
  methods: ("email" | "totp")[];
};
export type SourceView = {
  chatName: string;
  author: string;
  text: string | null;
  purged: boolean;
  receivedAt: number;
};
export type AdminHealth = {
  uptimeSec: number;
  accounts: number;
  whatsapp: { activeLinks: number; reconnecting: number };
  classifier: { mode: "ai" | "keyword"; model: string };
  errors: { classifier: number; email: number; whatsapp: number; api: number };
  quota: {
    ai: { today: number; lastMinute: number; dailyLimit: number };
    email: { today: number; dailyLimit: number };
  };
};
export type AdminEvent = {
  id: string;
  accountId: string;
  type: string;
  at: number;
  ip: string;
  userAgent: string;
};
export type Gamification = {
  earned: string[];
  streak: { count: number; last: string | null; best?: number; days?: string[] };
  completed: number;
};
export type Preferences = {
  density?: "default" | "large" | "larger";
  reduceMotion?: boolean;
  sound?: boolean;
  notifications?: boolean;
  companionEnabled?: boolean;
  companionCorner?: "wander" | "corner";
};

/* ---------- errors ---------- */
export class ApiError extends Error {
  status: number;
  code: string;
  field?: string;
  reason?: string;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = typeof extra.field === "string" ? extra.field : undefined;
    this.reason = typeof extra.reason === "string" ? extra.reason : undefined;
  }
}
export const isCode = (e: unknown, ...codes: string[]) =>
  e instanceof ApiError && codes.includes(e.code);

/** Listeners for "your session is gone" (401 UNAUTHENTICATED anywhere). */
const unauthListeners = new Set<() => void>();
export function onUnauthenticated(fn: () => void) {
  unauthListeners.add(fn);
  return () => {
    unauthListeners.delete(fn);
  };
}

const offline = () =>
  new ApiError(0, "OFFLINE", "Can't reach WhatsPlan. Check your connection and try again.");

async function http<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { quiet401?: boolean } = {},
): Promise<T> {
  const send = () =>
    fetch(`${API_BASE}/api${path}`, {
      method,
      credentials: "include",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  let res: Response;
  try {
    res = await send();
  } catch {
    // a dropped connection (e.g. network change): retry reads once; never replay writes
    if (method !== "GET") throw offline();
    await new Promise((r) => setTimeout(r, 400));
    try {
      res = await send();
    } catch {
      throw offline();
    }
  }
  if (res.ok) {
    if (res.status === 204) return null as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body */
  }
  const code = typeof data.code === "string" ? data.code : `HTTP_${res.status}`;
  const message = typeof data.error === "string" ? data.error : `Request failed (${res.status})`;
  if (res.status === 401 && code === "UNAUTHENTICATED" && !opts.quiet401)
    unauthListeners.forEach((fn) => fn());
  throw new ApiError(res.status, code, message, data);
}

const get = <T>(p: string, o?: { quiet401?: boolean }) => http<T>("GET", p, undefined, o);
const post = <T>(p: string, b?: unknown) => http<T>("POST", p, b ?? {});
const put = <T>(p: string, b: unknown) => http<T>("PUT", p, b);
const patch = <T>(p: string, b: unknown) => http<T>("PATCH", p, b);
const del = <T>(p: string) => http<T>("DELETE", p);
const enc = encodeURIComponent;

export type LoginResult = {
  user?: User;
  totpRequired?: boolean;
  verificationRequired?: boolean;
  devCode?: string;
};

export const api = {
  /* accounts (FR-01 – FR-05) */
  signup: (b: { email: string; password: string; acceptPrivacy: true; privacyVersion: string }) =>
    post<{ ok: true; next: "verify"; devCode?: string }>("/auth/signup", b),
  verifyEmail: (b: { email: string; code: string; password: string }) =>
    post<{ user: User }>("/auth/verify-email", b),
  resend: (email: string) => post<{ ok: true; devCode?: string }>("/auth/resend", { email }),
  login: (b: { email: string; password: string; totp?: string; recoveryCode?: string }) =>
    post<LoginResult>("/auth/login", { ...b, client: "web" }),
  logout: () => post<{ ok: true }>("/auth/logout"),
  me: () => get<{ user: User }>("/auth/me", { quiet401: true }),
  sessions: () => get<Session[]>("/sessions"),
  endSession: (id: string) => del<{ ok: true }>(`/sessions/${enc(id)}`),
  endOtherSessions: () => post<{ ok: true; revoked: number }>("/sessions/revoke-others"),
  totpSetup: () => post<{ secret: string; otpauthUrl: string; qr: string }>("/totp/setup"),
  totpEnable: (code: string) => post<{ recoveryCodes: string[] }>("/totp/enable", { code }),
  totpDisable: () => post<{ ok: true }>("/totp/disable"),
  acceptPrivacy: (version: string) =>
    post<{ privacyAcceptedAt: number }>("/me/privacy", { version }),

  /* step-up (FR-10) */
  stepUp: () => get<StepUpState>("/stepup"),
  stepUpRequest: () => post<{ ok: true; sentTo: string; devCode?: string }>("/stepup/request"),
  stepUpVerify: (b: { code: string } | { totp: string }) =>
    post<{ active: true; expiresAt: number }>("/stepup/verify", b),

  /* WhatsApp (FR-06 – FR-08) */
  whatsapp: () => get<WhatsAppState>("/whatsapp"),
  link: () => post<WhatsAppState>("/whatsapp/link"),
  unlink: () => post<{ ok: true; phoneCleanup: boolean }>("/whatsapp/unlink"),
  setReadOnly: (readOnly: boolean) => put<WhatsAppState>("/whatsapp/read-only", { readOnly }),

  /* chats (FR-09, FR-11) */
  chats: () => get<Chat[]>("/chats"),
  setChatAi: (id: string, aiEnabled: boolean) => patch<Chat>(`/chats/${enc(id)}`, { aiEnabled }),
  messages: (id: string) => get<Message[]>(`/chats/${enc(id)}/messages`),
  send: (id: string, text: string) => post<{ id: string }>(`/chats/${enc(id)}/messages`, { text }),

  /* planner (FR-12 – FR-18) */
  meetings: () => get<Meeting[]>("/meetings"),
  tasks: () => get<Task[]>("/tasks"),
  announcements: () => get<Announcement[]>("/announcements"),
  patchItem: (type: ItemType, id: string, b: Record<string, unknown>) =>
    patch<PlannerItem>(`/${collection(type)}/${enc(id)}`, b),
  deleteItem: (type: ItemType, id: string) => del<{ ok: true }>(`/${collection(type)}/${enc(id)}`),
  source: (type: ItemType, id: string) => get<SourceView>(`/items/${type}/${enc(id)}/source`),
  meetingDomains: () => get<{ domains: string[] }>("/meeting-domains"),

  /* boards (FR-19, FR-20) */
  boards: () => get<Board[]>("/boards"),
  putBoard: (b: Board) => {
    const { id, updatedAt: _u, share: _s, ...rest } = b;
    return put<Board>(`/boards/${enc(id)}`, rest);
  },
  deleteBoard: (id: string) => del<{ ok: true }>(`/boards/${enc(id)}`),
  shareBoard: (id: string) =>
    post<{ token: string; url: string; createdAt: number }>(`/boards/${enc(id)}/share`),
  unshareBoard: (id: string) => del<{ ok: true }>(`/boards/${enc(id)}/share`),
  publicBoard: (token: string) => get<Board>(`/public/boards/${enc(token)}`, { quiet401: true }),

  /* state, reminders, companion (FR-26) */
  getState: <T>(key: "gamification" | "preferences") => get<T | null>(`/state/${key}`),
  putState: <T>(key: "gamification" | "preferences", doc: T) => put<T>(`/state/${key}`, doc),
  reminders: () => get<Reminder[]>("/reminders"),
  addReminder: (text: string, at: number) => post<Reminder>("/reminders", { text, at }),
  deleteReminder: (id: string) => del<{ ok: true }>(`/reminders/${enc(id)}`),
  catChat: (messages: { role: "user" | "assistant"; text: string }[]) =>
    post<{ reply: string; reminder: { text: string; when: string } | null }>("/cat/chat", {
      messages,
    }),

  /* your data (FR-22 – FR-24) */
  audit: (before?: number) =>
    get<AuditEvent[]>(`/me/audit?limit=50${before ? `&before=${before}` : ""}`),
  exportData: () => get<unknown>("/me/export"),
  deleteAccount: () => post<{ ok: true }>("/me/delete", { confirm: "DELETE" }),

  /* administrator (FR-27) */
  adminHealth: () => get<AdminHealth>("/admin/health"),
  adminEvents: (type?: string) =>
    get<AdminEvent[]>(`/admin/events?limit=100${type ? `&type=${enc(type)}` : ""}`),
  adminDomains: () => get<{ domains: string[] }>("/admin/meeting-domains"),
  adminSetDomains: (domains: string[]) =>
    put<{ domains: string[] }>("/admin/meeting-domains", { domains }),
};

export function collection(type: ItemType) {
  return type === "meeting" ? "meetings" : type === "task" ? "tasks" : "announcements";
}

/** Current privacy notice version (must match the server's PRIVACY_VERSION). */
export const PRIVACY_VERSION = "2026-12";
