# dsh-web-search-relay

DeepSeek Harness 插件：把 `web_search` 联网搜索改走免费/中继的服务端搜索，**不再扣 DeepSeek 官方余额**。

## 为什么需要它

DSH 自带的 `web-search-deepseek` 搜索通道硬编码走
`https://api.deepseek.com/anthropic/v1/messages`（Anthropic 兼容端点），每次都扣
`DEEPSEEK_API_KEY`（DeepSeek 官方账户）的钱——**与聊天用哪个模型无关**。本插件把搜索
改走免费/中继通道：智谱免费搜索 → 百炼 → Tavily，官方 DeepSeek 余额一分不花。

## 搜索后端（按序尝试，缺 key 的自动跳过）

| 后端 | 通道 | 费用 | 返回 | 需要注册 |
|---|---|---|---|---|
| `zhipu`（默认第一优先） | 智谱 `glm-4.7-flash` + `web_search` 工具 | **免费**（新用户额度；高峰可能 429，自动落百炼） | 检索后回答(content) | [open.bigmodel.cn](https://open.bigmodel.cn/) |
| `dashscope`（兜底） | 百炼原生 `enable_search`（qwen-plus） | 百炼按量，约几分钱/次 | 检索后回答(content) | 已有 key |
| `tavily`（可选，有真实来源链接） | Tavily 搜索 API | 免费 1000 次/月（注册需信用卡） | 结构化 url/title/snippet | [tavily.com](https://tavily.com/) |

## 安装

1. 把本目录加到 web profile 的依赖与 bundle（`~/.dsh/profiles/web/package.json`）：

   ```json
   {
     "dependencies": {
       "dsh-web-search-relay": "link:C:/Users/Rosary/Desktop/deepseek_desktop/dsh-web-search-relay"
     },
     "dsh": { "profile": { "bundles": [ ..., "dsh-web-search-relay" ] } }
   }
   ```

2. 在 `~/.dsh/profiles/web/cordis.patch.yml` 里把搜索提供方切到本插件并禁用官方通道：

   ```yaml
   - id: web
     config:
       searchProvider: relay-search

   - id: web-search-deepseek
     disabled: true
   ```

3. 在 `~/.dsh/profiles/web` 下执行 `pnpm install`，然后重启 `dsh web`。

4. 把平台 key 存进凭据（`~/.dsh/.credentials.yaml` 或在 Models 页填写）：
   `ZHIPU_API_KEY`（智谱）、`DASHSCOPE_API_KEY`（百炼，已有）、`TAVILY_API_KEY`（可选）。
   没有 key 的后端自动跳过；一个 key 都没有时搜索会明确报错提示。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `backends` | `[{type:zhipu},{type:dashscope}]` | 有序后端列表；`{type, model?, apiKeyEnv?, baseURL?}` |

## 计费

- 智谱 `glm-4-flash` + 联网搜索 = **免费**（新用户赠送额度；额度用尽后搜索会报错，可换百炼）。
- 百炼 `qwen-plus` 搜索 ≈ 每次 2k–4k token + 搜索插件费，约几分钱。
- 聊天模型（基元律动等）完全不受影响；DeepSeek 官方余额仅在你主动在 Models 页选择
  "DeepSeek" 官方模型时才会被消费。
