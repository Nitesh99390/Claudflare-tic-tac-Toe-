import test from "node:test";
import assert from "node:assert/strict";

import { createMatch, applyPiece, getWinResult, pickAiMove, renderMatch, renderMenu } from "../src/ttt.js";
import { TttStore } from "../src/store.js";
import worker from "../src/worker.js";

test("Menu renders clean Tic-Tac-Toe modes without extra clutter", () => {
  const { text, markup } = renderMenu("Nitesh");
  assert.ok(text.includes("TicTacPro"));
  assert.equal(markup.inline_keyboard.length, 3);
});

test("Classic 3x3 detects win line and highlights winning cells in green", () => {
  const g = createMatch({ uid: 1, name: "Nitesh", variant: "classic", opponent: "pvp" });
  g.p2 = { id: 2, name: "Vikash" };
  applyPiece(g, 0, "X");
  applyPiece(g, 3, "O");
  applyPiece(g, 1, "X");
  applyPiece(g, 4, "O");
  applyPiece(g, 2, "X");
  assert.equal(g.winner, "X");
  assert.deepEqual(g.winLine, [0, 1, 2]);
  const view = renderMatch(g);
  const topRow = view.markup.inline_keyboard[0];
  assert.equal(topRow.every((b) => b.style === "success"), true);
});

test("Infinity 3x3 removes oldest piece on 4th placement (zero draws!)", () => {
  const g = createMatch({ uid: 1, name: "Nitesh", variant: "inf", opponent: "pvp" });
  g.p2 = { id: 2, name: "Vikash" };
  applyPiece(g, 0, "X");
  applyPiece(g, 4, "X");
  applyPiece(g, 8, "X");
  // Wait: 0,4,8 is diagonal win; test non-winning 3 pieces then 4th:
  const g2 = createMatch({ uid: 1, name: "Nitesh", variant: "inf", opponent: "pvp" });
  g2.p2 = { id: 2, name: "Vikash" };
  applyPiece(g2, 0, "X");
  applyPiece(g2, 2, "X");
  applyPiece(g2, 7, "X");
  assert.equal(g2.board[0], "X");
  assert.equal(g2.xQueue.length, 3);
  // 4th placement must vanish index 0!
  applyPiece(g2, 4, "X");
  assert.equal(g2.board[0], "");
  assert.equal(g2.board[4], "X");
  assert.deepEqual(g2.xQueue, [2, 7, 4]);
});

test("Unbeatable Minimax AI blocks immediate winning threat", () => {
  const board = ["X", "X", "", "", "O", "", "", "", ""];
  assert.equal(pickAiMove(board, "hard", false, []), 2);
});

test("moveSeq increments atomically on every move and is embedded in callback_data", () => {
  const g = createMatch({ uid: 1, name: "Nitesh", variant: "classic", opponent: "pvp" });
  g.p2 = { id: 2, name: "Vikash" };
  assert.equal(g.moveSeq, 0);
  const v0 = renderMatch(g);
  assert.equal(v0.markup.inline_keyboard[0][0].callback_data, `m:${g.id}:0:0`);
  applyPiece(g, 0, "X");
  assert.equal(g.moveSeq, 1);
  const v1 = renderMatch(g);
  assert.equal(v1.markup.inline_keyboard[0][1].callback_data, `m:${g.id}:1:1`);
});

test("Anti-Cheat ELO store blocks self-play and caps same-pair ranked matches at 3/hour", async () => {
  const store = new TttStore(null);
  const selfRes = await store.recordPvpResult({ id: 10, name: "A" }, { id: 10, name: "A" }, "X");
  assert.equal(selfRes.ranked, false);

  const r1 = await store.recordPvpResult({ id: 10, name: "Nitesh" }, { id: 20, name: "Vikash" }, "X");
  const r2 = await store.recordPvpResult({ id: 10, name: "Nitesh" }, { id: 20, name: "Vikash" }, "X");
  const r3 = await store.recordPvpResult({ id: 10, name: "Nitesh" }, { id: 20, name: "Vikash" }, "X");
  const r4 = await store.recordPvpResult({ id: 10, name: "Nitesh" }, { id: 20, name: "Vikash" }, "X");

  assert.equal(r1.ranked, true);
  assert.equal(r2.ranked, true);
  assert.equal(r3.ranked, true);
  assert.equal(r4.ranked, false);
  assert.equal(r4.reason, "pair_limit");

  const lb = await store.getLeaderboard();
  assert.equal(lb[0].name, "Nitesh");
  assert.ok(lb[0].elo > 1000);
});

test("Cloudflare Worker serves status and enforces webhook secret", async () => {
  const ok = await worker.fetch(new Request("https://tictacpro.workers.dev/"), {}, { waitUntil() {} });
  assert.equal(ok.status, 200);
  const bad = await worker.fetch(
    new Request("https://tictacpro.workers.dev/webhook", { method: "POST", body: "{}" }),
    { WEBHOOK_SECRET: "secret123" },
    { waitUntil() {} }
  );
  assert.equal(bad.status, 403);
});
