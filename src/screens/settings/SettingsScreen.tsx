/* Settings: Account · Security · Your data · Pixel Cat (one style, no themes). */
import type { LucideIcon } from "lucide-react";
import { Cat, Download, ShieldCheck, UserRound } from "lucide-react";
import type { Route } from "../../app/route";
import { Icon, PageHead } from "../../ui/primitives";
import { AccountSection } from "./AccountSection";
import { CatSection } from "./CatSection";
import { DataSection } from "./DataSection";
import { SecuritySection } from "./SecuritySection";

const SUB: { id: string; label: string; icon: LucideIcon }[] = [
  { id: "account", label: "Account", icon: UserRound },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "data", label: "Your data", icon: Download },
  { id: "cat", label: "Pixel Cat", icon: Cat },
];

export function SettingsScreen({ sub, go }: { sub?: string; go: (r: Route) => void }) {
  const active = SUB.some((s) => s.id === sub) ? sub! : "account";
  return (
    <div className="page">
      <PageHead title="Settings" />
      <div className="settings">
        <nav className="subnav" aria-label="Settings">
          {SUB.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={s.id === active ? "page" : undefined}
              onClick={() => go({ screen: "settings", sub: s.id })}
            >
              <Icon as={s.icon} />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="grid">
          <h2 className="sr">{SUB.find((s) => s.id === active)?.label}</h2>
          {active === "account" && <AccountSection />}
          {active === "security" && <SecuritySection go={go} />}
          {active === "data" && <DataSection />}
          {active === "cat" && <CatSection />}
        </div>
      </div>
    </div>
  );
}
