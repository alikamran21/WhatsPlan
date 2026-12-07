# WhatsPlan 2.0 — design system (Nothing style, phone box, dark-first)

The spec for the implementation phase. The visual reference is
[`mockup.html`](mockup.html). Open it in a browser and use the controls to
switch screen, **Accent (Red / Green)** and width. Where this document and the
mockup's CSS disagree, the mockup's CSS holds the exact values.

## 0. Change record and deviation from the SRS

| | |
|---|---|
| **Decision** | One UI style: the Nothing design language as used in the user's phone box project (`nothing.css`, `refine.css`). Dark-first, with a black ground, #141414 tiles and exactly one white tile per screen. The eight themes are dropped. |
| **Requested by** | Product owner, 2026-12-08 |
| **SRS text affected** | §4.4.1 ("The prototype's eight themes stay, all built on WhatsApp's green palette") and Appendix A.2 (feature inventory row "Eight themes, streaks and badges — Kept") |
| **What changes** | No theme picker and no theme-switching code. Settings sections are Account, Security, Your data and Pixel Cat. Display options (text size, reduce motion) live under Account. The "Theme explorer" badge is replaced by "Source checker". The server no longer accepts the preference fields `theme`, `accent`, `glow` or `wallpaper`, or the gamification field `themesTried`. |
| **Still open** | The accent colour. The mockup shows Red and Green, and the product owner picks one (see §2.3 for the trade-off). The other is then removed; it is one token block. |
| **Process** | Under SRS §8.3 / NFR-22 this needs a change request (for example CR-04) and an SRS revision line before the UI code merges. |

Every other SRS UI rule still applies:

- WCAG 2.2 AA contrast;
- visible focus and full keyboard use;
- works from 360 px wide;
- source chat and sender on every planner item;
- a one-sentence consequence in every security dialog;
- the "keyword match" and "deleted after 24 h" states;
- sign-in errors that never reveal whether an account exists;
- no Calls tab.

**Token provenance.** The coordinator read the phone box stylesheets and
supplied the values. This lane did not open the phone box files. Where a value
was changed for WCAG, it is marked **(AA adjustment)**.

## 1. Direction

**Every plan carries its receipt.** Each planner item carries a pill-shaped
source receipt: sender and chat, plus a state dot that says how it was sorted.

| Dot | Meaning |
|---|---|
| White dot | AI |
| Hollow ring and dashed outline | Keyword match |
| Hollow ring, dotted outline and "deleted" | Original message purged |
| Accent dot | Just arrived (live) |

**Phone box Nothing language:**

- black ground and #141414 tiles with no borders;
- **one white tile per screen** for the one thing that matters most there;
- Doto 900 only for big figures;
- Geist for all text, with uppercase spaced labels;
- pill controls, and selection turns white;
- dot-matrix meters;
- state dots that report state and never glow;
- no gradients, no shadows.

| Screen | Its one white tile |
|---|---|
| Planner, planner-live, source drawers, Pixel Cat screen | **Next up · today** (Doto 900 "17:00") |
| Chats | The open chat's row (selected turns white) |
| Chats, just linked | The empty-state tile |
| Sign-in, sign-up, verify, TOTP sign-in | The product-facts panel (desktop) |
| Privacy notice | "What you control" |
| QR scan | The QR tile |
| Confirm number | The linked-number tile |
| Boards / Kanban / Share / Guest board | The focus board, or the focus card |
| Badges | The streak (Doto 900 "5" with the week as dots) |
| Settings › Account / Security / Your data / Pixel Cat | Account / WhatsApp link / retention table / "Show Pixel Cat" |
| Authenticator set-up | Recovery codes |
| Admin | WhatsApp-link figures (Doto 900 7 · 1 · 6) |
| Extension | Sign-in note / Next up |

## 2. Colour

### 2.1 Base (one style)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#000` | Ground, rail, top bar, popup background |
| `--card` | `#141414` | Tiles and cards; no borders (`--line: transparent`) |
| `--card-hi` | `#1f1f1f` | Raised or pressed, default buttons, receipts, chips, drawer |
| `--card-press` | `#2a2a2a` | Hover on raised, outgoing bubble |
| `--div` / `--div-2` | `#222` / `#2a2a2a` | 1 px list dividers / dividers between stat columns |
| `--text` | `#ececec` | Text |
| `--muted` | `#9a9a9a` | Secondary text; inactive state ring |
| `--dim` | `#8a8a8a` | Labels and meta |
| `--tile` / `--tile-hi` / `--tile-div` | `#f2f2f2` / `#e4e4e4` / `#d6d6d6` | The white tile, raised items inside it, and its dividers |
| `--tile-text` / `--tile-label` | `#0a0a0a` / `#5f5f5f` | Text and labels on the white tile |
| `--ctl` | `#6b6b6b` **(AA adjustment)** | Borders of inputs, switch off-track, checkbox ring, dashed and dotted receipts. The phone box `#333` measures 1.6:1, under the 3:1 needed for control boundaries. |
| `--ring-icon` | `#333` | Round icon button border. Allowed because the icon itself carries the contrast. |
| `--danger` | `#ff5a5f` | Destructive and failure text and dots on dark |
| `--danger-on-tile` | `#b3121a` | Destructive text inside the white tile |
| `--scrim` | `rgb(0 0 0 / .72)` | Behind dialogs |

**State dots** (8 px, `.sd`):

| Dot | Meaning |
|---|---|
| White `#ececec` | Fine |
| **Hollow** `#9a9a9a` ring | Inactive or pending **(AA adjustment)**. A solid `#444` dot measures 1.89:1 on #141414, so the "inactive" meaning moves into the hollow shape. |
| **Accent** | Live, or needs attention |
| `#ff5a5f` | Failed |

Inside the white tile: black = fine, `#5f5f5f` ring = inactive, accent-on-tile =
live. Dots never glow: no box-shadow, no blur.

### 2.2 Accent: two variants, pick one

The accent switches through `data-accent="red" | "green"` on the app root.
Primary buttons are **white in both**.

| Token | Red | Green | Used for |
|---|---|---|---|
| `--accent` | `#d71921` (phone box original) | `#25d366` (WhatsApp green) | Live and attention dots, unread counts, focus ring, AI-reading-on indicator, "today", live receipt, near-limit meter dots |
| `--accent-on-tile` | `#d71921` | `#007a3d` **(AA adjustment)** | The same jobs **inside the white tile and the white active nav pill**, plus the logo ticks |
| `--on-accent` | `#ffffff` | `#0a0a0a` | Text on accent fills (the unread count pill) |
| `--accent-sel` | `#d71921` at 50% | `#25d366` at 50% | Text selection |

Accent usage rules:

- **Not text on dark.** Red measures 3.55:1 on #141414, which fails for
  12–14 px text. Accent appears on dark only as dots, rings, fills and the
  focus outline. Labels beside an accent dot stay `#ececec` or `#8a8a8a`.
- **Fills with text:** only the unread count pill (white text on red, dark text
  on green).
- **Not accent:**
  - primary buttons (white pill);
  - selected controls (white);
  - links (underlined text);
  - failures (always `#ff5a5f`, even with the Green accent).

### 2.3 Measured contrast (WCAG 2, from hex)

**Accent**

| Pair | Red | Green | Requirement |
|---|---|---|---|
| Accent dot / focus ring on `#000` | 4.05 | 10.59 | Non-text 3 ✓ |
| Accent dot / ring on `#141414` (tiles) | 3.55 | 9.29 | Non-text 3 ✓ |
| Accent dot on `#1f1f1f` (raised) | 3.18 | 8.31 | Non-text 3 ✓ |
| Accent as text on `#141414` | 3.55 ✗ | 9.29 | **Not used as text** |
| `--accent-on-tile` on white tile `#f2f2f2` | 4.63 | 4.87 | Text and non-text ✓ |
| `--accent-on-tile` on `#e4e4e4` (inside tile) | 4.08 | 4.29 | Non-text 3 ✓ (dots only) |
| Raw `#25d366` on white tile | — | 1.77 ✗ | Never used there |
| Unread count text on accent fill | 5.18 (white) | 9.98 (#0a0a0a) | Text ✓ |

**Base**

| Pair | Ratio | Requirement |
|---|---|---|
| Text `#ececec` on bg / card / raised | 17.78 / 15.59 / 13.95 | ✓ |
| Muted `#9a9a9a` on bg / card / raised | 7.46 / 6.55 / 5.86 | ✓ |
| Dim `#8a8a8a` on bg / card / raised | 6.08 / 5.34 / 4.77 | ✓ |
| Tile text on tile | 17.68 | ✓ |
| Tile label on tile / on `#e4e4e4` | 5.70 / 5.02 | ✓ |
| `#3a3a3a` on `#e4e4e4` (receipts in tile) | 8.95 | ✓ |
| Danger `#ff5a5f` on bg / card / raised | 6.88 / 6.04 / 5.40 | ✓ |
| Danger-on-tile `#b3121a` on tile | 6.22 | ✓ |
| Control border `#6b6b6b` on card / bg | 3.46 / 3.94 | Non-text 3 ✓ |
| White selected track `#f2f2f2` on card | 16.46 | Non-text ✓ |

**Choosing between them:**

- **Red** is the phone box original. Its meaning stays consistent: red means
  live or attention. However, live dots (`#d71921`) and failure dots
  (`#ff5a5f`) are close in hue, so failures always carry an icon and a word
  ("3 failed", "Not a known meeting service").
- **Green** is far brighter on black and clearly separates live from failure.
  But the phone box rule "accent = live or needs attention" turns attention
  states green. For example, the Brevo quota at 79% shows green dots, which
  most people read as "fine".

That semantic cost is the main argument for Red.

## 3. Typography

Self-host both faces (OFL). The mockup loads them from Google Fonts only for
convenience.

| Role | Face | Spec |
|---|---|---|
| Big figures | **Doto 900** | letter-spacing .02em, line-height .9, tabular numbers. Used for: Next-up time (64 px; 52 px on mobile); date-sheet day numerals (38 px; 28 px on mobile); streak (110 px); admin figures (54 px); QR countdown (44 px); empty glyphs (52 px); wordmark (22 px); Pixel Cat chat title (20 px). Never body text, never codes, never below 20 px. |
| All text | **Geist** (100–900) | Body 15 px/400. Item titles 16/500. Tile titles 16/600. Page titles 30/600 at −0.015em. Auth heading 30/600. Dialog title 20/600. Buttons 15/500 (small 14). Inputs 16 (prevents iOS zoom). OTP 26/500 at .42em tracking. |
| Labels | **Geist** (not mono) | 12 px, weight 500, letter-spacing .08em, uppercase, `#8a8a8a`, or `#5f5f5f` on the white tile. Used for tile headers, field labels, pills/tags, receipt meta, switch ON/OFF, column heads and stepper steps. |

Numbers are tabular everywhere. Generate recovery codes from an alphabet without
O, 0, I or 1, because Geist has no slashed zero.

## 4. Shape, space, depth

| Token | Value | Use |
|---|---|---|
| `--r-card` | `clamp(16px, 10cqmin, 26px)` | Tiles |
| `--r-item` | 16 px | List items, kanban cards, inputs, notes |
| `--r-pill` | 999 px | Buttons, segmented controls, selects, pills, receipts, toasts, nav |
| — | 26 px | Dialogs, drawer, Pixel Cat chat |

- **Layout:** a grid of tiles with **10 px gaps**; tile padding **16 px 18 px**.
- **Lists:** plain rows 10–11 px tall-padded, 1 px `#222` top border (none on
  the first row), 8 px state dot on the left, meta right-aligned in `#8a8a8a`
  13 px.
- **Depth:** none. No shadows, glows or gradients. Separation comes from
  `#000` → `#141414` → `#1f1f1f` steps and the one white tile. The only
  textures are dot patterns: meters, and the faint `#1c1c1c` dot grid behind
  the chat thread.

## 5. Components

| Component | Spec |
|---|---|
| **Button, default** | Dark pill: `#1f1f1f` background, `#ececec` text, weight 500, 46 px tall, 0 × 24 px padding |
| **Button, primary / confirm** | **White pill**: `#f2f2f2` background, `#0a0a0a` text |
| **Button, destructive** | Dark pill with `#ff5a5f` text. Never a red fill. |
| **Button, ghost** | Underlined text |
| **Button, small** | 36 px tall |
| **Buttons inside the white tile** | Invert to `#0a0a0a` background with `#f2f2f2` text |
| **Button press** | `:active { transform: scale(.97) }` |
| **Icon button** | 44 px circle, 1 px `#333` border. "On" = white fill with a dark icon. 36 px variant inside item toolbars. |
| **Switch** | Off: `#1f1f1f` track, `#6b6b6b` ring, grey knob. **On: white track, black knob** (selected turns white). The ON/OFF label sits before it. In chat rows an **accent dot before "ON"** is the AI-reading-on indicator. Real `role="switch"` checkbox. |
| **Checkbox** | Round 22 px with a `#6b6b6b` ring. Checked = white fill with a black tick. |
| **Segmented control / sub-nav / main nav** | Selected item becomes a white pill. The main nav's active pill also carries an accent marker dot. |
| **Select** | Dark pill with a chevron |
| **Inputs** | 48 px, 16 px radius, `#141414` fill, `#6b6b6b` border, label above, error below in `#ff5a5f` with an icon. One-time code fields are a single input with `autocomplete="one-time-code"`. |
| **Pills / tags** | `#1f1f1f` with an uppercase label. Danger variant uses `#ff5a5f` text. Dashed variant (ring) means "not authoritative", e.g. "Incomplete — no time". |
| **Source receipt** | `#1f1f1f` pill: 22 px avatar, then "**Sender** in Chat", a `#2a2a2a` divider, then the dot and label. Keyword match has no fill and a `#6b6b6b` inset ring. Deleted has a dotted `#6b6b6b` border. Live prints in (320 ms clip) with an accent dot. Inside the white tile it uses `#e4e4e4` with `#3a3a3a` text. It's a `<button>` with a full-sentence `aria-label`, and it truncates rather than wrapping. |
| **Planner item** | A list row with its divider. Meetings: time, title, facts, receipt. Tasks: round checkbox first. Announcements: pin or bell icon. At 601 px and wider, Edit / Pin / Delete float as a `#1f1f1f` pill of icon buttons on hover or `:focus-within`; below that they sit inline. |
| **Meeting link** | Approved: underlined "Join on Zoom" plus the domain. Unknown: plain selectable URL plus the danger pill "NOT A KNOWN MEETING SERVICE". |
| **Next-up tile** | The white tile with the label "NEXT UP · TODAY", a Doto 900 time, a live accent dot "in 3 h", the title, the link, the receipt and an Edit button |
| **Date sheet** | Doto day numeral, then weekday and month labels on two lines. Today gets an accent dot and "TODAY". Days are separated by 1 px `#222`. |
| **Dot meter** | Track: `radial-gradient(circle, #3a3a3a 2.2px, transparent 2.6px) 0 0 / 10px 10px repeat-x`. Fill: the same dots in `#ececec`, with width rounded down to whole dots. Accent dots when the meter needs attention (at least 75% of the limit). Always shown with the numbers. Uses `role="meter"`. |
| **Chat row** | Avatar, name and time, preview and unread pill (accent), then accent dot, ON label and switch. Rows are separated by `#222`. The open chat is the white row. |
| **Bubbles** | Incoming `#1f1f1f`, outgoing `#2a2a2a`, on a dotted `#141414` thread. The chip "● ADDED TO PLANNER · TASK" marks the source of an item. |
| **Dialog** | `#141414`, 26 px radius, outlined icon circle (`#ff5a5f` icon when destructive), title as a question, **the consequence in one sentence**, then Cancel (dark) and the action (white primary, or dark with red text). Below 560 px it becomes a bottom sheet. Destructive dialogs use `role="alertdialog"`. |
| **Drawer** | `#1f1f1f` with a 26 px radius, inset 10 px. The purged state is a dotted tombstone reading "Original message deleted after 24 hours." |
| **Toast** | `#1f1f1f` pill: accent dot, text, underlined action |
| **Notification** | `#1f1f1f`, 22 px radius, accent dot (a due reminder needs attention) |
| **Stats** | Columns separated by `#2a2a2a` (`--tile-div` inside the white tile), each a Doto figure over a label |
| **Badges** | Earned = white circle with a dark icon. Locked = `#333` ring with a dim icon. |
| **Logo** | The existing pixel-logo geometry on a `#1f1f1f` rounded tile with white cards; the tick pixels use `--accent-on-tile`. This needs brand-owner sign-off. |

## 6. Layout

| Container width | Layout |
|---|---|
| 760 px and wider | Rail of 232 px on black: Doto wordmark, nav pills (Chats, Planner, Boards, Badges, Settings), then the WhatsApp status tile and the account at the bottom |
| Below 760 px | Black top bar (logo, title, round status button) and a `#0a0a0a` tab bar with 5 tabs. The active tab is a white pill behind its icon. Never hide or disable a tab. |
| 900 px and wider | Chats becomes list (380 px) plus thread tiles; Settings gets a sub-nav |
| 1100 px and wider | Planner becomes two columns: (Next up + Meetings) 1.3fr, (Tasks + Announcements) 1fr |
| Below 601 px | Item actions sit inline; meeting time stacks above the title; the day mark becomes a one-line header |

Every grid uses `minmax(0, 1fr)` columns so long receipts truncate instead of
overflowing. Use container queries on the app root. Planner is the default
screen after sign-in.

## 7. Motion

- 150–200 ms `cubic-bezier(.2,.8,.2,1)` for state changes; dialogs fade and
  rise over 200 ms; button press scales to .97.
- The one authored moment is a new receipt printing in (320 ms).
- The live dots on "in 3 h" and the QR countdown blink slowly in two steps:
  an opacity step, not a glow.
- `prefers-reduced-motion` and Account › Display › Reduce motion turn all of it
  off and stop the cat wandering.

## 8. Accessibility

- AA everywhere, in both accents (§2.3). The accent is never body text on dark.
- Focus is a **2 px accent outline with a 2 px offset**, using
  `--accent-on-tile` inside the white tile. It's visible on every surface:
  red at least 3.18:1, green at least 4.29:1.
- Everything works from the keyboard. Overlays trap focus and return it, and
  Esc closes non-destructive overlays.
- No colour-only meaning:
  - switches show ON/OFF;
  - inactive is a hollow ring, not just grey;
  - priority, "PINNED", "KEYWORD MATCH" and "DELETED" are written out;
  - failures carry an icon and a word.
- Touch targets are at least 44 px below 760 px.
- Labelled inputs, and an `aria-label` on every icon-only button.
- Sign-in, sign-up and verify screens are identical whether or not the account
  exists.

## 9. Copy

Sentence case in text; uppercase only through the label style. Buttons name
their action. Keep these strings exactly as written:

- "Email or password is incorrect."
- "Not a known meeting service"
- "keyword match"
- "Incomplete — no time"
- "Original message deleted after 24 hours."
- "Once confirmed, you won't be asked again for 5 minutes."
- "Read-only: WhatsPlan can't send messages."
- "Type DELETE to confirm"

## 10. Assets and code notes

| Item | Notes |
|---|---|
| Pixel Cat | `public/cat-spritesheet.png`: 1536 × 7488 px, 12 actions × 24 frames, 8 columns × 3 rows per action, cells 192 × 208. Action 1 / frame 0 (standing) is embedded in the mockup as a 61 × 71 px data URI and shown at 1.5× with smoothing. |
| Icons | `lucide-react` at a 1.5–1.6 stroke, sized 18 px (14 px small, 22 px large). No emoji as icons. |
| Tokens in code | Map §2 onto Tailwind v4 via `@theme inline`. Set `data-accent` on `<html>`. Delete the prototype's `THEMES` object. |
| Impeccable detector | No findings on the final mockup |
