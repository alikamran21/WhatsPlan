/* Badges and streak (UR-11). The theme badge is gone (one style); "Source
 * checker" rewards opening where an item came from. */
import type { LucideIcon } from "lucide-react";
import {
  Flame,
  Plus,
  ScanSearch,
  ShieldCheck,
  Sprout,
  SquareKanban,
  Star,
  Trophy,
} from "lucide-react";
import { useData, BADGES } from "../../app/data";
import { isoDay } from "../../lib/time";
import { Icon, PageHead, TileHead } from "../../ui/primitives";

const ICONS: Record<string, LucideIcon> = {
  sprout: Sprout,
  search: ScanSearch,
  boards: SquareKanban,
  plus: Plus,
  flame: Flame,
  trophy: Trophy,
  shield: ShieldCheck,
  star: Star,
};
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function BadgesScreen() {
  const { gam } = useData();
  const today = new Date();
  const streak = gam.streak || { count: 0, last: null };
  const alive =
    streak.last === isoDay(today) || streak.last === isoDay(new Date(Date.now() - 86_400_000));
  const count = alive ? streak.count : 0;
  const lastDay = streak.last ? new Date(`${streak.last}T12:00:00`) : null;
  // streak days = [last - count + 1 … last]
  const inStreak = (d: Date) => {
    if (!alive || !lastDay) return false;
    const diff = Math.round(
      (lastDay.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime()) /
        86_400_000,
    );
    return diff >= 0 && diff < count;
  };
  const monday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7),
  );
  const week = DAYS.map((name, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    return { name, on: inStreak(d), today: isoDay(d) === isoDay(today) };
  });
  const earned = new Set(gam.earned);

  const progress = (b: (typeof BADGES)[number]) => {
    if (earned.has(b.id)) return "Earned";
    if ("streak" in b)
      return count ? `${Math.min(count, b.streak)} of ${b.streak} days` : "Not yet";
    if ("done" in b)
      return gam.completed ? `${Math.min(gam.completed, b.done)} of ${b.done}` : "Not yet";
    return "Not yet";
  };

  return (
    <div className="page">
      <PageHead title="Badges" sub="Small wins for keeping your planner up to date" />
      <div className="grid">
        <section
          className="tile tile-w streak"
          aria-label={`Streak: ${count} day${count === 1 ? "" : "s"}`}
        >
          <div>
            <span className="fig" aria-hidden="true">
              {count}
            </span>
            <p className="label" style={{ marginTop: 12 }}>
              Day streak · best {Math.max(streak.best || 0, count)}
            </p>
          </div>
          <div className="stack" style={{ gap: 12 }}>
            <p className="meta" style={{ fontSize: 15 }}>
              Finish one planner item or board card a day to keep it going.
            </p>
            <div className="week" role="list" aria-label="This week">
              {week.map((d) => (
                <span
                  key={d.name}
                  role="listitem"
                  className={`label${d.on ? " on" : ""}${d.today ? " today" : ""}`}
                  aria-label={`${d.name}: ${d.on ? "done" : d.today ? "today" : "not yet"}`}
                >
                  <i />
                  {d.name}
                </span>
              ))}
            </div>
          </div>
        </section>
        <section className="tile" aria-labelledby="b-h">
          <TileHead title="Badges" right={`${earned.size} of ${BADGES.length} earned`} id="b-h" />
          <div className="badges">
            {BADGES.map((b) => (
              <article key={b.id} className={`badge${earned.has(b.id) ? "" : " locked"}`}>
                <span className="bi">
                  <Icon as={ICONS[b.icon]} />
                </span>
                <h3>{b.name}</h3>
                <p>{b.desc}</p>
                <span className="label">{progress(b)}</span>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
