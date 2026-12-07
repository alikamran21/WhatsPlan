/* Tiny hash router for the signed-in app: #/planner, #/settings/security … */
import { useCallback, useEffect, useState } from "react";

export type Screen = "planner" | "chats" | "boards" | "badges" | "settings" | "connect";
export type SettingsSub = "account" | "security" | "data" | "cat";
export type Route = { screen: Screen; sub?: string };

const SCREENS: Screen[] = ["planner", "chats", "boards", "badges", "settings", "connect"];

function parse(hash: string): Route {
  const [screen, sub] = hash.replace(/^#\/?/, "").split("/");
  return SCREENS.includes(screen as Screen)
    ? { screen: screen as Screen, sub: sub || undefined }
    : { screen: "planner" };
}

export function useHashRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() =>
    typeof window === "undefined" ? { screen: "planner" } : parse(window.location.hash),
  );
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((r: Route) => {
    const h = `#/${r.screen}${r.sub ? `/${r.sub}` : ""}`;
    if (window.location.hash !== h) window.location.hash = h;
    setRoute(r);
    document.querySelector(".main")?.scrollTo({ top: 0 });
  }, []);
  return [route, go];
}
