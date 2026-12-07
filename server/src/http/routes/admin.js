import express from "express";
import { ctxOf } from "../middleware.js";
import { E } from "../errors.js";

/**
 * Administrator view (FR-27, UC-09): health figures and security events,
 * identified by account id only. No route here returns message text,
 * planner items or boards.
 */
export function adminRoutes({ kit, db, config, audit, stats, manager, classifier, domains }) {
  const r = express.Router();
  r.use("/admin", kit.requireAdmin);

  r.get("/admin/health", (req, res) => {
    const s = stats.snapshot();
    res.json({
      uptimeSec: s.uptimeSec,
      accounts: db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").get().n,
      whatsapp: manager.counts(),
      classifier: { mode: classifier.mode(), model: config.groq.model },
      errors: s.errors,
      quota: {
        ai: { today: s.aiToday + s.companionToday, lastMinute: s.aiLastMinute, dailyLimit: config.groq.dailyLimit },
        email: { today: s.emailToday, dailyLimit: config.email.dailyLimit },
      },
    });
  });

  r.get("/admin/events", (req, res) => {
    res.json(audit.listAll({ type: req.query.type, since: req.query.since, limit: req.query.limit })
      .map(({ id, accountId, type, at, ip, userAgent }) => ({ id, accountId, type, at, ip, userAgent })));
  });

  r.get("/admin/meeting-domains", (req, res) => res.json({ domains: domains.list() }));

  r.put("/admin/meeting-domains", kit.fields("domains"), (req, res, next) => {
    let list;
    try { list = domains.set(req.body.domains); } catch (e) { return next(E.validation("domains", "invalid", e.message)); }
    audit.log(req.user.id, "meeting_domains_changed", ctxOf(req), list.join(",").slice(0, 200));
    res.json({ domains: list });
  });

  return r;
}
