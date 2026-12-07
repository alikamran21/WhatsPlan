/* Pixel Cat companion (UC-10, FR-26), restyled for the one Nothing style.
 * Sprite: public/cat-spritesheet.png — 12 actions × 24 frames, 8 cols × 3 rows
 * per action, cells 192 × 208. Only the companion conversation is sent to the
 * AI service (never WhatsApp messages). Reminders are stored on the server. */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Send, X } from "lucide-react";
import { api } from "../lib/api";
import { parseReminder, whenToAt } from "../lib/reminders";
import { fmtWhen, isoLocal } from "../lib/time";
import { useSocketEvent } from "../lib/socket";
import { useData } from "../app/data";
import { Btn, Dot, IconBtn } from "../ui/primitives";

const SHEET = "/cat-spritesheet.png";
const CELL_W = 192;
const CELL_H = 208;
const COLS = 8;
const ROWS_PER_ACTION = 3;
const FRAMES = 24;
const FRAME_MS = 125;
const ACTION = {
  sleep: 0,
  alert: 1,
  chore: 2,
  crying: 3,
  loving: 4,
  pawing: 5,
  walk: 6,
  shy: 7,
  cheering: 8,
  cuddling: 9,
  standing: 10,
  thinking: 11,
} as const;
type Act = keyof typeof ACTION;

let sheetImg: HTMLImageElement | null = null;
function sheet(): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    if (sheetImg?.complete && sheetImg.naturalWidth) return res(sheetImg);
    const img = sheetImg || new Image();
    sheetImg = img;
    img.onload = () => res(img);
    img.onerror = rej;
    if (!img.src) img.src = SHEET;
  });
}

function draw(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  act: Act,
  frame: number,
  flip: boolean,
) {
  const f = ((frame % FRAMES) + FRAMES) % FRAMES;
  const sx = (f % COLS) * CELL_W;
  const sy = (ACTION[act] * ROWS_PER_ACTION + Math.floor(f / COLS)) * CELL_H;
  ctx.clearRect(0, 0, CELL_W, CELL_H);
  ctx.save();
  if (flip) {
    ctx.translate(CELL_W, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(img, sx, sy, CELL_W, CELL_H, 0, 0, CELL_W, CELL_H);
  ctx.restore();
}

/** A still frame of the cat (settings tile). */
export function CatFrame({ size = 64 }: { size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    sheet()
      .then((img) => {
        const ctx = ref.current?.getContext("2d");
        if (alive && ctx) draw(ctx, img, "standing", 0, false);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return (
    <canvas
      ref={ref}
      width={CELL_W}
      height={CELL_H}
      style={{ width: size, height: (size * CELL_H) / CELL_W, imageRendering: "pixelated" }}
      aria-hidden="true"
    />
  );
}

type Msg = { role: "user" | "assistant"; text: string };

const LOCAL_REPLIES: [RegExp, string][] = [
  [/\b(hi|hello|hey|salam|assalam)/i, "Mrrow! Hi there. What can I help you plan?"],
  [
    /\b(tired|stressed|overwhelmed|burn(t|ed)? ?out)/i,
    "Take a breath. One task at a time — want a break reminder? Say “remind me to rest in 10 minutes”.",
  ],
  [/\b(thanks|thank you|shukriya)/i, "Purr… any time!"],
  [
    /\b(help|what can you do)/i,
    "I can set reminders (“remind me to call Ali at 5pm”) and cheer you on. Your planner fills itself from the chats you choose.",
  ],
];

export function PixelCat({ reduceMotion }: { reduceMotion: boolean }) {
  const { prefs, reminders, addReminder, deleteReminder } = useData();
  const wander = prefs.companionCorner !== "corner" && !reduceMotion;
  const canvas = useRef<HTMLCanvasElement>(null);
  const actRef = useRef<Act>("standing");
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "assistant", text: "Mrrow! I'm Pixel Cat. Ask me to remind you about anything." },
  ]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [x, setX] = useState(0); // px offset from the right edge while wandering
  const dirRef = useRef(-1);
  const body = useRef<HTMLDivElement>(null);

  const react = useCallback((a: Act, ms = 2400) => {
    actRef.current = a;
    setTimeout(() => {
      if (actRef.current === a) actRef.current = "standing";
    }, ms);
  }, []);

  /* animation loop */
  useEffect(() => {
    let raf = 0;
    let alive = true;
    let frame = 0;
    let last = 0;
    let img: HTMLImageElement | null = null;
    sheet()
      .then((i) => (img = i))
      .catch(() => {});
    const loop = (t: number) => {
      if (!alive) return;
      if (img && canvas.current && t - last >= FRAME_MS) {
        last = t;
        frame = reduceMotion ? 0 : frame + 1;
        const ctx = canvas.current.getContext("2d");
        if (ctx) draw(ctx, img, actRef.current, frame, dirRef.current > 0);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [reduceMotion]);

  /* wandering along the bottom edge */
  useEffect(() => {
    if (!wander || open) {
      if (actRef.current === "walk") actRef.current = "standing";
      return;
    }
    const iv = setInterval(() => {
      const max = Math.max(0, window.innerWidth - 160);
      setX((cur) => {
        if (Math.random() < 0.02) {
          actRef.current = actRef.current === "walk" ? "standing" : "walk";
        }
        if (actRef.current !== "walk") return cur;
        let next = cur - dirRef.current * 2;
        if (next <= 0 || next >= max) {
          dirRef.current *= -1;
          next = Math.max(0, Math.min(max, next));
        }
        return next;
      });
    }, 60);
    return () => clearInterval(iv);
  }, [wander, open]);

  useSocketEvent("reminder", () => {
    react("alert", 4000);
    if (prefs.sound) chime();
  });

  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [msgs, typing]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    const history = [...msgs, { role: "user" as const, text }];
    setMsgs(history);

    // UC-10 2a: fixed-format reminders work without the AI service
    const local = parseReminder(text);
    if (local) {
      await makeReminder(local.text, local.at);
      return;
    }
    setTyping(true);
    react("thinking", 8000);
    try {
      const r = await api.catChat(history.slice(-12));
      let reply = (r.reply || "").trim();
      if (r.reminder) {
        const at = whenToAt(r.reminder.when);
        if (at) {
          await makeReminder(r.reminder.text, at, reply || undefined);
          return;
        }
        reply =
          reply ||
          "Mrr? I couldn't understand the time. Could you say it again, like “at 17:00” or “in 30 minutes”?";
      }
      if (!reply) reply = localReply(text);
      setMsgs((m) => [...m, { role: "assistant", text: reply }]);
      react("cheering");
    } catch {
      setMsgs((m) => [...m, { role: "assistant", text: localReply(text) }]);
    } finally {
      setTyping(false);
    }
  }

  async function makeReminder(text: string, at: number, reply?: string) {
    try {
      const r = await addReminder(text, at);
      setMsgs((m) => [
        ...m,
        {
          role: "assistant",
          text:
            reply ||
            `Mrrow! Done — I'll ping you ${fmtWhen(isoLocal(new Date(r.at)))
              .replace(/^Today/, "today at")
              .replace(/^Tomorrow/, "tomorrow at")}.`,
        },
      ]);
      react("cheering");
    } catch (err) {
      setMsgs((m) => [
        ...m,
        { role: "assistant", text: `I couldn't save that reminder: ${(err as Error).message}` },
      ]);
    }
  }

  const upcoming = reminders
    .filter((r) => !r.fired && r.at > Date.now())
    .sort((a, b) => a.at - b.at)
    .slice(0, 3);

  return (
    <div className="cat-dock" style={wander && !open ? { right: 22 + x } : undefined}>
      {open && (
        <div className="catchat" role="dialog" aria-label="Pixel Cat chat">
          <div className="catchat-h">
            <b>Pixel Cat</b>
            <IconBtn icon={X} small label="Close chat" onClick={() => setOpen(false)} />
          </div>
          <div className="catchat-b" ref={body} aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "cb cb-me" : "cb cb-cat"}>
                {m.text}
              </div>
            ))}
            {typing && <div className="cb cb-cat">…</div>}
            {upcoming.map((r) => (
              <div key={r.id} className="rem">
                <Dot />
                <span className="truncate">
                  {fmtWhen(isoLocal(new Date(r.at)))} · {r.text}
                </span>
                <Btn variant="ghost" size="sm" onClick={() => deleteReminder(r.id)}>
                  Cancel
                </Btn>
              </div>
            ))}
          </div>
          <form className="catchat-f" onSubmit={send}>
            <label className="sr" htmlFor="cat-msg">
              Message Pixel Cat
            </label>
            <input
              id="cat-msg"
              className="input"
              placeholder="Message Pixel Cat"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={1000}
              autoFocus
            />
            <IconBtn icon={Send} label="Send" type="submit" disabled={!input.trim() || typing} />
          </form>
        </div>
      )}
      <button
        type="button"
        className="cat"
        aria-label={open ? "Pixel Cat" : "Open Pixel Cat chat"}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          react("loving");
        }}
      >
        <canvas ref={canvas} width={CELL_W} height={CELL_H} aria-hidden="true" />
      </button>
    </div>
  );
}

function localReply(text: string) {
  for (const [re, r] of LOCAL_REPLIES) if (re.test(text)) return r;
  return "Purr… I'm listening. I'm best at reminders — try “remind me to submit the report at 5pm”.";
}

function chime() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new Ctx();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.08, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.6);
    o.connect(g).connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + 0.6);
  } catch {
    /* audio blocked */
  }
}
