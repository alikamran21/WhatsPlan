import { loadConfig, productionProblems, configWarnings } from "./config.js";
import { createServer } from "./app.js";

// whatsapp-web.js drives headless browsers; a transient puppeteer error in one
// account's browser must not take the whole API down (NFR-16).
process.on("unhandledRejection", (e) => console.error("[unhandledRejection]", e?.message || e));
process.on("uncaughtException", (e) => console.error("[uncaughtException]", e?.message || e));

const config = loadConfig();
const problems = productionProblems(config);
if (problems.length) {
  for (const p of problems) console.error(`[config] ${p}`);
  process.exit(1);
}
for (const w of configWarnings(config)) console.warn(`[config] ${w}`);
if (config.isProd && !config.email.enabled) {
  console.warn("[config] BREVO_API_KEY is not set: sign-up and verification codes cannot be emailed");
}

const srv = await createServer({ config });
srv.jobs.start();
await srv.listen(config.port);
if (config.waRestoreOnBoot) {
  srv.deps.manager.restoreAll()
    .then((n) => n && console.log(`[wa] restoring ${n} linked account(s) after start-up`))
    .catch((e) => console.warn("[wa] start-up restore failed:", e.message));
}

console.log(`\nWhatsPlan API → http://localhost:${config.port}`);
console.log(`  Classifier:  ${config.groq.enabled ? `Groq (${config.groq.model}), keyword fallback` : "keyword (no GROQ_API_KEY)"}`);
console.log(`  Email:       ${config.email.enabled ? "Brevo" : config.otp.devEcho ? "none — dev echo ON (codes returned to the browser)" : "none — codes cannot be delivered"}`);
console.log(`  Storage:     SQLite at ${config.dbFile} (message text encrypted)`);
console.log(`  Origins:     ${config.corsOrigins.join(", ")}`);
console.log(`  Retention:   ${config.retentionHours} h for message text\n`);

let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal} received, shutting down`);
  const force = setTimeout(() => process.exit(1), 20_000);
  force.unref();
  try { await srv.close(); } catch (e) { console.error("[server] close failed:", e.message); }
  process.exit(0);
}
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
