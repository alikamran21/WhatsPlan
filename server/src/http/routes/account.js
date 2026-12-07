import express from "express";
import { ctxOf, wrap } from "../middleware.js";
import { E } from "../errors.js";

/** Accounts, sessions, TOTP, step-up, privacy, security log, export and deletion. */
export function accountRoutes({ kit, accounts, sessions, audit, realtime, buildExport, eraseAccount }) {
  const r = express.Router();
  const { fields, requireAuth, requireStepUp } = kit;

  /* ── sign-up / sign-in (FR-01, FR-02, FR-05) ── */
  r.post("/auth/signup", fields("email", "password", "acceptPrivacy", "privacyVersion"), wrap(async (req, res) => {
    res.status(202).json(await accounts.signup(req.body, ctxOf(req)));
  }));

  r.post("/auth/verify-email", fields("email", "code", "password"), wrap(async (req, res) => {
    const { user, session } = await accounts.verifyEmail(req.body, ctxOf(req));
    kit.setSessionCookie(req, res, session.token);
    res.json({ user });
  }));

  r.post("/auth/resend", fields("email"), wrap(async (req, res) => {
    res.status(202).json(await accounts.resend(req.body, ctxOf(req)));
  }));

  r.post("/auth/login", fields("email", "password", "totp", "recoveryCode", "client"), wrap(async (req, res) => {
    const out = await accounts.login(req.body, ctxOf(req));
    if (!out.session) return res.json(out); // totpRequired / verificationRequired
    if (req.body.client === "extension") return res.json({ user: out.user, token: out.session.token });
    kit.setSessionCookie(req, res, out.session.token);
    res.json({ user: out.user });
  }));

  r.post("/auth/logout", (req, res) => {
    if (req.session) {
      sessions.end(req.user.id, req.session.id);
      audit.log(req.user.id, "signout", ctxOf(req));
      realtime.endSession(req.session.id);
    }
    kit.clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  r.get("/auth/me", requireAuth, (req, res) => res.json({ user: accounts.view(req.user) }));

  /* ── sessions (FR-04) ── */
  r.get("/sessions", requireAuth, (req, res) => res.json(sessions.list(req.user.id, req.session.id)));

  r.delete("/sessions/:id", requireAuth, (req, res, next) => {
    if (!sessions.end(req.user.id, req.params.id)) return next(E.notFound("Session not found"));
    audit.log(req.user.id, "session_ended", ctxOf(req), req.params.id === req.session.id ? "this device" : null);
    realtime.endSession(req.params.id);
    if (req.params.id === req.session.id) kit.clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  r.post("/sessions/revoke-others", requireAuth, (req, res) => {
    const ended = sessions.endAll(req.user.id, req.session.id);
    for (const id of ended) {
      audit.log(req.user.id, "session_ended", ctxOf(req));
      realtime.endSession(id);
    }
    res.json({ ok: true, revoked: ended.length });
  });

  /* ── authenticator app (FR-05) ── */
  r.post("/totp/setup", requireAuth, wrap(async (req, res) => res.json(await accounts.totpSetup(req.user))));
  r.post("/totp/enable", requireAuth, fields("code"), (req, res) => {
    res.json(accounts.totpEnable(req.user, req.session.id, req.body.code, ctxOf(req)));
  });
  r.post("/totp/disable", requireAuth, requireStepUp, (req, res) => res.json(accounts.totpDisable(req.user, ctxOf(req))));

  /* ── step-up check (FR-10) ── */
  r.get("/stepup", requireAuth, (req, res) => res.json(accounts.stepUpState(req.user, req.session)));
  r.post("/stepup/request", requireAuth, wrap(async (req, res) => res.status(202).json(await accounts.stepUpRequest(req.user, ctxOf(req)))));
  r.post("/stepup/verify", requireAuth, fields("code", "totp"), (req, res) => {
    res.json(accounts.stepUpVerify(accounts.byId(req.user.id), req.session, req.body, ctxOf(req)));
  });

  /* ── privacy notice (NFR-23) ── */
  r.post("/me/privacy", requireAuth, fields("version"), (req, res) => res.json(accounts.acceptPrivacy(req.user, req.body.version, ctxOf(req))));

  /* ── security log, export, deletion (FR-22 – FR-24) ── */
  r.get("/me/audit", requireAuth, (req, res) => {
    res.json(audit.listForAccount(req.user.id, { limit: req.query.limit, before: req.query.before }));
  });

  r.get("/me/export", requireAuth, requireStepUp, (req, res) => {
    const data = buildExport(req.user.id);
    audit.log(req.user.id, "data_exported", ctxOf(req));
    res.set("Content-Disposition", `attachment; filename="whatsplan-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.set("Cache-Control", "no-store");
    res.json(data);
  });

  r.post("/me/delete", requireAuth, fields("confirm"), requireStepUp, wrap(async (req, res) => {
    if (req.body.confirm !== "DELETE") throw E.validation("confirm", "required", 'Type DELETE to confirm');
    await eraseAccount(req.user);
    kit.clearSessionCookie(req, res);
    res.json({ ok: true });
  }));

  return r;
}
