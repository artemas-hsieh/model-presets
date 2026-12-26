const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const migratedPresets = require("./migrated-presets");
const dailyDefault = require("./daily-default.json");
const dailyID = "daily-chat";
const dailyFile = "daily-chat.json";
const levels = ["Low", "Medium", "High", "X High", "Ultra"];
// Keep the existing storage key and shortcut ID when displaying XHigh.
const levelLabel = level => level.replace(" ", "");
const isMax = name => name.trim().toLowerCase() === "max";
const providerName = id => new Map([["opencode", "OpenCode"], ["openai", "OpenAI"], ["anthropic", "Anthropic"]]).get(id) || id;
const providerCommand = id => `provider-${Array.from(id, c => c.codePointAt(0).toString(16)).join("-")}`;

function migrate(data) {
  if (data.groups) return data;
  const groups = [];
  const shortcuts = {};
  const items = [];
  for (const preset of data.items) {
    const level = levels.find(name => name.toLowerCase() === preset.name.toLowerCase());
    if (!level || !preset.providerID || shortcuts[level]) {
      items.push(preset);
      continue;
    }
    let group = groups.find(g => g.id === preset.providerID);
    if (!group) {
      group = { id: preset.providerID, slots: {} };
      groups.push(group);
    }
    group.slots[level] = preset;
    shortcuts[level] = preset.id;
  }
  return { ...data, items, groups, shortcuts };
}

function nearest(slots, level) {
  const index = levels.indexOf(level);
  for (let distance = 0; distance < levels.length; distance++) {
    const match = slots[levels[index + distance]] || slots[levels[index - distance]];
    if (match) return match;
  }
}

// Use the same low-to-high order as Desktop's model preset picker.
const effortOrder = ["none", "thinking", "minimal", "low", "medium", "high", "xhigh", "max"];

function reasoningScale(variants) {
  const supported = new Set(variants);
  supported.delete("default");
  const known = effortOrder.filter(level => supported.delete(level));
  return [...known, ...[...supported].sort()];
}

function modelKey(model) {
  return JSON.stringify([model.providerID, model.modelID]);
}

function catalogModels(data) {
  const models = new Map();
  for (const entry of data ?? []) {
    if (entry.enabled === false || !entry.providerID || !entry.id) continue;
    const model = {
      providerID: entry.providerID,
      modelID: entry.id,
      modelName: entry.name || entry.id,
      variants: (entry.variants ?? []).map(variant => variant.id).filter(Boolean),
    };
    if (!models.has(modelKey(model))) models.set(modelKey(model), model);
  }
  return [...models.values()].sort((a, b) =>
    a.providerID.localeCompare(b.providerID) || a.modelName.localeCompare(b.modelName));
}

function describe(preset) {
  if (preset.rank) return `Keeps the current model · Reasoning level ${preset.rank}`;
  return `${preset.modelName} (${preset.providerID}) · Reasoning: ${preset.variant || "Model default"}`;
}

module.exports = plugin.defineWindow(ctx => {
  const { App, Commands, Composer, Dialog, Layout, Models, Server, Store, Tabs, Toast } = ctx.services;
  const store = Store.Value("presets", migratedPresets);
  if (!store.Get().groups) store.Set(migrate(store.Get()));
  const update = changes => store.Set({ ...store.Get(), ...changes });
  const groups = () => store.Get().groups;
  const groupFor = id => groups().find(group => group.id === id);
  const levelID = level => store.Get().shortcuts[level] || `level-${level.toLowerCase().replace(" ", "-")}`;
  // The file is authoritative; this cache shares the live settings row across windows.
  const daily = Store.Memory("daily-chat", null);
  const commands = new Map();
  // Keep retired presets in storage so an upgrade does not destroy user settings.
  const items = () => store.Get().items.filter(item => !isMax(item.name));
  const dailyPreset = () => {
    const current = daily.Get();
    return current && { ...current.model, id: dailyID, name: "Daily" };
  };
  const find = id => id === dailyID ? dailyPreset() : items().find(preset => preset.id === id)
    || groups().flatMap(group => Object.values(group.slots)).find(preset => preset.id === id);
  const commandID = id => `apply-${id}`;
  const error = message => Toast.Error("Model Presets", message);
  const pageID = "local-model-presets";
  let busy = false;
  let latestApply = 0;

  async function loadDaily() {
    if (daily.Get()) return;
    let model = dailyDefault;
    try {
      const raw = await App.ReadDataFileAsync(dailyFile);
      if (raw != null) {
        const saved = JSON.parse(raw);
        if (!saved?.providerID || !saved.modelID || !saved.modelName || typeof saved.variant !== "string") {
          throw new Error("Invalid Daily preset");
        }
        model = saved;
      }
    } catch (failure) {
      console.error(failure);
      error("Could not read the Daily preset. Edit Daily to save a new selection.");
    }
    if (!daily.Get()) daily.Set({ model, saving: false });
  }

  async function saveDaily(model) {
    const current = daily.Get();
    if (current.saving) {
      error("Daily is already being saved in another window.");
      return;
    }
    daily.Set({ ...current, saving: true });
    let saved = current.model;
    try {
      const result = await App.WriteDataFileAsync(dailyFile, JSON.stringify(model));
      if (!result.ok) {
        error("Could not save Daily for New OpenCode Chat.");
        return;
      }
      saved = model;
    } finally {
      daily.Set({ model: saved, saving: false });
    }
    Toast.Success("Changes saved", "Daily · New OpenCode Chat");
  }

  function newID() {
    let id;
    do {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    } while (find(id));
    return id;
  }

  function save(preset, existing) {
    if (existing && !find(preset.id)) {
      error("This preset no longer exists.");
      return;
    }
    const saved = store.Get().items;
    update({ items: existing
      ? saved.map(item => item.id === preset.id ? preset : item)
      : [...saved, preset] });
    Toast.Success(existing ? "Changes saved" : "Preset saved", preset.name);
  }

  async function nameFor(initial, body, editing = false) {
    const input = await Dialog.PromptAsync({
      title: "Preset name",
      body,
      initial,
      confirmLabel: editing ? "Save changes" : "Save preset",
    });
    if (input == null) return;
    const name = input.trim();
    if (isMax(name)) {
      error("Max is retired. Use Ultra in the provider group or choose another name.");
      return;
    }
    if (!name) error("Enter a name to save the preset.");
    if (name.toLowerCase() === "daily") {
      error("Daily is reserved for New OpenCode Chat. Edit Daily in the preset list.");
      return;
    }
    return name;
  }

  async function configureProvider() {
    const ids = [...new Set(Models.List().map(model => model.providerId).filter(Boolean))].sort();
    const options = ids.filter(id => !groupFor(id)).map(value => ({ value, label: providerName(value) }));
    if (!options.length) return error("No other providers available. Connect a provider first.");
    const id = await Dialog.SelectAsync({ title: "Add provider", options });
    if (id && !groupFor(id)) update({ groups: [...groups(), { id, slots: {} }] });
  }

  function setSlot(id, level, preset) {
    const group = groupFor(id);
    if (!group) return;
    const slots = { ...group.slots };
    if (preset) slots[level] = preset;
    else delete slots[level];
    update({ groups: groups().map(g => g.id === id ? { id, slots } : g) });
  }

  async function removeGroup(id) {
    if (!await Dialog.ConfirmAsync({
      title: `Remove ${providerName(id)} presets?`,
      body: "Deletes this group and its provider shortcut command. Standalone presets are kept.",
      confirmLabel: "Remove group", destructive: true,
    })) return;
    update({ groups: groups().filter(g => g.id !== id),
      activeProvider: store.Get().activeProvider === id ? null : store.Get().activeProvider || null });
  }

  async function edit(existing, provider, level) {
    const isDaily = existing?.id === dailyID;
    const directory = Composer.Directory();
    const response = await Server.RequestAsync("GET", "/api/model", undefined, directory ? { directory } : undefined)
      .catch(() => null);
    if (!response?.ok && (!existing || isDaily)) {
      error("Could not load models. Check your server connection and try again.");
      return;
    }
    const models = catalogModels(response?.ok ? response.json?.data : [])
      .filter(model => !provider || model.providerID === provider);
    const previousKey = existing && modelKey(existing);
    if (existing && !isDaily && !models.some(model => modelKey(model) === previousKey)) {
      models.push({ ...existing, variants: [] });
    }
    if (!models.length) {
      error("No models are available in this project. Connect a model provider and try again.");
      return;
    }
    const key = await Dialog.SelectAsync({
      title: provider ? `${providerName(provider)} · ${levelLabel(level)}` : isDaily ? "Edit Daily · Choose a model" : existing ? "Edit model preset · Choose a model" : "New model preset · Choose a model",
      body: isDaily ? "Used by New OpenCode Chat." : response?.ok ? undefined : "Could not load other models. You can still edit this saved preset.",
      placeholder: "Search models",
      value: previousKey,
      options: models.map(model => ({
        value: modelKey(model), label: model.modelName, description: model.modelID, group: model.providerID,
      })),
    });
    const model = models.find(entry => modelKey(entry) === key);
    if (!model) return;
    const variants = new Set(model.variants.filter(variant => variant !== "default"));
    const previousVariant = key === previousKey ? existing.variant : "";
    if (previousVariant && previousVariant !== "default" && !isDaily) variants.add(previousVariant);
    const variant = variants.size ? await Dialog.SelectAsync({
      title: "Choose a reasoning level",
      body: model.modelName,
      value: variants.has(previousVariant) ? previousVariant : "@default",
      options: [
        { value: "@default", label: "Model default" },
        ...[...variants].map(value => ({ value, label: value })),
      ],
    }) : "@default";
    if (variant == null) return;
    const effort = variant === "@default" ? "" : variant;
    const selection = { providerID: model.providerID, modelID: model.modelID, modelName: model.modelName, variant: effort };
    if (isDaily) return saveDaily(selection);
    const preset = { id: existing?.id || newID(), ...selection };
    if (provider) return setSlot(provider, level, { ...preset, name: level });
    const name = await nameFor(existing?.name || `${model.modelName} · ${effort || "Model default"}`, describe(preset), Boolean(existing));
    if (name) save({ ...preset, name }, Boolean(existing));
  }

  async function editReasoning(existing) {
    const input = (await Dialog.PromptAsync({
      title: existing ? "Edit reasoning preset" : "New reasoning preset",
      body: "Keeps the current model. Enter 1 for its lowest explicit reasoning level, 2 for the next, and so on. The model default does not count.",
      initial: String(existing?.rank ?? 1),
      confirmLabel: "Next",
    }))?.trim();
    if (input == null) return;
    const rank = Number(input);
    if (!/^[1-9][0-9]*$/.test(input) || !Number.isSafeInteger(rank)) {
      error("Enter a positive whole number for the reasoning level.");
      return;
    }
    const name = await nameFor(existing?.name || `Reasoning level ${rank}`, describe({ rank }), Boolean(existing));
    if (!name) return;
    save({ id: existing?.id || newID(), name, rank }, Boolean(existing));
  }

  async function capture() {
    const model = Composer.Active() && Composer.Model();
    if (!model) {
      error("Open a session or new draft and select a model first.");
      return;
    }
    const variant = model.variant || "";
    const preset = {
      id: newID(), providerID: model.providerId,
      modelID: model.modelId, modelName: model.name, variant,
    };
    const name = await nameFor(`${model.name} · ${variant || "Model default"}`, describe(preset));
    if (name) save({ ...preset, name }, false);
  }

  async function remove(preset) {
    if (await Dialog.ConfirmAsync({
      title: `Delete “${preset.name}”?`,
      body: "This removes the preset and its shortcut command. Your current model selection stays the same.",
      confirmLabel: "Delete preset",
      destructive: true,
    })) {
      if (!find(preset.id)) return;
      update({ items: store.Get().items.filter(item => item.id !== preset.id) });
      Toast.Success("Preset deleted", preset.name);
    }
  }

  function activeTabID() {
    return Tabs.List().find(tab => tab.active)?.id;
  }

  async function applyReasoning(preset, attempt) {
    const model = Composer.Model();
    if (!model) return;
    const tab = activeTabID();
    const directory = Composer.Directory();
    const response = await Server.RequestAsync("GET", "/api/model", undefined, directory ? { directory } : undefined)
      .catch(() => null);
    if (attempt !== latestApply || find(preset.id)?.rank !== preset.rank ||
        !Composer.Active() || activeTabID() !== tab || Composer.Directory() !== directory) return;
    const current = Composer.Model();
    if (!current || current.providerId !== model.providerId || current.modelId !== model.modelId ||
        current.variant !== model.variant) return;

    const entry = response?.ok && response.json?.data?.find(entry =>
      entry.enabled !== false && entry.providerID === model.providerId && entry.id === model.modelId);
    if (!entry) {
      error("Could not load reasoning levels for the current model.");
      return;
    }
    const scale = reasoningScale((entry.variants ?? []).map(variant => variant.id).filter(Boolean));
    const variant = scale[preset.rank - 1];
    if (variant && Composer.SetVariant(variant)) {
      // Keep the same model and move it to the front of Desktop's recent models.
      Composer.SetModel(current.providerId, current.modelId, variant);
    }
  }

  async function applyModel(preset, attempt, automatic = false) {
    const tab = activeTabID();
    const directory = Composer.Directory();
    const variant = preset.variant || "default";
    Composer.SetModel(preset.providerID, preset.modelID, variant);

    // SetModel updates the composer and recent models on the next host poll,
    // but only SetVariant saves the reasoning preference for future drafts.
    await task.wait();
    const saved = automatic ? preset : find(preset.id);
    if (attempt !== latestApply || !saved || saved.providerID !== preset.providerID ||
        saved.modelID !== preset.modelID || saved.variant !== preset.variant ||
        !Composer.Active() || activeTabID() !== tab || Composer.Directory() !== directory) return;
    const model = Composer.Model();
    if (!model || model.providerId !== preset.providerID || model.modelId !== preset.modelID ||
        (variant !== "default" && model.variant !== variant)) return;
    Composer.SetVariant(variant);
  }

  function apply(id) {
    const preset = find(id);
    if (!preset || !Composer.Active()) return false;
    const attempt = ++latestApply;
    if (preset.rank) return applyReasoning(preset, attempt);
    if (!Models.List().some(model => model.providerId === preset.providerID && model.modelId === preset.modelID)) {
      error("This model is unavailable in the current project.");
      return;
    }
    return applyModel(preset, attempt);
  }

  async function applyDefault(id, target, attempt) {
    const tab = activeTabID();
    const directory = Composer.Directory();
    const before = Composer.Model();
    const response = await Server.RequestAsync("GET", "/api/model/default", undefined, directory ? { directory } : undefined)
      .catch(() => null);
    const current = Composer.Model();
    const group = groupFor(id);
    if (attempt !== latestApply || !Composer.Active() || activeTabID() !== tab ||
        Composer.Directory() !== directory || !group || nearest(group.slots, target) ||
        before?.providerId !== current?.providerId || before?.modelId !== current?.modelId ||
        before?.variant !== current?.variant) return;
    const model = response?.ok && response.json?.data;
    if (model?.providerID !== id || model.enabled === false ||
        !Models.List().some(m => m.providerId === id && m.modelId === model.id)) {
      return error(`No default model available for ${providerName(id)}. Set at least one level.`);
    }
    update({ activeProvider: id, level: target });
    return applyModel({ providerID: id, modelID: model.id, variant: "" }, attempt, true);
  }

  function switchPreset(provider, level) {
    if (!Composer.Active()) return false;
    const state = store.Get();
    const current = Composer.Model();
    const selected = groupFor(state.activeProvider) || groupFor(current?.providerId) || groups()[0];
    const group = provider ? groupFor(provider) : selected;
    if (!group) return error("Add a provider in Model Presets first.");
    const matching = levels.find(name => {
      const slot = selected?.slots[name];
      return slot && slot.providerID === current?.providerId && slot.modelID === current.modelId &&
        (slot.variant || "default") === (current.variant || "default");
    });
    const target = level || state.level || matching || "Medium";
    const preset = nearest(group.slots, target);
    if (!preset) return applyDefault(group.id, target, ++latestApply);
    if (!Models.List().some(m => m.providerId === group.id && m.modelId === preset.modelID)) {
      return error("This model is unavailable in the current project.");
    }
    // Remember the requested level across sparse groups, including rapid key presses.
    if (group.id !== state.activeProvider || target !== state.level) {
      update({ activeProvider: group.id, level: target });
    }
    return applyModel(preset, ++latestApply);
  }

  function syncCommands() {
    const current = new Map(items().map(preset => [preset.id, preset]));
    for (const level of levels) {
      const id = levelID(level);
      current.set(id, { id, name: levelLabel(level), description: "Use this level with the selected provider.",
        run: () => switchPreset(null, level) });
    }
    for (const group of groups()) {
      const id = providerCommand(group.id);
      current.set(id, { id, name: `Switch to ${providerName(group.id)}`, description: "Keep the requested level.",
        run: () => switchPreset(group.id) });
    }
    const preset = dailyPreset();
    if (preset) current.set(dailyID, preset);
    for (const [id, command] of commands) {
      const preset = current.get(id);
      if (preset && command.title === preset.name && command.description === (preset.description || describe(preset))) continue;
      command.handle.Withdraw();
      commands.delete(id);
    }
    for (const preset of current.values()) {
      if (commands.has(preset.id)) continue;
      const description = preset.description || describe(preset);
      const handle = ctx.AddCommand({
        id: commandID(preset.id),
        title: `Model Presets: ${preset.name}`,
        description,
        group: "Model Presets",
        section: "model",
        editable: true,
        run: preset.run || (() => apply(preset.id)),
      });
      commands.set(preset.id, { title: preset.name, description, handle });
    }
  }

  function action(run) {
    return async () => {
      if (busy) return;
      busy = true;
      try {
        await run();
      } catch (failure) {
        console.error(failure);
        error("Could not complete the preset action. Try again.");
      } finally {
        busy = false;
      }
    };
  }

  function button(view, text, run, variant = "neutral") {
    return ui.button({ text, size: "small", variant, onPress: view.Handler(action(run)) });
  }

  // Publish only the five provider slots, never prompt text or standalone presets.
  let published;
  let publishing = false;
  function publishPolicy() {
    if (publishing) return;
    publishing = true;
    task.spawn(async () => {
      try {
        for (;;) {
          const rules = groups().flatMap(group => levels.flatMap(level => {
            const slot = group.slots[level];
            if (!slot) return [];
            return [{ providerID: group.id, level: levelLabel(level), id: slot.modelID,
              name: slot.modelName, variant: slot.variant || "" }];
          }));
          const next = JSON.stringify(rules);
          if (published === next) break;
          const result = await App.WriteDataFileAsync("subagent-presets.json", next);
          if (!result.ok) throw new Error("Could not write subagent presets");
          published = next;
          // Re-read the latest settings if another edit arrived during the write.
        }
      } catch (failure) {
        console.error(failure);
        error("Subagent presets could not be synced. Reopen Model Presets before delegating.");
      } finally {
        publishing = false;
      }
    });
  }

  syncCommands();
  publishPolicy();
  store.Changed.Connect(() => { syncCommands(); publishPolicy(); });
  daily.Changed.Connect(syncCommands);
  task.spawn(loadDaily);
  ctx.AddCommand({
    id: "capture", title: "Model Presets: Save current selection",
    group: "Model Presets", section: "model", run: action(capture),
  });
  ctx.AddCommand({
    id: "settings", title: "Model Presets: Open settings",
    group: "Model Presets", section: "model", run: () => Layout.OpenSettings(pageID),
  });
  ctx.AddSettingsPage({
    id: pageID,
    title: "Model Presets",
    icon: "server",
    description: "Assign provider and shared level shortcuts in Settings → Shortcuts → Model. Missing levels use the nearest match, preferring higher levels in a tie.",
    renderActions: view => ui.row({ gap: 8 }, [
      button(view, "Add reasoning preset", () => editReasoning()),
      button(view, "Add model preset", () => edit()),
      button(view, "Add provider", configureProvider, "contrast"),
    ]),
    render: view => {
      const launcher = dailyPreset();
      const presets = launcher ? [launcher, ...items()] : items();
      const rows = presets.map(preset => {
        const isDaily = preset.id === dailyID;
        const keys = Commands.Keybind(`${ctx.id}.${commandID(preset.id)}`);
        const editButton = button(view, "Edit", () => {
          const current = find(preset.id);
          if (current) return current.rank ? editReasoning(current) : edit(current);
        });
        return ui.settingsRow({
          id: `preset-${preset.id}`,
          title: preset.name,
          description: `${isDaily ? "New OpenCode Chat · " : ""}${describe(preset)} · ${keys ? `Shortcut: ${keys}` : "No shortcut assigned"}`,
        }, ui.row({ gap: 8 }, isDaily
          ? [editButton]
          : [editButton, button(view, "Delete", () => remove(preset), "ghost")]));
      });
      if (!rows.length && !groups().length) {
        rows.push(ui.settingsRow({
          id: "presets-empty",
          title: "No presets yet",
          description: "Add a preset above, or use “Model Presets: Save current selection” from the command palette in a draft or session.",
        }));
      }
      const shortcut = id => Commands.Keybind(`${ctx.id}.${commandID(id)}`) || "No shortcut assigned";
      const providers = groups().flatMap(({ id, slots }) => {
        const name = providerName(id);
        const key = providerCommand(id);
        const header = ui.settingsRow({
          id: key, title: name, description: `Switch to ${name} · ${shortcut(key)}`,
        }, button(view, "Remove group", () => removeGroup(id), "ghost"));
        return [header, ...levels.map(level => {
          const slot = slots[level];
          const actions = [button(view, slot ? "Edit" : "Set", () => edit(slot, id, level))];
          if (slot) actions.push(button(view, "Clear", () => setSlot(id, level), "ghost"));
          const hint = shortcut(levelID(level));
          return ui.settingsRow({
            id: `${key}-${level.replace(" ", "-")}`, title: levelLabel(level),
            description: `${slot ? describe(slot) : "Not set"} · ${hint}`,
          }, ui.row({ gap: 8 }, actions));
        })];
      });
      return ui.settingsList({ title: "Presets" }, [...rows, ...providers]);
    },
  });
});
