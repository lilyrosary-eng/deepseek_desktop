/**
 * dsh-provider-failover
 *
 * Ordered provider failover for DeepSeek Harness agent requests.
 *
 * Each chain is a list of `{ provider, model }` selections. When a request
 * starts on any selection inside a chain and the provider call fails, the
 * plugin advances to the next selection in that chain and asks the agent loop
 * to retry. On turn end or a fatal agent error the per-agent state is cleared,
 * so the next turn starts from the user's normal default selection again.
 *
 * The plugin deliberately runs after image-routing rewrites, so a vision
 * fallback call that fails can continue down its own vision chain.
 */

export const name = 'provider-failover'

/** Find the chain and current index for a provider/model pair. */
function findChain(chains, provider, model) {
  for (const chain of chains || []) {
    const selections = chain?.selections || []
    const index = selections.findIndex((s) => s?.provider === provider && s?.model === model)
    if (index !== -1) {
      return { chain, index }
    }
  }
  return undefined
}

/**
 * Install the failover plugin.
 * @param ctx - Cordis context.
 * @param config - `{ chains: Array<{ id?: string, selections: Array<{ provider: string, model: string }> }> }`
 */
export function apply(ctx, config = {}) {
  const chains = config.chains || []
  /** @type {Map<object, { chain: { selections: Array<{ provider: string, model: string }> }, index: number }>} */
  const states = new Map()

  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.on('agent/request', async ({ agent: scopedAgent }, next) => {
      const proposed = await next()
      const state = states.get(scopedAgent)
      const found = findChain(chains, proposed.provider, proposed.model)

      // An active failover overrides the request only while the request still
      // belongs to the same chain. A different chain (for example image-routing
      // moved the request to a vision model) starts fresh from that chain.
      if (state) {
        if (found && found.chain === state.chain) {
          const selection = state.chain.selections[state.index]
          if (selection) {
            return {
              ...proposed,
              provider: selection.provider,
              model: selection.model,
            }
          }
        }
        states.delete(scopedAgent)
      }

      // Remember which chain this request belongs to for the next error.
      if (found) {
        states.set(scopedAgent, { chain: found.chain, index: found.index })
      }
      return proposed
    })

    agent.ctx.on('agent/request-error', async ({ agent: scopedAgent, provider }, next) => {
      const state = states.get(scopedAgent)
      if (state) {
        const current = state.chain.selections[state.index]
        if (current && current.provider === provider) {
          if (state.index < state.chain.selections.length - 1) {
            const from = current
            state.index += 1
            const to = state.chain.selections[state.index]
            ctx.logger.warn(
              `[provider-failover] ${from.provider}/${from.model} failed; retrying with ${to.provider}/${to.model}`,
            )
            return { kind: 'retry' }
          }
          ctx.logger.warn(
            `[provider-failover] ${current.provider}/${current.model} failed and no further fallback in chain`,
          )
        }
      }
      return next()
    }, { prepend: true })

    agent.ctx.on('agent/turn-stopping', ({ agent: scopedAgent }) => {
      states.delete(scopedAgent)
    })

    agent.ctx.on('agent/error', ({ agent: scopedAgent }) => {
      states.delete(scopedAgent)
    })
  })

  ctx.effect(() => () => {
    states.clear()
  }, 'provider-failover: clear failover state')
}
