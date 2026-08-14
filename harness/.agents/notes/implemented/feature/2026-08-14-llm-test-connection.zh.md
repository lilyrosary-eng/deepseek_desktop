# Agent Note: Test connection for model providers in the Models page

Status: implemented

[English](2026-08-14-llm-test-connection.md) | 中文

## 问题

Models 页中已配置的提供方在第一个轮次之前都无法被信任：保存的凭据、端点或模型名可能出错，而用户只有到首次真实请求失败时才会知道。参考实现（andeyunhui 客户端）自带「测试连接」命令；harness 的 web UI 却没有。Models 页需要一个每行的「测试连线」动作，用一次真实的最小请求验证已存储的凭据、端点与模型名并报告耗时，让用户能在依赖某个提供方之前先证明它可用。

## 决策

新增 `llm.testConnection` RPC，端到端镜像 `llm.discoverModels` 全链路——契约、handler 与客户端接线——并由 Models 页每行按钮驱动。

**wire 契约。** `testConnection({ route, model })` 成功时返回 `{ latencyMs }`；任何失败都是 `llm-test-failed` 错误，其 message 是被分类的适配器文本，details 只含 `{ provider, model }`，绝不携带凭据。请求载荷不含任何 key——适配器在内部解析已存储的凭据——且什么都不写入：不产生任何配置或凭据变更。与 [draft-provider-endpoint-interrogation](../architecture/2026-08-04-draft-provider-endpoint-interrogation.md) 中 `model-discovery-failed` 的纪律一致，失败 details 只重复调用方已发送的内容。该方法以与 `llm.discoverModels` 相同的围栏与理由加入 `dsh-client-connection` 的 `PRIVILEGED_METHODS`：它会携带已存储的凭据发起模型请求，并可探测任意已配置端点。

**七处接线** 让方法跨越整个栈：`LlmApi['testConnection']` 签名（含其 "Nothing is written" 风格的 JSDoc）、zod 请求/值 schema、`RpcMethodMap` 注册、`RpcErrorDetailsMap` 错误码与错误 schema 分支、`UNARY_ROUTES` 条目、客户端（`IApiClient`、`UNARY_VALUE_SCHEMAS`、`AbstractApiClient`），以及特权围栏条目。任何一处遗漏都是编译错误，Task 1 正是据此验证接线。

**handler。** `prepareCall({ provider: route, model, maxTokens: 1 })`，然后 `stream` 一条单 token 的 `createUserMessage`（"ping"，source 为 `dsh-apiproxy`），`maxTokens: 1`、`purpose: 'session-title'`（禁用 thinking）。stream 调用回显 prepared 配置——`{ ...prepared.config, messages, purpose, signal }`——因为精确模型解析可能注入适配器默认值（如 DeepSeek 适配器的默认 reasoning effort），而运行时的派发防漂移检查要求调用原样携带这些默认值。一个 20 秒的 `AbortController` 约束行为异常的端点；中止以终态 `aborted` finish chunk 呈现。耗时从 `prepareCall` 之前起，止于首个 `block-start`、`text-delta` 或 `usage` chunk，或一次成功 `finish`，以 `latencyMs` 返回。

**失败分类。** 一张九项映射表把 `LlmFailure.code` 翻译成该行下一步动作的中文提示：`MISSING_CREDENTIAL` → 未配置 API Key，请先在编辑中填写；`INVALID_CREDENTIAL` → API Key 无效，请检查后重试；`AUTH` → 认证失败（API Key 被拒绝）；`RATE_LIMIT` → 请求被限流，请稍后重试；`INVALID_REQUEST` → 请求无效（模型名或参数有误）；`NO_ADAPTER` → 该提供方当前未注册，无法测试；`TIMEOUT`/`ABORTED` → 请求超时（20 秒）；`SERVER` → 服务端错误，请稍后重试；其余码原样回退 `failure.message`。非 `LlmError` 异常折叠为 连接失败：<message>。

**行 UI。** 每个提供方行的动作区多出「测试连线」按钮；点击弹出内联模型选择器，列出该提供方已配置的模型（来自 `llm.models`）。选中一个模型即发起 RPC，行内展示 `✓ 连接成功（{model}，耗时 {ms} ms）` 或 `✗ <分类后的消息>`。没有已配置模型的提供方显示 请先配置模型，再测试连线。，且不发请求。测试进行中该行按钮被禁用并显示 测试中…，因此单行不会重复触发；文案位于该分区的 `locales.ts`（zh 与 en），三种结果/选择器样式是该行上的 CSS-module 类。

## 验证

特权围栏的落位钉在 `node-half.host.spec.ts`，wire 路由钉在 `client-handler.spec.ts`，行行为钉在 `components.client.spec.tsx`（新增的 `model test connection` describe）；三个测试套件与 host/client 的 `tsc -b` 构建全部通过。对真实服务，未注册路由在任何凭据需要之前短路，因此整个信封可无 key 地证明：`POST /api/llm.testConnection` 携带 `{ route: "nope", model: "m" }` 在 20 秒内返回 HTTP 200，响应为 `{ "ok": false, "error": { "code": "llm-test-failed", "message": "该提供方当前未注册，无法测试", "details": { "provider": "nope", "model": "m" } } }`。适配器注册表为空正是那里乱入的流会大声失败的原因，冒烟测试也证实了这一点。真实路径在实践中用真实提供方与 key 跑过，并暴露出一个真实 bug：stream options 漏掉了精确模型解析注入的默认 reasoning effort，运行时的派发防漂移检查因此拒绝该调用（`INVALID_PREPARED_CALL`，呈现为 ✗ prepared LLM call config changed before adapter dispatch）。handler 现在回显 prepared 配置，`api-proxy-config.spec.ts` 用 `ReasoningAdapter`（其精确模型元数据声明默认 reasoning effort）把它钉死。

## 备选方案

- **纯前端即时反馈，而非真实请求。** 否决：测试连线的意义在于对真实提供方验证已存储的凭据、端点与模型名；纯前端检查什么都证明不了。20 秒上界的存在正是因为实际在发真实请求。
- **走 settings 层而非新增 RPC。** 否决：`testConnection` 携带已存储凭据发起模型请求——这是出站副作用，不是设置读写。镜像 `discoverModels` 让整条链路（含特权围栏）保持同一形状、同一位置。
- **仅做端点探测，而非一次最小对话。** 否决：ping base URL 只能证明可达，不能证明 key 被接受或模型名可解析；已记录的语义明确是「真实最小对话调用，而非仅端点探测」。
- **测试时接受草稿 key。** 否决：`discoverModels` 会携带一个绝不存储的草稿 key，但这是对已存储凭据的行级测试；发送草稿 key 测的将是部署实际不运行的东西。

## 影响

用户现在可以在信任某一行之前先证明它：成功时看到真实耗时，失败时看到分类后的下一步动作，均行内展示。请求不写任何配置或凭据，wire 上不出现 key，20 秒上界防止行为异常的端点占住该行，且由与 `discoverModels` 相同的特权围栏把关。

四项覆盖与行为事实是有意为之。(1) 真实路径在实践中用真实提供方与 key 跑过，并由此发现与修复了 reasoning-effort 漂移（见「验证」）；对真实 `DEEPSEEK_API_KEY` 的完整成功跑仍然是一个人工项，因为无 key 的冒烟与单测只覆盖分类失败与未注册路由路径。(2) 映射表有九项，但测试只断言五项——成功、`MISSING_CREDENTIAL`、`AUTH`、`ABORTED` 与未注册路由；其余四项由同一个 helper 覆盖但未直接钉死。(3) 单槽并发意味着在第一行测试期间打开第二行的选择器，会让第二行的结果覆盖第一行显示的结果行——这是计划内的行为，不是 bug，也未被防护。(4) 空模型用例断言了 请先配置模型 提示与选择器缺席，但没有断言 `testConnection` 未被调用。

先例核查被记录下来，因为这是与早期 `discoverModels` UI 同级的、面向产品的 Models 页改动。`discoverModels` 端点询问按钮没有任何无 key 快照或 Loader 真组合测试：它由无 key 的组件测试覆盖（`provider-form.client.spec.tsx`，`describe('endpoint interrogation')`），而 web e2e 通道的 `models-settings.e2e.ts` 只以零模型调用覆盖 Models 页的配置流（空适配器注册表会让乱入的流大声失败）。client 组唯一的 `toMatchSnapshot` 在 `ui-sidebar`，那是另一个包。因此新 UI 沿用 `discoverModels` 的先例——宿主单测加无 key 组件测试，真实 wire 路径由冒烟证明——并未自带新增快照或真组合测试。
