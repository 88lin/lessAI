import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));

async function loadTsModules(entryRelativePaths) {
  const tempRoot = join(root, ".tmp");
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(join(tempRoot, "lessai-model-req-"));
  const emitted = new Map();

  function emitModule(relativeTsPath) {
    const normalized = relativeTsPath.replace(/\\/g, "/");
    if (emitted.has(normalized)) return normalized;
    const absPath = resolve(root, normalized);
    const source = readFileSync(absPath, "utf8");
    const js = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022
      },
      fileName: normalized
    }).outputText;

    const outName = normalized.replace(/\.tsx?$/, ".mjs").replace(/\//g, "__");
    emitted.set(normalized, outName);

    const rewritten = js.replace(
      /((?:from|import)\s*\(\s*|\s*from\s+|\s*import\s+)["']([^"']+)["']/g,
      (match, prefix, specifier) => {
        if (!specifier.startsWith(".")) {
          return match;
        }
        if (specifier.endsWith("?raw")) {
          const baseSpec = specifier.slice(0, -"?raw".length);
          const depTsPath = resolve(dirname(absPath), baseSpec).replace(/\\/g, "/");
          const depKey = depTsPath.replace(root.replace(/\\/g, "/") + "/", "") + "?raw";
          if (!emitted.has(depKey)) {
            const raw = readFileSync(depTsPath, "utf8");
            const outFile = `${outName}.${emitted.size}.mjs`;
            emitted.set(depKey, outFile);
            writeFileSync(join(dir, outFile), `export default ${JSON.stringify(raw)};\n`, "utf8");
          }
          return `${prefix}"./${emitted.get(depKey)}"`;
        }
        const depAbs = resolve(dirname(absPath), specifier);
        let depRel = depAbs.replace(root.replace(/\\/g, "/") + "/", "").replace(/\\/g, "/");
        if (!/\.(ts|tsx)$/.test(depRel)) depRel = `${depRel}.ts`;
        emitModule(depRel);
        const depOut = emitted.get(depRel);
        const relFromOut = `./${depOut}`;
        return `${prefix}"${relFromOut}"`;
      }
    );

    writeFileSync(join(dir, outName), rewritten, "utf8");
    return outName;
  }

  try {
    const loaded = [];
    for (const entry of entryRelativePaths) {
      const outName = emitModule(entry);
      loaded.push(await import(pathToFileURL(join(dir, outName)).href));
    }
    return loaded;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [modelRequest, promptPresets, webProtocol, settingsDraft] = await loadTsModules([
  "src/lib/modelRequest.ts",
  "src/lib/promptPresets.ts",
  "src/lib/webBridgeProtocol.ts",
  "src/lib/settingsDraft.ts"
]);

const {
  chatUrl,
  modelsUrl,
  buildChatRequestBody,
  extractJsonObjectString,
  extractChatContent,
  isTemperatureSentForSettings
} = modelRequest;

assert.equal(chatUrl("https://api.deepseek.com/v1"), "https://api.deepseek.com/v1/chat/completions");
assert.equal(chatUrl("https://api.deepseek.com"), "https://api.deepseek.com/v1/chat/completions");
assert.equal(chatUrl("https://api.deepseek.com/v1/"), "https://api.deepseek.com/v1/chat/completions");
assert.equal(
  chatUrl("https://open.bigmodel.cn/api/paas/v4"),
  "https://open.bigmodel.cn/api/paas/v4/chat/completions"
);
assert.equal(
  chatUrl("https://generativelanguage.googleapis.com/v1beta/openai"),
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
);
assert.equal(
  chatUrl("https://dashscope.aliyuncs.com/compatible-mode/v1"),
  "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
);
assert.equal(
  chatUrl("https://example.com/v1/chat/completions"),
  "https://example.com/v1/chat/completions"
);
assert.equal(
  modelsUrl("https://api.deepseek.com/v1/chat/completions"),
  "https://api.deepseek.com/v1/models"
);
assert.equal(modelsUrl("https://open.bigmodel.cn/api/paas/v4"), "https://open.bigmodel.cn/api/paas/v4/models");

function bodyFor(model, thinkingEffort, baseUrl = "https://example.test/v1", temperature = 0.8) {
  return buildChatRequestBody(
    { baseUrl, model, temperature, thinkingEffort },
    "sys",
    "user"
  );
}

{
  const off = bodyFor("deepseek-flash", "off");
  assert.deepEqual(off.thinking, { type: "disabled" });
  assert.equal(off.temperature, 0.8);

  const low = bodyFor("deepseek-flash", "low");
  assert.deepEqual(low.thinking, { type: "enabled" });
  assert.equal(low.reasoning_effort, "low");
  assert.ok(!("temperature" in low));

  const medium = bodyFor("deepseek-v4-pro", "medium");
  assert.equal(medium.reasoning_effort, "high");
}

{
  for (const level of ["off", "low", "medium", "high"]) {
    const b = bodyFor("kimi-k3.2-flash", level);
    assert.ok(!("temperature" in b), `kimi-k3.2-flash must omit temperature for ${level}`);
    assert.notEqual(b.reasoning_effort, "max", "default effort must not be max");
  }
  assert.equal(bodyFor("kimi-k3.2-flash", "off").reasoning_effort, "low");
  assert.equal(bodyFor("kimi-k3.2-flash", "medium").reasoning_effort, "medium");
  assert.equal(bodyFor("kimi-k3.1-pro", "medium").reasoning_effort, "high");
  assert.ok(!("reasoning_effort" in bodyFor("kimi-k3.2-flash", "low", "https://dashscope.aliyuncs.com/compatible-mode/v1")));
}

{
  for (const m of ["MiniMax-M4", "MiniMax-M4-Highspeed", "MiniMax-M3.1-Flash"]) {
    const b = bodyFor(m, "off");
    assert.ok(!("temperature" in b));
    assert.ok(!("top_p" in b));
    assert.deepEqual(b.thinking, { type: "adaptive" });
    assert.notEqual(b.reasoning_effort, "none");
    assert.ok(["low", "medium", "high"].includes(b.reasoning_effort));
  }
}

{
  const qwenOff = bodyFor("qwen4-max", "off", "https://dashscope.aliyuncs.com/compatible-mode/v1", 2);
  assert.equal(qwenOff.enable_thinking, false);
  assert.ok(qwenOff.temperature < 2);
  const qwenHigh = bodyFor("qwen4-max", "high", "https://dashscope.aliyuncs.com/compatible-mode/v1");
  assert.equal(qwenHigh.enable_thinking, true);
  assert.equal(qwenHigh.reasoning_effort, "high");

  const glm54Off = bodyFor("glm-5.4", "off", "https://open.bigmodel.cn/api/paas/v4");
  assert.deepEqual(glm54Off.thinking, { type: "enabled" });
  assert.equal(glm54Off.reasoning_effort, "low");
  const glm47Off = bodyFor("glm-4.7", "off", "https://open.bigmodel.cn/api/paas/v4");
  assert.deepEqual(glm47Off.thinking, { type: "disabled" });

  const gpt = bodyFor("gpt-6.3-astra", "low", "https://api.openai.com/v1");
  assert.ok(!("temperature" in gpt));
  assert.equal(gpt.reasoning_effort, "low");

  const claude = bodyFor("anthropic/claude-sonnet-5.6", "medium", "https://openrouter.ai/api/v1");
  assert.ok(!("temperature" in claude));
  assert.equal(claude.reasoning_effort, "medium");

  const custom = bodyFor("my-custom-model", "low");
  assert.equal(custom.temperature, 0.8);

  assert.equal(
    isTemperatureSentForSettings({ baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", temperature: 1, thinkingEffort: "off" }),
    true
  );
  assert.equal(
    isTemperatureSentForSettings({ baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", temperature: 1, thinkingEffort: "low" }),
    false
  );
}

{
  assert.equal(extractJsonObjectString('{"a":1}'), '{"a":1}');
  assert.equal(extractJsonObjectString('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(extractJsonObjectString('好的，结果如下：\n```\n{"a":"含 } 与 { 和 \\" 引号"}\n```\n希望有帮助'), '{"a":"含 } 与 { 和 \\" 引号"}');
  assert.equal(extractJsonObjectString("不是 JSON"), null);
}

{
  assert.equal(extractChatContent({ choices: [{ message: { content: " 改写后 " } }] }), "改写后");
  assert.equal(extractChatContent({ choices: [{ message: { content: [{ type: "text", text: "甲" }, { type: "text", text: "乙" }] } }] }), "甲乙");
  assert.throws(
    () => extractChatContent({ base_resp: { status_code: 1004, status_msg: "鉴权失败" }, choices: [] }),
    /鉴权失败/
  );
  assert.throws(
    () => extractChatContent({ choices: [{ finish_reason: "content_filter", message: { content: "" } }] }),
    /内容安全过滤/
  );
  assert.throws(
    () => extractChatContent({ choices: [{ finish_reason: "length", message: { content: "", reasoning_content: "正在思考..." } }] }),
    /思考强度/
  );
}

{
  const stylePrompt = "去除 AI 腔，减少三段式。";
  const sysPrompt = webProtocol.rewriteUnitSystemPrompt(stylePrompt);
  assert.ok(sysPrompt.includes(stylePrompt));
  assert.ok(sysPrompt.includes("最高优先级"));
  assert.ok(sysPrompt.includes("rewriteUnitId"));

  const request = {
    rewriteUnitId: "unit-1",
    format: "plainText",
    displayText: "第一句。第二句。",
    slots: [
      { slotId: "s1", text: "第一句。", separatorAfter: "", editable: true, role: "editableText" },
      { slotId: "s2", text: "第二句。", separatorAfter: "", editable: true, role: "editableText" },
      { slotId: "s3", text: "，", separatorAfter: "", editable: true, role: "editableText" }
    ]
  };

  const fencedReply = '```json\n{"rewriteUnitId":"unit-1","updates":[{"slotId":"s1","text":"新第一句。"},{"slotId":"s2","text":"新第二句。"}]}\n```';
  const parsed = webProtocol.parseRewriteUnitResponse(request, fencedReply);
  assert.equal(parsed.updates.length, 2);

  assert.throws(
    () => webProtocol.parseRewriteUnitResponse(request, '{"rewriteUnitId":"unit-1","updates":[{"slotId":"s1","text":"新第一句。"}]}'),
    /缺失 slot_id/
  );

  const plainCandidate = webProtocol.rewriteUnitSystemPrompt("保持学术严谨");
  assert.ok(plainCandidate.includes("保持学术严谨"));
}

{
  const { resolvePromptTemplateContent } = promptPresets;
  const builtinHumanizer = resolvePromptTemplateContent({
    promptPresetId: "humanizer_zh",
    customPrompts: []
  });
  assert.ok(builtinHumanizer.includes("Humanizer"));
  const custom = resolvePromptTemplateContent({
    promptPresetId: "custom:1",
    customPrompts: [{ id: "custom:1", name: "我的模板", content: "  自定义改写规则正文  " }]
  });
  assert.equal(custom, "自定义改写规则正文");
  const fallback = resolvePromptTemplateContent({
    promptPresetId: "deleted-id",
    customPrompts: []
  });
  assert.equal(fallback, builtinHumanizer);

  const cnkiOldSchool = resolvePromptTemplateContent({
    promptPresetId: "cnki_old_school",
    customPrompts: []
  });
  assert.ok(cnkiOldSchool.includes("老派语法构件"));
  assert.ok(cnkiOldSchool.includes("专业术语保护红线"));
  assert.ok(!cnkiOldSchool.includes("【在此粘贴你的论文原文】"));
  assert.equal(promptPresets.PROMPT_PRESETS.length, 5);
  assert.deepEqual(
    promptPresets.PROMPT_PRESETS.slice(0, 4).map((p) => p.id),
    ["aigc_v1", "humanizer_zh", "academic_aigc_reduction", "thesis_ai_reduction"]
  );
}

{
  const base = {
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "k",
    model: "deepseek-flash",
    updateProxy: "",
    timeoutMs: 180_000,
    temperature: 1,
    thinkingEffort: "low",
    segmentationPreset: "sentence",
    rewriteHeadings: false,
    rewriteMode: "auto",
    maxConcurrency: 2,
    unitsPerBatch: 1,
    promptPresetId: "custom:1",
    customPrompts: [{ id: "custom:1", name: "a", content: "b" }]
  };

  const typed = settingsDraft.applyDraftNumberSetting(base, "timeoutMs", "12");
  assert.equal(typed.timeoutMs, 12, "typing intermediate value must not jump to min 1000");
  const blurred = settingsDraft.applyDraftNumberBlur(typed, "timeoutMs");
  assert.equal(blurred.timeoutMs, 1000);
  assert.equal(settingsDraft.applyDraftStringSetting(base, "updateProxy", "http://x", true).updateProxy, "");
  const deleted = settingsDraft.deleteDraftCustomPrompt(base, "custom:1");
  assert.equal(deleted.promptPresetId, "humanizer_zh");
  assert.equal(deleted.customPrompts.length, 0);
}

const [webModelApi] = await loadTsModules(["src/lib/webBridgeModelApi.ts"]);

{
  const baseSettings = {
    baseUrl: "https://api.moonshot.cn/v1",
    apiKey: "sk-test",
    model: "kimi-k3.2-flash",
    updateProxy: "",
    timeoutMs: 30_000,
    temperature: 0.8,
    thinkingEffort: "low",
    segmentationPreset: "sentence",
    rewriteHeadings: false,
    rewriteMode: "auto",
    maxConcurrency: 2,
    unitsPerBatch: 1,
    promptPresetId: "humanizer_zh",
    customPrompts: []
  };

  const originalFetch = globalThis.fetch;
  try {
    // 1) 429 with Retry-After: 0 retries and succeeds; body omits temperature for Kimi K3.2
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "rate limit" } }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "0" }
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };
    const okText = await webModelApi.callChatModel(baseSettings, "sys", "OK");
    assert.equal(okText, "OK");
    assert.equal(calls.length, 2, "429 should trigger exactly one retry");
    const firstBody = JSON.parse(calls[0].init.body);
    assert.ok(!("temperature" in firstBody));
    assert.equal(firstBody.reasoning_effort, "low");

    // 2) 401 must NOT retry
    const authCalls = [];
    globalThis.fetch = async () => {
      authCalls.push(1);
      return new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    };
    await assert.rejects(
      () => webModelApi.callChatModel(baseSettings, "sys", "OK"),
      /Invalid API key/
    );
    assert.equal(authCalls.length, 1, "401 must not retry");

    // 3) SSE response body parsed and merged
    globalThis.fetch = async () =>
      new Response(
        'data: {"choices":[{"delta":{"content":"改"}}]}\n\ndata: {"choices":[{"delta":{"content":"写"}}]}\n\ndata: [DONE]\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    assert.equal(await webModelApi.callChatModel(baseSettings, "sys", "hi"), "改写");

    // 4) listProviderModels GETs /models with Bearer auth and sorts ids
    let seenUrl = null;
    let seenAuth = null;
    globalThis.fetch = async (url, init) => {
      seenUrl = String(url);
      seenAuth = init.headers.Authorization;
      return new Response(JSON.stringify({ data: [{ id: "z" }, { id: "a" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };
    const models = await webModelApi.listProviderModels(baseSettings);
    assert.deepEqual(models, ["a", "z"]);
    assert.equal(seenUrl, "https://api.moonshot.cn/v1/models");
    assert.equal(seenAuth, "Bearer sk-test");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  const viteConfigSource = readFileSync(resolve(root, "vite.config.ts"), "utf8");
  assert.ok(viteConfigSource.includes('entries: ["index.html"]'), "vite.config must pin optimizeDeps entries to index.html to avoid crawling src-tauri/target HTML files");
  assert.ok(viteConfigSource.includes('"**/src-tauri/**"'), "vite.config must ignore src-tauri in watcher");

  const rustLlmMod = readFileSync(resolve(root, "src-tauri/src/rewrite/llm/mod.rs"), "utf8");
  assert.ok(rustLlmMod.includes("resolve_prompt_template(settings)"), "Rust llm mod must resolve prompt template from settings");
  assert.ok(rustLlmMod.includes("request.system_prompt(&style_prompt)"), "Rust unit and batch requests must pass style prompt to system_prompt");

  const rustMain = readFileSync(resolve(root, "src-tauri/src/main.rs"), "utf8");
  assert.ok(rustMain.includes("list_provider_models"), "list_provider_models must be registered in main.rs");

  const webCmds = readFileSync(resolve(root, "src/lib/webBridgeRewriteCommands.ts"), "utf8");
  const webPipe = readFileSync(resolve(root, "src/lib/webBridgeRewritePipeline.ts"), "utf8");
  assert.ok(webCmds.includes("resolvePromptTemplateContent(settings)"), "webBridge selection/editor rewrite must inject prompt template");
  assert.ok(webPipe.includes("resolvePromptTemplateContent(settings)"), "webBridge batch rewrite must inject prompt template");
}

console.log("[model-request-regression] OK");
