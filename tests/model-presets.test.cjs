'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '..', 'gui-experimental.cjs'), 'utf8');

function harness({ items = [], model, reject = () => false, failDefault = false, catalog = [] } = {}) {
  let current = model;
  const calls = [], toasts = [], registrations = [], keyed = [], responses = [];
  const runKeyed = () => {
    for (const k of keyed) {
      const next = k.source();
      if (k.last === next) continue;
      for (const r of registrations) if (r.owner === k) r.active = false;
      k.last = next; owner = k; k.fn(next); owner = undefined;
    }
  };
  let owner;
  const store = { value: { items: structuredClone(items) }, update(fn) { fn(this.value); runKeyed(); } };
  const composer = { model: () => current, setModel(target) {
    calls.push(['model', structuredClone(target)]);
    if (reject(target)) return false;
    current = { ...target, variant: target.variant === undefined ? 'medium' : target.variant };
    return true;
  }, setVariant(v) { calls.push(['variant', v]); if (failDefault) return false; current = { ...current, variant: v }; return true; } };
  const schema = { String: {}, Struct: x => x, Array: x => [x] };
  const gui = { Plugin: { define: x => x }, Store: { global: (schema, value) => ({ schema, value }) }, Command: 'command', SettingsPage: 'page', createKeyed(source, fn) { keyed.push({ source, fn }); runKeyed(); } };
  const solid = { createComponent: (fn, props) => fn(props), For: props => props.each.map(props.children), Show: props => props.when ? props.children : undefined, createSignal(v) { return [() => v, next => { v = next; }]; } };
  const host = { id: 'local-model-presets', signal: { aborted: false }, stores: { presets: store }, ui: new Proxy({}, { get: (_, type) => props => ({ type, props }) }),
    client: { model: { list: async () => ({ data: catalog }) } },
    sessions: { current: () => undefined }, screen: { current: () => ({ composer }) },
    toast: { show(opts) { toasts.push(opts); return { dismiss() {} }; } },
    dialogs: { prompt: async () => responses.shift(), select: async () => responses.shift(), confirm: async () => responses.shift() },
    layout: { settings() {} }, keybinds: { keybind: () => [] },
    add(type, item) { registrations.push({ type, item, owner, active: true }); }
  };
  const sandbox = { exports: {}, require: name => ({ '@opencode/plugin/gui': gui, effect: { Schema: schema }, 'solid-js': solid })[name] };
  vm.runInNewContext(code + '\nexports.test = { catalogModels, applyPreset };', sandbox);
  const { catalogModels, applyPreset } = sandbox.exports.test;
  sandbox.exports.default.setup(host);
  const commands = () => registrations.filter(r => r.active && r.type === 'command').map(r => typeof r.item === 'function' ? r.item() : r.item).filter(Boolean);
  const page = () => registrations.find(r => r.type === 'page').item.render();
  const rows = () => page().props.children.props.children[1];
  return { host, store, composer, calls, toasts, responses, catalogModels, applyPreset, commands, page, rows, current: () => current };
}
const p = { id: 'one', name: 'Deep', providerID: 'openai', modelID: 'gpt-test', modelName: 'GPT Test', variant: 'high' };
const initial = { providerID: 'other', modelID: 'old', variant: 'low' };
test('catalog filters disabled models, deduplicates and reads variant ids', () => {
  const h = harness();
  const m = { id: 'gpt', providerID: 'openai', name: 'GPT', enabled: true, variants: [{ id: 'high' }, { id: 'low' }] };
  const result = h.catalogModels({ data: [m, m, { ...m, id: 'bad', enabled: false }] });
  assert.equal(result.length, 1); assert.equal(result[0].variants.join(','), 'high,low');
});
test('exact model and reasoning are set in one call', () => {
  const h = harness({ model: initial, items: [p] });
  h.commands().find(c => c.id === 'apply-one').run();
  assert.deepEqual(h.current(), { providerID: 'openai', modelID: 'gpt-test', variant: 'high' });
  assert.equal(h.calls.length, 1); assert.equal(h.toasts.at(-1).variant, 'success');
});
test('unavailable combination leaves current model unchanged', () => {
  const h = harness({ model: initial, items: [p], reject: () => true });
  h.commands().find(c => c.id === 'apply-one').run();
  assert.deepEqual(h.current(), initial); assert.equal(h.toasts.at(-1).variant, 'error');
});
test('default clears remembered reasoning variant', () => {
  const h = harness({ model: initial });
  assert.equal(h.applyPreset(h.composer, { ...p, variant: '' }).ok, true);
  assert.equal(h.current().variant, undefined);
});
test('failed default resets previous selection when possible', () => {
  const h = harness({ model: initial, failDefault: true });
  assert.equal(h.applyPreset(h.composer, { ...p, variant: '' }).ok, false);
  assert.deepEqual(h.current(), initial);
});
test('no active or initialized composer never changes a model', () => {
  const h = harness();
  assert.equal(h.applyPreset(undefined, p).ok, false);
  assert.equal(h.applyPreset(h.composer, p).ok, false);
  assert.equal(h.calls.length, 0);
});
test('capture registers a command and persists exact current selection', async () => {
  const h = harness({ model: initial }); h.responses.push('Quick');
  await h.commands().find(c => c.id === 'capture').run();
  assert.equal(h.store.value.items[0].name, 'Quick');
  assert.equal(h.store.value.items[0].variant, 'low');
  assert.equal(h.commands().filter(c => c.id.startsWith('apply-')).length, 1);
});
test('capture cancellation makes no changes', async () => {
  const h = harness({ model: initial });
  await h.commands().find(c => c.id === 'capture').run();
  assert.equal(h.store.value.items.length, 0);
});
test('add through settings, edit preserves id, delete unregisters command', async () => {
  const catalog = [{ id: 'gpt-test', providerID: 'openai', name: 'GPT Test', variants: [{ id: 'high' }, { id: 'low' }] }];
  const h = harness({ model: initial, catalog });
  const key = JSON.stringify(['openai', 'gpt-test']);
  h.responses.push(key, 'high', 'Deep');
  await h.page().props.actions.props.onClick();
  const id = h.store.value.items[0].id;
  assert.equal(h.store.value.items[0].variant, 'high');
  h.responses.push(key, 'low', 'Quick');
  await h.rows()[0].props.children[0].props.onClick();
  assert.equal(h.store.value.items[0].id, id);
  assert.equal(h.store.value.items[0].name, 'Quick');
  assert.equal(h.commands().find(c => c.id === 'apply-'+id).title, 'Model Presets: Quick');
  h.responses.push(false);
  await h.rows()[0].props.children[1].props.onClick();
  assert.equal(h.store.value.items.length, 1);
  h.responses.push(true);
  await h.rows()[0].props.children[1].props.onClick();
  assert.equal(h.store.value.items.length, 0);
  assert.equal(h.commands().find(c => c.id === 'apply-'+id), undefined);
});
test('settings default option is stored explicitly', async () => {
  const h = harness({ model: initial, catalog: [{ id: 'gpt-test', providerID: 'openai', name: 'GPT Test', variants: [{ id: 'high' }] }] });
  h.responses.push(JSON.stringify(['openai', 'gpt-test']), '@default', 'Default');
  await h.page().props.actions.props.onClick();
  assert.equal(h.store.value.items[0].variant, '');
});
