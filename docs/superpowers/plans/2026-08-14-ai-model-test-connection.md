# Harness 模型测试连线（llm.testConnection）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 harness Models 设置页为每个 provider 行添加"测试连线"按钮：点击后从该 provider 已配置的模型列表中选择一个，对存储的凭据发起一次 1-token 最小对话请求（`llm.testConnection` RPC），行内展示成功（含耗时）或分类中文错误。

**Architecture:** 镜像现有 `llm.discoverModels` 的完整 RPC 链路新增 `llm.testConnection`（契约/校验/注册/路由/实现/客户端/特权围栏 7 处接线 + 1 个新错误码 `llm-test-failed`）；实现复用 `ctx.llm.prepareCall`+`stream`（`purpose:'session-title'` 自动禁用 thinking），凭据由适配器内部解析，20s 超时，错误按 `LlmError.failure.code` 分类映射中文提示。前端在 `ModelsSection.tsx` 行动作区加按钮 + 模型选择器 + 行内结果。

**Tech Stack:** TypeScript（strict）、Cordis 插件服务 `ctx.llm`、zod（wire 校验）、React + CSS Modules（`ui-settings-models`）、vitest + @testing-library/react

## Global Constraints

- 新错误码 `'llm-test-failed'` 的 details 为 `{ provider: string; model: string }`——**绝不携带凭据**（镜像 `model-discovery-failed` 的注释纪律）
- 测试请求：`createUserMessage({ content: [{ type: 'text' as const, text: 'ping' }], source: { kind: 'plugin' as const, plugin: 'dsh-apiproxy' } })`（仓库已验证的构造模式，message.spec.ts:12-18）；`maxTokens: 1`、`purpose: 'session-title'`、整体 20s 超时（AbortController）
- 测试用已存储凭据（适配器内部 resolveApiKey），payload 不含任何 key；`llm.testConnection` 必须加入 `PRIVILEGED_METHODS`
- 计时：`performance.now()` 起于 prepareCall 前、止于首个 `block-start`/`text-delta`/`usage` chunk 或成功 `finish`；返回 `{ latencyMs: number }`（`z.number().int().nonnegative()`）
- 产品文案中文（`locales.ts`），注释英文（`packages/client/AGENTS.md`）
- 错误映射表（handler 内）：MISSING_CREDENTIAL→「未配置 API Key，请先在编辑中填写」；INVALID_CREDENTIAL→「API Key 无效，请检查后重试」；AUTH→「认证失败（API Key 被拒绝）」；RATE_LIMIT→「请求被限流，请稍后重试」；INVALID_REQUEST→「请求无效（模型名或参数有误）」；NO_ADAPTER→「该提供方当前未注册，无法测试」；TIMEOUT/ABORTED→「请求超时（20 秒）」；SERVER→「服务端错误，请稍后重试」；其余→ `failure.message` 原文
- 仓库纪律：非平凡改动须附 Agent Note（`.agents/notes/implemented/`）；包 README/JSDoc 属改动一部分（新方法 JSDoc 必写，README 若枚举 wire 方法/错误码则更新）；注释不陈述代码可见事实；`switch` 收敛于 `assertNever`
- 聚焦验证（AGENTS.md：勿默认跑全量）：受影响文件的 vitest + `pnpm exec tsc -b tsconfig.host.json`（host 侧）/ `tsconfig.client.json`（client 侧）

---

### Task 1: RPC 契约与 7 处接线

纯接线任务：新方法在类型层面编译通过即验证；无行为逻辑。

**Files:**
- Modify: `packages/host/apiproxy/src/api/llm.ts`（LlmApi 接口 + JSDoc）
- Modify: `packages/host/apiproxy/src/api/llm.schema.ts`
- Modify: `packages/host/apiproxy/src/api/rpc-map.ts`
- Modify: `packages/host/apiproxy/src/api/rpc.ts`（RpcErrorDetailsMap 新错误码）
- Modify: `packages/host/apiproxy/src/api/rpc.schema.ts`（错误分支）
- Modify: `packages/host/apiproxy/src/fetch/handler.ts`（import + UNARY_ROUTES）
- Modify: `packages/host/apiproxy/src/fetch/client.ts`（IApiClient + UNARY_VALUE_SCHEMAS + AbstractApiClient）
- Modify: `packages/client/connection/src/index.ts`（PRIVILEGED_METHODS）

**Interfaces:**
- Consumes: 无
- Produces: `LlmApi['testConnection'](request: RpcRequest<{ route: string; model: string }>, signal?: AbortSignal) => Promise<RpcResponse<{ latencyMs: number }>>`；错误码 `'llm-test-failed'`（details `{ provider; model }`）；Task 2 的 handler 与 Task 3 的 UI 依赖以上形状

- [ ] **Step 1: 接口与契约（llm.ts）**

在 `packages/host/apiproxy/src/api/llm.ts` 的 `LlmApi` 接口内、`discoverModels` 之后追加：

```ts
  /**
   * Verify a configured provider route and model with one minimal request:
   * a one-token chat completion through the provider's own adapter, using
   * the stored credential. Nothing is written — the payload carries no key,
   * and no configuration or credential changes result. The reply is the
   * measured latency to first output; every failure is the user's next move,
   * as a `llm-test-failed` error whose message is the classified adapter
   * text and whose details name the route and model, never a credential.
   */
  testConnection(
    request: RpcRequest<{ route: string; model: string }>,
    signal?: AbortSignal,
  ): Promise<RpcResponse<{ latencyMs: number }>>
```

- [ ] **Step 2: zod 校验（llm.schema.ts）**

在 `packages/host/apiproxy/src/api/llm.schema.ts` 末尾追加（命名遵循文件头注释的 `llm<Method>RequestSchema` / `llm<Method>ValueSchema` 约定）：

```ts
/** llm.testConnection request payload. */
export const llmTestConnectionRequestSchema = z.object({
  route: z.string().min(1),
  model: z.string().min(1),
}) satisfies z.ZodType<Wire<RequestPayload<'llm.testConnection'>>>

/** llm.testConnection response value. */
export const llmTestConnectionValueSchema = z.object({
  latencyMs: z.number().int().nonnegative(),
}) satisfies z.ZodType<Wire<ResponseValue<'llm.testConnection'>>>
```

- [ ] **Step 3: 注册（rpc-map.ts）**

`packages/host/apiproxy/src/api/rpc-map.ts` 的 llm 块（74-77 行附近）追加：

```ts
  'llm.testConnection': LlmApi['testConnection']
```

- [ ] **Step 4: 错误码（rpc.ts + rpc.schema.ts）**

`packages/host/apiproxy/src/api/rpc.ts` 的 `RpcErrorDetailsMap` 内、`'model-discovery-failed'` 之后追加（含同样纪律的注释）：

```ts
  /**
   * A one-token chat completion against a configured provider route did not
   * succeed: the route has no adapter, the stored credential is missing or
   * rejected, the endpoint was unreachable, or the provider answered with an
   * error. The message is the classified adapter failure; the details name
   * the route and model asked, never a credential.
   */
  'llm-test-failed': { provider: string; model: string }
```

`packages/host/apiproxy/src/api/rpc.schema.ts` 的错误 schema 分支处（`'model-discovery-failed'` 分支之后）追加：

```ts
  z.object({ code: z.literal('llm-test-failed'), message: z.string(), details: z.object({ provider: z.string(), model: z.string() }) }),
```

- [ ] **Step 5: 路由（handler.ts）**

`packages/host/apiproxy/src/fetch/handler.ts`：第 66 行 import 处加入 `llmTestConnectionRequestSchema`；UNARY_ROUTES 的 llm 块（140-142 行）追加：

```ts
  'llm.testConnection': { schema: llmTestConnectionRequestSchema, invoke: (api, r, signal) => api.llm.testConnection(r, signal) },
```

- [ ] **Step 6: 客户端（client.ts）**

`packages/host/apiproxy/src/fetch/client.ts` 三处：
- `IApiClient` 的 llm 域（159-163 行）追加：

```ts
    testConnection(payload: RequestPayload<'llm.testConnection'>, signal?: AbortSignal): Promise<RpcResponse<ResponseValue<'llm.testConnection'>>>
```

- UNARY_VALUE_SCHEMAS 表（222-224 行附近）追加：

```ts
  'llm.testConnection': llmTestConnectionValueSchema,
```

（并在该文件顶部 import 处加入 `llmTestConnectionValueSchema`）
- `AbstractApiClient` 的 llm 接线（497-501 行附近）追加：

```ts
    testConnection: (payload, signal) => this.callUnary('llm.testConnection', payload, signal),
```

- [ ] **Step 7: 特权围栏（connection/src/index.ts）**

`packages/client/connection/src/index.ts` 的 `PRIVILEGED_METHODS` 集合内、`'llm.discoverModels'` 之后追加：

```ts
  // Sends a model request using the stored credential and can probe any
  // configured endpoint — same fence as discoverModels, same reason.
  'llm.testConnection',
```

- [ ] **Step 8: 编译门 + 回归**

Run（在 harness 根目录）:
`pnpm exec tsc -b tsconfig.host.json`
Expected: 通过（新类型全部连通；任何接线遗漏都会是类型错误）

Run: `pnpm exec vitest run packages/host/apiproxy/tests/fetch-carrier.spec.ts packages/host/apiproxy/tests/client-handler.spec.ts`
Expected: 既有用例全绿（新增路由不破坏现有 wire 测试）

- [ ] **Step 9: 提交**

```bash
git add packages/host/apiproxy/src packages/client/connection/src
git commit -m "feat(apiproxy): llm.testConnection RPC 契约与注册（含 llm-test-failed 错误码）"
```

---

### Task 2: api-proxy handler 实现与错误映射（TDD）

**Files:**
- Modify: `packages/host/apiproxy/src/api-proxy.ts`（llm 域 + 两个模块级 helper）
- Test: `packages/host/apiproxy/tests/api-proxy-config.spec.ts`（新增 `describe('llm.testConnection')`）

**Interfaces:**
- Consumes: Task 1 的 `LlmApi['testConnection']` 契约、`'llm-test-failed'` 错误码；`ctx.llm.prepareCall`/`stream`、`LlmError`/`LlmFailure`（`@deepseek-ai/dsh-llm`）
- Produces: 完整可用的 `llm.testConnection`（Task 3 依赖）

- [ ] **Step 1: 写失败测试**

在 `packages/host/apiproxy/tests/api-proxy-config.spec.ts` 的 `describe('llm.discoverModels')` 之后追加。先加一个可流式的适配器 stub 与 5 个用例：

```ts
/** Adapter stub yielding a scripted chunk list, recording the options it saw. */
class StreamingAdapter extends LlmAdapter {
  lastOptions: GenerateOptions | undefined

  constructor(private readonly script: StreamChunk[]) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: provider }
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([])
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.lastOptions = options
    for (const chunk of this.script) yield chunk
  }
}

const SUCCESS_SCRIPT: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text: 'hi' },
  { type: 'block-end', index: 0, block: { type: 'text', text: 'hi' } },
  { type: 'finish', reason: { kind: 'stop' } },
]

function failureScript(code: string, message: string): StreamChunk[] {
  return [{ type: 'finish', reason: { kind: 'error', failure: { message, code } } }]
}

describe('llm.testConnection', () => {
  it('sends a one-token session-title ping and reports latency', async () => {
    const ctx = await harness()
    const adapter = new StreamingAdapter(SUCCESS_SCRIPT)
    ctx.llm.registerAdapter(['p'], adapter)
    const api = createApiProxy(ctx, DEFAULTS)

    const value = expectOk(await api.llm.testConnection(request({ route: 'p', model: 'm' })))

    expect(value.latencyMs).toBeGreaterThanOrEqual(0)
    expect(adapter.lastOptions?.purpose).toBe('session-title')
    expect(adapter.lastOptions?.maxTokens).toBe(1)
    expect(adapter.lastOptions?.messages[0]?.content).toEqual([{ type: 'text', text: 'ping' }])
  })

  it('maps MISSING_CREDENTIAL to the configure-key hint', async () => {
    const ctx = await harness()
    ctx.llm.registerAdapter(['p'], new StreamingAdapter(failureScript('MISSING_CREDENTIAL', 'no key')))
    const api = createApiProxy(ctx, DEFAULTS)

    const error = expectErr(await api.llm.testConnection(request({ route: 'p', model: 'm' })))

    expect(error.code).toBe('llm-test-failed')
    expect(error.message).toBe('未配置 API Key，请先在编辑中填写')
    expect(error.details).toEqual({ provider: 'p', model: 'm' })
  })

  it('maps AUTH to the credential-rejected hint', async () => {
    const ctx = await harness()
    ctx.llm.registerAdapter(['p'], new StreamingAdapter(failureScript('AUTH', 'provider answered 401')))
    const api = createApiProxy(ctx, DEFAULTS)

    const error = expectErr(await api.llm.testConnection(request({ route: 'p', model: 'm' })))

    expect(error.code).toBe('llm-test-failed')
    expect(error.message).toContain('认证失败')
  })

  it('maps ABORTED (timeout) to the timeout hint', async () => {
    const ctx = await harness()
    ctx.llm.registerAdapter(['p'], new StreamingAdapter(failureScript('ABORTED', 'aborted')))
    const api = createApiProxy(ctx, DEFAULTS)

    const error = expectErr(await api.llm.testConnection(request({ route: 'p', model: 'm' })))

    expect(error.message).toBe('请求超时（20 秒）')
  })

  it('maps an unknown route to the not-registered hint', async () => {
    const ctx = await harness()
    const api = createApiProxy(ctx, DEFAULTS)

    const error = expectErr(await api.llm.testConnection(request({ route: 'nope', model: 'm' })))

    expect(error.code).toBe('llm-test-failed')
    expect(error.message).toBe('该提供方当前未注册，无法测试')
  })
})
```

注：`LlmAdapter`、`GenerateOptions`、`StreamChunk`、`LlmProviderInfo`、`LlmModelInfo` 从 `@deepseek-ai/dsh-llm`（或其 `/types` 子路径）按本文件既有 import 风格引入；`registerAdapter` 签名以 `service.spec.ts:1049`（`ctx.llm.registerAdapter(['historical', 'target'], adapter)`）为准。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm exec vitest run packages/host/apiproxy/tests/api-proxy-config.spec.ts -t "llm.testConnection"`
Expected: FAIL——`LlmApi` 尚未实现 `testConnection`（类型错误或方法缺失）

- [ ] **Step 3: 实现 handler**

`packages/host/apiproxy/src/api-proxy.ts`：
- 顶部 import 追加：`import { LlmError, createUserMessage } from '@deepseek-ai/dsh-llm'` 与 `import type { LlmFailure } from '@deepseek-ai/dsh-llm'`（若类型与值 import 需分行，遵循既有 `import type` 纪律）
- 模块级 helper（放在 `ok`/`err` helper 附近）：

```ts
/** Map a classified LLM failure to the test-connection error the row shows. */
function testFailure(failure: LlmFailure, provider: string, model: string): RpcError {
  return { code: 'llm-test-failed', message: connectionFailureMessage(failure), details: { provider, model } }
}

/** Classify adapter failure codes into the row's next move. */
function connectionFailureMessage(failure: LlmFailure): string {
  switch (failure.code) {
    case 'MISSING_CREDENTIAL': return '未配置 API Key，请先在编辑中填写'
    case 'INVALID_CREDENTIAL': return 'API Key 无效，请检查后重试'
    case 'AUTH': return '认证失败（API Key 被拒绝）'
    case 'RATE_LIMIT': return '请求被限流，请稍后重试'
    case 'INVALID_REQUEST': return '请求无效（模型名或参数有误）'
    case 'NO_ADAPTER': return '该提供方当前未注册，无法测试'
    case 'TIMEOUT':
    case 'ABORTED': return '请求超时（20 秒）'
    case 'SERVER': return '服务端错误，请稍后重试'
    default: return failure.message
  }
}
```

- llm 域对象内、`discoverModels` 之后追加：

```ts
      async testConnection(request, signal) {
        const { route, model } = request.payload
        // A 20s ceiling keeps a misbehaving endpoint from holding the row
        // busy; the abort surfaces as a terminal `aborted` finish chunk.
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 20_000)
        const startedAt = performance.now()
        try {
          const prepared = await ctx.llm.prepareCall(
            { provider: route, model, maxTokens: 1 },
            controller.signal,
          )
          const stream = prepared.stream({
            provider: route,
            model,
            messages: [createUserMessage({
              content: [{ type: 'text' as const, text: 'ping' }],
              source: { kind: 'plugin' as const, plugin: 'dsh-apiproxy' },
            })],
            maxTokens: 1,
            purpose: 'session-title',
            signal: controller.signal,
          })
          for await (const chunk of stream) {
            if (chunk.type === 'finish') {
              if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
                return err(request, testFailure(chunk.reason.failure, route, model))
              }
              break
            }
            // First real output is enough to call the connection verified.
            if (chunk.type === 'block-start' || chunk.type === 'text-delta' || chunk.type === 'usage') break
          }
          return ok(request, { latencyMs: Math.max(0, Math.round(performance.now() - startedAt)) })
        } catch (error: unknown) {
          if (error instanceof LlmError) {
            return err(request, testFailure(error.failure, route, model))
          }
          return err(request, {
            code: 'llm-test-failed',
            message: `连接失败：${error instanceof Error ? error.message : String(error)}`,
            details: { provider: route, model },
          })
        } finally {
          clearTimeout(timer)
        }
      },
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm exec vitest run packages/host/apiproxy/tests/api-proxy-config.spec.ts`
Expected: PASS——含既有 llm 域用例与新 describe 全部通过

- [ ] **Step 5: 编译门**

Run: `pnpm exec tsc -b tsconfig.host.json`
Expected: 通过

- [ ] **Step 6: 提交**

```bash
git add packages/host/apiproxy/src/api-proxy.ts packages/host/apiproxy/tests/api-proxy-config.spec.ts
git commit -m "feat(apiproxy): llm.testConnection 实现（1-token ping + 错误分类映射）"
```

---

### Task 3: Models 页「测试连线」按钮 + 模型选择器 + 结果展示（TDD）

**Files:**
- Modify: `packages/client/ui-settings-models/src/client/ModelsSection.tsx`
- Modify: `packages/client/ui-settings-models/src/client/locales.ts`（en + zh）
- Test: `packages/client/ui-settings-models/tests/components.client.spec.tsx`（新增 describe）
- 视需要：`packages/client/ui-settings-models/src/client/*.module.css`（新增成功/错误结果样式类）

**Interfaces:**
- Consumes: Task 1-2 的 `api.llm.testConnection(payload: { route, model })` 与 `api.llm.models(payload: {})`（该组件注入的 wire face 已含 `llm` 域）；`ModelProviderGroup { id, name, models: { id, ... }[] }`（llm.models 响应）
- Produces: 完整的用户可见功能（Task 4 验证）

- [ ] **Step 1: locales 文案**

`packages/client/ui-settings-models/src/client/locales.ts` 的 en 字典追加：

```ts
  testConnection: 'Test connection',
  testing: 'Testing\u2026',
  testPickModels: 'Pick a model to test:',
  testNoModels: 'Configure models before testing.',
  testSuccess: 'Connection OK ({model}, {ms} ms)',
  testCancel: 'Cancel',
```

zh 字典对应追加：

```ts
  testConnection: '测试连线',
  testing: '测试中\u2026',
  testPickModels: '选择要测试的模型：',
  testNoModels: '请先配置模型，再测试连线。',
  testSuccess: '连接成功（{model}，耗时 {ms} ms）',
  testCancel: '取消',
```

- [ ] **Step 2: 写失败组件测试**

在 `packages/client/ui-settings-models/tests/components.client.spec.tsx` 新增 `describe('model test connection')`。既有 `scriptedFace`（137-162 行）已默认 `llm.models` → `ok({ groups: [], failures: [] })`；扩展其 overrides 签名追加 `models?`、`testConnection?` 两个可选桩（`testConnection` 默认 `vi.fn(() => Promise.resolve(ok({ latencyMs: 120 })))`），测试通过 overrides 传入指定桩；`ok`/`fail` helper 已存在（127-135 行）：

```tsx
describe('model test connection', () => {
  it('tests a picked model and shows the success line', async () => {
    const testConnection = vi.fn(() => Promise.resolve(ok({ latencyMs: 137 })))
    await mountSection({ testConnection })
    fireEvent.click(screen.getByRole('button', { name: en.testConnection }))

    // 选择器列出该 provider 的已配置模型
    await screen.findByText(en.testPickModels)
    fireEvent.click(screen.getByRole('button', { name: 'openai-test-model' }))

    await waitFor(() => {
      expect(testConnection).toHaveBeenCalledWith({ route: 'openai', model: 'openai-test-model' })
    })
    await screen.findByText(/连接成功（openai-test-model，耗时 137 ms）/)
  })

  it('shows the failure line when the host reports an error', async () => {
    const testConnection = vi.fn(() => Promise.resolve(
      fail('认证失败（API Key 被拒绝）', 'llm-test-failed'),
    ))
    await mountSection({ testConnection })
    fireEvent.click(screen.getByRole('button', { name: en.testConnection }))
    await screen.findByText(en.testPickModels)
    fireEvent.click(screen.getByRole('button', { name: 'openai-test-model' }))

    await screen.findByText(/认证失败（API Key 被拒绝）/)
  })

  it('disables the row button while a test is running', async () => {
    let resolveTest: (value: RpcResponse<{ latencyMs: number }>) => void = () => {}
    const testConnection = vi.fn(() => new Promise(resolve => { resolveTest = resolve }))
    await mountSection({ testConnection })
    fireEvent.click(screen.getByRole('button', { name: en.testConnection }))
    await screen.findByText(en.testPickModels)
    fireEvent.click(screen.getByRole('button', { name: 'openai-test-model' }))

    expect(screen.getByRole('button', { name: en.testing })).toBeDisabled()
    resolveTest(ok({ latencyMs: 1 }))
  })

  it('prompts to configure models when the provider lists none', async () => {
    const models = vi.fn(() => Promise.resolve(ok({ groups: [], failures: [] })))
    await mountSection({ models })
    fireEvent.click(screen.getByRole('button', { name: en.testConnection }))

    await screen.findByText(en.testNoModels)
    expect(screen.queryByText(en.testPickModels)).toBeNull()
  })
})
```

说明：`mountSection` 须渲染 ModelsSection（沿用该文件既有渲染方式）；openai 行的 `llm.models` 组数据需含 `{ id: 'openai', name: 'OpenAI', models: [{ id: 'openai-test-model' }] }`；选择器按钮的 accessible name 用模型 id。

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm exec vitest run packages/client/ui-settings-models/tests/components.client.spec.tsx -t "model test connection"`
Expected: FAIL——按钮/选择器尚不存在

- [ ] **Step 4: 实现 UI**

`packages/client/ui-settings-models/src/client/ModelsSection.tsx`：
- 组件内新增状态（沿用该文件既有 useState 模式）：

```tsx
  const [testBusy, setTestBusy] = useState<string | undefined>(undefined)
  const [testPick, setTestPick] = useState<string | undefined>(undefined)
  const [testCandidates, setTestCandidates] = useState<string[]>([])
  const [testMessage, setTestMessage] = useState<{ provider: string; ok: boolean; text: string } | undefined>(undefined)
```

- 新增两个回调：

```tsx
  const openTestPicker = async (provider: string): Promise<void> => {
    setTestMessage(undefined)
    setTestPick(undefined)
    try {
      const response = await api.llm.models({})
      if (!response.result.ok) {
        setTestMessage({ provider, ok: false, text: response.result.error.message })
        return
      }
      const group = response.result.value.groups.find(g => g.id === provider)
      const ids = (group?.models ?? []).map(model => model.id)
      if (ids.length === 0) {
        setTestMessage({ provider, ok: false, text: t('testNoModels') })
        return
      }
      setTestCandidates(ids)
      setTestPick(provider)
    } catch (error) {
      setTestMessage({ provider, ok: false, text: messageOf(error) })
    }
  }

  const runTestConnection = async (provider: string, model: string): Promise<void> => {
    setTestPick(undefined)
    setTestBusy(provider)
    setTestMessage(undefined)
    try {
      const response = await api.llm.testConnection({ route: provider, model })
      setTestMessage({
        provider,
        ok: response.result.ok,
        text: response.result.ok
          ? t('testSuccess').replace('{model}', model).replace('{ms}', String(response.result.value.latencyMs))
          : response.result.error.message,
      })
    } catch (error) {
      setTestMessage({ provider, ok: false, text: messageOf(error) })
    } finally {
      setTestBusy(undefined)
    }
  }
```

- 行动作区（`rowActions` span 内、编辑按钮之前）插入按钮，并在行卡片内（`rowActions` 之后）插入选择器与结果行：

```tsx
                  <button
                    type="button"
                    className={styles['secondaryButton']}
                    disabled={testBusy === row.entry.provider}
                    onClick={() => { void openTestPicker(row.entry.provider) }}
                  >
                    {testBusy === row.entry.provider ? t('testing') : t('testConnection')}
                  </button>
```

选择器与结果（放在该行 `<div className={styles['rowActions']}>…</div>` 之后）：

```tsx
              {testPick === row.entry.provider ? (
                <div className={styles['testPicker']}>
                  <span>{t('testPickModels')}</span>
                  {testCandidates.map(model => (
                    <button
                      key={model}
                      type="button"
                      className={styles['secondaryButton']}
                      onClick={() => { void runTestConnection(row.entry.provider, model) }}
                    >
                      {model}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles['secondaryButton']}
                    onClick={() => setTestPick(undefined)}
                  >
                    {t('testCancel')}
                  </button>
                </div>
              ) : null}
              {testMessage !== undefined && testMessage.provider === row.entry.provider ? (
                <p className={testMessage.ok ? styles['testResultOk'] : styles['testResultError']}>
                  {testMessage.ok ? `✓ ${testMessage.text}` : `✗ ${testMessage.text}`}
                </p>
              ) : null}
```

- 对应的 CSS module（`*.module.css`）新增 `testPicker`（横向 flex、gap）、`testResultOk`（绿）、`testResultError`（红）三个类，颜色沿用该 section 既有的成功/错误色值。

- [ ] **Step 5: 运行测试确认通过**

Run: `pnpm exec vitest run packages/client/ui-settings-models/tests/components.client.spec.tsx`
Expected: PASS——新增 describe 与既有用例全绿

- [ ] **Step 6: 编译门**

Run: `pnpm exec tsc -b tsconfig.client.json`
Expected: 通过

- [ ] **Step 7: 提交**

```bash
git add packages/client/ui-settings-models
git commit -m "feat(ui-settings-models): Models 页每行测试连线按钮（模型选择 + 行内结果）"
```

---

### Task 4: Agent Note、README 核对与冒烟验证

**Files:**
- Create: `.agents/notes/implemented/<日期>-llm-test-connection.md`（Agent Note，格式遵循 `.agents/notes/` 目录的既有模板与 README）
- Verify: `packages/host/apiproxy/README.md`（若枚举 wire 方法或错误码则更新，否则不动）
- 冒烟脚本：临时文件（不提交）

**Interfaces:**
- Consumes: Task 1-3 全部产出
- Produces: 无（收尾）

- [ ] **Step 1: 写 Agent Note**

按 `.agents/notes/README.md` 的格式要求写 Agent Note：新增 `llm.testConnection` RPC 的动机（测试连线 UX 需求）、契约要点（1-token ping、session-title、20s 超时、凭据不落盘、llm-test-failed 错误码）、放 `implemented/` 下，命名 `2026-08-14-llm-test-connection.md`（以目录内既有文件命名为准）。

- [ ] **Step 2: 快照/真组合测试先例核查**

核查同页 `llm.discoverModels`（获取可用模型按钮）这一同级别的产品可见改动当初是否附带 keyless 快照或 Loader 真组合测试（搜 `.agents/notes/implemented/` 与 `test:snapshot`/`test:web` 用例中对 models 设置的引用）。若无先例，则本改动以 Task 2/3 的宿主单测 + 组件测试为准（GUI 测试分层已明确组件测试是 presentation 层合法测试面），并在 Agent Note 中记录该核查结论；若有先例，镜像之。

- [ ] **Step 3: README 核对**

检查 `packages/host/apiproxy/README.md` 是否列出 wire 方法/错误码清单；若列出则补 `llm.testConnection` 与 `llm-test-failed`，否则跳过（记录检查结果）。

- [ ] **Step 4: 冒烟验证 wire 链路（无需真实 key）**

在 harness 根目录启动真实服务并直接 POST RPC，验证错误信封完整走通：

```powershell
# 1) 启动 web（后台），等待 3080
$p = Start-Process -FilePath "cmd" -ArgumentList "/c","node apps/cli/lib/bin.js web" -WorkingDirectory "C:\Users\Rosary\Desktop\deepseek_desktop\harness" -PassThru -WindowStyle Hidden
for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; try { Invoke-WebRequest "http://127.0.0.1:3080" -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch {} }

# 2) 对未注册 route 发起测试连线 → 期望 llm-test-failed 错误信封（该提供方当前未注册）
$body = @{ type='client-request'; rpcId='smoke-1'; method='llm.testConnection'; payload=@{ route='nope'; model='m' } } | ConvertTo-Json -Depth 5
$resp = Invoke-RestMethod "http://127.0.0.1:3080/api/llm.testConnection" -Method Post -ContentType "application/json" -Body $body
$resp.result.ok | Out-Host        # 期望 False
$resp.result.error.code | Out-Host # 期望 llm-test-failed
$resp.result.error.message | Out-Host # 期望 该提供方当前未注册，无法测试

# 3) 清理
taskkill /pid $p.Id /T /F 2>$null | Out-Null
```

Expected: `ok=False`、`code=llm-test-failed`、`message=该提供方当前未注册，无法测试`（顺带验证 20s 内返回、无 500）。

- [ ] **Step 5: 全量回归（聚焦）**

Run: `pnpm exec vitest run packages/host/apiproxy/tests/api-proxy-config.spec.ts packages/client/ui-settings-models/tests/components.client.spec.tsx packages/client/ui-settings-models/tests/provider-form.client.spec.tsx`
Expected: 全绿

Run: `pnpm exec tsc -b tsconfig.host.json && pnpm exec tsc -b tsconfig.client.json`
Expected: 通过

- [ ] **Step 6: 提交**

```bash
git add .agents/notes/implemented
git commit -m "docs: llm.testConnection Agent Note"
```

（README 若有改动一并 `git add`）
