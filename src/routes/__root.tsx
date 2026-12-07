import { Outlet, createRootRoute, useRouter, HeadContent, Scripts } from "@tanstack/react-router";
import { type ReactNode } from "react";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="wp">
      <div className="loading" style={{ padding: 20, textAlign: "center" }}>
        <span className="glyph" aria-hidden="true">
          404
        </span>
        <h1 style={{ fontSize: 22 }}>Page not found</h1>
        <p className="muted">The page you're looking for doesn't exist or has moved.</p>
        <a className="btn btn-primary" href="/">
          Go to WhatsPlan
        </a>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  return (
    <div className="wp">
      <div className="loading" style={{ padding: 20, textAlign: "center" }}>
        <span className="glyph" aria-hidden="true">
          :(
        </span>
        <h1 style={{ fontSize: 22 }}>This page didn't load</h1>
        <p className="muted">Something went wrong on our end. Try again, or head back home.</p>
        <div className="row" style={{ justifyContent: "center" }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </button>
          <a className="btn" href="/">
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#000000" },
      { name: "color-scheme", content: "dark" },
      { title: "WhatsPlan" },
      {
        name: "description",
        content:
          "WhatsPlan turns the WhatsApp chats you choose into one planner of meetings, tasks and announcements.",
      },
      { property: "og:title", content: "WhatsPlan" },
      {
        property: "og:description",
        content:
          "Your group chats, sorted into one planner. AI reading is off until you choose, and message text is deleted after 24 hours.",
      },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "https://whatsplan.social/logo.png" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: "/logo.png" },
      { rel: "apple-touch-icon", href: "/logo.png" },
    ],
  }),
  shellComponent: RootShell,
  component: () => <Outlet />,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
