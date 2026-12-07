import express from "express";
import { E } from "../errors.js";

/** Read-only shared boards (FR-20): no session; every write is refused. */
export function publicRoutes({ boards }) {
  const r = express.Router();
  r.get("/public/boards/:token", (req, res, next) => {
    const board = boards.publicGet(req.params.token);
    if (!board) return next(E.notFound("This link is not active"));
    res.set("Cache-Control", "no-store");
    res.json(board);
  });
  r.all("/public/boards/:token", (req, res, next) => next(E.forbidden("Shared boards are read-only")));
  return r;
}
