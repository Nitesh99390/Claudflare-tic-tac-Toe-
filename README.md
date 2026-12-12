# TicTacPro — Anti-Cheat Cloudflare Workers Telegram Bot

Ultra-fast, zero-dependency inline-button **Tic-Tac-Toe** bot on Cloudflare Workers.

## Features & Anti-Cheat
- **Classic 3×3 (Ranked 1v1)** + **Infinity 3×3 (No-Draw — max 3 pieces each, oldest fades with `⚠️`)**
- **3 AI Levels:** Easy, Medium, Unbeatable Minimax (unranked practice)
- **Strict Anti-Cheat:**
  - Server-side `cb.from.id` turn verification (spectators cannot interfere)
  - Monotonic `moveSeq` lock inside `callback_data` (blocks double-tap & race conditions)
  - Self-play block + **3 ranked matches/hour per pair** anti-farming limit
  - **30-second AFK Claim Win** button (stops opponent stalling)
  - Reply-to-friend `/ttt` locked opponent challenge + Forfeit button
- **Inline Mode (`@bot`)** works in any chat or group.

## Deploy on Cloudflare (60 Seconds)
1. Push to GitHub → Cloudflare Dashboard → **Workers & Pages → Import a repository** → Deploy.
2. Add Secret `BOT_TOKEN` in Worker **Settings → Variables & Secrets**.
3. Bind KV Namespace **`GAME_KV`** in **Settings → Bindings**.
4. Visit `https://YOUR-WORKER.workers.dev/setup` once in browser.
