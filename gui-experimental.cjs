'use strict';
const { Plugin, Store } = require('@opencode/plugin/gui');
const { Schema } = require('effect');

const Preset = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  providerID: Schema.String,
  modelID: Schema.String,
  modelName: Schema.String,
  variant: Schema.String
});

function catalogModels(response) {
  const raw = Array.isArray(response) ? response : response?.data;
  if (!Array.isArray(raw)) throw new Error('Unrecognized model catalog');
  const seen = new Set();
  const list = [];
  for (const m of raw) {
    if (!m || m.enabled === false || typeof m.providerID !== 'string' || typeof m.id !== 'string') continue;
    const key = JSON.stringify([m.providerID, m.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const variants = Array.isArray(m.variants) ? m.variants.map(v => typeof v === 'string' ? v : v?.id) : Object.keys(m.variants || {});
    list.push({ key, providerID: m.providerID, modelID: m.id, modelName: typeof m.name === 'string' ? m.name : m.id, variants: [...new Set(variants.filter(v => typeof v === 'string' && v))] });
  }
  return list.sort((a, b) => a.modelName.localeCompare(b.modelName) || a.providerID.localeCompare(b.providerID));
}

function describe(p) {
  return `${p.modelName} · ${p.variant || 'Default'} · ${p.providerID}`;
}

function applyPreset(composer, preset) {
  if (!composer) return { ok: false, reason: 'Open a session first.' };
  const before = composer.model();
  if (!before) return { ok: false, reason: 'The current model is not ready, or this is a subagent session.' };
  const target = { providerID: preset.providerID, modelID: preset.modelID };
  if (preset.variant) target.variant = preset.variant;
  if (!composer.setModel(target)) return { ok: false, reason: 'This model or reasoning level is unavailable in the current session.' };
  if (preset.variant || composer.model()?.variant === undefined) return { ok: true };
  if (composer.setVariant(undefined)) return { ok: true };
  const restored = composer.setModel(before) && (before.variant !== undefined || composer.setVariant(undefined));
  return { ok: false, reason: restored ? 'Could not select the default reasoning level. Previous selection restored.' : 'Could not select the default reasoning level or restore the previous selection. Check the model picker.' };
}

function setup(ctx) {
  const { Command, SettingsPage, createKeyed } = require('@opencode/plugin/gui');
  const { createComponent, For, Show, createSignal } = require('solid-js');
  const store = ctx.stores.presets;
  const ui = ctx.ui;
  const all = () => store.value.items;
  const find = id => all().find(p => p.id === id);
  const commandID = id => `apply-${id}`;
  const toast = (variant, title, description) => ctx.toast.show({ variant, title, description });
  const safe = fn => async () => {
    try { await fn(); }
    catch (_) { if (!ctx.signal.aborted) toast('error', 'Model Presets', 'The operation failed. Check that OpenCode is up to date and try again.'); }
  };
  const newID = () => {
    let id;
    do { id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12); } while (find(id));
    return id;
  };
  function save(p, existing) {
    if (ctx.signal.aborted) return;
    if (existing && !find(p.id)) { toast('error', 'Preset no longer exists'); return; }
    store.update(draft => {
      if (existing) draft.items = draft.items.map(item => item.id === p.id ? p : item);
      else draft.items = [...draft.items, p];
    });
    toast('success', existing ? 'Preset updated' : 'Preset added', p.name);
  }
  async function nameFor(value) {
    const name = await ctx.dialogs.prompt({ title: 'Preset name', value, placeholder: 'e.g. Deep', submit: 'Save' });
    return name?.trim() || undefined;
  }
  async function edit(existing) {
    const session = ctx.sessions.current();
    const client = session?.server.client || ctx.client;
    let models;
    const loading = toast('loading', 'Loading models…');
    try {
      const result = await client.model.list(session?.directory ? { location: { directory: session.directory } } : undefined, { signal: ctx.signal });
      models = catalogModels(result);
    } catch (_) {
      models = [];
    } finally { loading.dismiss(); }
    if (ctx.signal.aborted) return;
    const oldKey = existing && JSON.stringify([existing.providerID, existing.modelID]);
    if (existing && !models.some(m => m.key === oldKey)) {
      models.push({ key: oldKey, providerID: existing.providerID, modelID: existing.modelID, modelName: existing.modelName, variants: existing.variant ? [existing.variant] : [] });
    }
    if (!models.length) {
      toast('error', 'No models loaded', 'Open a session, select a model, then use “Model Presets: Save current selection” in the command palette.');
      return;
    }
    const key = await ctx.dialogs.select({ title: 'Choose model', placeholder: 'Search models', current: oldKey, options: models.map(m => ({ title: m.modelName, description: m.modelID, group: m.providerID, value: m.key })) });
    if (key === undefined || ctx.signal.aborted) return;
    const m = models.find(m => m.key === key);
    if (!m) return;
    const options = [{ title: 'Default', description: 'Use the model’s default reasoning level', value: '@default' }, ...m.variants.map(v => ({ title: v, value: v }))];
    const choice = m.variants.length ? await ctx.dialogs.select({ title: 'Choose reasoning level', options, current: key === oldKey ? (existing.variant || '@default') : '@default' }) : '@default';
    if (choice === undefined || ctx.signal.aborted) return;
    const variant = choice === '@default' ? '' : choice;
    const name = await nameFor(existing?.name || `${m.modelName} · ${variant || 'Default'}`);
    if (!name || ctx.signal.aborted) return;
    save({ id: existing?.id || newID(), name, providerID: m.providerID, modelID: m.modelID, modelName: m.modelName, variant }, !!existing);
  }
  async function capture() {
    const current = ctx.screen.current()?.composer.model();
    if (!current) { toast('error', 'No model selected', 'Open a normal session and select a model first.'); return; }
    const selection = { providerID: current.providerID, modelID: current.modelID, variant: current.variant || '' };
    const name = await nameFor(`${selection.modelID} · ${selection.variant || 'Default'}`);
    if (!name || ctx.signal.aborted) return;
    save({ id: newID(), name, modelName: selection.modelID, ...selection }, false);
  }
  async function remove(id) {
    const p = find(id);
    if (!p) return;
    const yes = await ctx.dialogs.confirm({ title: `Delete ${p.name}?`, description: 'This removes the preset, not the model or any session.', confirm: 'Delete', danger: true });
    if (!yes || ctx.signal.aborted) return;
    store.update(draft => { draft.items = draft.items.filter(item => item.id !== id); });
  }
  function apply(id) {
    const p = find(id);
    if (!p) return;
    try {
      const result = applyPreset(ctx.screen.current()?.composer, p);
      if (result.ok) toast('success', p.name, describe(p));
      else toast('error', 'Preset not applied', result.reason);
    } catch (_) { toast('error', 'Preset not applied', 'Check the current model in the model picker.'); }
  }
  createKeyed(() => JSON.stringify(all().map(p => p.id)), ids => {
    for (const id of JSON.parse(ids)) {
      ctx.add(Command, () => {
        const p = find(id);
        if (!p) return undefined;
        return { id: commandID(id), title: `Model Presets: ${p.name}`, description: describe(p), group: 'Model Presets', section: 'model', editable: true, run: () => apply(id) };
      });
    }
  });
  ctx.add(Command, { id: 'capture', title: 'Model Presets: Save current selection', group: 'Model Presets', section: 'model', run: safe(capture) });
  ctx.add(Command, { id: 'settings', title: 'Model Presets: Open settings', group: 'Model Presets', section: 'model', run: () => ctx.layout.settings('local-model-presets') });

  function Page() {
    const [busy, setBusy] = createSignal(false);
    const action = fn => safe(async () => {
      if (busy()) return;
      setBusy(true);
      try { await fn(); } finally { setBusy(false); }
    });
    const button = (label, onClick, variant = 'neutral') => createComponent(ui.Button, { size: 'small', variant, onClick, get disabled() { return busy(); }, children: label });
    const row = id => createComponent(ui.SettingsRow, {
      id: `preset-${id}`,
      get title() { return find(id)?.name || ''; },
      get description() { const p = find(id); if (!p) return ''; const keys = ctx.keybinds.keybind(`${ctx.id}.${commandID(id)}`); return `${describe(p)} · ${keys.length ? keys.join(' + ') : 'No shortcut assigned'}`; },
      get children() { return [button('Edit', action(() => { const p = find(id); return p ? edit({ ...p }) : undefined; })), button('Delete', action(() => remove(id)), 'ghost')]; }
    });
    return createComponent(ui.SettingsLayout, {
      title: 'Model Presets',
      description: 'Save model and reasoning combinations. Assign shortcuts in Settings → Shortcuts under Model. Each shortcut changes only the current session’s next prompt.',
      get actions() { return button('Add preset', action(() => edit(undefined)), 'contrast'); },
      get children() {
        return createComponent(ui.SettingsSection, {
          title: 'Presets',
          footer: 'To save the currently selected model and reasoning level, use “Model Presets: Save current selection” from the command palette while in a session.',
          get children() { return [createComponent(Show, { get when() { return all().length === 0; }, get children() { return createComponent(ui.SettingsRow, { title: 'No presets yet', description: 'Add a preset to assign a shortcut.' }); } }), createComponent(For, { get each() { return all().map(p => p.id); }, children: row })]; }
        });
      }
    });
  }
  ctx.add(SettingsPage, { id: 'local-model-presets', title: 'Model Presets', icon: 'server', get entries() { return all().map(p => ({ id: `preset-${p.id}`, title: p.name, keywords: 'model reasoning preset shortcut' })); }, render: () => createComponent(Page, {}) });
}

exports.default = Plugin.define({ stores: { presets: Store.global(Schema.Struct({ items: Schema.Array(Preset) }), { items: [] }) }, setup });
