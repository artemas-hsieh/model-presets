import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const file = join(homedir(), "Library/Application Support/rune-opencode.stable/plugin-data",
  "local-model-presets", "subagent-presets.json");
const key = id => `workflow:${id}`;
const effort = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const variant = value => value === "default" ? "" : value || "";

export function select(model, rules) {
  const allowed = rules.filter(rule => rule.providerID === model.providerID);
  if (!allowed.length) return model;
  const same = allowed.filter(rule => rule.id === model.id);
  const requested = variant(model.variant);
  if (same.some(rule => variant(rule.variant) === requested)) return model;
  // Prefer the same model, then the closest known effort. Ties use preset order.
  const index = effort.indexOf(requested);
  const distance = rule => {
    const i = effort.indexOf(rule.variant);
    return i < 0 || index < 0 ? Infinity : Math.abs(i - index);
  };
  const chosen = same.length
    ? same.reduce((a, b) => distance(b) < distance(a) ? b : a)
    : allowed[0];
  return { providerID: chosen.providerID, id: chosen.id,
    ...(variant(chosen.variant) ? { variant: chosen.variant } : {}) };
}

async function readRules() {
  const rules = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(rules) || rules.some(r => !r?.providerID || !r.id || typeof r.variant !== "string")) {
    throw new Error("Invalid Model Presets rules");
  }
  return rules;
}

function assignmentGuide(rules) {
  const lines = rules.map(({ providerID, level, name, id, variant: v }) =>
    JSON.stringify([level || "—", name || id, `${providerID}/${id}${variant(v) ? `#${v}` : ""}`]));
  return [
    "Model Presets（最新派工設定，取代先前清單）",
    "每列為 [預設等級,模型名稱,providerID/modelID#模型思考等級]。第一欄只用來選組合。負責人寫第二欄加上第三欄 # 後的值，無 # 寫「模型預設」。",
    "已列出的供應商只用第三欄的完整 ID 派工，其他供應商不限。依既有授權規則派工。",
    ...lines,
  ].join("\n");
}

export async function install(ctx, load = readRules) {
  const shown = new Map();
  await ctx.session.hook("compaction", event => { shown.delete(event.sessionID); });
  await ctx.tool.hook("execute.after", async event => {
    if (event.tool === "skill" && event.status === "completed" &&
        event.input?.id === "development-workflow") {
      await ctx.storage.set(key(event.sessionID), true);
    }
    if (event.tool !== "read" || event.status !== "completed") return;
    const path = event.input?.path || "";
    if (!/(?:^|\/)(?:development-workflow\/references\/(?:planning|delegation)|round-scope)\.md$/.test(path)) return;
    const sessionID = event.sessionID;
    if (!await ctx.storage.get(key(sessionID))) return;
    const session = await ctx.session.get({ sessionID });
    if (session.parentID) return;
    let rules;
    try {
      rules = await load();
    } catch {
      shown.delete(sessionID);
      return;
    }
    const guide = rules.length ? assignmentGuide(rules) : "";
    if ((shown.get(sessionID) || "") === guide) return;
    const text = `\n\n${guide || "Model Presets：已清空，所有供應商均不限制派工。"}`;
    const content = event.result.content;
    event.result = { ...event.result, content: Array.isArray(content)
      ? [...content, { type: "text", text }] : (content || "") + text };
    if (shown.size >= 128) shown.delete(shown.keys().next().value);
    shown.set(sessionID, guide);
  });

  // Normalize explicit assignments before the child is created. Do not add a
  // model argument to an implicit assignment or change the agent's provider.
  await ctx.tool.hook("execute.before", async event => {
    if (event.tool !== "subagent" || !await ctx.storage.get(key(event.sessionID))) return;
    const input = event.input;
    const rules = await load();
    if (typeof input?.model !== "string") return;
    const match = /^([^/]+)\/([^#]+)(?:#(.+))?$/.exec(input.model);
    if (!match) return;
    const [, providerID, id, variant] = match;
    const original = { providerID, id, variant };
    const chosen = select(original, rules);
    if (chosen !== original) {
      input.model = `${providerID}/${chosen.id}${chosen.variant ? `#${chosen.variant}` : ""}`;
    }
  });

  // Covers inherited models, agent defaults, and resumed children after edits.
  await ctx.session.hook("experimental.model.resolve", async event => {
    if (event.kind !== "primary") return;
    const session = await ctx.session.get({ sessionID: event.sessionID });
    if (!session.parentID || session.fork || !await ctx.storage.get(key(session.parentID))) return;
    event.model = select(event.model, await load());
  });
}

export default { id: "local-model-presets", setup: ctx => install(ctx) };
