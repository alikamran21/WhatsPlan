/** API error with the contract's `{ error, code, ...extra }` shape (docs/API.md). */
export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const httpError = (status, code, message, extra) => new HttpError(status, code, message, extra);

export const E = {
  validation: (field, reason, message) =>
    new HttpError(400, "VALIDATION", message || `Invalid ${field}`, { field, reason }),
  unknownField: (field) => new HttpError(400, "UNKNOWN_FIELD", `Unknown field: ${field}`, { field }),
  unauthenticated: () => new HttpError(401, "UNAUTHENTICATED", "Please sign in"),
  invalidCredentials: () => new HttpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect"),
  stepUp: () => new HttpError(403, "STEP_UP_REQUIRED", "Verification required"),
  privacy: () => new HttpError(403, "PRIVACY_REQUIRED", "Please read and accept the privacy notice first"),
  readOnly: () => new HttpError(403, "READ_ONLY", "Read-only mode is on — sending is disabled"),
  adminForbidden: () => new HttpError(403, "ADMIN_FORBIDDEN", "Administrator accounts cannot open user content"),
  totpSetup: () => new HttpError(403, "TOTP_SETUP_REQUIRED", "Set up an authenticator app first"),
  forbidden: (msg = "Not allowed") => new HttpError(403, "FORBIDDEN", msg),
  notFound: (what = "Not found") => new HttpError(404, "NOT_FOUND", what),
  waNotLinked: () => new HttpError(409, "WA_NOT_LINKED", "WhatsApp is not linked"),
  rateLimited: (msg = "Too many requests — try again later") => new HttpError(429, "RATE_LIMITED", msg),
};
