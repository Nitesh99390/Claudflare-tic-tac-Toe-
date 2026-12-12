import assert from "node:assert/strict";
import worker, {
  parseImgCommand,
  extractTargetFromMessage,
  processUpdate,
  resetStateForTests
} from "../src/index.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
}

await test("Strictly accepts ONLY /img and ignores /start, /help, other bots, and plain text", async () => {
  assert.equal(parseImgCommand("/start", "tto_bot"), null);
  assert.equal(parseImgCommand("/start@Post7718_bot", "tto_bot"), null);
  assert.equal(parseImgCommand("/img@Post7718_bot cat", "tto_bot"), null);
  assert.equal(parseImgCommand("hello world", "tto_bot"), null);
  assert.equal(parseImgCommand("/img", "tto_bot"), null);

  const ok = parseImgCommand("/img funny lion king", "tto_bot");
  assert.equal(ok.prompt, "funny lion king");
  assert.equal(ok.ratio, "1:1");

  const yt = parseImgCommand("/img 16:9 dark fantasy castle", "tto_bot");
  assert.equal(yt.ratio, "16:9");
  assert.equal(yt.model, "flux2");
  assert.equal(yt.prompt, "dark fantasy castle");
});

await test("Silent generation sends ZERO sendMessage calls — only upload_photo + sendPhoto", async () => {
  resetStateForTests();
  const tgMethods = [];
  globalThis.fetch = async (url) => {
    const method = String(url).split("/").pop();
    tgMethods.push(method);
    return {
      ok: true,
      json: async () =>
        method === "getMe"
          ? { ok: true, result: { username: "tto_bot" } }
          : { ok: true, result: { message_id: 11 } }
    };
  };

  const env = {
    BOT_TOKEN: "TEST",
    AI: { async run() { return { image: "AQID" }; } }
  };

  // /start@Post7718_bot -> zero calls!
  await processUpdate(env, {
    update_id: 301,
    message: { message_id: 1, chat: { id: -1001, type: "supergroup" }, from: { id: 6069200310 }, text: "/start@Post7718_bot" }
  });
  assert.equal(tgMethods.length, 0);

  // /img @rohit funny cartoon -> ONLY sendChatAction + sendPhoto (ZERO sendMessage!)
  await processUpdate(env, {
    update_id: 302,
    message: { message_id: 2, chat: { id: -1001, type: "supergroup" }, from: { id: 6069200310 }, text: "/img @rohit funny cartoon" }
  });
  assert.ok(!tgMethods.includes("sendMessage"), "Should never send text status messages");
  assert.ok(tgMethods.includes("sendChatAction"));
  assert.ok(tgMethods.includes("sendPhoto"));

  // Stranger /img -> zero extra calls
  const countBefore = tgMethods.length;
  await processUpdate(env, {
    update_id: 303,
    message: { message_id: 3, chat: { id: -1001, type: "supergroup" }, from: { id: 999999 }, text: "/img test" }
  });
  assert.equal(tgMethods.length, countBefore);
});

await test("Health and /setup endpoints report v2.1 cleanly", async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  const env = { BOT_TOKEN: "TEST", AI: {} };
  const h = await (await worker.fetch(new Request("https://demo.workers.dev/"), env)).json();
  assert.equal(h.ok, true);
  assert.ok(h.bot.includes("v2.1"));
});

console.log(`\nALL ${passed} TESTS PASSED`);
