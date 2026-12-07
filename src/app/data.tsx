/* Member data, kept live by the socket (docs/API.md § Socket.IO):
 * WhatsApp state, chats, planner items, preferences, gamification, reminders. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  type Announcement,
  type Chat,
  type Gamification,
  type ItemType,
  type Meeting,
  type PlannerItem,
  type Preferences,
  type Reminder,
  type Task,
  type WhatsAppState,
} from "../lib/api";
import { cacheGet, cacheSet } from "../lib/storage";
import { connectSocket } from "../lib/socket";
import { isoDay } from "../lib/time";
import { useToast } from "../ui/Toast";
import { useAuth } from "./auth";

export const BADGES = [
  { id: "first-steps", name: "First steps", desc: "Sign in for the first time.", icon: "sprout" },
  {
    id: "source-checker",
    name: "Source checker",
    desc: "Open where a planner item came from.",
    icon: "search",
  },
  { id: "board-builder", name: "Board builder", desc: "Create your first board.", icon: "boards" },
  { id: "idea-sprout", name: "Idea sprout", desc: "Add your first card to a board.", icon: "plus" },
  { id: "on-a-roll", name: "On a roll", desc: "Keep a 3-day streak.", icon: "flame", streak: 3 },
  {
    id: "week-warrior",
    name: "Week warrior",
    desc: "Keep a 7-day streak.",
    icon: "trophy",
    streak: 7,
  },
  {
    id: "monthly-master",
    name: "Monthly master",
    desc: "Keep a 30-day streak.",
    icon: "shield",
    streak: 30,
  },
  { id: "ten-done", name: "Ten done", desc: "Complete 10 items or cards.", icon: "star", done: 10 },
] as const;
export type BadgeId = (typeof BADGES)[number]["id"];

const GAM_DEFAULT: Gamification = {
  earned: [],
  streak: { count: 0, last: null, best: 0 },
  completed: 0,
};
const WA_DEFAULT: WhatsAppState = {
  status: "not_linked",
  qr: null,
  readOnly: true,
  me: null,
  error: null,
};

type Planner = { meetings: Meeting[]; tasks: Task[]; announcements: Announcement[] };

type DataCtx = {
  wa: WhatsAppState;
  setWa: (s: WhatsAppState) => void;
  refreshWa: () => Promise<void>;
  chats: Chat[];
  chatsLoaded: boolean;
  reloadChats: () => Promise<void>;
  upsertChat: (c: Chat) => void;
  planner: Planner;
  plannerLoaded: boolean;
  freshIds: Set<string>;
  reloadPlanner: () => Promise<void>;
  patchItem: (type: ItemType, id: string, patch: Record<string, unknown>) => Promise<void>;
  deleteItem: (type: ItemType, id: string) => Promise<void>;
  prefs: Preferences;
  setPrefs: (p: Partial<Preferences>) => void;
  gam: Gamification;
  earn: (id: BadgeId) => void;
  completed: () => void;
  reminders: Reminder[];
  addReminder: (text: string, at: number) => Promise<Reminder>;
  deleteReminder: (id: string) => Promise<void>;
};

const Ctx = createContext<DataCtx | null>(null);

const upsert = <T extends { id: string }>(list: T[], x: T) => {
  const i = list.findIndex((y) => y.id === x.id);
  if (i < 0) return [x, ...list];
  const c = list.slice();
  c[i] = x;
  return c;
};
/** Never cache message text (FR-21): drop previews before writing. */
const stripChats = (cs: Chat[]) => cs.map((c) => ({ ...c, lastMessage: null }));

export function DataProvider({
  children,
  onOpenItem,
}: {
  children: ReactNode;
  onOpenItem?: (type: ItemType, id: string) => void;
}) {
  const { user } = useAuth();
  const uid = user?.id || "anon";
  const { toast, notify } = useToast();

  const [wa, setWa] = useState<WhatsAppState>(WA_DEFAULT);
  const [chats, setChats] = useState<Chat[]>(() => cacheGet<Chat[]>(uid, "chats") || []);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [planner, setPlanner] = useState<Planner>(
    () => cacheGet<Planner>(uid, "planner") || { meetings: [], tasks: [], announcements: [] },
  );
  const [plannerLoaded, setPlannerLoaded] = useState(false);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const [prefs, setPrefsState] = useState<Preferences>({});
  const [gam, setGam] = useState<Gamification>(GAM_DEFAULT);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const plannerRef = useRef(planner);
  plannerRef.current = planner;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const gamRef = useRef(gam);
  const gamLoaded = useRef(false);
  const earnRef = useRef<(id: BadgeId) => void>(() => {});
  const openItemRef = useRef(onOpenItem);
  openItemRef.current = onOpenItem;

  /* ---- loads ---- */
  const refreshWa = useCallback(async () => {
    try {
      setWa(await api.whatsapp());
    } catch {
      /* offline */
    }
  }, []);
  const reloadChats = useCallback(async () => {
    try {
      const cs = await api.chats();
      setChats(cs);
      cacheSet(uid, "chats", stripChats(cs));
    } catch {
      /* offline */
    } finally {
      setChatsLoaded(true);
    }
  }, [uid]);
  const reloadPlanner = useCallback(async () => {
    try {
      const [meetings, tasks, announcements] = await Promise.all([
        api.meetings(),
        api.tasks(),
        api.announcements(),
      ]);
      const p = { meetings, tasks, announcements };
      setPlanner(p);
      cacheSet(uid, "planner", p);
    } catch {
      /* offline */
    } finally {
      setPlannerLoaded(true);
    }
  }, [uid]);

  useEffect(() => {
    void refreshWa();
    void reloadChats();
    void reloadPlanner();
    api
      .getState<Preferences>("preferences")
      .then((p) => p && setPrefsState(stripId(p)))
      .catch(() => {});
    api
      .getState<Gamification>("gamification")
      .then((g) => {
        if (g) {
          const loaded = { ...GAM_DEFAULT, ...stripId(g) };
          gamRef.current = loaded;
          setGam(loaded);
        }
        gamLoaded.current = true;
        earnRef.current("first-steps"); // signing in for the first time
      })
      .catch(() => {});
    api
      .reminders()
      .then(setReminders)
      .catch(() => {});
  }, [refreshWa, reloadChats, reloadPlanner]);

  /* ---- live updates ---- */
  useEffect(() => {
    const s = connectSocket();
    if (!s) return;
    const onWa = (st: WhatsAppState) => {
      setWa(st);
      if (st.status === "linked") void reloadChats();
    };
    const onChat = (c: Chat) =>
      setChats((list) => upsert(list, c).sort((a, b) => b.timestamp - a.timestamp));
    const onChats = () => void reloadChats();
    const onItem = ({ type, item }: { type: ItemType; item: PlannerItem }) => {
      const key = type === "meeting" ? "meetings" : type === "task" ? "tasks" : "announcements";
      const exists = (plannerRef.current[key] as PlannerItem[]).some((x) => x.id === item.id);
      setPlanner((p) => ({ ...p, [key]: upsert(p[key] as PlannerItem[], item) }));
      if (!exists) {
        setFreshIds((f) => new Set(f).add(item.id));
        toast(`New ${type} from ${item.chatName || "a chat"}`, {
          action: { label: "View", run: () => openItemRef.current?.(type, item.id) },
        });
      }
    };
    const onPurged = () => void reloadChats();
    const onReminder = (r: Reminder) => {
      setReminders((list) => list.map((x) => (x.id === r.id ? { ...r, fired: true } : x)));
      notify({
        id: r.id,
        title: `Reminder · ${new Date(r.at).toTimeString().slice(0, 5)}`,
        body: r.text,
      });
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted")
          new Notification("WhatsPlan reminder", { body: r.text });
      } catch {
        /* not allowed */
      }
    };
    const onConnect = () => {
      void refreshWa();
      void reloadPlanner();
    };
    s.on("wa:state", onWa);
    s.on("chat", onChat);
    s.on("chats", onChats);
    s.on("item", onItem);
    s.on("purged", onPurged);
    s.on("reminder", onReminder);
    s.on("connect", onConnect);
    return () => {
      s.off("wa:state", onWa);
      s.off("chat", onChat);
      s.off("chats", onChats);
      s.off("item", onItem);
      s.off("purged", onPurged);
      s.off("reminder", onReminder);
      s.off("connect", onConnect);
    };
  }, [reloadChats, reloadPlanner, refreshWa, toast, notify]);

  useEffect(() => {
    cacheSet(uid, "planner", planner);
  }, [uid, planner]);

  /* ---- planner mutations (optimistic) ---- */
  const keyOf = (t: ItemType) =>
    (t === "meeting" ? "meetings" : t === "task" ? "tasks" : "announcements") as keyof Planner;
  const patchItem = useCallback(
    async (type: ItemType, id: string, patch: Record<string, unknown>) => {
      const k = keyOf(type);
      setPlanner((p) => ({
        ...p,
        [k]: (p[k] as PlannerItem[]).map((x) => (x.id === id ? { ...x, ...patch } : x)),
      }));
      try {
        const updated = await api.patchItem(type, id, patch);
        setPlanner((p) => ({ ...p, [k]: upsert(p[k] as PlannerItem[], updated) }));
      } catch (e) {
        toast((e as Error).message, { error: true });
        void reloadPlanner();
        throw e;
      }
    },
    [toast, reloadPlanner],
  );
  const deleteItem = useCallback(
    async (type: ItemType, id: string) => {
      const k = keyOf(type);
      setPlanner((p) => ({ ...p, [k]: (p[k] as PlannerItem[]).filter((x) => x.id !== id) }));
      try {
        await api.deleteItem(type, id);
      } catch (e) {
        toast((e as Error).message, { error: true });
        void reloadPlanner();
      }
    },
    [toast, reloadPlanner],
  );

  /* ---- preferences (debounced save, allowlisted fields only) ---- */
  const prefsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setPrefs = useCallback((patch: Partial<Preferences>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefsState(next);
    if (prefsTimer.current) clearTimeout(prefsTimer.current);
    prefsTimer.current = setTimeout(() => {
      api.putState("preferences", next).catch(() => {});
    }, 400);
  }, []);

  /* ---- gamification ---- */
  const saveGam = useCallback((g: Gamification) => {
    api
      .putState("gamification", { earned: g.earned, streak: g.streak, completed: g.completed })
      .catch(() => {});
  }, []);
  // Never write before the saved document has loaded, or it would be overwritten.
  const earn = useCallback(
    (id: BadgeId) => {
      const g = gamRef.current;
      if (!gamLoaded.current || g.earned.includes(id)) return;
      const next = { ...g, earned: [...g.earned, id] };
      gamRef.current = next;
      setGam(next);
      saveGam(next);
      const b = BADGES.find((x) => x.id === id);
      if (b) toast(`Badge earned: ${b.name}`);
    },
    [saveGam, toast],
  );
  earnRef.current = earn;
  const completed = useCallback(() => {
    if (!gamLoaded.current) return;
    {
      const g = gamRef.current;
      const today = isoDay(new Date());
      const yesterday = isoDay(new Date(Date.now() - 86_400_000));
      const s = g.streak || { count: 0, last: null };
      const count = s.last === today ? s.count : s.last === yesterday ? s.count + 1 : 1;
      const streak = { count, last: today, best: Math.max(s.best || 0, count) };
      const done = (g.completed || 0) + 1;
      const earned = new Set(g.earned);
      for (const b of BADGES) {
        if ("streak" in b && count >= b.streak) earned.add(b.id);
        if ("done" in b && done >= b.done) earned.add(b.id);
      }
      const next = { earned: [...earned], streak, completed: done };
      gamRef.current = next;
      setGam(next);
      saveGam(next);
    }
  }, [saveGam]);

  /* ---- reminders (FR-26) ---- */
  const addReminder = useCallback(async (text: string, at: number) => {
    const r = await api.addReminder(text, at);
    setReminders((list) => [...list, r].sort((a, b) => a.at - b.at));
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default")
        void Notification.requestPermission();
    } catch {
      /* ignore */
    }
    return r;
  }, []);
  const deleteReminder = useCallback(async (id: string) => {
    setReminders((list) => list.filter((r) => r.id !== id));
    await api.deleteReminder(id).catch(() => {});
  }, []);

  const value = useMemo<DataCtx>(
    () => ({
      wa,
      setWa,
      refreshWa,
      chats,
      chatsLoaded,
      reloadChats,
      upsertChat: (c) => setChats((l) => upsert(l, c)),
      planner,
      plannerLoaded,
      freshIds,
      reloadPlanner,
      patchItem,
      deleteItem,
      prefs,
      setPrefs,
      gam,
      earn,
      completed,
      reminders,
      addReminder,
      deleteReminder,
    }),
    [
      wa,
      refreshWa,
      chats,
      chatsLoaded,
      reloadChats,
      planner,
      plannerLoaded,
      freshIds,
      reloadPlanner,
      patchItem,
      deleteItem,
      prefs,
      setPrefs,
      gam,
      earn,
      completed,
      reminders,
      addReminder,
      deleteReminder,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function stripId<T>(doc: T): T {
  if (doc && typeof doc === "object" && "id" in (doc as Record<string, unknown>)) {
    const { id: _id, ...rest } = doc as Record<string, unknown>;
    return rest as T;
  }
  return doc;
}

export function useData() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useData outside DataProvider");
  return v;
}
