# PixelForge AI Studio v2.0 — Private Cloudflare Workers AI Bot

Owner-only (`6069200310`) Telegram AI Image Studio powered by **FLUX.1 Schnell** + **FLUX.2 Klein 9B** + **Llama 3.2 Magic Prompt**.

- **Zero External API Keys** (built-in `AI` binding)
- **Zero KV / Zero D1 Database**
- **16:9 YouTube Thumbnails (`/yt`) & 9:16 Covers/Reels (`/cover`)**
- **AI Photo Editing** (send photo + caption, or reply `/edit <prompt>`)
- **Group `@tag` & Reply Support** (owner-only, ignores normal group chats)

## Auto-Deploy (Existing `Claudflare-tic-tac-Toe-` Repo)

`wrangler.toml` already uses `name = "tictacpro-bot"` and `OWNER_ID = "6069200310"`.
Push this folder to `main`, then open:

`https://tictacpro-bot.bhuimharniteshbhuimhar.workers.dev/setup`
