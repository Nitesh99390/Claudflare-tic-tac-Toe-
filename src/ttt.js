import { escapeHtml } from "./tg.js";

export const AFK_TIMEOUT_MS = 30_000;

export const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function shortId() {
  return Math.random().toString(36).slice(2, 8);
}

export function getWinResult(board) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line };
    }
  }
  if (board.every((cell) => cell !== "")) {
    return { winner: "D", line: [] };
  }
  return { winner: null, line: [] };
}

function minimax(board, isMax, depth) {
  const { winner } = getWinResult(board);
  if (winner === "O") return 10 - depth;
  if (winner === "X") return depth - 10;
  if (winner === "D") return 0;

  let best = isMax ? -99 : 99;
  for (let i = 0; i < 9; i++) {
    if (!board[i]) {
      board[i] = isMax ? "O" : "X";
      const score = minimax(board, !isMax, depth + 1);
      board[i] = "";
      best = isMax ? Math.max(best, score) : Math.min(best, score);
    }
  }
  return best;
}

export function pickAiMove(board, difficulty = "hard", infMode = false, oQueue = []) {
  const empty = [];
  for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i);
  if (!empty.length) return -1;

  // Easy: 70% random
  if (difficulty === "easy" && Math.random() < 0.7) {
    return empty[Math.floor(Math.random() * empty.length)];
  }
  // Medium: 35% random
  if (difficulty === "med" && Math.random() < 0.35) {
    return empty[Math.floor(Math.random() * empty.length)];
  }

  // Check immediate winning move (respecting Infinity vanish if needed)
  for (const i of empty) {
    const copy = board.slice();
    if (infMode && oQueue.length >= 3) copy[oQueue[0]] = "";
    copy[i] = "O";
    if (getWinResult(copy).winner === "O") return i;
  }
  // Check immediate block
  for (const i of empty) {
    const copy = board.slice();
    copy[i] = "X";
    if (getWinResult(copy).winner === "X") return i;
  }

  if (infMode) {
    // Center -> Corners -> Edges heuristic for Infinity mode
    for (const pref of [4, 0, 2, 6, 8, 1, 3, 5, 7]) {
      if (!board[pref]) return pref;
    }
  }

  // Classic Unbeatable Minimax
  let bestScore = -99;
  let bestIdx = empty[0];
  for (const i of empty) {
    board[i] = "O";
    const s = minimax(board, false, 0);
    board[i] = "";
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Creates a clean game state.
 * variant: "classic" | "inf" (Infinity 3-piece No-Draw mode!)
 * opponent: "pvp" | "ai_easy" | "ai_med" | "ai_hard"
 * targetOpponent: optional { id, name } when challenging via reply to a specific user
 */
export function createMatch({ uid, name, variant = "classic", opponent = "pvp", targetOpponent = null }) {
  const isAi = opponent.startsWith("ai_");
  const aiNames = { ai_easy: "AI (Easy)", ai_med: "AI (Medium)", ai_hard: "AI (Unbeatable)" };
  return {
    id: shortId(),
    variant,
    opponent,
    isAi,
    board: Array(9).fill(""),
    xQueue: [], // FIFO move history for Infinity mode
    oQueue: [],
    p1: { id: uid, name },
    p2: isAi ? { id: 0, name: aiNames[opponent] || "AI" } : null,
    lockedOpponentId: targetOpponent?.id || 0,
    lockedOpponentName: targetOpponent?.name || "",
    turn: "X",
    moveSeq: 0, // Anti-double-tap monotonic lock
    lastMoveAt: Date.now(),
    winner: null, // "X" | "O" | "D" | null
    winLine: [],
    endReason: "", // "win" | "draw" | "afk" | "forfeit"
    eloSummary: "",
  };
}

/**
 * Applies a single move cleanly (handles both Classic & Infinity FIFO vanishing).
 */
export function applyPiece(g, idx, sym) {
  if (g.variant === "inf") {
    const q = sym === "X" ? g.xQueue : g.oQueue;
    if (q.length >= 3) {
      const oldest = q.shift();
      g.board[oldest] = "";
    }
    q.push(idx);
  }
  g.board[idx] = sym;
  g.moveSeq += 1;
  g.lastMoveAt = Date.now();

  const res = getWinResult(g.board);
  if (res.winner) {
    // In Infinity mode, board can never fill up to draw
    if (!(g.variant === "inf" && res.winner === "D")) {
      g.winner = res.winner;
      g.winLine = res.line;
      g.endReason = res.winner === "D" ? "draw" : "win";
    }
  }
}

export function renderMenu(playerName = "") {
  const greet = playerName ? `<b>${escapeHtml(playerName)}</b> \u2014 ` : "";
  const text =
    `\u274C\u2B55 <b>TicTacPro</b> \u2022 Cloudflare Edge\n` +
    `${greet}Anti-Cheat Ranked 1v1 &amp; AI\n\n` +
    `\u2022 <b>Classic 3\u00D73:</b> Ranked ELO 1v1\n` +
    `\u2022 <b>Infinity 3\u00D73:</b> Max 3 pieces each \u2014 oldest fades, <b>zero draws!</b>\n` +
    `\u2022 <b>Group Challenge:</b> Reply to anyone with <code>/ttt</code>`;

  const markup = {
    inline_keyboard: [
      [
        { text: "\u2694\uFE0F Classic 1v1 (Ranked)", callback_data: "new:classic:pvp", style: "primary" },
        { text: "\u267E\uFE0F Infinity 1v1 (No Draw)", callback_data: "new:inf:pvp", style: "success" },
      ],
      [
        { text: "\uD83D\uDFE2 vs AI Easy", callback_data: "new:classic:ai_easy", style: "success" },
        { text: "\uD83D\uDFE1 vs AI Med", callback_data: "new:classic:ai_med", style: "primary" },
        { text: "\uD83D\uDD34 AI Pro", callback_data: "new:classic:ai_hard", style: "danger" },
      ],
      [
        { text: "\u267E\uFE0F Infinity vs AI", callback_data: "new:inf:ai_hard", style: "danger" },
        { text: "\uD83C\uDFC6 ELO Leaderboard", callback_data: "hub:top", style: "primary" },
      ],
    ],
  };
  return { text, markup };
}

export function renderMatch(g) {
  const modeTag = g.variant === "inf" ? "\u267E\uFE0F Infinity 3\u00D73" : "\u274C\u2B55 Classic 3\u00D73";
  const p1 = escapeHtml(g.p1.name);
  const p2 = g.p2
    ? escapeHtml(g.p2.name)
    : g.lockedOpponentName
      ? `<i>Waiting for ${escapeHtml(g.lockedOpponentName)}...</i>`
      : `<i>Open \u2014 Tap Join!</i>`;

  // Identify fading piece in Infinity mode (oldest piece of active turn player when they already have 3)
  let fadingIdx = -1;
  if (!g.winner && g.variant === "inf") {
    const activeQ = g.turn === "X" ? g.xQueue : g.oQueue;
    if (activeQ.length >= 3) fadingIdx = activeQ[0];
  }

  let status = "";
  if (g.winner === "D") {
    status = `\uD83E\uDD1D <b>Draw!</b>`;
  } else if (g.winner === "X" || g.winner === "O") {
    const winName = g.winner === "X" ? p1 : p2;
    const sym = g.winner === "X" ? "\u274C" : "\u2B55";
    const why =
      g.endReason === "afk"
        ? " (Opponent AFK 30s)"
        : g.endReason === "forfeit"
          ? " (Opponent Forfeited)"
          : "";
    status = `\uD83C\uDFC6 <b>${winName} (${sym}) Wins!</b>${why}`;
  } else if (!g.p2) {
    status = `\u23F3 Waiting for \u2B55 opponent to join...`;
  } else {
    const turnName = g.turn === "X" ? `${p1} (\u274C)` : `${p2} (\u2B55)`;
    const fadeNote = fadingIdx >= 0 ? ` \u2022 \u26A0\uFE0F fades next` : "";
    status = `\u25B6\uFE0F Turn: <b>${turnName}</b>${fadeNote}`;
  }

  const eloLine = g.eloSummary ? `\n${g.eloSummary}` : "";
  const text =
    `<b>${modeTag}</b>${g.isAi ? " \u2022 Practice" : " \u2022 Anti-Cheat"}\n` +
    `\u274C ${p1}  vs  \u2B55 ${p2}\n\n` +
    `${status}${eloLine}`;

  const rows = [];

  // Waiting lobby before PvP starts (prevents accidental tap hijacking)
  if (!g.p2 && !g.winner) {
    rows.push([
      {
        text: g.lockedOpponentName ? `\uD83E\uDD1D Accept (${g.lockedOpponentName})` : "\uD83E\uDD1D Join as \u2B55",
        callback_data: `join:${g.id}`,
        style: "success",
      },
      { text: "\u274C Cancel", callback_data: `cancel:${g.id}`, style: "danger" },
    ]);
    return { text, markup: { inline_keyboard: rows } };
  }

  // 3x3 Board
  for (let r = 0; r < 3; r++) {
    const row = [];
    for (let c = 0; c < 3; c++) {
      const idx = r * 3 + c;
      const cell = g.board[idx];
      const isWinCell = g.winLine.includes(idx);
      const isFading = idx === fadingIdx;

      let label = "\u00B7";
      let style = undefined;
      if (cell === "X") {
        label = isFading ? "\u26A0\uFE0F\u274C" : "\u274C";
        style = isWinCell ? "success" : "danger";
      } else if (cell === "O") {
        label = isFading ? "\u26A0\uFE0F\u2B55" : "\u2B55";
        style = isWinCell ? "success" : "primary";
      }

      const btn = {
        text: label,
        callback_data: g.winner || cell ? "noop" : `m:${g.id}:${idx}:${g.moveSeq}`,
      };
      if (style) btn.style = style;
      row.push(btn);
    }
    rows.push(row);
  }

  // Bottom Controls
  if (g.winner) {
    rows.push([
      { text: "\uD83D\uDD04 Rematch", callback_data: `new:${g.variant}:${g.opponent}`, style: "success" },
      { text: "\uD83C\uDFAE Menu", callback_data: "hub:menu", style: "primary" },
    ]);
  } else if (!g.isAi) {
    rows.push([
      { text: "\u23F1 Claim AFK (30s)", callback_data: `afk:${g.id}:${g.moveSeq}`, style: "primary" },
      { text: "\uD83C\uDFF3\uFE0F Forfeit", callback_data: `ff:${g.id}:${g.moveSeq}`, style: "danger" },
    ]);
  } else {
    rows.push([
      { text: "\uD83D\uDD04 Restart", callback_data: `new:${g.variant}:${g.opponent}`, style: "primary" },
      { text: "\uD83C\uDFAE Menu", callback_data: "hub:menu", style: "danger" },
    ]);
  }

  return { text, markup: { inline_keyboard: rows } };
}
