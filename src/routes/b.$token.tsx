import { createFileRoute } from "@tanstack/react-router";
import { SharedBoardPage } from "../screens/shared/SharedBoardPage";

/* Read-only shared board (FR-20): no sign-in, never any source messages. */
export const Route = createFileRoute("/b/$token")({
  head: () => ({
    meta: [
      { title: "Shared board · WhatsPlan" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: SharedBoard,
});

function SharedBoard() {
  const { token } = Route.useParams();
  return <SharedBoardPage token={token} />;
}
