/**
 * PixelForge AI v2.0 — Private Owner-Only Cloudflare Workers AI Studio Bot
 * Models:
 *   - FLUX.1 Schnell (@cf/black-forest-labs/flux-1-schnell) — fast 1:1 HD
 *   - FLUX.2 Klein 9B (@cf/black-forest-labs/flux-2-klein-9b) — Pro, 16:9 YT, 9:16 Cover & Photo Editing!
 *   - Llama 3.2 3B (@cf/meta/llama-3.2-3b-instruct) — Hinglish -> Pro Prompt Enhancer
 * Zero KV/D1 database. Zero external API keys. Locked to OWNER_ID.
 */

const FLUX1_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const FLUX2_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
const ENHANCER_MODEL = "@cf/meta/llama-3.2-3b-instruct";
const DEFAULT_OWNER_ID = "6069200310";

const STYLES = {
  raw: { label: "Standard", suffix: "" },
  anime: {
    label: "Cartoon/Anime",
    suffix: ", vibrant colorful anime cartoon illustration, crisp lineart, expressive studio lighting, ultra detailed"
  },
  photo: {
    label: "Realistic",
    suffix: ", photorealistic 8k DSLR photograph, 85mm lens, natural lighting, sharp focus, lifelike texture"
  },
  cinema: {
    label: "Cinematic",
    suffix: ", epic cinematic movie still, dramatic volumetric lighting, anamorphic lens, rich film color grading"
  },
  "3d": {
    label: "3D Pixar",
    suffix: ", Pixar-style 3D octane render, smooth subsurface scattering, expressive character, studio lighting"
  },
  cyber: {
    label: "Cyberpunk",
    suffix: ", neon cyberpunk aesthetic, glowing rain-soaked night city, futuristic lighting, ultra sharp"
  },
  logo: {
    label: "Logo",
    suffix: ", clean minimalist modern vector logo design, centered on solid clean background, sharp geometric lines"
  }
};

const RATIOS = {
  "1:1": { label: "1:1 Square", width: 1024, height: 1024 },
  "16:9": { label: "16:9 YouTube", width: 1344, height: 768 },
  "9:16": { label: "9:16 Cover/Reel", width: 768, height: 1344 }
};

const recentUpdates = new Set();
const MAX_RECENT = 150;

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

export function parsePromptInput(text, isGroup = false) {
  const clean = (text || "").trim();
  if (!clean) return null;

  const cmdMatch = clean.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!cmdMatch) {
    if (isGroup) return null;
    return {
      command: "direct",
      prompt: clean,
      model: "flux1",
      steps: 4,
      style: "raw",
      ratio: "1:1",
      enhance: false
    };
  }

  const cmd = cmdMatch[1].toLowerCase();
  const rest = (cmdMatch[2] || "").trim();

  if (["start", "help", "myid", "id", "status"].includes(cmd)) {
    return { command: cmd, prompt: rest };
  }

  const presetMap = {
    img: { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: false },
    gen: { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: false },
    fast: { model: "flux1", steps: 2, style: "raw", ratio: "1:1", enhance: false },
    hd: { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: false },
    ultra: { model: "flux1", steps: 6, style: "raw", ratio: "1:1", enhance: false },
    pro: { model: "flux2", steps: 4, style: "raw", ratio: "1:1", enhance: false },
    edit: { model: "flux2", steps: 4, style: "raw", ratio: "1:1", enhance: false, isEdit: true },
    yt: { model: "flux2", steps: 4, style: "raw", ratio: "16:9", enhance: false },
    wide: { model: "flux2", steps: 4, style: "raw", ratio: "16:9", enhance: false },
    cover: { model: "flux2", steps: 4, style: "raw", ratio: "9:16", enhance: false },
    reel: { model: "flux2", steps: 4, style: "raw", ratio: "9:16", enhance: false },
    magic: { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: true },
    anime: { model: "flux1", steps: 4, style: "anime", ratio: "1:1", enhance: false },
    cartoon: { model: "flux1", steps: 4, style: "anime", ratio: "1:1", enhance: false },
    photo: { model: "flux1", steps: 4, style: "photo", ratio: "1:1", enhance: false },
    cinema: { model: "flux1", steps: 4, style: "cinema", ratio: "1:1", enhance: false },
    "3d": { model: "flux1", steps: 4, style: "3d", ratio: "1:1", enhance: false },
    cyber: { model: "flux1", steps: 4, style: "cyber", ratio: "1:1", enhance: false },
    logo: { model: "flux1", steps: 4, style: "logo", ratio: "1:1", enhance: false }
  };

  if (presetMap[cmd]) {
    return { command: "generate", prompt: rest, ...presetMap[cmd] };
  }

  return isGroup ? null : { command: "unknown", rawCmd: cmd };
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

export function base64ToUint8Array(base64) {
  const clean = base64.replace(/^data:image\/\w+;base64,/, "").trim();
  const binaryString = atob(clean);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function buildStartMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🎨 Style Commands", callback_data: "menu:styles" },
        { text: "📐 YT & Cover Sizes", callback_data: "menu:sizes" }
      ],
      [
        { text: "🪄 Photo AI Edit", callback_data: "menu:edit" },
        { text: "⚡ Status & Quota", callback_data: "menu:status" }
      ]
    ]
  };
}

export function buildBackKeyboard() {
  return {
    inline_keyboard: [[{ text: "⬅️ Back to Menu", callback_data: "menu:home" }]]
  };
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
        { text: "📸 Realistic", callback_data: "sty:photo" }
      ],
      [
        { text: "📐 16:9 YT", callback_data: "rat:16:9" },
        { text: "📱 9:16 Cover", callback_data: "rat:9:16" }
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

async function tgSendPhoto(env, chatId, imageBytes, caption, replyMarkup, replyToMessageId) {
  const url = `https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("photo", new Blob([imageBytes], { type: "image/jpeg" }), "pixelforge.jpg");
  if (caption) {
    form.append("caption", caption.slice(0, 1020));
    form.append("parse_mode", "HTML");
  }
  if (replyMarkup) {
    form.append("reply_markup", JSON.stringify(replyMarkup));
  }
  if (replyToMessageId) {
    form.append("reply_to_message_id", String(replyToMessageId));
  }
  const res = await fetch(url, { method: "POST", body: form });
  return res.json();
}

async function enhancePromptWithAI(env, userPrompt) {
  try {
    const res = await env.AI.run(ENHANCER_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You are a creative FLUX image prompt engineer. Convert any Hindi/Hinglish/short idea into one vivid, detailed, safe-for-work English image generation prompt (under 65 words). Output ONLY the prompt text, no quotes, no intro."
        },
        { role: "user", content: userPrompt }
      ],
      max_tokens: 120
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
  const seed = Math.floor(Math.random() * 2147483647);

  if (useFlux2) {
    try {
      const form = new FormData();
      form.append("prompt", modelPrompt);
      form.append("width", String(ratioObj.width));
      form.append("height", String(ratioObj.height));
      form.append("seed", String(seed));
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
        return { image: aiRes.image, usedModel: "FLUX.2 Pro", ratioLabel: ratioObj.label };
      }
    } catch (e) {
      // If photo edit explicitly failed, rethrow; otherwise smoothly fall back to FLUX.1 Schnell
      if (referenceImageBytes) throw e;
    }
  }

  const steps = Math.min(8, Math.max(1, Number(opts.steps) || 4));
  const aiRes = await env.AI.run(FLUX1_MODEL, {
    prompt: modelPrompt,
    steps,
    seed
  });
  if (!aiRes || !aiRes.image) {
    throw new Error("Workers AI ne image return nahi kiya (safety filter ya quota check karo).");
  }
  return { image: aiRes.image, usedModel: `FLUX.1 (${steps}s)`, ratioLabel: "1:1 Square" };
}

async function generateAndSendImage(
  env,
  chatId,
  rawPrompt,
  opts = {},
  replyToMessageId = null,
  targetLabel = "",
  referenceImageBytes = null
) {
  const styleKey = STYLES[opts.style] ? opts.style : "raw";
  const styleObj = STYLES[styleKey];
  const enhance = Boolean(opts.enhance);

  await tgApi(env, "sendChatAction", { chat_id: chatId, action: "upload_photo" });

  let statusMsgId = null;
  try {
    const forLine = targetLabel ? ` for ${escapeHtml(targetLabel)}` : "";
    const tag = referenceImageBytes
      ? "🪄 AI Photo Edit (FLUX.2)"
      : opts.ratio && opts.ratio !== "1:1"
        ? `📐 ${RATIOS[opts.ratio]?.label || opts.ratio}`
        : enhance
          ? "✨ Magic Prompt"
          : styleObj.label;

    const statusRes = await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: `🎨 Creating image${forLine}...\n<i>${escapeHtml(tag)}</i>`,
      parse_mode: "HTML",
      reply_to_message_id: replyToMessageId || undefined
    });
    statusMsgId = statusRes?.result?.message_id || null;

    let finalPrompt = rawPrompt.trim();
    if (enhance) {
      finalPrompt = await enhancePromptWithAI(env, finalPrompt);
    }
    const modelPrompt = `${finalPrompt}${styleObj.suffix}`.slice(0, 2000);

    const { image, usedModel, ratioLabel } = await runImageModel(
      env,
      modelPrompt,
      opts,
      referenceImageBytes
    );

    const imageBytes = base64ToUint8Array(image);
    const shortPrompt = finalPrompt.length > 520 ? `${finalPrompt.slice(0, 517)}...` : finalPrompt;
    const forPrefix = targetLabel ? `<b>For:</b> ${escapeHtml(targetLabel)}\n` : "";
    const caption =
      `${forPrefix}` +
      `<b>Prompt:</b> ${escapeHtml(shortPrompt)}\n` +
      `<b>Mode:</b> ${escapeHtml(usedModel)} • ${escapeHtml(styleObj.label)} • ${escapeHtml(ratioLabel)}${enhance ? " • ✨" : ""}`;

    const sent = await tgSendPhoto(
      env,
      chatId,
      imageBytes,
      caption,
      buildImageKeyboard(),
      replyToMessageId
    );
    if (!sent?.ok) {
      throw new Error(sent?.description || "Telegram sendPhoto failed");
    }

    if (statusMsgId) {
      await tgApi(env, "deleteMessage", { chat_id: chatId, message_id: statusMsgId });
    }
  } catch (err) {
    const msg = String(err?.message || err || "Unknown error");
    const friendly = /neuron|quota|limit|429/i.test(msg)
      ? "⚠️ Aaj ka Cloudflare AI free quota (10,000 Neurons) khatam ho gaya. Subah 5:30 AM IST par reset hoga."
      : `❌ Image nahi ban payi:\n<code>${escapeHtml(msg.slice(0, 260))}</code>`;

    if (statusMsgId) {
      await tgApi(env, "editMessageText", {
        chat_id: chatId,
        message_id: statusMsgId,
        text: friendly,
        parse_mode: "HTML"
      });
    } else {
      await tgApi(env, "sendMessage", {
        chat_id: chatId,
        text: friendly,
        parse_mode: "HTML"
      });
    }
  }
}

function getMenuContent(section, env) {
  if (section === "styles") {
    return (
      `<b>🎨 Style Commands</b>\n\n` +
      `• <code>/magic &lt;hinglish idea&gt;</code> — Auto pro English prompt\n` +
      `• <code>/cartoon &lt;prompt&gt;</code> — Colorful anime/cartoon\n` +
      `• <code>/photo &lt;prompt&gt;</code> — 8K realistic DSLR photo\n` +
      `• <code>/cinema &lt;prompt&gt;</code> — Movie poster lighting\n` +
      `• <code>/3d &lt;prompt&gt;</code> — Pixar 3D character\n` +
      `• <code>/cyber &lt;prompt&gt;</code> — Neon cyberpunk\n` +
      `• <code>/logo &lt;prompt&gt;</code> — Minimalist brand logo`
    );
  }
  if (section === "sizes") {
    return (
      `<b>📐 Custom Sizes (FLUX.2 Pro)</b>\n\n` +
      `• <code>/yt &lt;prompt&gt;</code> — <b>16:9</b> YouTube Thumbnail (1344×768)\n` +
      `• <code>/cover &lt;prompt&gt;</code> — <b>9:16</b> Novel Cover / Reel / Wallpaper (768×1344)\n` +
      `• <code>/pro &lt;prompt&gt;</code> — <b>1:1</b> FLUX.2 Klein 9B HD\n` +
      `• <code>/fast &lt;prompt&gt;</code> — 2-step quick preview (kam neurons)`
    );
  }
  if (section === "edit") {
    return (
      `<b>🪄 AI Photo Editing (FLUX.2)</b>\n\n` +
      `1. Koi bhi photo bhejo aur caption me edit likh do (jaise: <i>"turn into anime hero"</i> ya <i>"add sunset mountain background"</i>).\n` +
      `2. Ya group/DM me kisi photo par reply karo: <code>/edit make it 3D Pixar style</code>`
    );
  }
  if (section === "status") {
    return (
      `<b>⚡ PixelForge v2.0 Status</b>\n\n` +
      `• AI Binding: ${env?.AI ? "✅ Connected" : "❌ Missing"}\n` +
      `• Engines: <code>FLUX.1 Schnell</code> + <code>FLUX.2 Klein 9B</code>\n` +
      `• Owner Lock: 🔒 Private (<code>${DEFAULT_OWNER_ID}</code>)\n` +
      `• Daily Free Quota: 10,000 Neurons (Reset 5:30 AM IST)`
    );
  }
  return (
    `<b>🎨 PixelForge AI Studio v2.0</b>\n` +
    `<i>Private Cloudflare Workers AI • FLUX.1 + FLUX.2 Pro</i>\n\n` +
    `• <b>DM me:</b> Seedha prompt bhejo ya photo+caption bhej ke AI edit karo\n` +
    `• <b>Group me:</b> Kisi ko tag ya reply karo: <code>/img @user funny cartoon king</code>\n` +
    `• <b>YouTube / Cover:</b> <code>/yt</code> (16:9) aur <code>/cover</code> (9:16)`
  );
}

async function handleMessage(env, message) {
  const chatId = message.chat?.id;
  const userId = message.from?.id;
  const isGroup = message.chat?.type === "group" || message.chat?.type === "supergroup";
  if (!chatId || !userId) return;

  const text = (message.text || message.caption || "").trim();
  const hasOwnPhoto = Array.isArray(message.photo) && message.photo.length > 0;
  const hasReplyPhoto =
    Array.isArray(message.reply_to_message?.photo) && message.reply_to_message.photo.length > 0;

  if (!text) return;

  const parsed = parsePromptInput(text, isGroup && !hasOwnPhoto);
  if (!parsed) return;

  if (parsed.command === "myid" || parsed.command === "id") {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: `🆔 Telegram ID: <code>${escapeHtml(userId)}</code>`,
      parse_mode: "HTML"
    });
    return;
  }

  const auth = isAuthorizedOwner(userId, env);
  if (!auth.allowed) return;

  if (parsed.command === "start" || parsed.command === "help") {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: getMenuContent("home", env),
      parse_mode: "HTML",
      reply_markup: buildStartMenuKeyboard()
    });
    return;
  }

  if (parsed.command === "status") {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: getMenuContent("status", env),
      parse_mode: "HTML",
      reply_markup: buildBackKeyboard()
    });
    return;
  }

  if (parsed.command === "unknown") {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: "❓ /start dabao ya seedha prompt bhejo."
    });
    return;
  }

  const { targetLabel, cleanPrompt } = extractTargetFromMessage(message, parsed.prompt);
  if (!cleanPrompt) {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: "✍️ Prompt bhi likho, jaise:\n<code>/yt dramatic glowing dark fantasy castle</code>",
      parse_mode: "HTML"
    });
    return;
  }

  if (!env.AI) {
    await tgApi(env, "sendMessage", {
      chat_id: chatId,
      text: "❌ Workers AI binding (<code>AI</code>) missing hai.",
      parse_mode: "HTML"
    });
    return;
  }

  let refBytes = null;
  if (hasOwnPhoto) {
    refBytes = await tgDownloadPhotoBytes(env, message.photo);
    parsed.model = "flux2";
  } else if (parsed.isEdit && hasReplyPhoto) {
    refBytes = await tgDownloadPhotoBytes(env, message.reply_to_message.photo);
    parsed.model = "flux2";
  }

  const replyId = message.reply_to_message?.message_id || message.message_id;
  await generateAndSendImage(env, chatId, cleanPrompt, parsed, replyId, targetLabel, refBytes);
}

async function handleCallback(env, callbackQuery) {
  const userId = callbackQuery.from?.id;
  const chatId = callbackQuery.message?.chat?.id;
  const msgId = callbackQuery.message?.message_id;
  const data = callbackQuery.data || "";

  const auth = isAuthorizedOwner(userId, env);
  if (!auth.allowed) {
    await tgApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "🔒 Owner only.",
      show_alert: true
    });
    return;
  }

  const [kind, val] = data.split(":");

  // Edit-in-place interactive start menu
  if (kind === "menu" && chatId && msgId) {
    await tgApi(env, "answerCallbackQuery", { callback_query_id: callbackQuery.id });
    const isHome = val === "home";
    await tgApi(env, "editMessageText", {
      chat_id: chatId,
      message_id: msgId,
      text: getMenuContent(val, env),
      parse_mode: "HTML",
      reply_markup: isHome ? buildStartMenuKeyboard() : buildBackKeyboard()
    });
    return;
  }

  await tgApi(env, "answerCallbackQuery", {
    callback_query_id: callbackQuery.id,
    text: "🎨 Generating..."
  });

  if (!env.AI || !chatId) return;

  const caption = callbackQuery.message?.caption || "";
  const prompt = extractPromptFromCaption(caption);
  const targetLabel = extractForFromCaption(caption);
  if (!prompt) return;

  const opts = { model: "flux1", steps: 4, style: "raw", ratio: "1:1", enhance: false };
  if (kind === "act" && val === "magic") opts.enhance = true;
  if (kind === "sty" && STYLES[val]) opts.style = val;
  if (kind === "rat" && RATIOS[val]) {
    opts.ratio = val;
    opts.model = "flux2";
  }

  await generateAndSendImage(env, chatId, prompt, opts, msgId, targetLabel);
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

export function resetDedupForTests() {
  recentUpdates.clear();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return Response.json({
        ok: true,
        bot: "PixelForge AI Studio v2.0 (Owner-Only)",
        models: [FLUX1_MODEL, FLUX2_MODEL],
        aiBound: Boolean(env.AI),
        tokenSet: Boolean(env.BOT_TOKEN),
        ownerLocked: parseOwnerIds(env.OWNER_ID !== undefined ? env.OWNER_ID : DEFAULT_OWNER_ID).length > 0
      });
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
        commands: [
          { command: "start", description: "Open PixelForge Studio menu" },
          { command: "img", description: "Generate AI image (DM ya Group @tag)" },
          { command: "magic", description: "Hinglish idea -> Pro AI image" },
          { command: "yt", description: "16:9 YouTube Thumbnail (FLUX.2)" },
          { command: "cover", description: "9:16 Cover / Reel / Wallpaper (FLUX.2)" },
          { command: "pro", description: "FLUX.2 Klein 9B HD image" },
          { command: "edit", description: "Reply to photo to AI edit (FLUX.2)" },
          { command: "cartoon", description: "Funny cartoon/anime style" },
          { command: "photo", description: "Realistic 8K DSLR photo" },
          { command: "3d", description: "Pixar 3D render" },
          { command: "logo", description: "Minimalist vector logo" },
          { command: "fast", description: "Fast 2-step preview" }
        ]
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
