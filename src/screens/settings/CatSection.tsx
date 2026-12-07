/* Settings › Pixel Cat (FR-26). Preferences use only the allowlisted fields. */
import { useData } from "../../app/data";
import { fmtWhen, isoLocal } from "../../lib/time";
import { Btn, Dot, Switch, TileHead } from "../../ui/primitives";
import { CatFrame } from "../../companion/PixelCat";

export function CatSection() {
  const { prefs, setPrefs, reminders, deleteReminder } = useData();
  const enabled = prefs.companionEnabled !== false;
  const upcoming = reminders
    .filter((r) => !r.fired && r.at > Date.now())
    .sort((a, b) => a.at - b.at);
  return (
    <>
      <section className="tile tile-w" aria-labelledby="c-h">
        <TileHead title="Pixel Cat" id="c-h" />
        <div className="row wrap" style={{ gap: 16 }}>
          <CatFrame size={64} />
          <div className="grow">
            <b style={{ fontSize: 17 }}>Show Pixel Cat</b>
            <p className="meta">
              Your companion for reminders, streaks and a little encouragement.
            </p>
          </div>
          <Switch
            checked={enabled}
            label="Show Pixel Cat"
            onChange={(v) => setPrefs({ companionEnabled: v })}
          />
        </div>
      </section>
      <section className="tile" aria-labelledby="c-o">
        <TileHead title="Behaviour" id="c-o" />
        <ul className="list">
          <li>
            <div className="li-main">
              <b>Let it wander</b>
              <span className="meta">
                Walks along the bottom of the screen. Turns off when Reduce motion is on.
              </span>
            </div>
            <Switch
              checked={prefs.companionCorner !== "corner"}
              label="Let Pixel Cat wander"
              onChange={(v) => setPrefs({ companionCorner: v ? "wander" : "corner" })}
            />
          </li>
          <li>
            <div className="li-main">
              <b>Sounds</b>
              <span className="meta">A soft chime when a reminder is due.</span>
            </div>
            <Switch
              checked={!!prefs.sound}
              label="Reminder sound"
              onChange={(v) => setPrefs({ sound: v })}
            />
          </li>
          <li>
            <div className="li-main">
              <span className="meta">
                Chats with Pixel Cat go to Groq to write replies. They never include your WhatsApp
                messages.
              </span>
            </div>
          </li>
        </ul>
      </section>
      <section className="tile" aria-labelledby="c-r">
        <TileHead title="Reminders" right={`${upcoming.length} upcoming`} id="c-r" />
        <ul className="list">
          {upcoming.map((r) => (
            <li key={r.id}>
              <Dot />
              <div className="li-main">
                <b>{r.text}</b>
              </div>
              <span className="li-meta">{fmtWhen(isoLocal(new Date(r.at)))}</span>
              <Btn size="sm" onClick={() => deleteReminder(r.id)}>
                Cancel
              </Btn>
            </li>
          ))}
          {!upcoming.length && (
            <li className="meta">
              No reminders. Ask Pixel Cat: "remind me to submit the report at 5pm".
            </li>
          )}
        </ul>
      </section>
    </>
  );
}
