# Agent Note: Test connection for model providers in the Models page

Status: implemented

English | [中文](2026-08-14-llm-test-connection.zh.md)

## Problem

A configured provider in the Models page could not be trusted until the first turn: a saved credential, endpoint, or model name might be wrong, and the user learned it only when the first real request failed. The reference implementation (the andeyunhui client) shipped a "test connection" command; the harness web UI had none. The Models page needed a per-row "测试连线" (Test connection) action that verifies the stored credential, endpoint, and model name with one real minimal request and reports latency, so a user can prove a provider is usable before relying on it.

## Decision

A new `llm.testConnection` RPC mirrors the `llm.discoverModels` chain end to end — the contract, the handler, and the client wiring — and a per-row button in the Models page drives it.

**The wire contract.** `testConnection({ route, model })` answers `{ latencyMs }` on success; every failure is a `llm-test-failed` error whose message is the classified adapter text and whose details name `{ provider, model }`, never a credential. The request payload carries no key — the adapter resolves the stored credential internally — and nothing is written: no configuration or credential change results. Like the [draft-provider-endpoint-interrogation](../architecture/2026-08-04-draft-provider-endpoint-interrogation.md) `model-discovery-failed` discipline, the failure details repeat only what the caller already sent. The method joins `PRIVILEGED_METHODS` in `dsh-client-connection` with the same fence and reason as `llm.discoverModels`: it sends a model request with the stored credential and can probe any configured endpoint.

**Seven wiring points** carry the method across the stack: the `LlmApi['testConnection']` signature (with its "Nothing is written" JSDoc), the zod request/value schemas, the `RpcMethodMap` registration, the `RpcErrorDetailsMap` code plus the error-schema branch, the `UNARY_ROUTES` entry, the client (`IApiClient`, `UNARY_VALUE_SCHEMAS`, `AbstractApiClient`), and the privileged-fence entry. Any missed point is a compile error, which is how Task 1 verified the wiring.

**The handler.** `prepareCall({ provider: route, model, maxTokens: 1 })` then `stream` a single-token `createUserMessage` ("ping", sourced `dsh-apiproxy`) with `maxTokens: 1` and `purpose: 'session-title'`, which disables thinking. A 20-second `AbortController` bounds a misbehaving endpoint; the abort surfaces as a terminal `aborted` finish chunk. Latency runs from before `prepareCall` to the first `block-start`, `text-delta`, or `usage` chunk, or a successful `finish`, and is returned as `latencyMs`.

**The failure classification.** A nine-entry table maps `LlmFailure.code` to the row's next move in Chinese: `MISSING_CREDENTIAL` → 未配置 API Key，请先在编辑中填写; `INVALID_CREDENTIAL` → API Key 无效，请检查后重试; `AUTH` → 认证失败（API Key 被拒绝）; `RATE_LIMIT` → 请求被限流，请稍后重试; `INVALID_REQUEST` → 请求无效（模型名或参数有误）; `NO_ADAPTER` → 该提供方当前未注册，无法测试; `TIMEOUT`/`ABORTED` → 请求超时（20 秒）; `SERVER` → 服务端错误，请稍后重试; any other code falls back to `failure.message` verbatim. A non-`LlmError` exception folds into 连接失败：<message>.

**The row UI.** Each provider row's action area gains a Test connection button; clicking it opens an inline model picker listing that provider's configured models (from `llm.models`). Choosing a model fires the RPC and the row shows `✓ 连接成功（{model}，耗时 {ms} ms）` or `✗ <classified message>` inline. A provider with no configured models shows 请先配置模型，再测试连线。 without sending a request. While a test runs, that row's button is disabled and reads 测试中…, so one row cannot double-fire; the copy lives in the section's `locales.ts` for zh and en, and the three result/picker styles are CSS-module classes on the row.

## Verification

The privileged-fence placement is pinned in `node-half.host.spec.ts`, the wire route in `client-handler.spec.ts`, and the row behavior in `components.client.spec.tsx` (the new `model test connection` describe); all three suites and the host/client `tsc -b` builds pass. Against the real service, an unregistered route short-circuits before any credential is needed, so the whole envelope is provable keylessly: `POST /api/llm.testConnection` with `{ route: "nope", model: "m" }` returns HTTP 200 with `{ "ok": false, "error": { "code": "llm-test-failed", "message": "该提供方当前未注册，无法测试", "details": { "provider": "nope", "model": "m" } } }` in under 20 seconds. The adapter registry being empty is why a stray stream fails loud there, which the smoke confirmed.

## Alternatives considered

- **Pure-frontend instant feedback instead of a real request.** Rejected: the point of a test connection is to verify the stored credential, endpoint, and model name against the live provider; client-side checks prove none of them. The 20-second bound exists precisely because a real request is what is being made.
- **Walking the settings layer instead of a new RPC.** Rejected: `testConnection` makes a model request with the stored credential — an outbound side effect, not a settings read or write. Mirroring `discoverModels` keeps the whole chain, including the privileged fence, in one shape and one place.
- **A bare endpoint probe instead of a one-token chat.** Rejected: pinging the base URL proves only reachability, not that the key is accepted or the model name resolves; the recorded semantics were explicitly "a real minimal chat call, not mere endpoint probing."
- **Accepting a draft key for the test.** Rejected: `discoverModels` carries a draft key that is never stored, but this is a row-level test of the already-stored credential; sending a draft key would test something the deployment does not run.

## Consequences

A user can now prove a provider row before trusting it: real latency on success, and a classified next move on failure, shown inline on the row. The request writes no configuration or credential, no key crosses the wire, the 20-second bound keeps a misbehaving endpoint from holding the row, and the same privileged fence as `discoverModels` gates it.

Four coverage and behavior facts are deliberate. (1) The success path was not verified against a real `DEEPSEEK_API_KEY`; the keyless smoke and unit tests cover only the classified-failure and unregistered-route paths, leaving the live success path to manual testing. (2) The mapping table has nine entries but the tests assert five — success, `MISSING_CREDENTIAL`, `AUTH`, `ABORTED`, and unregistered-route; the other four codes are covered by the same helper but not directly pinned. (3) Single-slot concurrency means opening a second row's picker while the first row tests lets the second row's result overwrite the first row's displayed line — planned behavior, not a bug, and not guarded against. (4) The empty-model case asserts the 请先配置模型 prompt and the absent picker, but not that `testConnection` was not called.

The precedent check is recorded because this is a product-visible Models-page change at the same level as the earlier `discoverModels` UI. The `discoverModels` endpoint-interrogation button has no keyless snapshot or Loader real-composition test: it is covered by keyless component tests (`provider-form.client.spec.tsx`, `describe('endpoint interrogation')`), and the web e2e lane's `models-settings.e2e.ts` covers the Models page only for configuration flows with zero model calls (a stray stream fails loud on the empty adapter registry). The only `toMatchSnapshot` in the client group lives in `ui-sidebar`, a different package. The new UI therefore follows the `discoverModels` precedent — host unit tests plus keyless component tests, with the real wire path proven by the smoke — and adds no snapshot or real-composition test of its own.
