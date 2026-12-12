export function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export class TgApi {
  constructor(token) {
    this.base = `https://api.telegram.org/bot${token}`;
  }

  async call(method, payload = {}) {
    const res = await fetch(`${this.base}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({ ok: false, description: "Invalid JSON" }));
    if (!data.ok) {
      const msg = data.description || "Telegram API error";
      if (!msg.includes("message is not modified") && !msg.includes("query is too old")) {
        console.error(`[tg:${method}]`, msg);
      }
      return null;
    }
    return data.result;
  }

  sendMessage(chatId, text, replyMarkup, extra = {}) {
    return this.call("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      ...extra,
    });
  }

  editMessage(target, text, replyMarkup) {
    const base = target.inlineMessageId
      ? { inline_message_id: target.inlineMessageId }
      : { chat_id: target.chatId, message_id: target.messageId };
    return this.call("editMessageText", {
      ...base,
      text,
      parse_mode: "HTML",
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  answerCb(id, text = "", showAlert = false) {
    return this.call("answerCallbackQuery", {
      callback_query_id: id,
      ...(text ? { text: String(text).slice(0, 190) } : {}),
      ...(showAlert ? { show_alert: true } : {}),
    });
  }

  answerInline(id, results) {
    return this.call("answerInlineQuery", {
      inline_query_id: id,
      results,
      cache_time: 1,
      is_personal: true,
    });
  }
}
