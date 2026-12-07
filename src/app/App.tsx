/* WhatsPlan 2.0 web app root: auth gate → admin dashboard or member app. */
import { useCallback, useEffect, useState } from "react";
import type { ItemType } from "../lib/api";
import { AuthScreen } from "../screens/auth/AuthScreen";
import { AdminScreen } from "../screens/admin/AdminScreen";
import { BadgesScreen } from "../screens/badges/BadgesScreen";
import { BoardsScreen } from "../screens/boards/BoardsScreen";
import { ChatsScreen } from "../screens/chats/ChatsScreen";
import { ConnectScreen } from "../screens/connect/ConnectScreen";
import { PlannerScreen } from "../screens/planner/PlannerScreen";
import { SettingsScreen } from "../screens/settings/SettingsScreen";
import { PixelCat } from "../companion/PixelCat";
import { StepUpProvider } from "../ui/StepUp";
import { ToastProvider } from "../ui/Toast";
import { Logo, Spinner, Wordmark } from "../ui/primitives";
import { AuthProvider, useAuth } from "./auth";
import { DataProvider, useData } from "./data";
import { useHashRoute } from "./route";
import { Shell } from "./Shell";

export default function App() {
  return (
    <div className="wp">
      <ToastProvider>
        <AuthProvider>
          <StepUpProvider>
            <Gate />
          </StepUpProvider>
        </AuthProvider>
      </ToastProvider>
    </div>
  );
}

function Gate() {
  const { status, user } = useAuth();
  if (status === "loading")
    return (
      <div className="loading">
        <div className="row">
          <Logo />
          <Wordmark />
        </div>
        <Spinner label="Loading" />
      </div>
    );
  if (status === "signedOut" || !user) return <AuthScreen />;
  if (user.role === "admin") return <AdminScreen />;
  return <MemberApp key={user.id} />;
}

function MemberApp() {
  const [route, go] = useHashRoute();
  const [openRef, setOpenRef] = useState<{ type: ItemType; id: string } | null>(null);
  const openItem = useCallback(
    (type: ItemType, id: string) => {
      setOpenRef({ type, id });
      go({ screen: "planner" });
    },
    [go],
  );
  return (
    <DataProvider onOpenItem={openItem}>
      <MemberScreens
        route={route}
        go={go}
        openRef={openRef}
        clearOpenRef={() => setOpenRef(null)}
      />
    </DataProvider>
  );
}

function MemberScreens({
  route,
  go,
  openRef,
  clearOpenRef,
}: {
  route: ReturnType<typeof useHashRoute>[0];
  go: ReturnType<typeof useHashRoute>[1];
  openRef: { type: ItemType; id: string } | null;
  clearOpenRef: () => void;
}) {
  const { prefs } = useData();
  const [sysReduce, setSysReduce] = useState(false);

  // Account › Display: text size + reduce motion on the app root
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".wp");
    if (!root) return;
    root.dataset.text = prefs.density && prefs.density !== "default" ? prefs.density : "";
    root.dataset.motion = prefs.reduceMotion ? "reduce" : "";
  }, [prefs.density, prefs.reduceMotion]);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setSysReduce(mq.matches);
    const on = () => setSysReduce(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  let body;
  if (route.screen === "chats") body = <ChatsScreen go={go} />;
  else if (route.screen === "boards") body = <BoardsScreen />;
  else if (route.screen === "badges") body = <BadgesScreen />;
  else if (route.screen === "settings") body = <SettingsScreen sub={route.sub} go={go} />;
  else if (route.screen === "connect") body = <ConnectScreen go={go} />;
  else body = <PlannerScreen go={go} openRef={openRef} clearOpenRef={clearOpenRef} />;

  return (
    <>
      <Shell route={route} go={go}>
        {body}
      </Shell>
      {prefs.companionEnabled !== false && (
        <PixelCat reduceMotion={!!prefs.reduceMotion || sysReduce} />
      )}
    </>
  );
}
