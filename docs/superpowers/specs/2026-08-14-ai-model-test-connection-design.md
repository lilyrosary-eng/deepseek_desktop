# DeepSeek Harness：AI 模型测试连线（Test Connection）设计

日期：2026-08-14
状态：已批准

## 背景与目标

用户参考 `C:\Users\Rosary\Desktop\andeyunhui` 中的"测试连接"实现，为 harness 的模型设置页添加"测试连线"能力：对已接入的 AI 模型（provider）发起一次真实的最小对话请求，验证 API Key、端点和模型名是否真实可用，并展示耗时。

已确认的需求决策：
- **位置**：Models 设置页每个已接入 provider 的行内动作区加一个"测试连线"按钮
- **语义**：真实最小对话调用（1-token ping），而非仅端点探测
- **模型选择**：点击后从该 provider 已配置的模型列表中选一个进行测试
- **配置逻辑**：完全复用 harness 现有配置/凭据/模型解析，不新增配置能力

参考实现要点（andeyunhui）：Rust 命令 `ai_test_connection` → `POST {base_url}/chat/completions`，`{model, messages:[{user:"ping"}], temperature:0, max_tokens:5, stream:false}`，20s 超时；2xx 即成功并返回耗时（`连接成功（{model}，耗时 {ms} ms）`），非 2xx 显示状态码与响应体前 300 字符，传输错误显示不可达；按钮三态（空闲/测试中/结果），成功绿 ✓、失败红 ✗，结果行内展示。

## 现状（harness 侧关键事实）

- web UI：React + CSS Modules + zustand/immer store，位于 `packages/client/*`；Models 页 = `packages/client/ui-settings-models`（slot `settings.section` id `models`），provider 行在 `ModelsSection.tsx`，行动作区在 344-378 行
- 浏览器→主机传输：HTTP POST `/api/<method>`，envelope `{type:'client-request', rpcId, method, payload}`；方法注册链：`api/llm.ts`（接口）→ `api/llm.schema.ts`（zod）→ `api/rpc-map.ts` → `fetch/handler.ts` UNARY_ROUTES → `api-proxy.ts` llm 域 → `fetch/client.ts` IApiClient
- 特权方法围栏：`packages/client/connection/src/index.ts` PRIVILEGED_METHODS（当前含 `llm.discoverModels`，因携带草稿 key 并触发任意出站请求）
- 既有先例 `llm.discoverModels`：请求模型列表，接受**草稿 apiKey（不落盘）**，错误类型 `model-discovery-failed` 带端点信息
- LLM 调用路径：`ctx.llm.prepareCall()` → `stream()` → 适配器（llm-deepseek 官方 / llm-pi-ai 多 provider）→ provider HTTP；`purpose:'session-title'` 在序列化时强制禁用 thinking（serialize.ts:38）；错误规范化 `LlmError.failure`：401/403→AUTH、429→RATE_LIMIT、400→INVALID_REQUEST、5xx→SERVER、传输→TRANSPORT、缺凭据→MISSING_CREDENTIAL
- 产品文案为中文（`locales.ts`），注释为英文（`packages/client/AGENTS.md` 规则）
- 凭据存储为引用（env 变量名）经 `ctx.credentials.resolve` 解析，测试用已存凭据（本设计不发草稿 key——行级按钮测的是已配置凭据）

## 设计

### 1. 主机端 RPC：`llm.testConnection`

**契约**：
- 请求 `{ route: string, model: string }`（route = provider 键，如 `deepseek-official`、`openai`、`anthropic`、自定义网关 route；model = 用户选定的模型 id）
- 成功响应 `{ latencyMs: number }`（从发起调用到首个内容 chunk 或流结束的毫秒数）
- 失败：错误消息字符串（前端经 envelope 的 `result.error` 获取），语义分类：MISSING_CREDENTIAL →「未配置 API Key」；TRANSPORT →「端点不可达」；AUTH →「认证失败（401/403）」；RATE_LIMIT →「请求限流」；INVALID_REQUEST →「模型名或请求无效」；SERVER →「服务端错误」；超时（20s）→「请求超时」

**实现**（镜像 discoverModels 全链路，文件逐一对应）：
- `packages/host/apiproxy/src/api/llm.ts`：`LlmApi` 增 `testConnection(payload: TestConnectionRequest): Promise<TestConnectionResult>`，附 "Nothing is written" 风格注释（本方法不写任何配置/凭据）
- `packages/host/apiproxy/src/api/llm.schema.ts`：zod `TestConnectionRequest { route: string, model: string }`、`TestConnectionResult { latencyMs: number }`
- `packages/host/apiproxy/src/api/rpc-map.ts`（74-76 行附近）：注册 `llm.testConnection` → schema
- `packages/host/apiproxy/src/fetch/handler.ts`（UNARY_ROUTES，~142 行）：加 `llm.testConnection` 路由
- `packages/host/apiproxy/src/api-proxy.ts`（llm 域，~3370 行）：handler 实现——
  1. `ctx.llm.prepareCall({ provider: route, model, purpose: 'session-title', maxTokens: 1, messages: [{ role: 'user', content: 'ping' }] })`（凭据由适配器内部 `resolveApiKey` 解析，缺失抛 `LlmError MISSING_CREDENTIAL`）
  2. 消费 `stream()` 直到首个内容 chunk 或流结束（`session-title` 已禁用 thinking，开销最小）
  3. 计时用 `performance.now()`（或等价）起止
  4. 整体 20s 超时（超时以 TRANSPORT 类错误返回）
  5. 捕获 `LlmError` 按其分类映射中文错误；其余异常转通用「连接失败」
- `packages/host/apiproxy/src/fetch/client.ts`（`IApiClient` llm 域 159-162 行、`AbstractApiClient` 497-500 行）：加 `testConnection` 方法
- `packages/client/connection/src/index.ts`（PRIVILEGED_METHODS，~118 行）：加 `llm.testConnection`（触发任意出站请求 + 用户可见副作用，入特权集）

### 2. 前端 UI（Models 页每行一个按钮）

- `packages/client/ui-settings-models/src/client/ModelsSection.tsx`（行动作区 ~344-378）：加「测试连线」按钮（lucide 测试试管图标；测试中显示 spinner「测试中…」，该行按钮禁用防并发；文案进 `locales.ts`）
- 点击 → 弹出该 provider 已配置模型的简单选择器（数据源与编辑卡片同一 store 的模型列表）→ 选中即调 `api.llm.testConnection({ route, model })`
- 结果行内就地展示：成功绿「✓ 连接成功（{model}，耗时 {X} ms）」/ 失败红「✗ {错误消息}」；下次测试时清除
- 前端预检：该 provider 未配置任何模型 → 提示「请先配置模型」不发请求；未配置凭据的错误由后端 MISSING_CREDENTIAL 返回展示
- 数据流：行按钮 → 模型选择器 → RPC → 行内结果；无新增 store 状态（组件内 useState 即可）

### 3. 边界与错误处理

- 凭据缺失：适配器抛 `MISSING_CREDENTIAL` →「未配置 API Key，请先在编辑中填写」
- 模型列表为空：前端预检提示，不发请求
- 模型 id 无效：provider 返回 400 → INVALID_REQUEST 中文提示
- 端点不可达/超时：TRANSPORT 中文提示（20s 超时）
- 并发：单行测试期间该行按钮禁用；其他行不受影响
- 安全：本方法不接收、不存储任何 key（仅凭据引用解析）；入 PRIVILEGED_METHODS

### 4. 测试与验证

- 主机端单测（vitest，沿用仓库测试约定）：
  - zod schema：合法/非法 payload 校验
  - api-proxy handler：mock LLM 适配器——成功路径（首个 chunk 后返回 latencyMs）、LlmError 分类映射（MISSING_CREDENTIAL/AUTH/TRANSPORT）、超时
- 前端组件测试（vitest.web）：按钮三态、模型选择器弹出与选择、结果展示
- 回归：`pnpm typecheck`、相关测试套件全绿
- E2E 手测：真实 `DEEPSEEK_API_KEY` 下 deepseek-official 成功路径；故意填错 key 的失败路径（认证失败提示）

## 影响面

- 不改 harness 任何配置/凭据/模型管理逻辑；不触碰桌面壳（deepseek_desktop/src、src-tauri）
- 新增 1 个 RPC 方法 + 1 处 UI 按钮/选择器/结果展示；改动集中在 `packages/host/apiproxy`、`packages/client/connection`、`packages/client/ui-settings-models` 三个包
- 无数据迁移、无契约破坏（纯增量）
