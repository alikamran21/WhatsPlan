/* App shell: rail on ≥760 px, top bar + 5-tab bar below (DESIGN.md §6). */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Award,
  ListChecks,
  MessageCircle,
  Settings2,
  ShieldCheck,
  SquareKanban,
} from "lucide-react";
import { Avatar, Dot, Icon, IconBtn, Logo, Wordmark } from "../ui/primitives";
import { useAuth } from "./auth";
import { useData } from "./data";
import type { Route, Screen } from "./route";

const NAV: { id: Screen; label: string; icon: LucideIcon }[] = [
  { id: "chats", label: "Chats", icon: MessageCircle },
  { id: "planner", label: "Planner", icon: ListChecks },
  { id: "boards", label: "Boards", icon: SquareKanban },
  { id: "badges", label: "Badges", icon: Award },
  { id: "settings", label: "Settings", icon: Settings2 },
];

const TITLES: Record<Screen, string> = {
  planner: "Planner",
  chats: "Chats",
  boards: "Boards",
  badges: "Badges",
  settings: "Settings",
  connect: "Connect WhatsApp",
};

export function Shell({
  route,
  go,
  title,
  children,
}: {
  route: Route;
  go: (r: Route) => void;
  title?: string;
  children: ReactNode;
}) {
  const { user } = useAuth();
  const { wa, chats, freshIds } = useData();
  const active: Screen = route.screen === "connect" ? "chats" : route.screen;
  const unread = chats.filter((c) => c.aiEnabled).reduce((n, c) => n + (c.unread || 0), 0);
  const counts: Partial<Record<Screen, number>> = { chats: unread, planner: freshIds.size };
  const linked = wa.status === "linked";
  const waLabel = linked
    ? "WhatsApp linked"
    : wa.status === "reconnecting"
      ? "Reconnecting"
      : wa.status === "waiting_for_scan" || wa.status === "starting"
        ? "Waiting for scan"
        : wa.status === "disconnected"
          ? "Disconnected"
          : "Not linked";
  const waMeta = linked
    ? `${wa.readOnly ? "Read-only" : "Sending on"}${wa.me?.number ? ` · ${maskNumber(wa.me.number)}` : ""}`
    : wa.status === "reconnecting"
      ? "Restoring the link…"
      : wa.status === "disconnected"
        ? `Link dropped${wa.me?.number ? ` · ${maskNumber(wa.me.number)}` : ""} · reconnect`
        : "Connect to start sorting chats";

  return (
    <div className="app">
      <nav className="rail" aria-label="Main">
        <div className="brand">
          <Logo />
          <Wordmark />
        </div>
        <div className="nav">
          {NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              className="navlink"
              aria-current={active === n.id ? "page" : undefined}
              onClick={() => go({ screen: n.id })}
            >
              <Icon as={n.icon} />
              {n.label}
              <span className="end">
                {!!counts[n.id] && (
                  <span className="count" aria-label={`${counts[n.id]} new`}>
                    {counts[n.id]! > 99 ? "99+" : counts[n.id]}
                  </span>
                )}
                {active === n.id && <Dot kind="live" />}
              </span>
            </button>
          ))}
        </div>
        <div className="rail-foot">
          <button
            type="button"
            className="wa-tile"
            onClick={() =>
              go(linked ? { screen: "settings", sub: "security" } : { screen: "connect" })
            }
          >
            <span className="label">
              <Dot
                kind={linked ? "live" : wa.status === "reconnecting" ? "live" : "idle"}
                blink={wa.status === "reconnecting"}
              />
              {waLabel}
            </span>
            {waMeta}
          </button>
          <div className="me">
            <Avatar name={user?.email} size="sm" />
            <span className="truncate">
              <b className="truncate">{user?.email?.split("@")[0]}</b>
              {user?.email}
            </span>
          </div>
        </div>
      </nav>
      <header className="mtop">
        <Logo />
        <h1>{title || TITLES[route.screen]}</h1>
        <IconBtn
          icon={ShieldCheck}
          label={
            linked
              ? `WhatsApp linked${wa.readOnly ? ", read-only" : ""}. Open security settings`
              : "WhatsApp not linked. Connect WhatsApp"
          }
          onClick={() =>
            go(linked ? { screen: "settings", sub: "security" } : { screen: "connect" })
          }
        />
      </header>
      <main className="main" id="main">
        {children}
      </main>
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <button
            key={n.id}
            type="button"
            className="tab"
            aria-current={active === n.id ? "page" : undefined}
            onClick={() => go({ screen: n.id })}
          >
            <span className="tab-ic">
              <Icon as={n.icon} />
            </span>
            {n.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function maskNumber(n: string) {
  const d = n.replace(/\D/g, "");
  if (d.length < 7) return n;
  return `+${d.slice(0, 2)} ${d.slice(2, 5)} ••• ${d.slice(-4)}`;
}

export function fmtNumber(n: string | null | undefined) {
  if (!n) return "";
  const d = n.replace(/\D/g, "");
  if (d.length < 10) return n;
  return `+${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
}
