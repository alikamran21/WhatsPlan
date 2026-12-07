/**
 * Transactional email via Brevo's HTTP API (C-2). Only the recipient address
 * and the message leave the server. Addresses and codes are never logged
 * (PA-13). Without BREVO_API_KEY nothing is sent and send() resolves false.
 */

function parseFrom(from) {
  const m = String(from || "").match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1] || "WhatsPlan", email: m[2].trim() };
  return { name: "WhatsPlan", email: String(from || "").trim() };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function shell(title, bodyHtml) {
  const font = "Segoe UI,Roboto,Helvetica,Arial,sans-serif";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f0f2f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f2f5;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#0b3a32;padding:20px 28px"><span style="font-family:${font};font-size:19px;font-weight:700;color:#ffffff">WhatsPlan</span></td></tr>
<tr><td style="padding:26px 28px 8px;font-family:${font}"><h1 style="margin:0 0 8px;font-size:19px;color:#111b21">${esc(title)}</h1>${bodyHtml}</td></tr>
<tr><td style="padding:12px 28px 24px;font-family:${font}"><p style="margin:0;font-size:12px;line-height:1.5;color:#667781">You are receiving this because this address is registered with WhatsPlan.</p></td></tr>
</table></td></tr></table></body></html>`;
}

const p = (t) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:#3b4a54">${t}</p>`;

function codeBlock(code) {
  const cells = String(code).split("").map((d) =>
    `<td style="padding:0 4px"><div style="width:40px;height:52px;line-height:52px;border:1px solid #cfe3da;border-radius:10px;font-size:26px;font-weight:700;color:#0b3a32;text-align:center;font-family:'Courier New',monospace">${esc(d)}</div></td>`).join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px"><tr>${cells}</tr></table>`;
}

export const templates = {
  signupCode: (code, minutes) => ({
    subject: "Your WhatsPlan sign-up code",
    text: `Your WhatsPlan sign-up code is ${code}. It expires in ${minutes} minutes. If you did not create an account, ignore this email.`,
    html: shell("Confirm your email", p("Enter this code to finish creating your WhatsPlan account.") + codeBlock(code) +
      p(`The code expires in ${minutes} minutes. If you did not create an account, you can ignore this email.`)),
  }),
  stepUpCode: (code, minutes) => ({
    subject: "Your WhatsPlan verification code",
    text: `Your WhatsPlan verification code is ${code}. It expires in ${minutes} minutes. If you did not ask for it, someone may be using your account: sign in and end your other sessions.`,
    html: shell("Confirm it's you", p("Enter this code in WhatsPlan to finish a security-sensitive action, such as turning on AI reading for a chat.") + codeBlock(code) +
      p(`The code expires in ${minutes} minutes. If you did not ask for it, someone may be using your account — sign in and end your other sessions under Settings, Security.`)),
  }),
  existingAccountNotice: () => ({
    subject: "Someone tried to create a WhatsPlan account with your address",
    text: "Someone tried to create a new WhatsPlan account with this email address, which already has an account. If it was you, just sign in. If not, you can ignore this email: nothing has changed.",
    html: shell("You already have an account", p("Someone tried to create a new WhatsPlan account with this email address, which already has an account.") +
      p("If it was you, just sign in. If not, you can ignore this email — nothing has changed.")),
  }),
  lockedNotice: (minutes) => ({
    subject: "Your WhatsPlan account was locked",
    text: `There were 5 wrong sign-in attempts on your WhatsPlan account, so sign-in is blocked for ${minutes} minutes. If this wasn't you, consider changing your password and turning on an authenticator app.`,
    html: shell("Sign-in temporarily blocked", p(`There were 5 wrong sign-in attempts on your account, so sign-in is blocked for ${minutes} minutes.`) +
      p("If this wasn't you, consider turning on an authenticator app under Settings, Security.")),
  }),
};

/**
 * createMailer → { send(to, template) }. `fetchImpl` is injectable for tests.
 */
export function createMailer(config, stats, fetchImpl = globalThis.fetch) {
  return {
    async send(to, { subject, html, text }) {
      if (!config.email.enabled) return false;
      try {
        const res = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: { "api-key": config.email.apiKey, accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ sender: parseFrom(config.email.from), to: [{ email: to }], subject, htmlContent: html, textContent: text }),
        });
        if (!res.ok) throw new Error(`Brevo responded ${res.status}`);
        stats?.emailSent();
        return true;
      } catch (e) {
        stats?.error("email");
        console.warn("[email] send failed:", e.message);
        return false;
      }
    },
  };
}
