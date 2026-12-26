const assert = require("node:assert/strict");
const test = require("node:test");
const server = import("../server.mjs");
const rules = [
  { providerID: "anthropic", id: "sonnet", variant: "high" },
  { providerID: "anthropic", id: "opus", variant: "high" },
];

async function fixture() {
  const hooks = {};
  const values = new Map();
  const hook = (name, run) => { hooks[name] = run; };
  let policy = rules;
  const ctx = {
    tool: { hook },
    storage: { get: key => values.get(key), set: (key, value) => values.set(key, value) },
    session: { hook, get: ({ sessionID }) => sessionID === "parent" ? {} :
      { parentID: "parent", fork: sessionID === "fork" ? {} : undefined } },
  };
  await (await server).install(ctx, async () => policy);
  return {
    load: (status = "completed") => hooks["execute.after"]({ tool: "skill", sessionID: "parent",
      status, input: { id: "development-workflow" } }),
    set: next => { policy = next; },
    compact: () => hooks.compaction({ sessionID: "parent" }),
    read: async (path, sessionID = "parent", content = "source") => {
      const event = { tool: "read", sessionID, status: "completed", input: { path }, result: { content } };
      await hooks["execute.after"](event);
      return event.result.content;
    },
    assign: async model => {
      const input = { model, prompt: "unchanged" };
      await hooks["execute.before"]({ tool: "subagent", sessionID: "parent", input });
      assert.equal(input.prompt, "unchanged");
      return input.model;
    },
    resolve: async (model, sessionID = "child", kind = "primary") => {
      const event = { model, kind, sessionID };
      await hooks["experimental.model.resolve"](event);
      return event.model;
    },
  };
}

test("main agent sees the current slot mapping on planning reads only, refreshed on change or compaction", async () => {
  const app = await fixture();
  const path = "/skills/development-workflow/references/planning.md";
  const scope = "/project/round-scope.md";
  const delegation = path.replace("planning", "delegation");
  assert.equal(await app.read(path), "source");
  await app.load();
  app.set([{ ...rules[0], level: "Low", name: "Claude Sonnet" }]);
  assert.equal(await app.read("unrelated.md"), "source");
  assert.equal(await app.read(path, "child"), "source");
  assert.match(await app.read(path), /Low.*Claude Sonnet.*anthropic\/sonnet#high/);
  assert.equal(await app.read(delegation), "source");
  app.set([{ ...rules[1], level: "XHigh", name: "Claude Opus" }]);
  const result = await app.read(scope, "parent", [{ type: "text", text: "original" }]);
  assert.equal(result[0].text, "original");
  assert.match(result[1].text, /XHigh.*Claude Opus.*anthropic\/opus#high/);
  assert.match(result[1].text, /預設等級,模型名稱,providerID\/modelID#模型思考等級/);
  assert.equal(await app.read(scope), "source");
  await app.compact();
  assert.match(await app.read(delegation), /anthropic\/opus#high/);
  app.set([]);
  assert.match(await app.read(scope), /已清空/);
  assert.equal(await app.read(scope), "source");
});

test("only workflow assignments are restricted, including nested model IDs and default reasoning", async () => {
  const app = await fixture();
  const low = "anthropic/sonnet#low";
  await app.load("error");
  assert.equal(await app.assign(low), low);
  await app.load();
  for (const choice of [low, "anthropic/sonnet#medium", "anthropic/sonnet", "anthropic/haiku"]) {
    assert.equal(await app.assign(choice), "anthropic/sonnet#high");
  }
  assert.equal(await app.assign("anthropic/opus#low"), "anthropic/opus#high");
  assert.equal(await app.assign("opencode/sonnet#low"), "opencode/sonnet#low");
  assert.equal(await app.assign(undefined), undefined);
  app.set([{ providerID: "anthropic", id: "vendor/custom", variant: "" }]);
  assert.equal(await app.assign(low), "anthropic/vendor/custom");
  app.set([]);
  assert.equal(await app.assign(low), low);
});

test("inherited models and resumed children respect changes without rerouting the main session", async () => {
  const app = await fixture();
  const model = { ...rules[1], variant: "medium" };
  assert.equal(await app.resolve(model), model);
  await app.load();
  assert.equal(await app.resolve(model, "parent"), model);
  assert.equal(await app.resolve(model, "fork"), model);
  assert.equal(await app.resolve(model, "child", "title"), model);
  assert.deepEqual(await app.resolve(model), rules[1]);
  app.set([rules[0]]);
  assert.deepEqual(await app.resolve(model), rules[0]);
  app.set([]);
  assert.equal(await app.resolve(model), model);
});
