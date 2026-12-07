/* Privacy notice (NFR-23, UR-10, UR-13): every category of data read, every
 * third party (Groq, Brevo) and every retention period. */
import { Users } from "lucide-react";
import { PRIVACY_VERSION } from "../../lib/api";
import { Dialog, DialogActions } from "../../ui/Dialog";
import { Btn, Note, TileHead } from "../../ui/primitives";

export function NoticeTiles() {
  return (
    <div className="notice-grid">
      <section className="tile notice">
        <TileHead title="What WhatsPlan reads" />
        <ul>
          <li>Your chat list: names, last message time, unread count.</li>
          <li>Messages that arrive while linked: text, time, sender's display name.</li>
          <li>Never your calls, photos, voice notes or contacts list.</li>
        </ul>
      </section>
      <section className="tile notice">
        <TileHead title="Who it's shared with" />
        <ul>
          <li>
            <b>Groq</b> (AI service): message text, time, sender's display name and chat name — only
            from chats you turn AI reading on for. Never phone numbers.
          </li>
          <li>
            <b>Brevo</b> (email service): your email address and one-time codes.
          </li>
        </ul>
      </section>
      <section className="tile notice">
        <TileHead title="How long it's kept" />
        <ul>
          <li>Message text: encrypted, deleted 24 hours after it arrives.</li>
          <li>Planner items and boards: until you delete them.</li>
          <li>Security log: 180 days.</li>
          <li>WhatsApp session: encrypted, deleted when you unlink.</li>
        </ul>
      </section>
      <section className="tile tile-w notice">
        <TileHead title="What you control" />
        <ul>
          <li>
            <b>AI reading is off</b> for every chat until you turn it on.
          </li>
          <li>
            <b>Read-only is on:</b> WhatsPlan can't send messages.
          </li>
          <li>Unlink, download or delete everything at any time.</li>
        </ul>
      </section>
    </div>
  );
}

export function OthersNote() {
  return (
    <Note icon={Users}>
      People in your groups don't use WhatsPlan and didn't choose it. Turn on AI reading only where
      that's fair to them.
    </Note>
  );
}

export function PrivacyNoticeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Privacy notice" wide>
      <NoticeTiles />
      <OthersNote />
      <p className="label">Notice v{PRIVACY_VERSION}</p>
      <DialogActions>
        <Btn variant="primary" onClick={onClose}>
          Close
        </Btn>
      </DialogActions>
    </Dialog>
  );
}
