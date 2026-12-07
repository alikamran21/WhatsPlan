import { parseCookies, SESSION_COOKIE } from "./http/middleware.js";

/**
 * Socket.IO gateway. A socket is accepted only with a live session (cookie for
 * the web app, auth.token for bearer clients) and joins `user:<id>` and
 * `session:<id>`; events never cross accounts. Ended or expired sessions are
 * disconnected within seconds (FR-04).
 */
export function createRealtime(io, { sessions, accounts, onUserConnected, sweepMs = 15_000 }) {
  io.use((socket, next) => {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const token = socket.handshake.auth?.token || cookies[SESSION_COOKIE];
    const s = sessions.resolve(token);
    const user = s ? accounts.byId(s.user_id) : null;
    if (!s || !user || user.status !== "active") return next(new Error("UNAUTHENTICATED"));
    socket.data = { userId: user.id, sessionId: s.id, admin: accounts.isAdmin(user) };
    next();
  });

  io.on("connection", (socket) => {
    const { userId, sessionId, admin } = socket.data;
    socket.join(`user:${userId}`);
    socket.join(`session:${sessionId}`);
    if (!admin) onUserConnected?.(userId, sessionId, socket);
  });

  // Expired / ended sessions lose their sockets (FR-03, FR-04).
  const timer = setInterval(() => {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data?.sessionId && !sessions.isLive(socket.data.sessionId)) {
        socket.emit("session:ended", {});
        socket.disconnect(true);
      }
    }
  }, sweepMs);
  timer.unref?.();

  return {
    toUser(userId, ev, payload, { exceptSession } = {}) {
      let target = io.to(`user:${userId}`);
      if (exceptSession) target = target.except(`session:${exceptSession}`);
      target.emit(ev, payload);
    },
    toSession(sessionId, ev, payload) {
      io.to(`session:${sessionId}`).emit(ev, payload);
    },
    endSession(sessionId) {
      io.to(`session:${sessionId}`).emit("session:ended", {});
      io.in(`session:${sessionId}`).disconnectSockets(true);
    },
    endUser(userId) {
      io.to(`user:${userId}`).emit("session:ended", {});
      io.in(`user:${userId}`).disconnectSockets(true);
    },
    isUserConnected(userId) {
      return (io.sockets.adapter.rooms.get(`user:${userId}`)?.size || 0) > 0;
    },
    stop() { clearInterval(timer); },
  };
}
