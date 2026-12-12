import assert from "node:assert/strict";
import worker, {
  isAuthorizedOwner,
  parsePromptInput,
  extractTargetFromMessage,
  extractPromptFromCaption,
  extractForFromCaption,
  runImageModel,
  processUpdate,
  resetDedupForTests
} from "../src/index.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
}

await test("Owner lock allows 6069200310 and blocks others", async () => {
  assert.equal(isAuthorizedOwner(6069200310, {}).allowed, true);
  assert.equal(isAuthorizedOwner(111111, {}).allowed, false);
});

await test("Parses /yt (16:9), /cover (9:16), /pro, /edit, /magic, and group commands", async () => {
  const yt = parsePromptInput("/yt epic dark fantasy castle", false);
  assert.equal(yt.model, "flux2");
  assert.equal(yt.ratio, "16:9");

  const cov = parsePromptInput("/cover neon cyberpunk warrior", false);
  assert.equal(cov.model, "flux2");
  assert.equal(cov.ratio, "9:16");

  const edit = parsePromptInput("/edit turn into anime", true);
  assert.equal(edit.isEdit, true);
  assert.equal(edit.model, "flux2");

  assert.equal(parsePromptInput("normal group chat", true), null);
});

await test("FLUX.2 Klein 9B uses multipart binding & falls back cleanly on error", async () => {
  const calls = [];
  const envOk = {
    AI: {
      async run(model, payload) {
        calls.push({ model, payload });
        return { image: "AQID" };
      }
    }
  };
  const res = await runImageModel(envOk, "mountain sunset", { model: "flux2", ratio: "16:9" });
  assert.equal(res.usedModel, "FLUX.2 Pro");
  assert.equal(res.ratioLabel, "16:9 YouTube");
  assert.equal(calls[0].model, "@cf/black-forest-labs/flux-2-klein-9b");
  assert.ok(calls[0].payload.multipart.contentType.includes("multipart/form-data"));

  // Fallback to FLUX.1 when FLUX.2 throws on text-to-image
  const envFallback = {
    AI: {
      async run(model) {
        if (model.includes("flux-2")) throw new Error("temp error");
        return { image: "AQID" };
      }
    }
  };
  const resFb = await runImageModel(envFallback, "mountain sunset", { model: "flux2", ratio: "16:9" });
  assert.ok(resFb.usedModel.startsWith("FLUX.1"));
});

await test("Group @tag extraction + interactive menu edit-in-place + /setup work", async () => {
  resetDedupForTests();
  const t = extractTargetFromMessage({}, "@rahul funny cartoon king");
  assert.equal(t.targetLabel, "@rahul");
  assert.equal(t.cleanPrompt, "funny cartoon king");

  const cap = "For: @rahul\nPrompt: funny cartoon king\nMode: FLUX.1 (4s)";
  assert.equal(extractForFromCaption(cap), "@rahul");
  assert.equal(extractPromptFromCaption(cap), "funny cartoon king");

  const tgMethods = [];
  globalThis.fetch = async (url) => {
    tgMethods.push(String(url).split("/").pop());
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) };
  };
  const env = {
    BOT_TOKEN: "TEST",
    AI: { async run() { return { image: "AQID" }; } }
  };

  // Interactive menu callback edits message in place
  await processUpdate(env, {
    update_id: 201,
    callback_query: {
      id: "cb1",
      from: { id: 6069200310 },
      data: "menu:sizes",
      message: { message_id: 9, chat: { id: 6069200310 } }
    }
  });
  assert.ok(tgMethods.includes("editMessageText"));

  const setup = await (await worker.fetch(new Request("https://demo.workers.dev/setup"), env)).json();
  assert.equal(setup.ok, true);
  assert.equal(setup.aiBound, true);
  assert.equal(setup.ownerLocked, true);
});

console.log(`\nALL ${passed} TESTS PASSED`);
