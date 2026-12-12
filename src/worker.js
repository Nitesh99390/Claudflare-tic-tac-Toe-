import { TgApi, escapeHtml } from "./tg.js";
import { TttStore } from "./store.js";
import {
  AFK_TIMEOUT_MS,
  createMatch,
  applyPiece,
  pickAiMove,
  renderMenu,
  renderMatch,
} from "./ttt.js";

function userName(from) {
  return (from?.first_name || from?.username || "Player").slice(0, 22);
}

function getTarget(cb) {
  if (cb.inline_message_id) return { inlineMessageId: cb.inline_message_id };
  return { chatId: cb.message?.chat?.id, messageId: cb.message?.message_id };
}

function fmtDelta(n) {
  return n >= 0 ? `+${n}` : `${n}`;
}

async function finalizePvp(g, store) {
  if (g.isAi || !g.p2) return;
  const res = await store.recordPvpResult(g.p1, g.p2, g.winner);
  if (res.ranked) {
    g.eloSummary =
      `\uD83D\uDCCA ELO: <b>${escapeHtml(g.p1.name)}</b> ${res.elo1} (${fmtDelta(res.delta1)}) \u2022 ` +
      `<b>${escapeHtml(g.p2.name)}</b> ${res.elo2} (${fmtDelta(res.delta2)})`;
  } else if (res.reason === "pair_limit") {
    g.eloSummary = `<i>\uD83D\uDEE1\uFE0F Friendly Match (pair hourly ranked limit reached)</i>`;
  }
}

async function renderLeaderboardText(store) {
  const board = await store.getLeaderboard();
  if (!board.length) {
    return `\uD83C\uDFC6 <b>TicTacPro ELO Leaderboard</b>\n\nNo ranked 1v1 matches yet \u2014 challenge someone with <code>/ttt</code>!`;
  }
  const medals = ["\uD83E\uDD47", "\uD83E\uDD48", "\uD83E\uDD49"];
  const lines = board.slice(0, 10).map((p, i) => {
    const rank = medals[i] || `${i + 1}.`;
    const fire = p.streak >= 2 ? ` \uD83D\uDD25${p.streak}` : "";
    return `${rank} <b>${escapeHtml(p.name)}</b> \u2014 <b>${p.elo}</b> ELO (${p.wins}W${fire})`;
  });
  return `\uD83C\uDFC6 <b>TicTacPro ELO Leaderboard</b>\n\n${lines.join("\n")}`;
}

export async function handleUpdate(update, env) {
  const tg = new TgApi(env.BOT_TOKEN);
  const store = new TttStore(env.GAME_KV);

  // 1. Inline Mode (@bot in ANY chat or group)
  if (update.inline_query) {
    const iq = update.inline_query;
    const uid = iq.from.id;
    const name = userName(iq.from);

    const gClassic = createMatch({ uid, name, variant: "classic", opponent: "pvp" });
    const gInf = createMatch({ uid, name, variant: "inf", opponent: "pvp" });
    const gAi = createMatch({ uid, name, variant: "classic", opponent: "ai_hard" });

    await Promise.all([
      store.saveGame(gClassic.id, gClassic),
      store.saveGame(gInf.id, gInf),
      store.saveGame(gAi.id, gAi),
    ]);

    const vClassic = renderMatch(gClassic);
    const vInf = renderMatch(gInf);
    const vAi = renderMatch(gAi);

    await tg.answerInline(iq.id, [
      {
        type: "article",
        id: `c_${gClassic.id}`,
        title: "\u2694\uFE0F Classic Tic-Tac-Toe (Ranked 1v1)",
        description: "Anti-cheat 1v1 with ELO rating & 30s AFK guard",
        input_message_content: { message_text: vClassic.text, parse_mode: "HTML" },
        reply_markup: vClassic.markup,
      },
      {
        type: "article",
        id: `i_${gInf.id}`,
        title: "\u267E\uFE0F Infinity Tic-Tac-Toe (No-Draw 1v1)",
        description: "Max 3 pieces each \u2014 oldest piece fades, zero draws!",
        input_message_content: { message_text: vInf.text, parse_mode: "HTML" },
        reply_markup: vInf.markup,
      },
      {
        type: "article",
        id: `a_${gAi.id}`,
        title: "\uD83D\uDD34 Solo vs Unbeatable AI",
        description: "Try to beat Minimax AI (unranked practice)",
        input_message_content: { message_text: vAi.text, parse_mode: "HTML" },
        reply_markup: vAi.markup,
      },
    ]);
    return;
  }

  // 2. Chat Commands
  if (update.message?.text) {
    const msg = update.message;
    const chatId = msg.chat.id;
    const uid = msg.from.id;
    const name = userName(msg.from);
    const parts = msg.text.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase().replace(/@\S+$/, "");
    const arg = (parts[1] || "").toLowerCase();

    if (cmd === "/start" || cmd === "/play") {
      const { text, markup } = renderMenu(name);
      await tg.sendMessage(chatId, text, markup);
      return;
    }

    // /ttt (or reply to someone's message with /ttt or /ttt inf for a locked 1v1 challenge!)
    if (cmd === "/ttt" || cmd === "/inf") {
      const variant = cmd === "/inf" || arg === "inf" ? "inf" : "classic";
      const replyFrom = msg.reply_to_message?.from;
      let targetOpponent = null;
      if (replyFrom && !replyFrom.is_bot && replyFrom.id !== uid) {
        targetOpponent = { id: replyFrom.id, name: userName(replyFrom) };
      }
      const g = createMatch({ uid, name, variant, opponent: "pvp", targetOpponent });
      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.sendMessage(chatId, view.text, view.markup);
      return;
    }

    if (cmd === "/top" || cmd === "/leaderboard") {
      const text = await renderLeaderboardText(store);
      await tg.sendMessage(chatId, text, {
        inline_keyboard: [[{ text: "\u2694\uFE0F Play Match", callback_data: "hub:menu", style: "success" }]],
      });
      return;
    }

    if (cmd === "/me" || cmd === "/rank") {
      const p = await store.getPlayer(uid, name);
      const total = p.wins + p.losses + p.draws;
      const wr = total ? Math.round((p.wins / total) * 100) : 0;
      await tg.sendMessage(
        chatId,
        `\uD83D\uDC64 <b>${escapeHtml(p.name)}</b>\n\n` +
          `\uD83C\uDFC6 ELO Rating: <b>${p.elo}</b>\n` +
          `\uD83D\uDCCA Record: <b>${p.wins}W</b> \u2022 <b>${p.losses}L</b> \u2022 <b>${p.draws}D</b> (${wr}% WR)\n` +
          `\uD83D\uDD25 Streak: <b>${p.streak}</b> (Best: ${p.bestStreak || 0})`,
        { inline_keyboard: [[{ text: "\u2694\uFE0F Play Match", callback_data: "hub:menu", style: "primary" }]] }
      );
      return;
    }
    return;
  }

  // 3. Inline Button Callbacks (All Anti-Cheat Enforced Server-Side)
  if (update.callback_query) {
    const cb = update.callback_query;
    const uid = cb.from.id;
    const name = userName(cb.from);
    const target = getTarget(cb);
    const data = cb.data || "";

    if (data === "noop") return tg.answerCb(cb.id);

    const [act, a1, a2, a3] = data.split(":");

    if (act === "hub") {
      if (a1 === "menu") {
        const { text, markup } = renderMenu(name);
        await tg.editMessage(target, text, markup);
        return tg.answerCb(cb.id);
      }
      if (a1 === "top") {
        const text = await renderLeaderboardText(store);
        await tg.editMessage(target, text, {
          inline_keyboard: [[{ text: "\u2B05\uFE0F Back to Menu", callback_data: "hub:menu", style: "primary" }]],
        });
        return tg.answerCb(cb.id);
      }
    }

    if (act === "new") {
      const variant = a1 === "inf" ? "inf" : "classic";
      const opponent = ["pvp", "ai_easy", "ai_med", "ai_hard"].includes(a2) ? a2 : "pvp";
      const g = createMatch({ uid, name, variant, opponent });
      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.editMessage(target, view.text, view.markup);
      return tg.answerCb(cb.id);
    }

    const g = await store.getGame(a1);
    if (!g) {
      return tg.answerCb(cb.id, "Match expired \u2014 start a new game!", true);
    }

    // ── JOIN LOBBY (Anti-Self-Play + Locked Opponent Check) ──
    if (act === "join") {
      if (g.p2) return tg.answerCb(cb.id, "Match already started!");
      if (uid === g.p1.id) return tg.answerCb(cb.id, "\uD83D\uDEE1\uFE0F Anti-Cheat: You cannot play against yourself!", true);
      if (g.lockedOpponentId && uid !== g.lockedOpponentId) {
        return tg.answerCb(cb.id, `\uD83D\uDD12 This challenge is locked for ${g.lockedOpponentName}!`, true);
      }
      g.p2 = { id: uid, name };
      g.lastMoveAt = Date.now();
      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.editMessage(target, view.text, view.markup);
      return tg.answerCb(cb.id, "\u2694\uFE0F Match started!");
    }

    // ── CANCEL LOBBY ──
    if (act === "cancel") {
      if (uid !== g.p1.id) return tg.answerCb(cb.id, "Only the host can cancel!");
      if (g.p2) return tg.answerCb(cb.id, "Match already started!");
      const { text, markup } = renderMenu(name);
      await tg.editMessage(target, text, markup);
      return tg.answerCb(cb.id, "Challenge cancelled.");
    }

    // ── BOARD MOVE (Atomic moveSeq + Strict Turn Verification) ──
    if (act === "m") {
      if (g.winner) return tg.answerCb(cb.id);
      const idx = Number(a2);
      const reqSeq = Number(a3);

      // Anti-double-tap & stale click guard
      if (reqSeq !== g.moveSeq) {
        return tg.answerCb(cb.id, "\u26A1 Board updated \u2014 wait a moment!");
      }
      if (idx < 0 || idx > 8 || g.board[idx]) {
        return tg.answerCb(cb.id, "Spot already taken!");
      }

      const activeId = g.turn === "X" ? g.p1.id : g.p2?.id;
      if (uid !== activeId) {
        const isParticipant = uid === g.p1.id || uid === g.p2?.id;
        return tg.answerCb(cb.id, isParticipant ? "\u23F3 Wait for your turn!" : "\uD83D\uDC40 Spectator mode \u2014 start your own with /ttt!");
      }

      applyPiece(g, idx, g.turn);

      if (!g.winner && g.isAi) {
        const diff = g.opponent.replace("ai_", "");
        const aiIdx = pickAiMove(g.board, diff, g.variant === "inf", g.oQueue);
        if (aiIdx >= 0) applyPiece(g, aiIdx, "O");
      } else if (!g.winner) {
        g.turn = g.turn === "X" ? "O" : "X";
      }

      if (g.winner) await finalizePvp(g, store);

      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.editMessage(target, view.text, view.markup);
      return tg.answerCb(cb.id);
    }

    // ── CLAIM AFK WIN (Anti-Stalling: 30s Timeout) ──
    if (act === "afk") {
      if (g.winner || g.isAi || !g.p2) return tg.answerCb(cb.id);
      if (Number(a2) !== g.moveSeq) return tg.answerCb(cb.id, "Opponent already moved!");

      const waitingPlayerId = g.turn === "X" ? g.p2.id : g.p1.id;
      if (uid !== waitingPlayerId) {
        return tg.answerCb(cb.id, "It's YOUR turn \u2014 make a move!", true);
      }

      const elapsed = Date.now() - g.lastMoveAt;
      if (elapsed < AFK_TIMEOUT_MS) {
        const left = Math.ceil((AFK_TIMEOUT_MS - elapsed) / 1000);
        return tg.answerCb(cb.id, `\u23F3 Wait ${left}s before claiming AFK win.`, true);
      }

      g.winner = g.turn === "X" ? "O" : "X";
      g.endReason = "afk";
      await finalizePvp(g, store);
      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.editMessage(target, view.text, view.markup);
      return tg.answerCb(cb.id, "\u23F1 AFK Victory claimed!");
    }

    // ── FORFEIT / SURRENDER ──
    if (act === "ff") {
      if (g.winner || g.isAi || !g.p2) return tg.answerCb(cb.id);
      if (uid !== g.p1.id && uid !== g.p2.id) return tg.answerCb(cb.id, "Only match players can forfeit!");

      g.winner = uid === g.p1.id ? "O" : "X";
      g.endReason = "forfeit";
      await finalizePvp(g, store);
      await store.saveGame(g.id, g);
      const view = renderMatch(g);
      await tg.editMessage(target, view.text, view.markup);
      return tg.answerCb(cb.id, "\uD83C\uDFF3\uFE0F You forfeited the match.");
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response("TicTacPro Cloudflare Bot is online \u26A1", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.BOT_TOKEN) return new Response("Missing BOT_TOKEN secret", { status: 500 });
      if (env.WEBHOOK_SECRET && url.searchParams.get("secret") !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized: pass ?secret=YOUR_WEBHOOK_SECRET", { status: 401 });
      }
      const tg = new TgApi(env.BOT_TOKEN);
      const webhookUrl = `${url.origin}/webhook`;
      const hookPayload = {
        url: webhookUrl,
        allowed_updates: ["message", "callback_query", "inline_query"],
      };
      if (env.WEBHOOK_SECRET) hookPayload.secret_token = env.WEBHOOK_SECRET;

      const hookRes = await tg.call("setWebhook", hookPayload);
      await tg.call("setMyCommands", {
        commands: [
          { command: "play", description: "Open TicTacPro menu (Classic, Infinity, AI)" },
          { command: "ttt", description: "Start 1v1 match (reply to challenge a friend)" },
          { command: "inf", description: "Start Infinity 3x3 (No-Draw mode)" },
          { command: "top", description: "Global ELO leaderboard" },
          { command: "me", description: "Your ELO rating, record & streak" },
        ],
      });
      return new Response(
        JSON.stringify({ ok: Boolean(hookRes), webhookUrl, kvBound: Boolean(env.GAME_KV) }, null, 2),
        { headers: { "content-type": "application/json" } }
      );
    }

    if (request.method === "POST" && url.pathname === "/webhook") {
      if (env.WEBHOOK_SECRET) {
        const hdr = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
        if (hdr !== env.WEBHOOK_SECRET) return new Response("Forbidden", { status: 403 });
      }
      const update = await request.json().catch(() => null);
      if (update && env.BOT_TOKEN) {
        ctx.waitUntil(handleUpdate(update, env).catch((e) => console.error("[worker]", e)));
      }
      return new Response("ok");
    }

    return new Response("Not Found", { status: 404 });
  },
};
