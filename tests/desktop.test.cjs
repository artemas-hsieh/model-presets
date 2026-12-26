const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const seed = require("../migrated-presets.js");
const code = fs.readFileSync(path.join(__dirname, "../init.js"), "utf8");

function desktop({ active = true, available = true, saved, catalog = [], request, files = new Map(), writeFile } = {}) {
  const commands = new Map();
  const answers = [];
  const calls = [];
  const variants = [];
  const errors = [];
  const successes = [];
  const dialogs = [];
  const tasks = [];
  let items = saved;
  let onChange;
  let page;
  const store = {
    Memory(_name, initial) {
      let value = initial;
      let changed;
      return {
        Get: () => value,
        Set(next) { value = next; changed?.(); },
        Changed: { Connect(fn) { changed = fn; } },
      };
    },
    Value(_name, initial) {
      items ??= initial;
      return {
        Get: () => items,
        Set(value) {
          items = value;
          onChange?.(value);
        },
        Changed: { Connect(fn) { onChange = fn; } },
      };
    },
  };
  const selection = { providerId: "openai", modelId: "example", name: "Example", variant: "high" };
  let tabID = "first";
  const host = {
    id: "local-model-presets",
    services: {
      App: {
        ReadDataFileAsync: async name => files.get(name) ?? null,
        WriteDataFileAsync: async (name, content) => {
          if (writeFile && name === "daily-chat.json") return writeFile(name, content);
          files.set(name, content);
          return { ok: true };
        },
      },
      Commands: { Keybind: () => "alt+l" },
      Composer: {
        Active: () => active,
        Model: () => selection,
        Directory: () => "/project",
        SetModel(providerId, modelId, variant) {
          calls.push([providerId, modelId, variant]);
          Object.assign(selection, { providerId, modelId, variant: variant === "default" ? undefined : variant });
        },
        SetVariant(variant) {
          variants.push(variant);
          selection.variant = variant;
          return true;
        },
      },
      Dialog: {
        PromptAsync: async options => { dialogs.push(options); return answers.shift(); },
        SelectAsync: async options => { dialogs.push(options); return answers.shift(); },
        ConfirmAsync: async options => { dialogs.push(options); return answers.shift(); },
      },
      Layout: {},
      Models: { List: () => available ? [...seed.items, ...catalog].map(p => ({ providerId: p.providerID, modelId: p.modelID || p.id })) : [] },
      Server: { RequestAsync: request || (async () => ({ ok: true, json: { data: catalog } })) },
      Store: store,
      Tabs: { List: () => [{ id: tabID, active: true }] },
      Toast: {
        Error: (...args) => errors.push(args),
        Success: (...args) => successes.push(args),
      },
    },
    AddCommand(command) {
      assert.equal(commands.has(command.id), false);
      commands.set(command.id, command);
      return { Withdraw: () => commands.delete(command.id) };
    },
    AddSettingsPage(spec) { page = spec; },
  };
  const ui = new Proxy({}, { get: () => (props, children) => ({ props, children }) });
  const modules = {
    "@opencode/plugin": { defineWindow: setup => setup(host) },
    "@opencode/ui": ui,
    "./migrated-presets": seed,
    "./daily-default.json": require("../daily-default.json"),
  };
  const task = { wait: async () => {}, spawn: run => tasks.push(run()) };
  vm.runInNewContext(code, { module: {}, require: name => modules[name], console, task });
  const view = { Handler: handler => handler };
  const rows = () => page.render(view).children;
  const firstUserRow = () => rows().find(row => row.props.id !== "preset-daily-chat");
  return {
    commands, answers, calls, dialogs, errors, successes, variants, selection,
    switchTab: id => { tabID = id; },
    items: () => items.items,
    saved: () => items,
    titles: () => rows().map(r => r.props.title),
    run: title => [...commands.values()].find(c => c.title === `Model Presets: ${title}`).run(),
    provider: () => page.renderActions(view).children[2].props.onPress(),
    press: (title, label) => {
      const row = rows().findLast(r => r.props.title === title);
      return (row.children.children || [row.children]).find(b => b.props.text === label).props.onPress();
    },
    add: () => page.renderActions(view).children[1].props.onPress(),
    addReasoning: () => page.renderActions(view).children[0].props.onPress(),
    firstRow: () => firstUserRow().props,
    ready: () => Promise.all(tasks),
    dailyRow: () => rows().find(row => row.props.id === "preset-daily-chat"),
    row: () => firstUserRow().children.children,
  };
}

test("publishes the five slots only and removes the restriction after the last clear", async () => {
  const files = new Map();
  const old = { ...seed.items[1], variant: "max" };
  const saved = { items: [seed.items[3]], shortcuts: {}, groups: [
    { id: "opencode", slots: {} },
    { id: "openai", slots: { "X High": old, Default: seed.items[0] } },
  ] };
  const app = desktop({ files, saved });
  const published = () => JSON.parse(files.get("subagent-presets.json"));
  await app.ready();
  assert.deepEqual(published(), [{ providerID: "openai", level: "XHigh", id: old.modelID,
    name: old.modelName, variant: "max" }]);
  await app.press("XHigh", "Clear");
  await app.ready();
  assert.deepEqual(published(), []);
});

test("provider commands share migrated keys, remember the requested level and never toast on success", async () => {
  const catalog = [{ providerID: "custom/vendor", id: "model", variants: [{ id: "low" }] }];
  const app = desktop({ catalog });
  app.answers.push("custom/vendor");
  await app.provider();
  app.answers.push(JSON.stringify(["custom/vendor", "model"]), "low");
  await app.press("Medium", "Set");
  assert.equal(app.dialogs.at(-2).options.length, 1);
  await app.run("High");
  await app.run("Switch to custom/vendor");
  assert.deepEqual(app.calls.at(-1), ["custom/vendor", "model", "low"]);
  assert.deepEqual(app.successes, []);
  assert.deepEqual(app.errors, []);
  const reopened = desktop({ saved: app.saved(), catalog });
  await reopened.run("Switch to OpenAI");
  assert.equal(reopened.calls.at(-1)[1], seed.items[2].modelID);
  await reopened.run("Switch to custom/vendor");
  await reopened.commands.get(`apply-${seed.items[0].id}`).run();
  assert.deepEqual(reopened.calls.at(-1), ["custom/vendor", "model", "low"]);
  const restored = desktop({ saved: reopened.saved(), catalog });
  await restored.run("Ultra");
  assert.equal(restored.calls[0][0], "custom/vendor");
  restored.answers.push(true);
  await restored.press("custom/vendor", "Remove group");
  assert.equal(restored.saved().activeProvider, null);
  assert.equal(restored.saved().groups.length, 1);
});

test("all 160 sparse level combinations prefer closer levels, higher on ties, then provider default", async () => {
  const levels = ["Low", "Medium", "High", "X High", "Ultra"];
  const catalog = [...levels, "Default"].map(id => ({ providerID: "opencode", id }));
  for (let mask = 0; mask < 32; mask++) {
    const enabled = levels.filter((_, i) => mask & (1 << i));
    const slots = Object.fromEntries([...enabled, "Default"].map(id =>
      [id, { id, providerID: "opencode", modelID: id, variant: "" }]));
    const app = desktop({ catalog, saved: { items: [], groups: [{ id: "opencode", slots }], shortcuts: {} },
      request: async () => ({ ok: true, json: { data: catalog.at(-1) } }) });
    for (const [i, level] of levels.entries()) {
      const score = name => Math.abs(levels.indexOf(name) - i) * 10 - levels.indexOf(name);
      const expected = [...enabled].sort((a, b) => score(a) - score(b))[0] || "Default";
      await app.run(level.replace(" ", ""));
      assert.deepEqual(app.calls.at(-1), ["opencode", expected, "default"]);
    }
  }
});

test("empty OpenCode group uses only a matching project default and leaves Free independent", async () => {
  const free = seed.items[3];
  let providerID = "openai";
  const requests = [];
  const app = desktop({ saved: { items: [free] }, request: async (...args) => {
    requests.push(args);
    return { ok: true, json: { data: { providerID, id: free.modelID } } };
  } });
  app.answers.push("opencode");
  await app.provider();
  assert.equal(app.titles().includes("Default"), false);
  await app.run("Switch to OpenCode");
  assert.equal(app.calls.length, 0);
  assert.equal(app.saved().activeProvider, undefined);
  assert.equal(requests[0][1], "/api/model/default");
  assert.equal(requests[0][3].directory, "/project");
  providerID = "opencode";
  await app.run("Switch to OpenCode");
  assert.deepEqual(app.calls[0], ["opencode", free.modelID, "default"]);
  assert.deepEqual(app.variants, ["default"]);
  await app.run("Free");
  assert.equal(app.calls[1][2], free.variant);
});

test("retired Max and manual Default are inactive; max reasoning remains usable", async () => {
  const old = { ...seed.items[0], name: "Max" };
  const ultra = { ...seed.items[2], name: "Ultra", variant: "max" };
  const app = desktop({ saved: { items: [old, ultra] } });
  assert.equal(app.commands.has(`apply-${old.id}`), false);
  assert.equal(app.titles().includes("Max"), false);
  await app.run("Ultra");
  assert.deepEqual(app.variants, ["max"]);
  assert.equal(app.saved().items[0], old);
  const legacy = desktop({ saved: { groups: [{ id: "openai", slots: { Default: old } }], items: [], shortcuts: {} } });
  await legacy.run("Low");
  assert.equal(legacy.calls.length, 0);
});

test("late project defaults cannot overwrite another shortcut or tab", async () => {
  let resolve;
  const app = desktop({ request: () => new Promise(done => { resolve = done; }) });
  app.answers.push("opencode");
  await app.provider();
  const response = { ok: true, json: { data: { providerID: "opencode", id: seed.items[3].modelID } } };
  const pending = app.run("Switch to OpenCode");
  await app.run("High");
  resolve(response);
  await pending;
  const next = app.run("Switch to OpenCode");
  app.switchTab("other");
  resolve(response);
  await next;
  assert.equal(app.calls.length, 1);
  assert.equal(app.saved().activeProvider, "openai");
});

test("editing Daily publishes the model for the next Chat and survives reopening settings", async () => {
  const files = new Map();
  const catalog = [{ providerID: "openai", id: "gpt-6.2-sol", name: "GPT-6.2 Sol", variants: [{ id: "high" }] }];
  const app = desktop({ files, catalog });
  await app.ready();
  assert.match(app.dailyRow().props.description, /GPT-6.1 Terra.*medium/);
  assert.equal(app.dailyRow().children.children.length, 1);
  app.answers.push(JSON.stringify(["openai", "gpt-6.2-sol"]), "high");
  await app.dailyRow().children.children[0].props.onPress();
  assert.deepEqual(JSON.parse(files.get("daily-chat.json")), {
    providerID: "openai", modelID: "gpt-6.2-sol", modelName: "GPT-6.2 Sol", variant: "high",
  });
  assert.deepEqual([...Object.values(app.saved().groups[0].slots), ...app.items()], seed.items);
  const reopened = desktop({ files });
  await reopened.ready();
  assert.match(reopened.dailyRow().props.description, /GPT-6.2 Sol.*high/);
  assert.equal(reopened.commands.get("apply-daily-chat").title, "Model Presets: Daily");
});

test("a failed Daily save leaves the displayed preset unchanged and can be retried", async () => {
  let writable = false;
  const app = desktop({
    catalog: [{ providerID: "openai", id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }],
    writeFile: async () => ({ ok: writable }),
  });
  await app.ready();
  app.answers.push(JSON.stringify(["openai", "gpt-6.2-sol"]));
  await app.dailyRow().children.children[0].props.onPress();
  assert.match(app.dailyRow().props.description, /GPT-6.1 Terra.*medium/);
  assert.match(app.errors[0][1], /Could not save Daily/);
  assert.equal(app.successes.length, 0);

  writable = true;
  app.answers.push(JSON.stringify(["openai", "gpt-6.2-sol"]));
  await app.dailyRow().children.children[0].props.onPress();
  assert.match(app.dailyRow().props.description, /GPT-6.2 Sol.*Model default/);
});

test("all migrated preset commands remain editable and save their reasoning preference", async () => {
  const app = desktop();
  for (const preset of seed.items) {
    const command = app.commands.get(`apply-${preset.id}`);
    assert.equal(command.title, `Model Presets: ${preset.name}`);
    assert.equal(command.section, "model");
    assert.equal(command.editable, true);
    await command.run();
  }
  assert.deepEqual(app.calls, seed.items.map(p => [p.providerID, p.modelID, p.variant]));
  assert.deepEqual(app.variants, seed.items.map(p => p.variant));
});

test("default effort also replaces the remembered reasoning preference", async () => {
  const preset = { ...seed.items[0], variant: "" };
  const draft = desktop({ saved: { items: [preset] } });
  await draft.commands.get(`apply-${preset.id}`).run();
  assert.deepEqual(draft.calls, [[preset.providerID, preset.modelID, "default"]]);
  assert.deepEqual(draft.variants, ["default"]);
});

test("a model preset does not save its effort after switching tabs", async () => {
  const preset = seed.items[0];
  const app = desktop();
  const applying = app.commands.get(`apply-${preset.id}`).run();
  app.switchTab("second");
  await applying;
  assert.deepEqual(app.variants, []);
});

test("apply declines outside a composer and reports unavailable models", () => {
  const id = `apply-${seed.items[0].id}`;
  const inactive = desktop({ active: false });
  assert.equal(inactive.commands.get(id).run(), false);
  assert.equal(inactive.calls.length, 0);
  const unavailable = desktop({ available: false });
  unavailable.commands.get(id).run();
  assert.equal(unavailable.calls.length, 0);
  assert.equal(unavailable.errors.length, 1);
});

test("editing retains the standalone command ID and a deleted preset is not restored from the migration", async () => {
  const preset = { ...seed.items[0], name: "Standalone" };
  const app = desktop({ saved: { items: [preset] }, catalog: [{ providerID: "openai", id: "gpt-5.6-luna", name: "Luna", variants: [{ id: "high" }] }] });
  const id = `apply-${preset.id}`;
  app.answers.push(JSON.stringify([preset.providerID, preset.modelID]), "high", "Updated");
  await app.row()[0].props.onPress();
  assert.equal(app.commands.get(id).title, "Model Presets: Updated");
  assert.equal(app.items()[0].variant, "high");
  app.answers.push(true);
  await app.row()[1].props.onPress();
  assert.equal(app.commands.has(id), false);
  assert.equal(desktop({ saved: { items: app.items() } }).commands.has(id), false);
});

test("save selection and add from the model catalog register new shortcuts", async () => {
  const app = desktop({ saved: { items: [] }, catalog: [{ providerID: "openai", id: "example", name: "Example" }] });
  app.answers.push("Captured");
  await app.commands.get("capture").run();
  app.answers.push(JSON.stringify(["openai", "example"]), "Added");
  await app.add();
  assert.equal(app.items()[0].variant, "high");
  assert.equal(app.items()[1].variant, "");
  for (const preset of app.items()) {
    assert.equal(app.commands.get(`apply-${preset.id}`).title, `Model Presets: ${preset.name}`);
  }
});

test("empty state, save feedback, and cancelled delete explain the outcome", async () => {
  const app = desktop({ saved: { items: [] } });
  assert.equal(app.firstRow().title, "No presets yet");
  app.answers.push(" ");
  await app.commands.get("capture").run();
  assert.equal(app.items().length, 0);
  assert.match(app.errors[0][1], /Enter a name/);

  app.answers.push("Quick");
  await app.commands.get("capture").run();
  assert.deepEqual(app.successes, [["Preset saved", "Quick"]]);
  assert.match(app.firstRow().description, /Reasoning: high.*Shortcut: alt\+l/);

  app.answers.push(false);
  await app.row()[1].props.onPress();
  assert.equal(app.dialogs.at(-1).destructive, true);
  assert.equal(app.items().length, 1);
  assert.equal(app.successes.length, 1);
});

test("catalog connection failures differ from an empty catalog and preserve offline editing", async () => {
  const offline = desktop({ saved: { items: [{ ...seed.items[0], name: "Standalone" }] }, request: async () => ({ ok: false }) });
  await offline.add();
  assert.match(offline.errors[0][1], /server connection/);
  const preset = seed.items[0];
  offline.answers.push(JSON.stringify([preset.providerID, preset.modelID]), preset.variant, "Renamed");
  await offline.row()[0].props.onPress();
  assert.equal(offline.items()[0].name, "Renamed");

  const empty = desktop();
  await empty.add();
  assert.match(empty.errors[0][1], /Connect a model provider/);
});

test("reasoning presets are editable and map ranks to the active model without switching models", async () => {
  const model = (id, variants) => ({
    providerID: "openai", id, variants: variants.map(id => ({ id })),
  });
  const app = desktop({
    saved: { items: [] },
    catalog: [
      model("example", ["high", "default", "low", "medium", "low"]),
      model("other", ["max", "minimal"]),
    ],
  });
  app.answers.push("0");
  await app.addReasoning();
  assert.equal(app.items().length, 0);

  app.answers.push("1", "Quick");
  await app.addReasoning();
  const id = `apply-${app.items()[0].id}`;
  assert.equal(app.commands.get(id).section, "model");
  assert.equal(app.commands.get(id).editable, true);
  assert.equal(app.errors.length, 1);
  app.errors.length = 0;
  await app.commands.get(id).run();
  app.selection.modelId = "other";
  await app.commands.get(id).run();
  assert.deepEqual(app.variants, ["low", "minimal"]);
  assert.deepEqual(app.calls, [["openai", "example", "low"], ["openai", "other", "minimal"]]);

  app.answers.push("3", "Detailed");
  await app.row()[0].props.onPress();
  assert.equal(app.commands.get(id).title, "Model Presets: Detailed");
  await app.commands.get(id).run();
  assert.deepEqual(app.variants, ["low", "minimal"]);
  assert.deepEqual(app.errors, []);
});

test("a reasoning shortcut saves its level even when the composer already displays it", async () => {
  const app = desktop({
    saved: { items: [{ id: "same", name: "High", rank: 1 }] },
    catalog: [{ providerID: "openai", id: "example", variants: [{ id: "high" }] }],
  });
  await app.commands.get("apply-same").run();
  assert.deepEqual(app.variants, ["high"]);
});

test("a pending reasoning lookup does not apply to another tab or override a newer shortcut", async () => {
  const pending = [];
  const app = desktop({
    saved: { items: [{ id: "low", name: "Quick", rank: 1 }, { id: "medium", name: "Normal", rank: 2 }] },
    request: () => new Promise(resolve => pending.push(resolve)),
  });
  const response = { ok: true, json: { data: [
    { providerID: "openai", id: "example", variants: [{ id: "low" }, { id: "medium" }] },
  ] } };
  const low = app.commands.get("apply-low");
  const first = low.run();
  app.switchTab("second");
  pending.shift()(response);
  await first;
  assert.deepEqual(app.variants, []);

  const earlier = low.run();
  const later = app.commands.get("apply-medium").run();
  pending.pop()(response);
  pending.pop()(response);
  await Promise.all([later, earlier]);
  assert.deepEqual(app.variants, ["medium"]);
});
