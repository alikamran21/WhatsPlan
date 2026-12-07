import fs from "node:fs";
import path from "node:path";

/**
 * Store for whatsapp-web.js RemoteAuth (NFR-08, PA-08). RemoteAuth zips the
 * session's Chromium profile to `<dataPath>/<session>.zip` and calls save();
 * we encrypt it with AES-256-GCM into `<dir>/<session>.zip.enc` (data volume)
 * and the plain zip is removed by RemoteAuth. The live, decrypted profile only
 * ever exists under WA_LIVE_DIR, never on the data volume.
 *
 * Interface (whatsapp-web.js 1.34 RemoteAuth): sessionExists, save, extract, delete.
 */
export class EncryptedSessionStore {
  constructor({ dir, liveDir, cipher }) {
    this.dir = dir;
    this.liveDir = liveDir;
    this.cipher = cipher;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  key(session) {
    const name = path.basename(String(session));
    if (!/^[\w-]+$/.test(name)) throw new Error("invalid session name");
    return name;
  }

  file(session) {
    return path.join(this.dir, `${this.key(session)}.zip.enc`);
  }

  async sessionExists({ session }) {
    return fs.existsSync(this.file(session));
  }

  async save({ session }) {
    // Older releases pass an absolute path, 1.34 passes the bare session name.
    const zip = path.isAbsolute(String(session)) ? `${session}.zip` : path.join(this.liveDir, `${this.key(session)}.zip`);
    const plain = await fs.promises.readFile(zip);
    const tmp = `${this.file(session)}.tmp`;
    await fs.promises.writeFile(tmp, this.cipher.encryptBuffer(plain), { mode: 0o600 });
    await fs.promises.rename(tmp, this.file(session));
  }

  async extract({ session, path: out }) {
    const enc = await fs.promises.readFile(this.file(session));
    await fs.promises.mkdir(path.dirname(out), { recursive: true });
    await fs.promises.writeFile(out, this.cipher.decryptBuffer(enc), { mode: 0o600 });
  }

  async delete({ session }) {
    await fs.promises.rm(this.file(session), { force: true });
  }
}
