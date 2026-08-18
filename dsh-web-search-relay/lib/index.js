/**
 * dsh-web-search-relay
 *
 * Web-search provider for DeepSeek Harness that runs the `web_search` tool's
 * query through a relay's server-side search instead of the official DeepSeek
 * search endpoint (`https://api.deepseek.com/anthropic/v1`), so searches never
 * bill the `DEEPSEEK_API_KEY` balance.
 *
 * Backends (tried in configured order; a backend without its API key is
 * skipped, and the first backend that returns a result wins):
 *
 * - `zhipu` (智谱, default): OpenAI-compatible `chat/completions` with the
 *   `web_search` tool on the free `glm-4-flash` model — a genuinely FREE
 *   server-side search channel (new-user quota at open.bigmodel.cn).
 *   Returns the retrieved answer as `content` (no structured URL citations).
 * - `dashscope` (阿里云百炼): native text-generation with `enable_search`.
 *   Verified working on `qwen-plus` / `qwen3.7-max`. Returns the retrieved
 *   answer as `content`.
 * - `tavily`: dedicated search API (free tier 1000 credits/month, needs a
 *   credit card at registration). Returns structured `url/title/snippet`
 *   sources — the only backend with real citations.
 *
 * Each backend sends only its own credential; `DEEPSEEK_API_KEY` is never
 * used by this plugin.
 *
 * Registers the search provider id `relay-search`. To activate: point the
 * `web` row's `searchProvider` at `relay-search` and disable
 * `web-search-deepseek` in the profile's cordis.patch.yml (see README.md).
 */

export const name = 'web-search-relay'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Provider id registered in `ctx.web`; reference it from the `web` row config. */
export const PROVIDER_ID = 'relay-search'

/** Per-backend defaults: credential reference and endpoint origin. */
const BACKENDS = {
  zhipu: {
    apiKeyEnv: 'ZHIPU_API_KEY',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.7-flash',
  },
  dashscope: {
    apiKeyEnv: 'DASHSCOPE_API_KEY',
    endpoint: 'https://dashscope.aliyuncs.com',
    defaultModel: 'qwen-plus',
  },
  tavily: {
    apiKeyEnv: 'TAVILY_API_KEY',
    endpoint: 'https://api.tavily.com',
    defaultModel: undefined,
  },
}

/** Ordered backend selections; entries without a key are skipped. */
function resolveBackends(config) {
  const list = Array.isArray(config.backends) && config.backends.length > 0
    ? config.backends
    : [{ type: 'zhipu' }, { type: 'tavily' }, { type: 'dashscope' }]
  return list.map((entry) => {
    const base = BACKENDS[entry.type]
    if (base === undefined) {
      throw new Error(`web-search-relay: unknown backend type "${entry.type}" (known: ${Object.keys(BACKENDS).join(', ')})`)
    }
    return {
      type: entry.type,
      apiKeyEnv: entry.apiKeyEnv || base.apiKeyEnv,
      endpoint: (entry.baseURL || base.endpoint).replace(/\/+$/, ''),
      model: entry.model || base.defaultModel,
    }
  })
}

/**
 * Install the relay search provider.
 * @param ctx - Cordis context (provides `web` and optionally `credentials`).
 * @param config - `{ backends?: Array<{ type, model?, apiKeyEnv?, baseURL? }> }`.
 */
export function apply(ctx, config = {}) {
  const backends = resolveBackends(config)

  const resolveApiKey = async (apiKeyEnv) => {
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      try {
        const hit = await credentials.resolve(apiKeyEnv)
        if (hit !== undefined && typeof hit.value === 'string' && hit.value.length > 0) return hit.value
      } catch {
        // A broken credential seam falls through to the environment plane.
      }
    }
    return process.env[apiKeyEnv]
  }

  // Secret-free auxiliary-request record so the search is reconstructable from
  // the session log; logging must never break the search itself.
  const recordRequest = (payload) => {
    try {
      const agents = ctx.get('agents')
      const session = agents?.currentInitiator?.()?.session
      if (session !== undefined && typeof session.append === 'function') {
        session.append('web/relay-search-request', payload, { ignorable: true })
      }
    } catch {
      // ignore logging failures
    }
  }

  async function searchZhipu(backend, query, key, signal) {
    const body = {
      model: backend.model,
      messages: [{ role: 'user', content: `请搜索：${query}` }],
      tools: [{ type: 'web_search', web_search: { search_query: query } }],
      tool_choice: 'auto',
    }
    const payload = await postJson(`${backend.endpoint}/chat/completions`, body, key, signal, recordRequest, backend)
    const content = payload?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('web-search-relay: 智谱返回了空的搜索回答')
    }
    return { content, sources: [], truncated: false }
  }

  async function searchDashScope(backend, query, key, signal) {
    const body = {
      model: backend.model,
      input: { messages: [{ role: 'user', content: query }] },
      parameters: { enable_search: true, result_format: 'message', max_tokens: 1024 },
    }
    const payload = await postJson(`${backend.endpoint}/api/v1/services/aigc/text-generation/generation`, body, key, signal, recordRequest, backend)
    const content = payload?.output?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('web-search-relay: 百炼返回了空的搜索回答')
    }
    return { content, sources: [], truncated: false }
  }

  async function searchTavily(backend, query, key, signal) {
    const body = { api_key: key, query, max_results: 6, include_answer: true }
    const payload = await postJson(`${backend.endpoint}/search`, body, key, signal, recordRequest, backend)
    const results = Array.isArray(payload?.results) ? payload.results : []
    const sources = results
      .filter((item) => typeof item?.url === 'string' && item.url.length > 0)
      .map((item) => ({
        url: item.url,
        ...typeof item.title === 'string' && item.title.length > 0 ? { title: item.title } : {},
        ...typeof item.content === 'string' && item.content.length > 0 ? { snippet: item.content } : {},
      }))
    const content = typeof payload?.answer === 'string' && payload.answer.length > 0 ? payload.answer : undefined
    if (sources.length === 0 && content === undefined) {
      throw new Error('web-search-relay: Tavily 没有返回任何结果')
    }
    return { ...content !== undefined ? { content } : {}, sources, truncated: false }
  }

  const SEARCHERS = {
    zhipu: searchZhipu,
    dashscope: searchDashScope,
    tavily: searchTavily,
  }

  ctx.web.registerSearchProvider({
    id: PROVIDER_ID,
    available() {
      return true
    },
    async search(request, signal) {
      const failures = []
      for (const backend of backends) {
        const key = await resolveApiKey(backend.apiKeyEnv)
        if (key === undefined || key.length === 0) {
          ctx.logger?.debug?.(`web-search-relay: skipping ${backend.type} (no key for ${backend.apiKeyEnv})`)
          continue
        }
        try {
          return await SEARCHERS[backend.type](backend, request.query, key, signal)
        } catch (error) {
          failures.push(`${backend.type}: ${String(error)}`)
          ctx.logger?.warn?.(`web-search-relay: ${backend.type} search failed: ${String(error)}`)
          if (signal?.aborted === true) throw error
        }
      }
      if (failures.length === 0) {
        throw new Error(
          'web-search-relay: 没有可用的搜索后端（缺少 API key）。请注册任一平台并在凭据中配置：'
          + 'ZHIPU_API_KEY（智谱免费）/ DASHSCOPE_API_KEY（百炼）/ TAVILY_API_KEY',
        )
      }
      throw new Error(`web-search-relay: 所有搜索后端均失败。\n${failures.join('\n')}`)
    },
  })
}

/** POST one JSON body and parse the response, recording the secret-free request. */
async function postJson(endpoint, body, key, signal, recordRequest, backend) {
  recordRequest({ backend: backend.type, endpoint, body })
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(body),
      ...signal !== undefined ? { signal } : {},
    })
  } catch (error) {
    if (signal?.aborted === true) throw error
    throw new Error(`请求失败: ${String(error)}`)
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`
    try {
      const parsed = await response.json()
      if (parsed !== null && typeof parsed === 'object') {
        const detail = typeof parsed.message === 'string'
          ? parsed.message
          : typeof parsed.error === 'string'
            ? parsed.error
            : parsed.error?.message
        if (typeof detail === 'string' && detail.length > 0) message = detail
      }
    } catch {
      // keep the status-based message
    }
    throw new Error(message)
  }
  try {
    return await response.json()
  } catch (error) {
    throw new Error(`响应解析失败: ${String(error)}`)
  }
}
