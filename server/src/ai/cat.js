import { groqReason, reasoningOpts } from "./classifier.js";
/**
 * Pixel Cat companion (FR-26). Only the companion conversation is sent to the
 * AI service — never WhatsApp messages (NFR-11). Without a Groq key it returns
 * an empty reply and the client's built-in rules answer instead.
 */
const SYSTEM = `You are Pixel Cat, a friendly green pixel-art cat who lives inside WhatsPlan, a planner app.
- Reply in 1-3 short, warm sentences (under 60 words). Plain text only, no markdown.
- Help with tasks, deadlines, focus and motivation; answer general questions accurately.
- If the user clearly wants a reminder, add a final line exactly: SET_REMINDER:[what]|[when]
  where [when] is a 24-hour time HH:MM or an offset like +30m or +2h. Never mention this syntax.`;

const REMINDER_RE = /^\s*SET_REMINDER:\s*\[([^\]]{1,200})\]\s*\|\s*\[?\s*(\d{1,2}:\d{2}|\+\d{1,4}\s*[mh])\s*\]?\s*$/im;

export function parseCompanionReply(raw) {
  const text = String(raw || "");
  const m = text.match(REMINDER_RE);
  const reply = text.replace(/^\s*SET_REMINDER:.*$/gim, "").trim();
  return { reply, reminder: m ? { text: m[1].trim(), when: m[2].replace(/\s+/g, "") } : null };
}

export function createCompanion({ config, stats, fetchImpl = globalThis.fetch }) {
  return {
    async reply(messages) {
      if (!config.groq.enabled) return { reply: "", reminder: null };
      const history = (Array.isArray(messages) ? messages : [])
        .slice(-12)
        .map((m) => ({ role: m?.role === "assistant" ? "assistant" : "user", content: String(m?.text ?? "").slice(0, 1000) }))
        .filter((m) => m.content);
      if (!history.length) return { reply: "", reminder: null };
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), config.groq.timeoutMs);
      try {
        stats?.companionCall();
        const res = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${config.groq.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: config.groq.model, messages: [{ role: "system", content: SYSTEM }, ...history], temperature: 0.7, max_tokens: 600, ...reasoningOpts(config.groq.model) }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`AI service responded ${res.status}${await groqReason(res, config.groq.model)}`);
        const data = await res.json();
        return parseCompanionReply(data?.choices?.[0]?.message?.content);
      } catch (e) {
        stats?.error("classifier");
        console.warn("[cat] reply failed:", e.message);
        return { reply: "", reminder: null };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
