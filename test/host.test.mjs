/**
 * Host unit tests for dsh-prompt-refractor.
 *
 * These tests import the real plugin entry and drive its registered HTTP
 * handlers through a fake Cordis context (llm, agents, webServer, connection).
 * No running DSH instance is required.
 *
 * Run: node --test test/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, inject, Config, REFINE_PATH, HEALTH_PATH } from '../index.js'

const BODY_LIMIT = 2_000_000

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

function makeUser(text) {
  return { id: `u-${Math.random()}`, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
}

function makeAssistant(blocks) {
  return {
    id: `a-${Math.random()}`,
    role: 'assistant',
    source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' },
    content: blocks,
  }
}

function makeTool(text, toolCallId = 'call-1', isError = false) {
  return {
    id: `t-${Math.random()}`,
    role: 'tool',
    source: { kind: 'tool', callId: toolCallId },
    toolCallId,
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text }],
  }
}

function makeSystem(text) {
  return { id: 'sys', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text }] }
}

function makeRes() {
  return {
    statusCode: 200,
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
}

function makeReq(method, body, extraHeaders = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const req = Readable.from(chunks)
  req.method = method
  req.url = '/prompt-refractor/refine'
  req.headers = { ...extraHeaders }
  return req
}

/** Default chunk stream carrying `text` through the delta + block-end protocol. */
function defaultChunks(text = 'Refined prompt', usage = { inputTokens: 120, outputTokens: 12, totalTokens: 132 }) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: text.slice(0, 5) },
    { type: 'text-delta', index: 0, text: text.slice(5) },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/**
 * Fake LLM service. `behavior` can override individual methods.
 * Records every prepareCall config and the final stream options.
 */
function makeLlm(behavior = {}) {
  const calls = []
  const modelInfo = {
    name: 'DeepSeek-V4.1-Flash',
    reasoning: {
      efforts: behavior.efforts ?? [{ id: 'off' }, { id: 'low' }, { id: 'high' }, { id: 'max' }],
    },
  }
  return {
    calls,
    async prepareCall(config, signal, configure) {
      if (behavior.prepareCall) return behavior.prepareCall(config, signal, configure, { calls, modelInfo })
      const record = { config, signal }
      calls.push(record)
      const controls = { maxTokens: config.maxTokens }
      const resolved = configure
    ? configure({ ...controls }, { ...modelInfo, reasoning: behavior.reasoning === undefined ? modelInfo.reasoning : behavior.reasoning })
    : controls
      const finalConfig = { provider: config.provider, model: config.model, ...resolved }
      record.finalConfig = finalConfig
      return {
        config: finalConfig,
        stream(options) {
          record.options = options
          if (behavior.stream) return behavior.stream(options, record)
          const chunks = behavior.chunks ?? defaultChunks(behavior.text)
          return (async function* generate() {
            for (const chunk of chunks) yield chunk
          })()
        },
      }
    },
    async resolveModelInfo(provider, model) {
      if (behavior.resolveError) throw behavior.resolveError
      return { provider, id: model, ...modelInfo }
    },
    ...(behavior.llmOverrides ?? {}),
  }
}

function makeAgent(messages, { deriveError, id = 'session-1' } = {}) {
  const appendCalls = []
  return {
    appendCalls,
    session: {
      id,
      deriveMessages() {
        if (deriveError) throw deriveError
        return messages
      },
      append(...args) {
        appendCalls.push(args)
      },
    },
  }
}

/**
 * Build a fake plugin context and activate the plugin.
 * Returns helpers to call the routes and inspect registrations.
 */
function setup({ config, llm, agents, admit, omitServices = [], omit = [], webServerPresent = true, injectServices = true } = {}) {
  const routes = new Map()
  const disposers = []
  const registers = []
  const agentMap = agents ?? new Map([['session-1', makeAgent([makeUser('Hello')])]])
  const admissionCalls = []

  if (llm === undefined && !omit.includes('llm')) llm = makeLlm()
  if (!omit.includes('agents')) agents = { get: (id) => agentMap.get(id) }

  const connection =
    omit.includes('connection')
      ? undefined
      : {
          admit(req) {
            admissionCalls.push(req)
            if (admit) return admit(req)
            return { peer: { id: 'peer-1' } }
          },
        }

  const webServer = webServerPresent
    ? {
        register(route) {
          registers.push(route)
          if (routes.has(route.path)) throw new Error(`duplicate route ${route.path}`)
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        },
      }
    : undefined

  // Mirrors the Cordis injection scope: only injected services are readable here.
  const webCtx = {
    webServer,
    llm,
    agents,
    ...(connection === undefined ? {} : { connection }),
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  const root = {
    llm,
    agents,
    inject(deps, callback) {
      if (!injectServices) return
      for (const dep of deps) {
        if (dep === 'webServer' && !webServer) return
        if (dep === 'connection' && !connection) return
        if (dep === 'llm' && !llm) return
        if (dep === 'agents' && !agents) return
      }
      callback(webCtx)
    },
  }

  if (!omit.includes('apply')) apply(root, config)

  async function request(path, method = 'POST', body, headers = {}) {
    const route = routes.get(path)
    assert.ok(route, `route not registered: ${path}`)
    const req = makeReq(method, body, headers)
    const res = makeRes()
    if (typeof route.handler === 'function') await route.handler(req, res)
    else throw new Error('route handler is not a function')
    let json
    try {
      json = res.body.length > 0 ? JSON.parse(res.body) : undefined
    } catch {
      json = undefined
    }
    return { res, json }
  }

  const refine = (body, headers) => request(REFINE_PATH, 'POST', body, headers)
  const health = (method = 'GET') => request(HEALTH_PATH, method)

  return { root, webCtx, routes, registers, disposers, agentMap, llm, admissionCalls, request, refine, health, connection }
}

// ---------------------------------------------------------------------------
// Module shape & config
// ---------------------------------------------------------------------------

test('exports apply, inject, and a Standard Schema Config', () => {
  assert.equal(typeof apply, 'function')
  assert.ok(Array.isArray(inject))
  assert.ok(Config && typeof Config['~standard']?.validate === 'function')
})

test('Config applies defaults and validates the four contract keys', () => {
  const defaults = Config['~standard'].validate({})
  assert.equal(defaults.issues, undefined)
  assert.deepEqual(defaults.value, {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    maxOutputTokens: 4096,
    timeoutMs: 60000,
  })

  const explicit = Config['~standard'].validate({ provider: 'p', model: 'm', maxOutputTokens: 100, timeoutMs: 500 })
  assert.deepEqual(explicit.value, { provider: 'p', model: 'm', maxOutputTokens: 100, timeoutMs: 500 })

  for (const bad of [
    { provider: '' },
    { provider: '   ' },
    { provider: 5 },
    { model: '   ' },
    { maxOutputTokens: 0 },
    { maxOutputTokens: -1 },
    { maxOutputTokens: 1.5 },
    { maxOutputTokens: '4096' },
    { timeoutMs: 0 },
    { timeoutMs: 600001 },
  ]) {
    const result = Config['~standard'].validate(bad)
    assert.ok(Array.isArray(result.issues) && result.issues.length > 0, `expected issues for ${JSON.stringify(bad)}`)
  }
})

test('apply rejects invalid config synchronously', () => {
  for (const bad of [{ timeoutMs: 0 }, { maxOutputTokens: 1.5 }, { provider: '' }, { provider: 7 }, 'nope', 42, []]) {
    assert.throws(() => setup({ config: bad }), /invalid config|config must be an object/i, `for ${JSON.stringify(bad)}`)
  }
  assert.doesNotThrow(() => setup({ config: undefined }))
  assert.doesNotThrow(() => setup({ config: null }))
})

test('unknown config keys are ignored and do not change the defaults', () => {
  const { refine } = setup({ config: { provider: 'p', model: 'm', extra: 'ignored' } })
  return refine({ sessionId: 'session-1', draft: 'x' }).then(({ json }) => {
    assert.equal(json.ok, true)
    assert.deepEqual(json.model, { provider: 'p', model: 'm' })
  })
})

// ---------------------------------------------------------------------------
// Optional injection / route registration
// ---------------------------------------------------------------------------

test('registers exactly the refine and health exact routes', () => {
  const s = setup()
  assert.deepEqual([...s.routes.keys()].sort(), [REFINE_PATH, HEALTH_PATH].sort())
  assert.equal(s.routes.get(REFINE_PATH).kind, 'exact')
  assert.equal(s.routes.get(HEALTH_PATH).kind, 'exact')
  assert.equal(s.disposers.length, 2)
})

test('is harmless when webServer/connection are absent', () => {
  const noWeb = setup({ webServerPresent: false })
  assert.equal(noWeb.routes.size, 0)
  assert.equal(noWeb.registers.length, 0)

  const noConnection = setup({ omit: ['connection'] })
  assert.equal(noConnection.routes.size, 0)

  const noInject = setup({ injectServices: false })
  assert.equal(noInject.routes.size, 0)
})

// ---------------------------------------------------------------------------
// Auth fence
// ---------------------------------------------------------------------------

test('auth: 401 rejection is enforced on both routes before any work', async () => {
  const s = setup({ admit: () => ({ rejection: 401 }) })
  const refine = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(refine.res.statusCode, 401)
  assert.deepEqual(refine.json, {
    ok: false,
    code: 'unauthorized',
    error: 'Your harness session is not authenticated. Reload the page and try again.',
  })
  assert.equal(s.llm.calls.length, 0)

  const health = await s.health()
  assert.equal(health.res.statusCode, 401)
  assert.equal(health.json.ok, false)
  assert.equal(health.json.code, 'unauthorized')
  assert.equal(s.admissionCalls.length, 2)
})

test('auth: 403 rejection is reported as forbidden', async () => {
  const s = setup({ admit: () => ({ rejection: 403 }) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 403)
  assert.equal(json.code, 'forbidden')
  assert.match(json.error, /trusted harness origin/i)
  assert.equal(s.llm.calls.length, 0)
})

test('auth: rejection wins over method and body validation', async () => {
  const s = setup({ admit: () => ({ rejection: 401 }) })
  const wrongMethod = await s.request(REFINE_PATH, 'GET')
  assert.equal(wrongMethod.res.statusCode, 401)
  const badJson = await s.refine('{not json')
  assert.equal(badJson.res.statusCode, 401)
})

test('auth: missing connection service yields a non-2xx service error', async () => {
  // webCtx has connection removed after injection; handler must still refuse.
  const s = setup()
  delete s.webCtx.connection
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 503)
  assert.equal(json.ok, false)
  assert.equal(s.llm.calls.length, 0)
})

test('auth: throwing admit() is treated as unauthorized', async () => {
  const s = setup({ admit: () => { throw new Error('boom') } })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 401)
  assert.equal(json.code, 'unauthorized')
})

// ---------------------------------------------------------------------------
// Refine: happy path, full context, prompt construction
// ---------------------------------------------------------------------------

const HISTORY = [
  makeSystem('HARNESS SYSTEM PROMPT — must not be forwarded'),
  makeUser('We are building a CLI tool in src/cli.js.'),
  makeAssistant([
    { type: 'reasoning', text: 'INTERNAL REASONING — must not be forwarded' },
    { type: 'text', text: 'Use commander and export main().' },
    { type: 'tool-call', id: 'call-1', name: 'read_file', arguments: '{"path":"src/cli.js"}' },
  ]),
  makeTool('export function main() { /* truncated */ }', 'call-1'),
  makeUser('The --verbose flag is not wired up.'),
]

test('refine: full context is included, draft is framed as JSON, and the route omits system/reasoning', async () => {
  const s = setup({
    agents: new Map([['session-1', makeAgent(HISTORY)]]),
    llm: makeLlm({ text: 'Fix the --verbose flag in src/cli.js so it is wired up correctly.' }),
  })
  const before = JSON.stringify(HISTORY)
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'fix the bug', locale: 'en' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.deepEqual(Object.keys(json).sort(), ['contextCount', 'model', 'ok', 'refined', 'usage'])
  assert.equal(json.ok, true)
  assert.equal(json.refined, 'Fix the --verbose flag in src/cli.js so it is wired up correctly.')
  assert.deepEqual(json.model, { provider: 'deepseek-official', model: 'deepseek-flash' })
  assert.equal(json.contextCount, 4)
  assert.deepEqual(json.usage, { inputTokens: 120, outputTokens: 12, totalTokens: 132 })

  // The session was only read: no append, no mutation.
  assert.equal(JSON.stringify(HISTORY), before)
  assert.deepEqual(s.agentMap.get('session-1').appendCalls, [])

  assert.equal(s.llm.calls.length, 1)
  const call = s.llm.calls[0]
  assert.equal(call.config.provider, 'deepseek-official')
  assert.equal(call.config.model, 'deepseek-flash')
  assert.equal(call.config.maxTokens, 4096)
  assert.equal(call.finalConfig.reasoningEffort, 'low')
  assert.ok(call.signal instanceof AbortSignal)

  const { messages, system, sessionId } = call.options
  assert.equal(messages.length, 1)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].content[0].type, 'text')
  assert.equal(sessionId, 'session-1')
  assert.equal(call.options.purpose, undefined)
  assert.equal(call.options.maxTokens, 4096)

  // System prompt: refiner contract, not the harness system prompt.
  assert.match(system, /prompt refiner/i)
  assert.match(system, /Do not answer or carry out the request/)
  assert.match(system, /do not invent/i)
  assert.match(system, /must never begin with "\/"/)
  assert.match(system, /same language as the draft/)
  assert.match(system, /Output ONLY the refined prompt text/)
  assert.doesNotMatch(system, /HARNESS SYSTEM PROMPT/)
  assert.doesNotMatch(system, /oldest message\(s\) were omitted/)

  // User input: the full transcript + the draft as a JSON string.
  const input = messages[0].content[0].text
  assert.match(input, /Conversation history \(JSON array, oldest first\):/)
  assert.match(input, /Current draft \(JSON string\):/)
  assert.ok(input.includes('We are building a CLI tool in src/cli.js.'))
  assert.ok(input.includes('Use commander and export main().'))
  assert.ok(input.includes('The --verbose flag is not wired up.'))
  assert.ok(input.includes('[tool call] read_file('))
  assert.ok(input.includes('read_file'))
  assert.ok(input.includes('export function main()'))
  // The draft is framed as a JSON string, not as raw history.
  assert.ok(input.includes(JSON.stringify('fix the bug')))
  assert.ok(input.includes('Output only the refined prompt.'))
  // System prompt and internal reasoning are not part of the transcript.
  assert.ok(!input.includes('HARNESS SYSTEM PROMPT'))
  assert.ok(!input.includes('INTERNAL REASONING'))

  // Verify the transcript literal parses and contains all four entries in order.
  const historyLine = input.split('\n').find((line) => line.startsWith('[{"role"'))
  assert.ok(historyLine, 'expected a serialized JSON transcript line')
  const transcript = JSON.parse(historyLine)
  assert.equal(transcript.length, 4)
  assert.deepEqual(transcript.map((e) => e.role), ['user', 'assistant', 'tool', 'user'])
  assert.equal(transcript[1].content, 'Use commander and export main().\n[tool call] read_file({"path":"src/cli.js"})')
  assert.equal(transcript[2].toolCallId, 'call-1')
  assert.equal(transcript[2].content, 'export function main() { /* truncated */ }')
})

test('refine: config overrides flow to prepareCall and the stream', async () => {
  const messages = [makeUser('a'), makeUser('b')]
  const s = setup({
    config: { provider: 'custom-provider', model: 'custom-model', maxOutputTokens: 123, timeoutMs: 5000 },
    agents: new Map([['s2', makeAgent(messages, { id: 's2' })]]),
  })
  const { json } = await s.refine({ sessionId: 's2', draft: 'make this better' })
  assert.equal(json.ok, true)
  assert.deepEqual(json.model, { provider: 'custom-provider', model: 'custom-model' })
  assert.equal(json.contextCount, 2)
  const call = s.llm.calls[0]
  assert.equal(call.config.maxTokens, 123)
  assert.equal(call.options.provider, 'custom-provider')
  assert.equal(call.options.model, 'custom-model')
  assert.equal(call.options.sessionId, 's2')
})

test('refine: reasoningEffort picks the least offered effort and never sends an unsupported one', async () => {
  // deepseek-flash offers off/low/high/max -> low.
  let s = setup()
  await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(s.llm.calls[0].finalConfig.reasoningEffort, 'low')

  // A route offering only off -> off.
  s = setup({ llm: makeLlm({ efforts: [{ id: 'off' }, { id: 'high' }] }) })
  await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(s.llm.calls[0].finalConfig.reasoningEffort, 'off')

  // A route with no reasoning metadata -> omit the field (route default).
  s = setup({ llm: makeLlm({ reasoning: null }) })
  await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal('reasoningEffort' in s.llm.calls[0].finalConfig, false)

  // A route offering only high -> omit rather than send an invalid "low".
  s = setup({ llm: makeLlm({ efforts: [{ id: 'high' }] }) })
  await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal('reasoningEffort' in s.llm.calls[0].finalConfig, false)
})

test('refine: ordinary long histories are sent in full, never silently truncated', async () => {
  const messages = Array.from({ length: 500 }, (_, i) => makeUser(`message-${i}`))
  const s = setup({ agents: new Map([['session-1', makeAgent(messages)]]) })
  const { json } = await s.refine({ sessionId: 'session-1', draft: 'continue' })
  assert.equal(json.ok, true)
  assert.equal(json.contextCount, 500)
  const input = s.llm.calls[0].options.messages[0].content[0].text
  assert.ok(input.includes('"message-0"'))
  assert.ok(input.includes('"message-499"'))
  assert.doesNotMatch(s.llm.calls[0].options.system, /omitted/)
})

test('refine: absurdly large histories trim oldest messages with an explicit note', async () => {
  const big = 'x'.repeat(1_800_000)
  const messages = Array.from({ length: 9 }, (_, i) => makeUser(`entry-${i}-${big}`))
  const s = setup({ agents: new Map([['session-1', makeAgent(messages)]]) })
  const { json } = await s.refine({ sessionId: 'session-1', draft: 'continue' })
  assert.equal(json.ok, true)
  assert.ok(json.contextCount < 9, `expected trimming, got ${json.contextCount}`)
  assert.ok(json.contextCount >= 1)
  const input = s.llm.calls[0].options.messages[0].content[0].text
  const transcript = JSON.parse(input.split('\n').find((line) => line.startsWith('[{"role"')) )
  assert.equal(transcript.length, json.contextCount)
  // The newest entry is kept, the oldest is dropped, and the system prompt says so.
  assert.ok(transcript.at(-1).content.startsWith('entry-8-'))
  assert.ok(!transcript.some((e) => e.content.startsWith('entry-0-')))
  const dropped = 9 - json.contextCount
  assert.ok(s.llm.calls[0].options.system.includes(`the ${dropped} oldest message(s) were omitted`))
})

test('refine: empty derived history sends an empty array and contextCount 0', async () => {
  const s = setup({ agents: new Map([['session-1', makeAgent([])]]) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello there' })
  assert.equal(res.statusCode, 200)
  assert.equal(json.contextCount, 0)
  const input = s.llm.calls[0].options.messages[0].content[0].text
  assert.ok(input.includes('[]'))
})

// ---------------------------------------------------------------------------
// Language awareness
// ---------------------------------------------------------------------------

test('language: English draft uses the English system prompt and framing', async () => {
  const s = setup()
  await s.refine({ sessionId: 'session-1', draft: 'add a test for parser', locale: 'en' })
  const { system } = s.llm.calls[0].options
  const input = s.llm.calls[0].options.messages[0].content[0].text
  assert.match(system, /You are a prompt refiner/)
  assert.ok(input.startsWith('Conversation history (JSON array, oldest first):'))
})

test('language: Chinese locale switches the system prompt and framing to Chinese', async () => {
  const s = setup()
  await s.refine({ sessionId: 'session-1', draft: 'add a test for parser', locale: 'zh-CN' })
  const { system } = s.llm.calls[0].options
  const input = s.llm.calls[0].options.messages[0].content[0].text
  assert.match(system, /提示词精炼器/)
  assert.match(system, /必须使用与草稿相同的语言/)
  assert.match(system, /不要回答或执行用户的请求/)
  assert.ok(input.startsWith('对话历史（JSON 数组，按时间从旧到新）：'))
  assert.ok(input.includes('当前草稿（JSON 字符串）：'))
  assert.ok(input.endsWith('请只输出改写后的提示词正文。'))
})

test('language: a Chinese draft selects Chinese even without a locale', async () => {
  const s = setup()
  const { json } = await s.refine({ sessionId: 'session-1', draft: '帮我把这个函数改得更清楚一点' })
  assert.equal(json.ok, true)
  assert.match(s.llm.calls[0].options.system, /提示词精炼器/)
})

test('language: explicit en locale with CJK draft still treats the draft as Chinese', async () => {
  const s = setup()
  await s.refine({ sessionId: 'session-1', draft: '把 README 补全', locale: 'en' })
  assert.match(s.llm.calls[0].options.system, /提示词精炼器/)
})

// ---------------------------------------------------------------------------
// Wire validation & body limits
// ---------------------------------------------------------------------------

test('rejects invalid JSON', async () => {
  const s = setup()
  const { res, json } = await s.refine('{not json')
  assert.equal(res.statusCode, 400)
  assert.deepEqual(json, { ok: false, code: 'invalid-json', error: 'The request body is not valid JSON.' })
  assert.equal(s.llm.calls.length, 0)
})

test('rejects malformed bodies', async () => {
  const s = setup()
  const cases = [
    [[], 'invalid-body'],
    ['null', 'invalid-body'],
    ['"a string"', 'invalid-body'],
    [{ draft: 'hi' }, 'invalid-body'],
    [{ sessionId: '', draft: 'hi' }, 'invalid-body'],
    [{ sessionId: '   ', draft: 'hi' }, 'invalid-body'],
    [{ sessionId: 42, draft: 'hi' }, 'invalid-body'],
    [{ sessionId: 'session-1' }, 'invalid-body'],
    [{ sessionId: 'session-1', draft: 7 }, 'invalid-body'],
    [{ sessionId: 'session-1', draft: 'hi', locale: 3 }, 'invalid-body'],
  ]
  for (const [body, code] of cases) {
    const { res, json } = await s.refine(body)
    assert.equal(res.statusCode, 400, `status for ${JSON.stringify(body)}`)
    assert.equal(json.ok, false)
    assert.equal(json.code, code, `code for ${JSON.stringify(body)}`)
    assert.equal(typeof json.error, 'string')
    assert.ok(json.error.length > 0)
  }
  assert.equal(s.llm.calls.length, 0)
})

test('accepts an omitted or null locale (treated as auto-detect)', async () => {
  const s = setup()
  for (const locale of [undefined, null]) {
    const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'add a test', ...(locale === undefined ? {} : { locale }) })
    assert.equal(res.statusCode, 200)
    assert.equal(json.ok, true)
  }
})

test('rejects an empty or whitespace-only draft before touching the model', async () => {
  const s = setup()
  for (const draft of ['', '   ', '\n\t ']) {
    const { res, json } = await s.refine({ sessionId: 'session-1', draft })
    assert.equal(res.statusCode, 400)
    assert.deepEqual(json, { ok: false, code: 'empty-draft', error: 'Type a prompt before refining.' })
  }
  assert.equal(s.llm.calls.length, 0)
})

test('body limit: an over-2MB body is rejected with 413', async () => {
  const s = setup()
  const body = `{"sessionId":"session-1","draft":"${'a'.repeat(BODY_LIMIT)}"}`
  assert.ok(body.length > BODY_LIMIT)
  const { res, json } = await s.refine(body)
  assert.equal(res.statusCode, 413)
  assert.deepEqual(json, { ok: false, code: 'body-too-large', error: 'The request body is too large (limit 2 MB).' })
  assert.equal(s.llm.calls.length, 0)
})

test('body limit: a declared oversized content-length is rejected without reading', async () => {
  const s = setup()
  const { res, json } = await s.refine('{}', { 'content-length': String(BODY_LIMIT + 1) })
  assert.equal(res.statusCode, 413)
  assert.equal(json.code, 'body-too-large')
})

test('body limit: a body exactly at 2MB is read (and then judged on its JSON)', async () => {
  const s = setup()
  const prefix = '{"sessionId":"session-1","draft":"'
  const suffix = '"}'
  const body = `${prefix}${'a'.repeat(BODY_LIMIT - prefix.length - suffix.length)}${suffix}`
  assert.equal(Buffer.byteLength(body), BODY_LIMIT)
  const { res, json } = await s.refine(body)
  assert.equal(res.statusCode, 200)
  assert.equal(json.ok, true)
  assert.equal(json.contextCount, 1)
})

test('method: wrong verbs get 405 with Allow and a JSON error', async () => {
  const s = setup()
  const refine = await s.request(REFINE_PATH, 'GET')
  assert.equal(refine.res.statusCode, 405)
  assert.equal(refine.res.headers.allow, 'POST')
  assert.equal(refine.json.ok, false)
  assert.equal(refine.json.code, 'method-not-allowed')

  const health = await s.health('POST')
  assert.equal(health.res.statusCode, 405)
  assert.equal(health.res.headers.allow, 'GET')
  assert.equal(health.json.code, 'method-not-allowed')
  assert.equal(s.llm.calls.length, 0)
})

// ---------------------------------------------------------------------------
// Session / service failures
// ---------------------------------------------------------------------------

test('missing session returns 404 before any model work', async () => {
  const s = setup()
  const { res, json } = await s.refine({ sessionId: 'does-not-exist', draft: 'hello' })
  assert.equal(res.statusCode, 404)
  assert.equal(json.ok, false)
  assert.equal(json.code, 'session-not-found')
  assert.match(json.error, /not found|no longer active/i)
  assert.equal(s.llm.calls.length, 0)
})

test('a history read failure returns 500 history-unavailable', async () => {
  const s = setup({ agents: new Map([['session-1', makeAgent([], { deriveError: new Error('corrupt log') })]]) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 500)
  assert.equal(json.code, 'history-unavailable')
  assert.equal(s.llm.calls.length, 0)
})

test('missing llm or agents services leave the plugin inert (no routes, no throw)', () => {
  for (const missing of ['llm', 'agents']) {
    const s = setup({ omit: [missing] })
    assert.equal(s.routes.size, 0, `routes for missing ${missing}`)
    assert.equal(s.registers.length, 0)
    assert.equal(s.disposers.length, 0)
  }
})

test('service-injection scope: both handlers were registered only when all services were present', () => {
  const s = setup()
  // The fake inject callback supplies one scope holding every service, as Cordis does.
  assert.equal(s.routes.size, 2)
  assert.equal(s.admissionCalls.length, 0)
})

test('handlers read llm/agents from the injected scope, never from the parent context', async () => {
  // Root context exposes nothing except inject(); if a handler bypassed the
  // injection scope, this test would fail exactly like production.
  const s = setup()
  s.root.llm = undefined
  s.root.agents = undefined
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 200)
  assert.equal(json.ok, true)
})

// ---------------------------------------------------------------------------
// Model failure mapping
// ---------------------------------------------------------------------------

for (const [code, expectedCode, expectedStatus] of [
  ['CONTEXT_WINDOW_EXCEEDED', 'context-overflow', 422],
  ['AUTH', 'model-auth', 502],
  ['QUOTA', 'model-quota', 502],
  ['RATE_LIMIT', 'model-rate-limit', 502],
  ['NO_ADAPTER', 'model-unavailable', 503],
  ['EMPTY_RESPONSE', 'empty-output', 502],
  ['SERVER', 'model-error', 502],
]) {
  test(`finish error ${code} maps to ${expectedStatus} ${expectedCode}`, async () => {
    const s = setup({
      llm: makeLlm({
        chunks: [{ type: 'finish', reason: { kind: 'error', failure: { code, message: 'provider detail' } } }],
      }),
    })
    const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
    assert.equal(res.statusCode, expectedStatus)
    assert.equal(json.ok, false)
    assert.equal(json.code, expectedCode)
    assert.equal(typeof json.error, 'string')
    assert.ok(json.error.length > 0)
  })
}

test('CONTEXT_WINDOW_EXCEEDED gives a human-usable context-overflow message', async () => {
  const s = setup({
    llm: makeLlm({ chunks: [{ type: 'finish', reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context length exceeded' } } }] }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 422)
  assert.equal(json.code, 'context-overflow')
  assert.match(json.error, /too long for the model's context window/i)
  assert.match(json.error, /Start a new session|compact/i)
})

test('an error thrown by prepareCall is mapped by code (CONTEXT_WINDOW_EXCEEDED / NO_ADAPTER / AUTH)', async () => {
  for (const [code, status, outCode] of [
    ['CONTEXT_WINDOW_EXCEEDED', 422, 'context-overflow'],
    ['NO_ADAPTER', 503, 'model-unavailable'],
    ['AUTH', 502, 'model-auth'],
  ]) {
    const s = setup({
      llm: makeLlm({
        prepareCall() {
          throw Object.assign(new Error(`thrown ${code}`), { code })
        },
      }),
    })
    const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
    assert.equal(res.statusCode, status, code)
    assert.equal(json.code, outCode, code)
    assert.equal(json.ok, false)
  }
})

test('an error thrown while streaming is mapped to model-error with the provider message', async () => {
  const s = setup({
    llm: makeLlm({
      stream() {
        return (async function* generate() {
          yield { type: 'text-delta', index: 0, text: 'partial' }
          throw Object.assign(new Error('socket hang up'), { code: 'SERVER' })
        })()
      },
    }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 502)
  assert.equal(json.code, 'model-error')
  assert.match(json.error, /socket hang up/)
  assert.match(json.error, /deepseek-official\/deepseek-flash/)
})

test('finish kind max-tokens reports model-truncated and does not return partial text', async () => {
  const s = setup({
    llm: makeLlm({
      chunks: [
        { type: 'text-delta', index: 0, text: 'partial refined' },
        { type: 'finish', reason: { kind: 'max-tokens' } },
      ],
    }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 502)
  assert.equal(json.code, 'model-truncated')
  assert.match(json.error, /4096-token output limit/)
  assert.equal(json.refined, undefined)
})

test('finish kind tool-calls is rejected rather than returned as a prompt', async () => {
  const s = setup({ llm: makeLlm({ chunks: [{ type: 'finish', reason: { kind: 'tool-calls' } }] }) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 502)
  assert.equal(json.ok, false)
  assert.equal(json.code, 'model-error')
})

test('finish kind aborted is mapped to a non-2xx failure', async () => {
  const s = setup({
    llm: makeLlm({ chunks: [{ type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } }] }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.ok(res.statusCode >= 500)
  assert.equal(json.ok, false)
})

test('empty model output is an empty-output error, not an empty success', async () => {
  const s = setup({ llm: makeLlm({ chunks: [{ type: 'finish', reason: { kind: 'stop' } }] }) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 502)
  assert.equal(json.code, 'empty-output')
  assert.equal(json.ok, false)
  assert.equal(json.refined, undefined)
})

test('whitespace-only model output is an empty-output error', async () => {
  const s = setup({ llm: makeLlm({ chunks: defaultChunks('   \n  ') }) })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 502)
  assert.equal(json.code, 'empty-output')
})

// ---------------------------------------------------------------------------
// Timeout
// ---------------------------------------------------------------------------

test('timeout: a hanging stream that ignores abort resolves to 504 timeout promptly', async () => {
  const s = setup({
    config: { timeoutMs: 25 },
    llm: makeLlm({
      stream() {
        return (async function* generate() {
          yield { type: 'text-delta', index: 0, text: 'start' }
          await new Promise(() => {}) // never resolves, ignores the signal
        })()
      },
    }),
  })
  const started = Date.now()
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 504)
  assert.equal(json.ok, false)
  assert.equal(json.code, 'timeout')
  assert.match(json.error, /timed out/i)
  assert.match(json.error, /timeoutMs|timeout|slow/i)
  assert.ok(Date.now() - started < 2000, 'timeout should not wait for the stuck stream')
})

test('timeout: a hanging prepareCall resolves to 504 timeout', async () => {
  const s = setup({
    config: { timeoutMs: 20 },
    llm: makeLlm({
      prepareCall() {
        return new Promise(() => {})
      },
    }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 504)
  assert.equal(json.code, 'timeout')
})

test('timeout: an adapter that honours abort still reports timeout (not model-error)', async () => {
  const s = setup({
    config: { timeoutMs: 20 },
    llm: makeLlm({
      stream(options) {
        return (async function* generate() {
          yield { type: 'text-delta', index: 0, text: 'start' }
          await new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORTED' })))
          })
        })()
      },
    }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'hello' })
  assert.equal(res.statusCode, 504)
  assert.equal(json.code, 'timeout')
})

// ---------------------------------------------------------------------------
// Output post-processing
// ---------------------------------------------------------------------------

test('output: surrounding whitespace is trimmed', async () => {
  const s = setup({ llm: makeLlm({ chunks: defaultChunks('  \n Refined prompt here \n\n') }) })
  const { json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(json.refined, 'Refined prompt here')
})

test('output: a fence wrapping the entire output is stripped', async () => {
  for (const text of ['```\nRefined prompt.\n```', '```text\nRefined prompt.\n```', '```markdown\nRefined prompt.\n```']) {
    const s = setup({ llm: makeLlm({ chunks: defaultChunks(`  ${text}  `) }) })
    const { json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
    assert.equal(json.ok, true)
    assert.equal(json.refined, 'Refined prompt.', text)
  }
})

test('output: fences inside the text are left untouched', async () => {
  const inner = 'Explain this code:\n```js\nconst a = 1\n```\nThen check it.'
  const s = setup({ llm: makeLlm({ chunks: defaultChunks(inner) }) })
  const { json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(json.refined, inner)
})

test('output: a leading slash is removed so the refined prompt cannot trigger a command', async () => {
  for (const raw of ['/help me fix this', '  //help me fix this', '/ /help']) {
    const s = setup({ llm: makeLlm({ chunks: defaultChunks(raw) }) })
    const { json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
    assert.equal(json.ok, true)
    assert.ok(!json.refined.startsWith('/'), `still starts with slash: ${JSON.stringify(json.refined)}`)
  }
})

test('output: reasoning deltas are excluded and text blocks are assembled in order', async () => {
  const s = setup({
    llm: makeLlm({
      chunks: [
        { type: 'block-start', index: 0, blockType: 'reasoning' },
        { type: 'reasoning-delta', index: 0, text: 'SECRET THOUGHTS' },
        { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'SECRET THOUGHTS' } },
        { type: 'block-start', index: 1, blockType: 'text' },
        { type: 'text-delta', index: 1, text: 'First part. ' },
        { type: 'text-delta', index: 1, text: 'Second part.' },
        { type: 'block-end', index: 1, block: { type: 'text', text: 'First part. Second part.' } },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
    }),
  })
  const { json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(json.ok, true)
  assert.equal(json.refined, 'First part. Second part.')
  assert.ok(!json.refined.includes('SECRET'))
})

test('output: delta-only streams (no block-end) are assembled; block-end text is used when no deltas arrive', async () => {
  let s = setup({
    llm: makeLlm({
      chunks: [
        { type: 'text-delta', index: 0, text: 'delta ' },
        { type: 'text-delta', index: 0, text: 'only' },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
    }),
  })
  assert.equal((await s.refine({ sessionId: 'session-1', draft: 'x' })).json.refined, 'delta only')

  s = setup({
    llm: makeLlm({
      chunks: [
        { type: 'block-start', index: 0, blockType: 'text' },
        { type: 'block-end', index: 0, block: { type: 'text', text: 'only block-end text' } },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
    }),
  })
  assert.equal((await s.refine({ sessionId: 'session-1', draft: 'x' })).json.refined, 'only block-end text')
})

test('output: straggler deltas after block-end are ignored', async () => {
  const s = setup({
    llm: makeLlm({
      chunks: [
        { type: 'block-start', index: 0, blockType: 'text' },
        { type: 'text-delta', index: 0, text: 'good' },
        { type: 'block-end', index: 0, block: { type: 'text', text: 'good' } },
        { type: 'text-delta', index: 0, text: 'STRAY' },
        { type: 'finish', reason: { kind: 'stop' } },
      ],
    }),
  })
  assert.equal((await s.refine({ sessionId: 'session-1', draft: 'x' })).json.refined, 'good')
})

test('output: a stream that ends without a finish chunk is treated as a normal stop', async () => {
  const s = setup({
    llm: makeLlm({
      chunks: [{ type: 'text-delta', index: 0, text: 'complete enough' }],
    }),
  })
  const { res, json } = await s.refine({ sessionId: 'session-1', draft: 'x' })
  assert.equal(res.statusCode, 200)
  assert.equal(json.refined, 'complete enough')
})

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

test('health: GET returns the configured route and resolves it without a model call', async () => {
  const s = setup({ config: { provider: 'deepseek-official', model: 'deepseek-flash' } })
  const { res, json } = await s.health()
  assert.equal(res.statusCode, 200)
  assert.equal(json.ok, true)
  assert.equal(json.provider, 'deepseek-official')
  assert.equal(json.model, 'deepseek-flash')
  assert.equal(json.hasLlm, true)
  assert.equal(json.routeResolved, true)
  assert.equal(s.llm.calls.length, 0)
})

test('health: an unresolvable route returns 503 model-unavailable without charging a call', async () => {
  const s = setup({
    llm: makeLlm({ resolveError: Object.assign(new Error('no adapter for provider'), { code: 'NO_ADAPTER' }) }),
  })
  const { res, json } = await s.health()
  assert.equal(res.statusCode, 503)
  assert.equal(json.ok, false)
  assert.equal(json.code, 'model-unavailable')
  assert.equal(json.hasLlm, true)
  assert.equal(s.llm.calls.length, 0)
})

test('health: a resolution failure with another code is reported as model-route-unresolved', async () => {
  const s = setup({ llm: makeLlm({ resolveError: new Error('provider offline') }) })
  const { res, json } = await s.health()
  assert.equal(res.statusCode, 503)
  assert.equal(json.code, 'model-route-unresolved')
  assert.match(json.error, /provider offline/)
})

test('health: works without resolveModelInfo (older llm service)', async () => {
  const s = setup({ llm: makeLlm({ llmOverrides: { resolveModelInfo: undefined } }) })
  const { res, json } = await s.health()
  assert.equal(res.statusCode, 200)
  assert.equal(json.ok, true)
  assert.equal(json.hasLlm, true)
})

