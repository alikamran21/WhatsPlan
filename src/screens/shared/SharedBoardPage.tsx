/* Shared board (FR-20): read-only, no sign-in, never any source messages. */
import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { api, ApiError, type Board } from "../../lib/api";
import { fmtEvent } from "../../lib/time";
import { BoardView } from "../boards/BoardView";
import { BOARD_TYPES } from "../boards/model";
import { Empty, Logo, Note, PageHead, Pill, Spinner, Wordmark } from "../../ui/primitives";

export function SharedBoardPage({ token }: { token: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");

  useEffect(() => {
    api
      .publicBoard(token)
      .then((b) => {
        setBoard(b);
        setState("ok");
      })
      .catch((e) => setState((e as ApiError).status === 404 ? "missing" : "error"));
  }, [token]);

  return (
    <div className="wp">
      <div className="guest">
        <header className="guest-top">
          <Logo />
          <Wordmark />
          <Pill icon={Eye}>View only</Pill>
          <span className="grow" />
          <a className="btn btn-ghost btn-sm" href="/">
            What is WhatsPlan?
          </a>
        </header>
        <main className="main">
          <div className="page solo-page" style={{ paddingTop: 8 }}>
            {state === "loading" && <Spinner label="Loading the board" />}
            {state === "missing" && (
              <section className="tile tile-w">
                <Empty glyph="404" title="This link was revoked or never existed">
                  Ask the person who shared it for a new link.
                </Empty>
              </section>
            )}
            {state === "error" && (
              <section className="tile">
                <Empty glyph=":(" title="Couldn't load this board">
                  Check your connection and reload the page.
                </Empty>
              </section>
            )}
            {state === "ok" && board && (
              <>
                <PageHead
                  title={board.name}
                  sub={`${BOARD_TYPES.find((t) => t.id === board.type)?.name || "Board"} · shared by its owner${board.updatedAt ? ` · updated ${fmtEvent(board.updatedAt)}` : ""}`}
                />
                <div style={{ marginBottom: 10 }}>
                  <Note icon={Eye}>
                    You're viewing a read-only copy. The chat messages behind these cards aren't
                    included.
                  </Note>
                </div>
                <BoardView board={board} readOnly />
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
