# Model Presets

[English](README.md) | 繁體中文

在 OpenCode Desktop 按一個快捷鍵，就能切換模型和推理強度。

需要 OpenCode Desktop 2.x（開發版本為 2.6.7）和至少一個已連接的模型供應商。目前只在 macOS 用過。

## 1. 安裝

在終端機執行：

```sh
opencode plugin add github:artemas-hsieh/model-presets
```

沒有 `opencode` 指令的話，在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 加入 `"github:artemas-hsieh/model-presets"`。

接著到 **Settings → Extensions → Plugins** 啟用 **Model Presets**。

## 2. 設定

1. 打開 **Settings → Model Presets**。
2. 按 **Add provider** 選供應商。
3. 在想用的等級按 **Set**，選模型和推理強度。
4. 到 **Settings → Shortcuts → Model**，替 `Model Presets:` 開頭的指令設定快捷鍵。

裡面預先放了作者的範例，用不到可以刪掉。

## 3. 使用

在對話中按快捷鍵。

- 等級鍵（Low 到 Ultra）切換目前供應商的等級。
- **Switch to …** 切換供應商，等級不變。
- 沒設定的等級，會改用最接近的。

## 需要時再看

<details>
<summary>更新和移除</summary>

```sh
opencode plugin update github:artemas-hsieh/model-presets
opencode plugin remove github:artemas-hsieh/model-presets
```

沒有指令的話，從 `plugins` 刪掉那一項就是移除。

</details>

<details>
<summary>有使用 development-workflow Skill</summary>

載入這個名稱的 Skill 後，已設定過的供應商，派給子代理的模型或推理強度如果不在清單裡，會自動換成清單內的，費用可能因此改變。Skill 本身不附在這裡。

</details>

其他功能和技術細節請看[英文版](README.md)。授權為 [MIT](LICENSE)，另見[第三方聲明](THIRD_PARTY_NOTICES.md)。
