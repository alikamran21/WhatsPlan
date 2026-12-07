import { E, HttpError } from "./errors.js";

export const SESSION_COOKIE = "wp_session";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* malformed */ }
  }
  return out;
}

const bearer = (req) => {
  const h = req.get("authorization") || "";
  return /^Bearer\s+(.+)$/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : null;
};

export const ctxOf = (req) => ({ ip: req.ip, userAgent: req.get("user-agent") || "" });

/** Express 4 does not catch async errors — route through next(). */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createHttpKit({ config, sessions, accounts, audit, stats }) {
  const allowedOrigin = (origin) => config.corsOrigins.includes(origin);

  return {
    allowedOrigin,

    /** Minimal hand-set security headers (no extra dependency). */
    securityHeaders(req, res, next) {
      res.set("X-Content-Type-Options", "nosniff");
      res.set("Referrer-Policy", "no-referrer");
      res.set("X-Frame-Options", "DENY");
      res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      res.set("Cross-Origin-Resource-Policy", "same-site");
      if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains"); // NFR-04
      next();
    },

    /**
     * NFR-10 / CSRF: state-changing requests from a browser must come from a
     * configured origin. Bearer-token requests (extension) carry no ambient
     * credentials, so they skip this. The extension's own sign-in is allowed
     * from chrome-extension:// because it returns a token, not a cookie.
     */
    originGuard(req, res, next) {
      if (SAFE_METHODS.has(req.method) || bearer(req)) return next();
      const origin = req.get("origin");
      if (!origin || allowedOrigin(origin)) return next();
      if (origin.startsWith("chrome-extension://") && req.path === "/api/auth/login" && req.body?.client === "extension") return next();
      next(E.forbidden("This origin is not allowed"));
    },

    authenticate(req, res, next) {
      const token = bearer(req) || parseCookies(req.get("cookie"))[SESSION_COOKIE];
      if (token) {
        const s = sessions.resolve(token);
        const user = s ? accounts.byId(s.user_id) : null;
        if (s && user && user.status === "active") {
          req.session = s;
          req.user = user;
          req.authKind = bearer(req) ? "bearer" : "cookie";
        }
      }
      next();
    },

    requireAuth(req, res, next) {
      next(req.user ? undefined : E.unauthenticated());
    },

    /** FR-27: administrator sessions never reach user content. */
    requireMember(req, res, next) {
      if (!req.user) return next(E.unauthenticated());
      if (accounts.isAdmin(req.user)) {
        // Only the area (e.g. "GET /api/chats"), never ids that may contain phone numbers.
        const area = String(req.originalUrl || "").split("?")[0].split("/").slice(0, 3).join("/");
        audit.log(req.user.id, "admin_access_denied", ctxOf(req), `${req.method} ${area}`);
        return next(E.adminForbidden());
      }
      next();
    },

    /** FR-05: admins need the authenticator factor, used in this session. */
    requireAdmin(req, res, next) {
      if (!req.user) return next(E.unauthenticated());
      if (!accounts.isAdmin(req.user)) return next(E.forbidden("Administrators only"));
      if (!req.user.totp_enabled || !req.session.mfa) return next(E.totpSetup());
      next();
    },

    requireStepUp(req, res, next) {
      next(sessions.stepUpActive(req.session) ? undefined : E.stepUp());
    },
    isStepUp: (req) => sessions.stepUpActive(req.session),

    /** NFR-10: reject any body field not on the allowlist. */
    fields: (...allowed) => (req, res, next) => {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const bad = Object.keys(body).find((k) => !allowed.includes(k));
      next(bad ? E.unknownField(bad) : undefined);
    },

    setSessionCookie(req, res, token) {
      res.cookie(SESSION_COOKIE, token, {
        httpOnly: true, sameSite: "lax", secure: config.isProd || req.secure, path: "/", maxAge: config.session.absoluteMs,
      });
    },
    clearSessionCookie(req, res) {
      res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: config.isProd || req.secure, path: "/" });
    },

    errorHandler(err, req, res, _next) {
      if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      }
      if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request too large", code: "VALIDATION" });
      if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Malformed JSON", code: "VALIDATION" });
      stats?.error("api");
      console.error(`[api] ${req.method} ${req.path}:`, err?.message || err);
      res.status(500).json({ error: "Something went wrong", code: "INTERNAL" });
    },
  };
}
