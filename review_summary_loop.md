# 审查报告：总结阶段反复重试、永不结束输出

## 结论摘要

软件在"最后总结阶段不断重复、不断重试、始终不结束输出"，根因不在前端 `shell-ui.js`，而在 harness 的 agent 循环与 `tool-goal` 的收尾（wrapup）机制。具体说：`tool-goal` 在目标标记为 `complete` 后，只是通过 `deferContext` 注入一段"请写总结、不要再调用工具"的上下文，但**从未显式调用 `exec.concludeTurn()` 来结束会话轮次**。收尾是否能结束，完全依赖模型在收到这段 wrapup 上下文后"自觉不再发起任何工具调用"。一旦模型在总结阶段又发起工具调用（最常见是再次调用 `goal` 的 `complete`，或误触发其他工具），`agent-loop` 就无法判定该步结束，于是 turn 循环反复继续、反复重新注入 wrapup，表现为不断重复总结、永不停下。

## 证据链路

### 1. 收尾靠"约定"而非"机制"结束

`harness/packages/goal/tool-goal/src/index.ts` 第 307-326 行，目标 `complete`/`blocked` 后：

- 第 313-325 行：当 `authority.kind === 'goal-round'` 时调用 `exec.deferContext(renderWrapupContext(...))`，向模型注入了"请写一段面向用户的总结、不要再调用任何工具"的指令。
- 第 326 行：函数 `return Promise.resolve(goalValue(goal))` —— 直接返回，**没有 `exec.concludeTurn()`**。

也就是说，"结束"这件事被设计成：期望模型在下一轮看到 wrapup 指令后，只输出文本总结、不调用任何工具。`agent-loop` 的 `step()` 只有在"本步没有工具调用"时（`toolCalls.length === 0`）才返回 `completed`（见下文）。

### 2. agent-loop 的结束判定

`harness/packages/core/agent-loop/src/agent.ts` 中 `step()`（约 393-399 行）：

- 没有工具调用 → `completed`（turn 结束）。
- 有工具调用 → 执行 `executeToolCalls`，只要其中任一结果 `concludesTurn === true` 才 `concluded`，返回 `completed`；否则返回 `null`（turn 继续）。

而 `goal` 工具只有 `complete`/`blocked` 两个分支通过 `ctx.goals.complete()`/`block()` 结束目标，但它**在本工具调用的返回值里没有把 `concludesTurn` 标记为 true**。真正能结束的，是模型**下一轮**不再调用工具的"自然结束"。

### 3. turn 循环为何停不下来

`agent.ts` 的 `turn()` 循环（约 263-300 行）逐 step 推进，break 条件是"该步已 completed 且 next-step 收件箱为空"。问题在于：

- wrapup 通过 `deferContext` 把总结指令塞进了 `next-step` 收件箱（`executeToolCalls` 内 `additionalContexts` → `acceptContext` → splice 到 `next-step`）。
- 模型据此写总结后，若**又发起工具调用**（哪怕只是再次 `goal`/`complete`，或任何被误判的工具），`toolCalls.length > 0` 且这些后续调用没有 `concludesTurn=true` → `step()` 返回 `null` → turn 不结束。
- 下一轮 preStep 又把这条 wrapup 上下文 claim 进来（`next-step` 仍非空），于是满足"继续循环"的条件，模型再写一份总结 → 再调工具 → 再注入 → 形成闭环。

## 最可能的两条触发路径

第一条（最常见）：模型在 wrapup 后再次调用 `goal` 工具的 `complete`。由于 `complete` 分支不显式 `concludeTurn`，且每次 `complete` 又 `deferContext(wrapup)`，导致 wrapup 被反复注入、模型反复"重新总结"。

第二条：模型在总结阶段误判、调用了其它工具（例如重新读取、重新检索、或重新发起某任务工具）。这些工具返回结果通常不带 `concludesTurn`，于是同样落入"有工具调用且未 concluded → 继续循环"。

无论哪条，本质都是同一机制缺陷：**收尾（wrapup）没有被编译成硬性的"结束"信号，而是寄托于模型行为约定**。模型的幻觉或工具误用会让这个约定破裂，循环无法自愈。

## 为何 `src/shell-ui.js` 不是原因

本次 `git diff src/shell-ui.js` 仅有约 119 行插入，内容为主题切换（light/dark）与诊断 UI 的代码，不涉及 agent 循环或总结渲染的主控逻辑。它只是桌面外壳的聊天壳，不具备触发"总结阶段重复"的能力。

## 复核建议（供后续修复参考，本次未改动代码）

1. 在 `tool-goal` 的 `complete`/`blocked` 分支中，`deferContext(wrapup)` 之后显式调用 `exec.concludeTurn()`，使收尾成为硬性结束信号，而非仅靠模型约定。或更稳妥地：把 `concludesTurn` 挂在 wrapup 这一步的工具结果上。
2. 在 `agent-loop` 的 `turn()` 中增加"wrapup/repeat 检测"：若连续多个 step 仅重复注入相同 wrapup 上下文且无新进展（step 数或消息内容无变化），强制结束并归档，避免无限循环。
3. 在 `goal-round-driver` 侧确认目标 `complete` 后 `phase`/`roundsStarted` 是否被干净地置为终态，避免 goal 仍处于 `active`+`armed` 导致 round 持续递增、wrapup 反复注入。
4. 验证 `renderWrapupContext` 的措辞是否足够强地约束"不要调用工具"，但注意措辞无法替代硬性机制。

## 涉及文件

- `harness/packages/goal/tool-goal/src/index.ts`（第 307-326 行：complete/blocked 注入 wrapup，但未 concludeTurn）
- `harness/packages/core/agent-loop/src/agent.ts`（`step()` 结束判定、`turn()` 循环 break 条件）
- `harness/packages/core/agent-loop/src/tool-calls.ts`（`executeToolCalls` 通过 `additionalContexts` 把 deferred 上下文送入下一 step）
- `harness/packages/goal/goal-round-driver/src/index.ts`（round 上限与 blocked 逻辑，理论上封顶但依赖 goal 终态正确）

## 限制

本报告为纯代码审查，未运行程序、未改动任何代码。对于"模型究竟在总结阶段发起了哪一类多余工具调用"的确切触发实例，建议结合运行时日志（`AppData/Local/com.rosary.deepseek-desktop/logs/harness.log`，关注 wrapup 之后的 `tool/call` 事件序列）进一步确认，以区分上述两条路径中哪一条占主导。
