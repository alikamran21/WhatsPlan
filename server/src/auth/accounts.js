import { newId, sha256 } from "../crypto.js";
import { E, httpError } from "../http/errors.js";
import { templates } from "../email.js";
import { passwordProblem, hashPassword, verifyPassword, dummyVerify } from "./passwords.js";
import { generateSecret, verifyTotp, otpauthUrl, generateRecoveryCodes, normalizeRecoveryCode } from "./totp.js";
import qrcode from "qrcode";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeEmail = (e) => String(e ?? "").trim().toLowerCase();

export function maskEmail(email) {
  const [local, domain] = String(email).split("@");
  return `${local.slice(0, 1)}•••@${domain}`;
}

/**
 * Accounts, sign-in, lockout, TOTP, step-up and privacy acceptance
 * (FR-01, FR-02, FR-05, FR-10, NFR-05 – NFR-07, NFR-23).
 */
export function createAccounts({ db, clock, config, audit, mailer, otp, sessions, cipher, fetchImpl }) {
  const minutes = Math.round(config.otp.ttlMs / 60_000);
  const byEmail = (email) => db.prepare("SELECT * FROM users WHERE email = ?").get(normalizeEmail(email));
  const byId = (id) => db.prepare("SELECT * FROM users WHERE id = ?").get(id);
  const roleFor = (email) => (config.adminEmails.includes(normalizeEmail(email)) ? "admin" : "user");
  const touch = (id, fields) => {
    const keys = Object.keys(fields);
    db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => fields[k]), clock.now(), id);
  };

  const view = (u) => ({
    id: u.id,
    email: u.email,
    role: roleFor(u.email),
    totpEnabled: !!u.totp_enabled,
    // Only counts as accepted for the current notice version (NFR-23).
    privacyAcceptedAt: u.privacy_version === config.privacyVersion ? u.privacy_accepted_at : null,
    createdAt: u.created_at,
  });

  /** Issue + email a code. Returns the code only when dev echo is on. */
  async function sendCode(user, purpose, ctx) {
    const code = otp.issue(user.id, purpose);
    audit.log(user.id, "code_requested", ctx, purpose);
    await mailer.send(user.email, purpose === "signup" ? templates.signupCode(code, minutes) : templates.stepUpCode(code, minutes));
    return config.otp.devEcho ? code : undefined;
  }

  function checkEmail(raw) {
    const email = normalizeEmail(raw);
    if (!EMAIL_RE.test(email) || email.length > 254) throw E.validation("email", "invalid", "Enter a valid email address");
    return email;
  }

  async function checkPassword(pw) {
    const reason = await passwordProblem(pw, { ...config.password, fetchImpl });
    if (reason) {
      const msg = { too_short: `Use at least ${config.password.min} characters`, too_long: `Use at most ${config.password.max} characters`,
        breached: "This password appears in lists of breached passwords — choose another" }[reason];
      throw E.validation("password", reason, msg);
    }
  }

  async function recordFailure(user, ctx, why = "password") {
    const attempts = user.failed_attempts + 1;
    audit.log(user.id, "signin_failure", ctx, why);
    if (attempts >= config.lockout.maxFailures) {
      touch(user.id, { failed_attempts: 0, locked_until: clock.now() + config.lockout.lockMs });
      audit.log(user.id, "account_locked", ctx);
      await mailer.send(user.email, templates.lockedNotice(Math.round(config.lockout.lockMs / 60_000)));
    } else {
      touch(user.id, { failed_attempts: attempts });
    }
  }

  /**
   * Authenticator codes entered outside sign-in (step-up, set-up) are not
   * covered by the sign-in lockout, so they get their own limit: 5 wrong
   * codes per account in 15 minutes, then 429 until the window passes.
   */
  const TOTP_WINDOW_MS = 15 * 60_000;
  const TOTP_MAX_FAILURES = 5;
  function checkTotpBudget(userId) {
    const n = db.prepare("SELECT COUNT(*) AS n FROM totp_failures WHERE user_id = ? AND at > ?").get(userId, clock.now() - TOTP_WINDOW_MS).n;
    if (n >= TOTP_MAX_FAILURES) throw httpError(429, "TOO_MANY_ATTEMPTS", "Too many wrong authenticator codes — try again in 15 minutes");
  }
  function totpFailed(userId) {
    db.prepare("INSERT INTO totp_failures (user_id, at) VALUES (?, ?)").run(userId, clock.now());
    return httpError(400, "INVALID_CODE", "That code is not correct");
  }
  const totpPassed = (userId) => db.prepare("DELETE FROM totp_failures WHERE user_id = ?").run(userId);

  function startSession(user, ctx, kind, mfa) {
    const s = sessions.create(user.id, { kind, ip: ctx.ip, userAgent: ctx.userAgent, mfa });
    audit.log(user.id, "signin_success", ctx, kind === "extension" ? "extension" : null);
    return s;
  }

  return {
    view,
    byId,
    isAdmin: (u) => roleFor(u.email) === "admin",

    async signup({ email: rawEmail, password, acceptPrivacy, privacyVersion }, ctx) {
      const email = checkEmail(rawEmail);
      await checkPassword(password);
      if (acceptPrivacy !== true) throw E.validation("acceptPrivacy", "required", "Please accept the privacy notice");
      const version = String(privacyVersion || config.privacyVersion);
      const now = clock.now();
      const existing = byEmail(email);
      let devCode;

      if (existing && existing.status === "active") {
        // UC-01 4a: same response, the real owner gets a notice instead of a code.
        await mailer.send(existing.email, templates.existingAccountNotice());
      } else {
        let user = existing;
        const hash = await hashPassword(password);
        if (user) {
          // Pending account: only the inbox owner can activate it, so the latest attempt wins.
          touch(user.id, { password_hash: hash, privacy_accepted_at: now, privacy_version: version });
        } else {
          const id = newId();
          db.prepare(`INSERT INTO users (id, email, password_hash, status, role, privacy_accepted_at, privacy_version, created_at, updated_at)
                      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`).run(id, email, hash, roleFor(email), now, version, now, now);
          user = byId(id);
        }
        try { devCode = await sendCode(byId(user.id), "signup", ctx); }
        catch (e) { if (e.status !== 429) throw e; } // silently rate-limited: no account enumeration
      }
      return { ok: true, next: "verify", ...(devCode ? { devCode } : {}) };
    },

    /**
     * Activation needs the emailed code AND the account's current password.
     * A later sign-up for a still-pending address replaces the password, so
     * this check makes sure whoever activates both owns the inbox and knows
     * the password that will be live (no pending-sign-up takeover race).
     * The password is checked first so a wrong one doesn't burn the code.
     */
    async verifyEmail({ email, code, password }, ctx) {
      const invalid = () => httpError(400, "INVALID_CODE", "That code is not correct");
      const user = byEmail(email);
      if (!user || user.status !== "pending") { await dummyVerify(password); throw invalid(); }
      if (!(await verifyPassword(user.password_hash, password))) throw invalid();
      otp.verify(user.id, "signup", code);
      touch(user.id, { status: "active", role: roleFor(user.email) });
      audit.log(user.id, "account_created", ctx);
      const fresh = byId(user.id);
      const session = startSession(fresh, ctx, "web", false);
      return { user: view(fresh), session };
    },

    async resend({ email }, ctx) {
      const user = byEmail(email);
      let devCode;
      if (user && user.status === "pending") {
        try { devCode = await sendCode(user, "signup", ctx); } catch (e) { if (e.status !== 429) throw e; }
      }
      return { ok: true, ...(devCode ? { devCode } : {}) };
    },

    async login({ email, password, totp, recoveryCode, client }, ctx) {
      const kind = client === "extension" ? "extension" : "web";
      const user = byEmail(email);
      if (!user) { await dummyVerify(password); throw E.invalidCredentials(); }

      // FR-02 / UC-02 2c: while locked, refuse with the same message without checking.
      if (user.locked_until && clock.now() < user.locked_until) {
        audit.log(user.id, "signin_failure", ctx, "locked");
        throw E.invalidCredentials();
      }
      if (!(await verifyPassword(user.password_hash, password))) {
        await recordFailure(user, ctx);
        throw E.invalidCredentials();
      }
      if (user.status === "pending") {
        let devCode;
        try { devCode = await sendCode(user, "signup", ctx); } catch (e) { if (e.status !== 429) throw e; }
        return { verificationRequired: true, ...(devCode ? { devCode } : {}) };
      }

      let mfa = false;
      if (user.totp_enabled) {
        if (!totp && !recoveryCode) return { totpRequired: true };
        if (totp) {
          const step = verifyTotp(cipher.decrypt(user.totp_secret_enc), totp, clock.now(), user.totp_last_step);
          if (step === null) { await recordFailure(user, ctx, "totp"); throw E.invalidCredentials(); }
          touch(user.id, { totp_last_step: step });
        } else {
          const codes = JSON.parse(user.recovery_codes || "[]");
          const h = sha256(normalizeRecoveryCode(recoveryCode));
          if (!codes.includes(h)) { await recordFailure(user, ctx, "recovery_code"); throw E.invalidCredentials(); }
          touch(user.id, { recovery_codes: JSON.stringify(codes.filter((c) => c !== h)) });
          audit.log(user.id, "recovery_code_used", ctx);
        }
        mfa = true;
      }

      touch(user.id, { failed_attempts: 0, locked_until: null, role: roleFor(user.email) });
      const session = startSession(user, ctx, kind, mfa);
      return { user: view(byId(user.id)), session };
    },

    /* ── TOTP (FR-05) ── */
    async totpSetup(user) {
      if (user.totp_enabled) throw E.validation("totp", "already_enabled", "The authenticator app is already on");
      const secret = generateSecret();
      touch(user.id, { totp_pending_enc: cipher.encrypt(secret) });
      const url = otpauthUrl(user.email, secret);
      return { secret, otpauthUrl: url, qr: await qrcode.toDataURL(url) };
    },

    totpEnable(user, sessionId, code, ctx) {
      if (user.totp_enabled) throw E.validation("totp", "already_enabled", "The authenticator app is already on");
      if (!user.totp_pending_enc) throw E.validation("totp", "no_setup", "Start the set-up first");
      checkTotpBudget(user.id);
      const secret = cipher.decrypt(user.totp_pending_enc);
      const step = verifyTotp(secret, code, clock.now(), null);
      if (step === null) throw totpFailed(user.id);
      totpPassed(user.id);
      const recovery = generateRecoveryCodes(10);
      touch(user.id, {
        totp_secret_enc: cipher.encrypt(secret), totp_pending_enc: null, totp_enabled: 1, totp_last_step: step,
        recovery_codes: JSON.stringify(recovery.map((c) => sha256(normalizeRecoveryCode(c)))),
      });
      sessions.setMfa(sessionId);
      audit.log(user.id, "totp_enabled", ctx);
      return { recoveryCodes: recovery };
    },

    totpDisable(user, ctx) {
      if (roleFor(user.email) === "admin") throw E.forbidden("Administrators must keep the authenticator app on");
      touch(user.id, { totp_secret_enc: null, totp_pending_enc: null, totp_enabled: 0, totp_last_step: null, recovery_codes: null });
      audit.log(user.id, "totp_disabled", ctx);
      return { ok: true };
    },

    /* ── Step-up (FR-10) ── */
    stepUpState(user, session) {
      const active = sessions.stepUpActive(session);
      return { active, expiresAt: active ? session.step_up_until : null, methods: user.totp_enabled ? ["email", "totp"] : ["email"] };
    },

    async stepUpRequest(user, ctx) {
      const devCode = await sendCode(user, "stepup", ctx);
      return { ok: true, sentTo: maskEmail(user.email), ...(devCode ? { devCode } : {}) };
    },

    stepUpVerify(user, session, { code, totp }, ctx) {
      if (totp !== undefined && totp !== null && totp !== "") {
        if (!user.totp_enabled) throw E.validation("totp", "not_enabled", "No authenticator app is set up");
        checkTotpBudget(user.id); // S-4: no unlimited guessing from a left-open session
        const step = verifyTotp(cipher.decrypt(user.totp_secret_enc), totp, clock.now(), user.totp_last_step);
        if (step === null) throw totpFailed(user.id);
        totpPassed(user.id);
        touch(user.id, { totp_last_step: step });
      } else {
        otp.verify(user.id, "stepup", code);
      }
      const expiresAt = clock.now() + config.stepUpMs;
      sessions.setStepUp(session.id, expiresAt);
      audit.log(user.id, "stepup_passed", ctx, totp ? "totp" : "email");
      return { active: true, expiresAt };
    },

    acceptPrivacy(user, version, ctx) {
      const v = String(version || "");
      if (v !== config.privacyVersion) throw E.validation("version", "outdated", "Please review the current privacy notice");
      const now = clock.now();
      touch(user.id, { privacy_accepted_at: now, privacy_version: v });
      audit.log(user.id, "privacy_accepted", ctx, v);
      return { privacyAcceptedAt: now };
    },
  };
}
