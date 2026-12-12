/**
 * PixelForge AI v2.2 — Silent /img-Only Owner-Locked Cloudflare Workers AI Bot
 * - Responds ONLY to /img (ignores /start, /help, other bots' @commands, normal messages)
 * - 100% silent in groups: zero "Generating..." text; errors DM only to owner
 * - Auto-enhances Hinglish / short prompts (e.g. "iske liye kuch badhiya banao") via Llama 3.2
 * - Fast native base64->Blob decoding (stays well under Cloudflare Free 10ms CPU limit)
 * - /test-ai diagnostic route to verify live Workers AI image generation in 1 click
 */

const FLUX1_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const FLUX2_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
const ENHANCER_MODEL = "@cf/meta/llama-3.2-3b-instruct";
const DEFAULT_OWNER_ID = "6069200310";

const STYLES = {
  raw: { label: "Standard", suffix: "" },
  anime: {
    label: "Cartoon",
    suffix: ", vibrant colorful anime cartoon illustration, crisp lineart, expressive studio lighting, ultra detailed"
  },
  photo: {
    label: "Photo",
    suffix: ", photorealistic 8k DSLR photograph, 85mm lens, natural lighting, sharp focus, lifelike texture"
  }
};

const RATIOS = {
  "1:1": { label: "1:1", width: 1024, height: 1024 },
  "16:9": { label: "16:9", width: 1344, height: 768 },
  "9:16": { label: "9:16", width: 768, height: 1344 }
};

const recentUpdates = new Set();
const MAX_RECENT = 150;
let cachedBotUsername = null;

export function parseOwnerIds(raw) {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}

export function isAuthorizedOwner(userId, env) {
  const raw = env?.OWNER_ID !== undefined ? env.OWNER_ID : DEFAULT_OWNER_ID;
  const owners = parseOwnerIds(raw);
  if (owners.length === 0) return { allowed: false, configured: false };
  return { allowed: owners.includes(String(userId)), configured: true };
}

export function parseImgCommand(text, ownBotUsername = null) {
  const clean = (text || "").trim();
  if (!clean) return null;

  const m = clean.match(/^\/img(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
  if (!m) return null;

  const mentionedBot = m[1] ? m[1].toLowerCase() : null;
  if (mentionedBot && ownBotUsername && mentionedBot !== ownBotUsername.toLowerCase()) {
    return null;
  }

  let prompt = (m[2] || "").trim();
  if (!prompt) return null;

  let ratio = "1:1";
  let model = "flux1";

  const ratioMatch = prompt.match(/^(16:9|9:16)\s+([\s\S]+)$/i);
  if (ratioMatch) {
    ratio = ratioMatch[1];
    model = "flux2";
    prompt = ratioMatch[2].trim();
  }

  return { prompt, ratio, model, steps: 4, style: "raw", enhance: true };
}

export function extractTargetFromMessage(message, rawPrompt) {
  let targetLabel = "";
  let cleanPrompt = (rawPrompt || "").trim();

  const mentionMatch = cleanPrompt.match(/(?:^|\s)(@[a-zA-Z0-9_]{3,32})\b/);
  if (mentionMatch) {
    targetLabel = mentionMatch[1];
    cleanPrompt = cleanPrompt.replace(mentionMatch[1], "").replace(/\s{2,}/g, " ").trim();
  }

  if (!targetLabel && message?.reply_to_message?.from && !message.reply_to_message.from.is_bot) {
    const u = message.reply_to_message.from;
    targetLabel = u.username ? `@${u.username}` : u.first_name || "";
  }

  return { targetLabel, cleanPrompt };
}

export function extractPromptFromCaption(caption) {
  if (!caption || typeof caption !== "string") return "";
  const match = caption.match(/Prompt:\s*([\s\S]+?)(?:\n(?:Mode|For):|$)/i);
  return match ? match[1].trim() : caption.trim();
}

export function extractForFromCaption(caption) {
  if (!caption || typeof caption !== "string") return "";
  const match = caption.match(/For:\s*([^\n]+)/i);
  return match ? match[1].trim() : "";
}

/**
 * Low-CPU base64 -> Blob conversion for Cloudflare Workers Free Plan (10ms CPU cap).
 */
export async function base64ToJpegBlob(base64) {
  const clean = String(base64 || "").replace(/^data:image\/\w+;base64,/, "").trim();
  if (typeof Uint8Array.fromBase64 === "function") {
    return new Blob([Uint8Array.fromBase64(clean)], { type: "image/jpeg" });
  }
  try {
    const res = await fetch(`data:image/jpeg;base64,${clean}`);
    if (res && typeof res.blob === "function") {
      return await res.blob();
    }
  } catch {
    // Fallback below (e.g. Node unit tests)
  }
  const binaryString = atob(clean);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: "image/jpeg" });
}

export function buildImageKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🔄 Re-gen", callback_data: "act:regen" },
        { text: "✨ Magic", callback_data: "act:magic" }
      ],
      [
        { text: "🎨 Cartoon", callback_data: "sty:anime" },
        { text: "📸 Photo", callback_data: "sty:photo" }
      ]
    ]
  };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function tgApi(env, method, payload) {
  const url = `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

async function getOwnBotUsername(env) {
  if (cachedBotUsername) return cachedBotUsername;
  try {
    const res = await tgApi(env, "getMe", {});
    if (res?.ok && res?.result?.username) {
      cachedBotUsername = res.result.username.toLowerCase();
    }
  } catch {
    // ignore
  }
  return cachedBotUsername;
}

async function tgDownloadPhotoBytes(env, photoArray) {
  if (!Array.isArray(photoArray) || photoArray.length === 0) return null;
  const best = photoArray[photoArray.length - 1];
  const fileInfo = await tgApi(env, "getFile", { file_id: best.file_id });
  const filePath = fileInfo?.result?.file_path;
  if (!filePath) return null;
  const fileUrl = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`;
  const res = await fetch(fileUrl);
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

async function tgSendPhoto(env, chatId, photoBlob, caption, replyMarkup, replyToMessageId) {
  const url = `https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`;

  const makeForm = (withReply) => {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("photo", photoBlob, "pixelforge.jpg");
    if (caption) {
      form.append("caption", caption.slice(0, 1020));
      form.append("parse_mode", "HTML");
    }
    if (replyMarkup) {
      form.append("reply_markup", JSON.stringify(replyMarkup));
    }
    if (withReply && replyToMessageId) {
      form.append("reply_to_message_id", String(replyToMessageId));
    }
    return form;
  };

  let res = await fetch(url, { method: "POST", body: makeForm(true) });
  let json = await res.json();

  // If reply_to_message_id fails (e.g. deleted/sticker restriction), retry cleanly without reply
  if (!json?.ok && replyToMessageId) {
    res = await fetch(url, { method: "POST", body: makeForm(false) });
    json = await res.json();
  }
  return json;
}

async function enhancePromptWithAI(env, userPrompt, targetLabel = "") {
  try {
    const targetHint = targetLabel ? ` (dedicated to "${targetLabel.replace(/^@/, "")}")` : "";
    const res = await env.AI.run(ENHANCER_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You are an expert FLUX image prompt writer. Convert any Hindi, Hinglish, or casual request into one vivid, creative, safe-for-work English image generation prompt (under 55 words). If the request is vague like 'make something cool for them', invent an awesome epic/funny royal or cinematic scene fitting their name/vibe. Output ONLY the prompt text, no quotes or intro."
        },
        { role: "user", content: `${userPrompt}${targetHint}` }
      ],
      max_tokens: 110
    });
    const out = (res?.response || "").trim().replace(/^["']|["']$/g, "");
    return out.length >= 8 ? out : userPrompt;
  } catch {
    return userPrompt;
  }
}

export async function runImageModel(env, modelPrompt, opts = {}, referenceImageBytes = null) {
  const useFlux2 = opts.model === "flux2" || Boolean(referenceImageBytes) || opts.ratio !== "1:1";
  const ratioObj = RATIOS[opts.ratio] || RATIOS["1:1"];

  if (useFlux2) {
    try {
      const form = new FormData();
      form.append("prompt", modelPrompt);
      form.append("width", String(ratioObj.width));
      form.append("height", String(ratioObj.height));
      if (referenceImageBytes) {
        form.append(
          "input_image_0",
          new Blob([referenceImageBytes], { type: "image/jpeg" }),
          "input.jpg"
        );
      }
      const formResponse = new Response(form);
      const aiRes = await env.AI.run(FLUX2_MODEL, {
        multipart: {
          body: formResponse.body,
          contentType: formResponse.headers.get("content-type")
        }
      });
      if (aiRes && aiRes.image) {
        return { image: aiRes.image };
      }
    } catch (e) {
      if (referenceImageBytes) throw e;
    }
  }

  const steps = Math.min(8, Math.max(1, Number(opts.steps) || 4));
  // Pass only schema-guaranteed parameters (prompt + steps) to FLUX.1 Schnell
  const aiRes = await env.AI.run(FLUX1_MODEL, {
    prompt: modelPrompt,
    steps
  });
  if (!aiRes || !aiRes.image) {
    throw new Error("Workers AI returned empty image");
  }
  return { image: aiRes.image };
}

async function generateSilently(
  env,
  chatId,
  ownerUserId,
  rawPrompt,
  opts = {},
  replyToMessageId = null,
  targetLabel = "",
  referenceImageBytes = null
) {
  const styleKey = STYLES[opts.style] ? opts.style : "raw";
  const styleObj = STYLES[styleKey];

  await tgApi(env, "sendChatAction", { chat_id: chatId, action: "upload_photo" });

  try {
    let finalPrompt = rawPrompt.trim();
    if (opts.enhance && !referenceImageBytes) {
      finalPrompt = await enhancePromptWithAI(env, finalPrompt, targetLabel);
    }
    const modelPrompt = `${finalPrompt}${styleObj.suffix}`.slice(0, 2000);

    const { image } = await runImageModel(env, modelPrompt, opts, referenceImageBytes);
    const photoBlob = await base64ToJpegBlob(image);

    const shortPrompt = finalPrompt.length > 500 ? `${finalPrompt.slice(0, 497)}...` : finalPrompt;
    const forPrefix = targetLabel ? `<b>For:</b> ${escapeHtml(targetLabel)}\n` : "";
    const caption = `${forPrefix}<b>Prompt:</b> ${escapeHtml(shortPrompt)}`;

    const sent = await tgSendPhoto(
      env,
      chatId,
      photoBlob,
      caption,
      buildImageKeyboard(),
      replyToMessageId
    );

    if (!sent?.ok) {
      throw new Error(`Telegram sendPhoto: ${sent?.description || "unknown error"}`);
    }
  } catch (err) {
    // Keep group 100% silent — privately DM the error to owner so debugging is instant
    const msg = String(err?.message || err || "Unknown error").slice(0, 250);
    if (ownerUserId) {
      await tgApi(env, "sendMessage", {
        chat_id: ownerUserId,
        text: `⚠️ PixelForge debug:\n<code>${escapeHtml(msg)}</code>`,
        parse_mode: "HTML"
      });
    }
  }
}

async function handleMessage(env, message) {
  const chatId = message.chat?.id;
  const userId = message.from?.id;
  if (!chatId || !userId) return;

  const auth = isAuthorizedOwner(userId, env);
  if (!auth.allowed) return;

  const text = (message.text || message.caption || "").trim();
  if (!text.startsWith("/img")) return;

  const ownUsername = text.includes("@") ? await getOwnBotUsername(env) : null;
  const parsed = parseImgCommand(text, ownUsername);
  if (!parsed || !env.AI) return;

  const { targetLabel, cleanPrompt } = extractTargetFromMessage(message, parsed.prompt);
  if (!cleanPrompt) return;

  const hasOwnPhoto = Array.isArray(message.photo) && message.photo.length > 0;
  const hasReplyPhoto =
    Array.isArray(message.reply_to_message?.photo) && message.reply_to_message.photo.length > 0;

  let refBytes = null;
  if (hasOwnPhoto) {
    refBytes = await tgDownloadPhotoBytes(env, message.photo);
    parsed.model = "flux2";
  } else if (hasReplyPhoto) {
    refBytes = await tgDownloadPhotoBytes(env, message.reply_to_message.photo);
    parsed.model = "flux2";
  }

  const replyId = message.reply_to_message?.message_id || message.message_id;
  await generateSilently(env, chatId, userId, cleanPrompt, parsed, replyId, targetLabel, refBytes);
}

async function handleCallback(env, callbackQuery) {
  const userId = callbackQuery.from?.id;
  const chatId = callbackQuery.message?.chat?.id;
  const msgId = callbackQuery.message?.message_id;
  const data = callbackQuery.data || "";

  const auth = isAuthorizedOwner(userId, env);
  if (!auth.allowed) {
    await tgApi(env, "answerCallbackQuery", { callback_query_id: callbackQuery.id });
    return;
  }

  await tgApi(env, "answerCallbackQuery", { callback_query_id: callbackQuery.id });
  if (!env.AI || !chatId) return;

  const caption = callbackQuery.message?.caption || "";
  const prompt = extractPromptFromCaption(caption);
  const targetLabel = extractForFromCaption(caption);
  if (!prompt) return;

  const [kind, val] = data.split(":");
  const opts = { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: false };
  if (kind === "act" && val === "magic") opts.enhance = true;
  if (kind === "sty" && STYLES[val]) opts.style = val;

  await generateSilently(env, chatId, userId, prompt, opts, msgId, targetLabel);
}

export async function processUpdate(env, update) {
  if (!update || typeof update !== "object") return;

  if (update.update_id !== undefined) {
    if (recentUpdates.has(update.update_id)) return;
    recentUpdates.add(update.update_id);
    if (recentUpdates.size > MAX_RECENT) {
      const first = recentUpdates.values().next().value;
      recentUpdates.delete(first);
    }
  }

  if (update.message) {
    await handleMessage(env, update.message);
  } else if (update.callback_query) {
    await handleCallback(env, update.callback_query);
  }
}

export function resetStateForTests() {
  recentUpdates.clear();
  cachedBotUsername = null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return Response.json({
        ok: true,
        bot: "PixelForge AI v2.2 (Silent /img + Auto-Hinglish)",
        aiBound: Boolean(env.AI),
        tokenSet: Boolean(env.BOT_TOKEN),
        ownerLocked: parseOwnerIds(env.OWNER_ID !== undefined ? env.OWNER_ID : DEFAULT_OWNER_ID).length > 0
      });
    }

    if (request.method === "GET" && url.pathname === "/test-ai") {
      const t0 = Date.now();
      try {
        const res = await env.AI.run(FLUX1_MODEL, { prompt: "golden lion crown", steps: 2 });
        const blob = await base64ToJpegBlob(res.image);
        return Response.json({ ok: true, ms: Date.now() - t0, bytes: blob.size });
      } catch (e) {
        return Response.json({ ok: false, ms: Date.now() - t0, error: String(e?.message || e) }, { status: 500 });
      }
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.BOT_TOKEN) {
        return Response.json({ ok: false, error: "BOT_TOKEN secret missing" }, { status: 400 });
      }
      const webhookUrl = `${url.origin}/webhook`;
      const hookRes = await tgApi(env, "setWebhook", {
        url: webhookUrl,
        drop_pending_updates: true
      });
      await tgApi(env, "setMyCommands", {
        commands: [{ command: "img", description: "Silent AI image (Hinglish/English/@tag/reply)" }]
      });
      return Response.json({
        ok: Boolean(hookRes?.ok),
        webhookUrl,
        aiBound: Boolean(env.AI),
        ownerLocked: parseOwnerIds(env.OWNER_ID !== undefined ? env.OWNER_ID : DEFAULT_OWNER_ID).length > 0,
        telegram: hookRes
      });
    }

    if (request.method === "POST" && url.pathname === "/webhook") {
      if (!env.BOT_TOKEN) return new Response("Missing BOT_TOKEN", { status: 500 });
      let update;
      try {
        update = await request.json();
      } catch {
        return new Response("Invalid JSON", { status: 400 });
      }
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(processUpdate(env, update));
      } else {
        await processUpdate(env, update);
      }
      return new Response("OK", { status: 200 });
    }

    return new Response("Not Found", { status: 404 });
  }
};
