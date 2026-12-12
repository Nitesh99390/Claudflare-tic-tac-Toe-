import assert from "node:assert/strict";
import worker, {
  parseImgCommand,
  base64ToJpegBlob,
  processUpdate,
  resetStateForTests
} from "../src/index.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
}

await test("Strictly accepts ONLY /img and enables Auto-Hinglish enhance", async () => {
  assert.equal(parseImgCommand("/start", "tto_bot"), null);
  assert.equal(parseImgCommand("/start@Post7718_bot", "tto_bot"), null);
  const ok = parseImgCommand("/img iske liye kuch badhiya banao", "tto_bot");
  assert.equal(ok.prompt, "iske liye kuch badhiya banao");
  assert.equal(ok.enhance, true);
});

await test("base64ToJpegBlob decodes cleanly", async () => {
  const blob = await base64ToJpegBlob("AQIDBA==");
  assert.equal(blob.size, 4);
});

await test("Silent group flow sends photo with Auto-Hinglish + retries without reply_to_message_id if needed", async () => {
  resetStateForTests();
  const tgCalls = [];
  let photoAttempts = 0;
  globalThis.fetch = async (url) => {
    const method = String(url).split("/").pop();
    tgCalls.push(method);
    if (method === "sendPhoto") {
      photoAttempts++;
      if (photoAttempts === 1) {
        return { ok: true, json: async () => ({ ok: false, description: "Bad Request: message to reply not found" }) };
      }
      return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const env = {
    BOT_TOKEN: "TEST",
    AI: {
      async run(model) {
        if (model.includes("llama")) return { response: "Epic golden royal portrait for EMPEROR, cinematic lighting" };
        return { image: "AQIDBA==" };
      }
    }
  };

  await processUpdate(env, {
    update_id: 401,
    message: {
      message_id: 12,
      chat: { id: -1001, type: "supergroup" },
      from: { id: 6069200310 },
      reply_to_message: { message_id: 11, from: { first_name: "EMPEROR" } },
      text: "/img iske liye kuch badhiya banao"
    }
  });

  assert.equal(photoAttempts, 2, "Should retry sendPhoto without reply_to_message_id");
  assert.ok(!tgCalls.includes("sendMessage"), "Group stays 100% silent");
});

await test("/test-ai and / health routes work", async () => {
  const env = {
    BOT_TOKEN: "TEST",
    AI: { async run() { return { image: "AQIDBA==" }; } }
  };
  const h = await (await worker.fetch(new Request("https://demo.workers.dev/"), env)).json();
  assert.ok(h.bot.includes("v2.2"));
  const t = await (await worker.fetch(new Request("https://demo.workers.dev/test-ai"), env)).json();
  assert.equal(t.ok, true);
  assert.equal(t.bytes, 4);
});

console.log(`\nALL ${passed} TESTS PASSED`);
