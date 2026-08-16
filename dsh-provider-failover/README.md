# dsh-provider-failover

DeepSeek Harness 插件：按顺序自动切换模型提供商（魔塔 → 百炼 → 基元律动兜底）。

当一次请求失败时，插件会在当前 chain 中前进到下一个 `provider/model` 并让 agent 重试；同一轮后续请求继续使用已切换到的 provider，直到轮次结束或出错后重置。

## 配置

chain 定义在 `cordis.patch.yml`：

```yaml
- insert:
    - id: provider-failover
      name: dsh-provider-failover
      config:
        chains:
          - id: reasoning
            selections:
              - provider: modelscope
                model: deepseek-ai/DeepSeek-V4-Flash-0731
              - provider: bailian
                model: deepseek-v4-flash
              - provider: jiyuanlvdong
                model: deepseek-v4-flash-0731
          - id: vision
            selections:
              - provider: modelscope
                model: Qwen/Qwen3-VL-32B-Instruct-FP8
              - provider: bailian
                model: qwen3-vl-flash
              - provider: jiyuanlvdong
                model: kimi-k2.5
```

插件会匹配请求当前的 `provider/model` 属于哪条 chain，并从该位置继续向后兜底。
用户自选的模型不在预设链里时，会自动生成“当前模型 → 默认降级池”的动态链。

每个供应商默认放 5 个候选模型：魔塔 5 个 → 百炼 5 个 → 基元律动 5 个；
全部失败后停止任务，并在错误信息里复述原始输入。

> 多模态图片路由的视觉侧调用不走 agent 事件，因此另外给 `dsh-llm-image-routing`
> 打了 `fallbackChain` 补丁（见同目录 `image-routing-fallback-chain.patch`），
> 视觉模型会按 魔塔 → 百炼 → 基元律动 依次尝试。

## 安装到 web profile

在 `~/.dsh/profiles/web/package.json` 中加入依赖与 bundle：

```json
{
  "dependencies": {
    "dsh-provider-failover": "link:C:/Users/Rosary/Desktop/deepseek_desktop/dsh-provider-failover"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-provider-failover"
      ]
    }
  }
}
```

然后在 `~/.dsh/profiles/web` 下执行：

```sh
pnpm install
```

重启 `dsh web` / DeepSeek 桌面助手即可生效。
