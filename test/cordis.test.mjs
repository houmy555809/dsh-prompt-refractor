/**
 * Regression test against the real Cordis runtime (not the fake ctx used by
 * host.test.mjs). This is the check that catches Cordis's rule "cannot get
 * property X without inject": every service the handlers read must be read
 * from the injection-scoped context, and the route effects must be owned by
 * that scope.
 *
 * Skipped when the Cordis package cannot be resolved (for example when dev
 * dependencies are not installed); host.test.mjs covers the behaviour without
 * Cordis.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

async function loadCordis() {
  try {
    const mod = await import('@deepseek-ai/cordis')
    return typeof mod.Context === 'function' ? mod.Context : null
  } catch {
    return null
  }
}

const Context = await loadCordis()

test('real Cordis: routes activate inside the injection scope, serve, and dispose', { skip: Context === null }, async () => {
  const plugin = await import('../index.js')
  const routes = new Map()
  const calls = []
  const agent = {
    session: {
      id: 'sess-1',
      deriveMessages: () => [
        { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'earlier user message' }] },
        { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'earlier assistant answer' }] },
      ],
    },
  }
  const llm = {
    async prepareCall(config, signal, configure) {
      const finalConfig = {
        provider: config.provider,
        model: config.model,
        ...(configure
          ? configure({ maxTokens: config.maxTokens }, { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] } })
          : {}),
      }
      calls.push({ config, finalConfig })
      return {
        config: finalConfig,
        stream: (options) =>
          (async function* generate() {
            calls.at(-1).options = options
            yield { type: 'text-delta', index: 0, text: 'Refined via real Cordis' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })(),
      }
    },
    async resolveModelInfo(provider, model) {
      return { provider, id: model, name: 'DeepSeek-V4.1-Flash' }
    },
  }

  const ctx = new Context()
  ctx.provide('llm', llm)
  ctx.provide('agents', { get: (id) => (id === 'sess-1' ? agent : undefined) })
  ctx.provide('webServer', {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  })
  ctx.provide('connection', {
    admit(req) {
      return req.headers['x-test-reject'] ? { rejection: 401 } : { peer: { id: 'p1' } }
    },
  })

  const fiber = ctx.plugin(plugin, { provider: 'deepseek-official', model: 'deepseek-flash', maxOutputTokens: 4096, timeoutMs: 60000 })
  await fiber
  assert.deepEqual([...routes.keys()].sort(), ['/prompt-refractor/health', '/prompt-refractor/refine'])

  async function call(path, method, body, headers = {}) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
    req.method = method
    req.url = path
    req.headers = headers
    const res = {
      statusCode: 0,
      headers: {},
      body: '',
      writableEnded: false,
      setHeader(key, value) {
        this.headers[key.toLowerCase()] = value
      },
      end(chunk) {
        if (chunk !== undefined) this.body += String(chunk)
        this.writableEnded = true
      },
    }
    await routes.get(path).handler(req, res)
    return { status: res.statusCode, json: JSON.parse(res.body) }
  }

  // Neither handler may throw "cannot get property llm/agents without inject".
  const health = await call('/prompt-refractor/health', 'GET')
  assert.equal(health.status, 200)
  assert.equal(health.json.ok, true)
  assert.equal(health.json.hasLlm, true)
  assert.equal(health.json.routeResolved, true)

  const denied = await call('/prompt-refractor/health', 'GET', undefined, { 'x-test-reject': '1' })
  assert.equal(denied.status, 401)
  assert.equal(denied.json.code, 'unauthorized')

  const refine = await call('/prompt-refractor/refine', 'POST', { sessionId: 'sess-1', draft: 'make it better' })
  assert.equal(refine.status, 200)
  assert.equal(refine.json.ok, true)
  assert.equal(refine.json.refined, 'Refined via real Cordis')
  assert.equal(refine.json.contextCount, 2)
  assert.ok(calls[0].options.messages[0].content[0].text.includes('earlier assistant answer'))
  assert.equal(calls[0].finalConfig.reasoningEffort, 'low')

  const missing = await call('/prompt-refractor/refine', 'POST', { sessionId: 'nope', draft: 'x' })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'session-not-found')

  // Disposal removes the route effects owned by the injection scope.
  await fiber.dispose()
  assert.equal(routes.size, 0)
})

test('real Cordis: the schemastery Config rejects invalid config at activation', { skip: Context === null }, async () => {
  const plugin = await import('../index.js')
  const ctx = new Context()
  const fiber = ctx.plugin(plugin, { timeoutMs: 0 })
  await assert.rejects(async () => { await fiber }, /invalid config/)
})

test('real Cordis: no routes when the web carrier or model services are absent', { skip: Context === null }, async () => {
  const plugin = await import('../index.js')

  // webServer absent: the plugin activates without registering anything.
  let ctx = new Context()
  ctx.provide('llm', { prepareCall: async () => { throw new Error('unused') } })
  ctx.provide('agents', { get: () => undefined })
  ctx.provide('connection', { admit: () => ({ peer: {} }) })
  const noWeb = ctx.plugin(plugin, {})
  await noWeb

  // llm absent: the injection scope never activates, so no routes exist.
  ctx = new Context()
  ctx.provide('agents', { get: () => undefined })
  ctx.provide('connection', { admit: () => ({ peer: {} }) })
  const routes = []
  ctx.provide('webServer', { register(route) { routes.push(route); return () => {} } })
  const noLlm = ctx.plugin(plugin, {})
  await noLlm
  assert.deepEqual(routes, [])
})
