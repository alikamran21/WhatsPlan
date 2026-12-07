import { useState } from "react";
import { KeyRound, LogOut, Mail, ShieldCheck } from "lucide-react";
import { useAuth } from "../../app/auth";
import { useData } from "../../app/data";
import { fmtDate, fmtEvent } from "../../lib/time";
import { Btn, Icon, Switch, TileHead } from "../../ui/primitives";
import { PrivacyNoticeDialog } from "../connect/PrivacyNotice";

export function AccountSection() {
  const { user, signOut } = useAuth();
  const { prefs, setPrefs } = useData();
  const [notice, setNotice] = useState(false);
  if (!user) return null;
  return (
    <>
      <section className="tile tile-w" aria-labelledby="ac-h">
        <TileHead title="Account" id="ac-h" />
        <ul className="list">
          <li>
            <Icon as={Mail} />
            <div className="li-main">
              <b>{user.email}</b>
              <span className="meta">Verified email · account since {fmtDate(user.createdAt)}</span>
            </div>
          </li>
          <li>
            <Icon as={KeyRound} />
            <div className="li-main">
              <b>Password</b>
              <span className="meta">
                12 to 128 characters, checked against known leaks. Five wrong tries lock sign-in for
                15 minutes.
              </span>
            </div>
          </li>
          <li>
            <Icon as={ShieldCheck} />
            <div className="li-main">
              <b>Privacy notice</b>
              <span className="meta">
                {user.privacyAcceptedAt
                  ? `Accepted ${fmtEvent(user.privacyAcceptedAt)}`
                  : "Not accepted yet — you'll see it before linking WhatsApp"}
              </span>
            </div>
            <Btn variant="ghost" size="sm" onClick={() => setNotice(true)}>
              Read it again
            </Btn>
          </li>
        </ul>
      </section>
      <section className="tile" aria-labelledby="ac-d">
        <TileHead title="Display" id="ac-d" />
        <ul className="list">
          <li>
            <div className="li-main">
              <b>Text size</b>
              <span className="meta">Planner, chats and boards</span>
            </div>
            <label className="sr" htmlFor="textsize">
              Text size
            </label>
            <select
              id="textsize"
              className="select"
              value={prefs.density || "default"}
              onChange={(e) =>
                setPrefs({ density: e.target.value as "default" | "large" | "larger" })
              }
            >
              <option value="default">Default</option>
              <option value="large">Large</option>
              <option value="larger">Larger</option>
            </select>
          </li>
          <li>
            <div className="li-main">
              <b>Reduce motion</b>
              <span className="meta">Follows your device setting unless you turn it on here.</span>
            </div>
            <Switch
              checked={!!prefs.reduceMotion}
              label="Reduce motion"
              onChange={(v) => setPrefs({ reduceMotion: v })}
            />
          </li>
          <li>
            <div className="li-main">
              <b>Browser notifications</b>
              <span className="meta">Pop up reminders even when WhatsPlan is in another tab.</span>
            </div>
            <Switch
              checked={!!prefs.notifications}
              label="Browser notifications"
              onChange={(v) => {
                setPrefs({ notifications: v });
                if (
                  v &&
                  typeof Notification !== "undefined" &&
                  Notification.permission === "default"
                )
                  void Notification.requestPermission();
              }}
            />
          </li>
        </ul>
      </section>
      <div>
        <Btn icon={LogOut} onClick={() => signOut()}>
          Sign out
        </Btn>
      </div>
      <PrivacyNoticeDialog open={notice} onClose={() => setNotice(false)} />
    </>
  );
}
