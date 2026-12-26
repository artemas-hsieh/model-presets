# Model Presets · v0.6.1

English | [繁體中文](README.zh-TW.md)

Switch models and reasoning levels in OpenCode Desktop with one keystroke. Group them by provider into five levels (Low, Medium, High, XHigh, Ultra), assign shortcuts, and switch without sending a prompt.

## Requirements

- OpenCode Desktop 2.x with plugin GUI contract 1.22 (developed on 2.6.7). The GUI plugin API is experimental, so a later release may break it.
- At least one connected model provider.
- macOS. Other systems are untested, and the [workflow subagent rules](#workflow-subagents) only work on macOS with the stable Desktop build.

## Install

You don't need to download anything by hand. OpenCode fetches the plugin from GitHub.

With the `opencode` command line tool:

```sh
opencode plugin add github:artemas-hsieh/model-presets
```

Without it, add the plugin to `~/.config/opencode/opencode.jsonc` (your file may be named `opencode.json`). If the file already exists, keep your other settings and add only the entry to `plugins`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:artemas-hsieh/model-presets"]
}
```

Then, in OpenCode Desktop:

1. Open **Settings → Extensions → Plugins**. Approve and enable **Model Presets** if asked. If it isn't listed yet, wait for the download to finish or restart the app.
2. Open **Settings → Model Presets**. A new installation starts with the author's example presets (Low, Medium, High and Free). Edit or delete the ones that don't match your providers.
3. Click **Add provider**, then **Set** a model and reasoning level for the levels you want.
4. Open **Settings → Shortcuts**, find the `Model Presets:` commands under **Model**, and assign keys. None are assigned by default.
5. Open a session or a new draft and press a shortcut. The model in the composer changes.

### Update and remove

```sh
opencode plugin update github:artemas-hsieh/model-presets
opencode plugin remove github:artemas-hsieh/model-presets
```

Without the command line tool, remove the entry from `plugins` to uninstall.

## Features

- **Settings → Model Presets → Add provider** creates a group for any available provider, including OpenCode. Set each level to a model and reasoning variant. When all five are empty, `/api/model/default` is used only if the project default belongs to that provider, with model-default reasoning. Otherwise the selection stays unchanged. Old manual Default slots and standalone Max presets are retained in storage but inactive. Models can still use `max` reasoning.
- Bind **Switch to …** and **Low / Medium / High / XHigh / Ultra** under **Settings → Shortcuts → Model**. Switching keeps the requested level, searching outward (higher first on ties). The last provider and requested level persist. Initially the plugin matches the composer or uses the first group and Medium. A missing group configuration or unavailable model leaves the composer unchanged.
- When upgrading from an earlier version, the first model preset named after each level becomes a shared shortcut with its existing command ID. Other presets (including Free) remain standalone. **Model Presets: Save current selection** saves a standalone preset.
- **Daily → Edit** changes the model and reasoning level for the next Raycast **New OpenCode Chat**. Daily starts at GPT-6.1 Terra / Medium. A Raycast launcher script (not included in this repository) reads `daily-chat.json` from the stable Desktop plugin data directory on each run, or uses the bundled `daily-default.json` before the first edit.
- **Add reasoning preset** saves a level for whichever model is selected. Level `1` is that model's lowest explicit level, followed by `2`, `3`, and so on. `Default` is excluded. If the model lacks the requested level, the shortcut does nothing.
- **Settings → Shortcuts → Model** assigns a key to each `Model Presets: <name>` command. The keys work in a new draft or existing session.

Applying a preset also updates Desktop's recent-model and reasoning preferences. New drafts still follow Desktop's configured defaults and agent model rules.

## Workflow subagents

Desktop publishes the five slots (level, provider, model ID, display name and reasoning) to `subagent-presets.json` on the same Mac. After `development-workflow` loads, the main agent sees the latest list when reading its planning or delegation guide or `round-scope.md`. The list adds input tokens to that tool result, without an extra model call. Unchanged lists are suppressed until compaction, plugin reload or cache eviction. The server independently checks explicit assignments and each primary child request, including inherited selections and resumed work. Main sessions and forks are excluded from enforcement.

An allowed pair stays unchanged. Otherwise the same model's closest configured reasoning level wins (ties in slot order); if the model is absent, the first configured slot wins. A provider with no slots is unrestricted. Daily, Free and standalone presets do not grant access. Actual reasoning cost may change with the selected preset. Existing sessions that loaded the skill before plugin installation need to load it again.

`migrated-presets.js` initializes the new store with the four presets from the previous installation and their original command IDs. Subsequent edits are saved in the new Desktop store. The legacy `.cjs` entry is retained for reference.

## Development

To run from a local copy, clone the repository and put the folder's absolute path in `plugins` instead of the GitHub entry.

Run `node --test tests/*.cjs` to test against a mock host. `tests/model-presets.test.cjs` covers the legacy entry.

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).
