import { createFileRoute } from "@tanstack/react-router";
import App from "../app/App";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "WhatsPlan" },
      {
        name: "description",
        content:
          "WhatsPlan turns the WhatsApp chats you choose into one planner of meetings, tasks and announcements.",
      },
    ],
  }),
  component: App,
});
