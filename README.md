# Model Presets · v0.6.1

Local GUI plugin for OpenCode Desktop. It uses the `plugin.toml` GUI contract and reads the active server's model catalog without sending prompts.

## Install

Developed and used on macOS. Workflow subagent rules read from the stable Desktop build's `~/Library/Application Support/` folder, so that part is macOS only.

1. Clone this repository.
2. Add the folder's absolute path to the `plugins` array in `~/.config/opencode/opencode.jsonc`.
3. In **Settings → Extensions → Plugins**, enable **Model Presets** if Desktop asks for approval.

A new installation starts with the author's example presets (Low, Medium, High and Free, from `migrated-presets.js`). Edit or delete them, or change that file before first launch.

## Use

- **Settings → Model Presets → Add provider** creates a group for any available provider, including OpenCode. Set each level to a model and reasoning variant. When all five are empty, `/api/model/default` is used only if the project default belongs to that provider, with model-default reasoning. Otherwise the selection stays unchanged. Old manual Default slots and standalone Max presets are retained in storage but inactive. Models can still use `max` reasoning.
- Bind **Switch to …** and **Low / Medium / High / XHigh / Ultra** under **Settings → Shortcuts → Model**. Switching keeps the requested level, searching outward (higher first on ties). The last provider and requested level persist. Initially the plugin matches the composer or uses the first group and Medium. A missing group configuration or unavailable model leaves the composer unchanged.
- On upgrade the first model preset named after each level becomes a shared shortcut with its existing command ID. Other presets (including Free) remain standalone. **Model Presets: Save current selection** saves a standalone preset.
- **Daily → Edit** changes the model and reasoning level for the next Raycast **New OpenCode Chat**. Daily starts at GPT-6.1 Terra / Medium. A Raycast launcher script (not included in this repository) reads `daily-chat.json` from the stable Desktop plugin data directory on each run, or uses the bundled `daily-default.json` before the first edit.
- **Add reasoning preset** saves a level for whichever model is selected. Level `1` is that model's lowest explicit level, followed by `2`, `3`, and so on. `Default` is excluded. If the model lacks the requested level, the shortcut does nothing.
- **Settings → Shortcuts → Model** assigns a key to each `Model Presets: <name>` command. The keys work in a new draft or existing session.

Applying a preset also updates Desktop's recent-model and reasoning preferences. New drafts still follow Desktop's configured defaults and agent model rules.

## Workflow subagents

Desktop publishes the five slots (level, provider, model ID, display name and reasoning) to `subagent-presets.json` on the same Mac. After `development-workflow` loads, the main agent sees the latest list when reading its planning or delegation guide or `round-scope.md`. The list adds input tokens to that tool result, without an extra model call. Unchanged lists are suppressed until compaction, plugin reload or cache eviction. The server independently checks explicit assignments and each primary child request, including inherited selections and resumed work. Main sessions and forks are excluded from enforcement.

An allowed pair stays unchanged. Otherwise the same model's closest configured reasoning level wins (ties in slot order); if the model is absent, the first configured slot wins. A provider with no slots is unrestricted. Daily, Free and standalone presets do not grant access. Actual reasoning cost may change with the selected preset. Existing sessions that loaded the skill before plugin installation need to load it again.

`migrated-presets.js` initializes the new store with the four presets from the previous installation and their original command IDs. Subsequent edits are saved in the new Desktop store. The legacy `.cjs` entry is retained for reference.

Run `node --test tests/desktop.test.cjs` to exercise the current plugin with a mock host. `tests/model-presets.test.cjs` covers the legacy entry.

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).
