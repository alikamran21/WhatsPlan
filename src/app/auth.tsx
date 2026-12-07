/* Who is signed in. The session lives in an HttpOnly cookie; the client only
 * ever knows the user profile. Any 401 UNAUTHENTICATED or a socket
 * `session:ended` signs the UI out and wipes client storage (S-4). */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, onUnauthenticated, type User } from "../lib/api";
import { clearAllClientData } from "../lib/storage";
import { connectSocket, disconnectSocket } from "../lib/socket";

type AuthState = {
  status: "loading" | "signedOut" | "signedIn";
  user: User | null;
  /** Why the user was signed out, shown on the sign-in screen. */
  notice: string | null;
  setUser: (u: User) => void;
  refresh: () => Promise<void>;
  signOut: (notice?: string) => Promise<void>;
  endLocally: (notice?: string) => void;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  const [user, setUserState] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const endLocally = useCallback((why?: string) => {
    disconnectSocket();
    clearAllClientData();
    setUserState(null);
    setStatus("signedOut");
    setNotice(why ?? null);
  }, []);

  const setUser = useCallback((u: User) => {
    setUserState(u);
    setStatus("signedIn");
    setNotice(null);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { user: u } = await api.me();
      setUser(u);
    } catch {
      endLocally();
    }
  }, [setUser, endLocally]);

  const signOut = useCallback(
    async (why?: string) => {
      try {
        await api.logout();
      } catch {
        /* the session may already be gone */
      }
      endLocally(why);
    },
    [endLocally],
  );

  useEffect(() => {
    void refresh();
    return onUnauthenticated(() => endLocally("You were signed out. Please sign in again."));
  }, [refresh, endLocally]);

  // live connection for the signed-in session; server ends it on sign-out elsewhere (FR-04)
  useEffect(() => {
    if (status !== "signedIn") return;
    const s = connectSocket();
    if (!s) return;
    const onEnded = () => endLocally("This session was ended. Please sign in again.");
    s.on("session:ended", onEnded);
    return () => {
      s.off("session:ended", onEnded);
    };
  }, [status, endLocally]);

  const value = useMemo(
    () => ({ status, user, notice, setUser, refresh, signOut, endLocally }),
    [status, user, notice, setUser, refresh, signOut, endLocally],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
