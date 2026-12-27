/**
 * dsh-prompt-refractor — Host half.
 *
 * Registers two same-origin HTTP routes on the harness web carrier:
 *
 *   POST /prompt-refractor/refine   { sessionId, draft, locale? }
 *        -> 200 { ok: true, refined, contextCount, model: { provider, model }, usage? }
 *        -> non-200 { ok: false, code, error }
 *   GET  /prompt-refractor/health   (no model call; checks the route resolves)
 *        -> 200 { ok: true, provider, model, hasLlm: true, routeResolved? }
 *
 * Authorization is enforced by the harness connection service
 * (`ctx.connection.admit(req)`), i.e. the same Host/Origin + browser-auth fence
 * as the rest of the Web API. The plugin never mutates a session and never
 * appends session events: it only reads durable history via
 * `agent.session.deriveMessages()` and streams one auxiliary LLM call.
 *
 * The only third-party import is `@deepseek-ai/schemastery`, used for the
 * Cordis `Config` schema. Every harness service is reached through the Cordis
 * context, so the entry also works as plain JS loaded by the loader.
 */
import z from '@deepseek-ai/schemastery'

// ---------------------------------------------------------------------------
// Fixed contract constants
// ---------------------------------------------------------------------------

/** Exact route paths shared with the browser half. */
export const REFINE_PATH = '/prompt-refractor/refine'
export const HEALTH_PATH = '/prompt-refractor/health'

/** Request body ceiling (2 MB). The draft is a prompt; the history is server-side. */
const MAX_BODY_BYTES = 2_000_000

/**
 * Absolute ceiling for the serialized conversation history we put into the
 * prompt. The default DeepSeek route has a 1M-token context window, so ordinary
 * histories are always sent in full. Only an absurd history (megabytes of text)
 * is trimmed from the oldest end, with an explicit note in the system prompt.
 */
const MAX_TRANSCRIPT_BYTES = 12 * 1024 * 1024

const DEFAULT_CONFIG = Object.freeze({
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  maxOutputTokens: 4096,
  timeoutMs: 60_000,
})

const MAX_TIMEOUT_MS = 600_000
const MAX_OUTPUT_TOKENS = 1_000_000
const MAX_ERROR_MESSAGE_CHARS = 500

// ---------------------------------------------------------------------------
// Config schema
// ---------------------------------------------------------------------------

const CONFIG_FIELDS = Object.freeze({
  provider: { kind: 'string', default: DEFAULT_CONFIG.provider },
  model: { kind: 'string', default: DEFAULT_CONFIG.model },
  maxOutputTokens: { kind: 'integer', min: 1, max: MAX_OUTPUT_TOKENS, default: DEFAULT_CONFIG.maxOutputTokens },
  timeoutMs: { kind: 'integer', min: 1, max: MAX_TIMEOUT_MS, default: DEFAULT_CONFIG.timeoutMs },
})

function configIssue(field, message) {
  return { message, path: [field] }
}

/** Validate one raw config object, returning a deep defaulted copy or issues. */
function validateConfigObject(input) {
  const raw = input === null || input === undefined ? {} : input
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { issues: [{ message: 'config must be an object' }] }
  }
  const issues = []
  const value = {}
  for (const [field, spec] of Object.entries(CONFIG_FIELDS)) {
    const candidate = raw[field]
    if (candidate === undefined) {
      value[field] = spec.default
      continue
    }
    if (spec.kind === 'string') {
      if (typeof candidate !== 'string' || candidate.trim().length === 0) {
        issues.push(configIssue(field, `${field} must be a non-empty string`))
        continue
      }
      value[field] = candidate.trim()
      continue
    }
    if (typeof candidate !== 'number' || !Number.isInteger(candidate)) {
      issues.push(configIssue(field, `${field} must be an integer`))
      continue
    }
    if (candidate < spec.min || candidate > spec.max) {
      issues.push(configIssue(field, `${field} must be between ${spec.min} and ${spec.max}`))
      continue
    }
    value[field] = candidate
  }
  return issues.length > 0 ? { issues } : { value }
}

/** Cordis `Config`: validated at activation by the host; defaults applied there. */
export const Config = z.object({
  provider: z.string().pattern(/\S/).default(DEFAULT_CONFIG.provider).description('LLM provider route used for refinement.'),
  model: z.string().pattern(/\S/).default(DEFAULT_CONFIG.model).description('Model id used for refinement.'),
  maxOutputTokens: z
    .number()
    .step(1)
    .min(1)
    .max(MAX_OUTPUT_TOKENS)
    .default(DEFAULT_CONFIG.maxOutputTokens)
    .description('Output token cap for the refined prompt.'),
  timeoutMs: z
    .number()
    .step(1)
    .min(1)
    .max(MAX_TIMEOUT_MS)
    .default(DEFAULT_CONFIG.timeoutMs)
    .description('End-to-end deadline for the model call, in milliseconds.'),
})

/** Normalize a config value that may bypassed Cordis validation. */
function normalizeConfig(config) {
  const result = validateConfigObject(config)
  if (result.issues) {
    throw new TypeError(`prompt-refractor: invalid config: ${result.issues.map((i) => i.message).join('; ')}`)
  }
  return result.value
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, payload) {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendError(res, status, code, error, extra) {
  sendJson(res, status, { ok: false, code, error, ...(extra ?? {}) })
}

function sendMethodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify({ ok: false, code: 'method-not-allowed', error: `Use ${allow}.` }))
}

/**
 * Enforce the same-origin + auth fence. Returns null when admitted, otherwise
 * writes the rejection response and returns true.
 */
function rejected(req, res, connection) {
  if (!connection || typeof connection.admit !== 'function') {
    sendError(res, 503, 'service-unavailable', 'The harness connection service is unavailable, so this request cannot be authenticated.')
    return true
  }
  let admission
  try {
    admission = connection.admit(req)
  } catch {
    sendError(res, 401, 'unauthorized', 'Could not verify this browser session. Reload the page and try again.')
    return true
  }
  if (admission && 'rejection' in admission) {
    const status = Number.isInteger(admission.rejection) && admission.rejection >= 400 ? admission.rejection : 401
    if (status === 403) {
      sendError(res, 403, 'forbidden', 'This request did not come from the trusted harness origin.')
    } else {
      sendError(res, status, 'unauthorized', 'Your harness session is not authenticated. Reload the page and try again.')
    }
    return true
  }
  return false
}

/** Read the request body up to `limit` bytes; returns null when it exceeds the limit. */
async function readBoundedBody(req, limit) {
  const declared = Number(req.headers?.['content-length'])
  if (Number.isFinite(declared) && declared > limit) {
    req.resume?.()
    return null
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const bytes = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    size += bytes
    if (size > limit) {
      req.resume?.()
      return null
    }
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

// ---------------------------------------------------------------------------
// Conversation history -> transcript
// ---------------------------------------------------------------------------

function stringifyArguments(args) {
  if (typeof args === 'string') return args
  try {
    return JSON.stringify(args)
  } catch {
    return String(args)
  }
}

/** Describe one content block as concise plain text; null when it carries nothing useful. */
function blockToText(block) {
  if (!block || typeof block !== 'object') return null
  switch (block.type) {
    case 'text':
      return typeof block.text === 'string' && block.text.length > 0 ? block.text : null
    case 'tool-call': {
      const name = typeof block.name === 'string' && block.name.length > 0 ? block.name : 'tool'
      const args = stringifyArguments(block.arguments)
      return `[tool call] ${name}(${args})`
    }
    case 'image':
      return '[image attachment]'
    case 'file': {
      const name = block.attachment?.name ?? block.attachment?.fileName ?? block.attachment?.filename
      return typeof name === 'string' && name.length > 0 ? `[file attachment: ${name}]` : '[file attachment]'
    }
    case 'tool-addition': {
      return typeof block.toolName === 'string' ? `[tool added: ${block.toolName}]` : null
    }
    case 'tool-removal': {
      return typeof block.toolName === 'string' ? `[tool removed: ${block.toolName}]` : null
    }
    // Reasoning is internal model state, not conversation; omit it.
    case 'reasoning':
    default:
      return null
  }
}

/** Serialize one derived message as a compact, model-readable transcript entry. */
function messageToEntry(message) {
  if (!message || typeof message !== 'object') return null
  const role = message.role
  // The harness system prompt is not conversation context; the refiner has its own.
  if (role === 'system') return null
  if (role !== 'user' && role !== 'assistant' && role !== 'tool' && role !== 'developer') return null
  const content = Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of content) {
    const text = blockToText(block)
    if (text !== null) parts.push(text)
  }
  if (parts.length === 0) return null
  const entry = { role, content: parts.join('\n') }
  if (role === 'tool') {
    if (typeof message.toolCallId === 'string') entry.toolCallId = message.toolCallId
    if (message.isError === true) entry.isError = true
  }
  return entry
}

/**
 * Serialize all derived messages. Returns the entries to send plus the number
 * of oldest messages omitted to respect `MAX_TRANSCRIPT_BYTES`.
 */
function buildTranscript(messages) {
  const entries = []
  for (const message of messages) {
    const entry = messageToEntry(message)
    if (entry !== null) entries.push(entry)
  }
  let total = entries.reduce((sum, entry) => sum + Buffer.byteLength(JSON.stringify(entry), 'utf8'), 0)
  let dropped = 0
  while (dropped < entries.length && total > MAX_TRANSCRIPT_BYTES) {
    total -= Buffer.byteLength(JSON.stringify(entries[dropped]), 'utf8')
    dropped += 1
  }
  // Never send an empty transcript for a non-empty history unless every entry
  // is absurdly large; keep the most recent entry regardless.
  if (dropped === entries.length && entries.length > 0) dropped -= 1
  return {
    entries: dropped === 0 ? entries : entries.slice(dropped),
    dropped: dropped === 0 ? 0 : dropped,
  }
}

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------

/** True when the text is predominantly/contains CJK characters. */
function containsCjk(text) {
  return /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f]/.test(text)
}

function wantsChinese(draft, locale) {
  if (typeof locale === 'string' && /^zh\b|^zh[-_]/i.test(locale.trim())) return true
  if (typeof locale === 'string' && /chinese|中文|zh/i.test(locale) && !/^en\b/i.test(locale.trim())) return true
  return containsCjk(draft)
}

function buildSystemPrompt({ chinese, droppedMessages }) {
  const trimNote = droppedMessages > 0
    ? (chinese
        ? `\n\n注意：由于对话历史过长，已省略最早的 ${droppedMessages} 条消息；仅提供最近的消息。`
        : `\n\nNote: the conversation history was extremely long, so the ${droppedMessages} oldest message(s) were omitted from this transcript; only the most recent messages are shown.`)
    : ''
  if (chinese) {
    return [
      '你是一个提示词精炼器（prompt refiner）。用户正在与一个 AI 编程助手对话，在发送当前草稿之前，用户希望你把草稿改写得更清晰、更具体、更能独立表达意图。',
      '',
      '你会收到：',
      '1. 「对话历史」：此前对话的 JSON 数组（按时间从旧到新）。每条记录包含 role（user、assistant 或 tool）和 content 文本。这是完整的对话上下文，请充分理解它。',
      '2. 「当前草稿」：用户即将发送的原始提示词，以 JSON 字符串给出（它不是对话历史的一部分）。',
      '',
      '任务：',
      '- 在完整对话上下文的背景下，把「当前草稿」改写为清晰、具体、自包含的提示词，忠实保留用户的原始意图、要求、约束和已提到的细节。',
      '- 只改写和补全表达，不要回答或执行用户的请求，不要替助手采取行动。',
      '- 不得编造事实、文件、路径、API、报错、需求或对话中不存在的背景。不确定时保持原样或保持简洁。',
      '- 原样保留：@文件引用、@路径、/命令、文件名、路径、代码片段、标识符、URL、命令参数和报错原文。',
      '- 如果草稿已经清晰完整，尽量贴近原文，只做最小必要的润色，不要过度扩写。',
      '- 必须使用与草稿相同的语言（中文草稿用中文，英文草稿用英文）。',
      '- 只输出改写后的提示词正文。不要输出解释、前言、引号、Markdown 代码围栏或任何标注。',
      '- 改写后的提示词绝对不能以 "/" 开头（斜杠开头会被聊天界面当作斜杠命令执行）。如果草稿是一个以 "/" 开头的命令，保留命令本身，但不要让它位于改写结果的开头（例如在前面加一句自然的请求说明）。',
    ].join('\n') + trimNote
  }
  return [
    'You are a prompt refiner. The user is talking to an AI coding assistant and, before sending the current draft, wants you to rewrite it into a clearer, more specific, self-contained prompt.',
    '',
    'You receive:',
    '1. "Conversation history": a JSON array of the previous conversation in chronological order. Each record has a role (user, assistant, or tool) and content text. This is the full conversation context; use it to understand what the user is working on.',
    '2. "Current draft": the raw prompt the user is about to send, provided as a JSON string. It is not part of the conversation history.',
    '',
    'Task:',
    '- Using the full conversation context, rewrite the current draft into a clear, specific, self-contained prompt that faithfully preserves the user\'s original intent, requirements, constraints, and details already mentioned.',
    '- Refine and expand the wording/expression only. Do not answer or carry out the request, and do not act on the assistant\'s behalf.',
    '- Do not invent facts, files, paths, APIs, errors, requirements, or context that are not present in the draft or the conversation. When unsure, keep the original wording or stay concise.',
    '- Preserve verbatim: @file references, @paths, /commands, file names, paths, code, identifiers, URLs, command arguments, and error text.',
    '- If the draft is already clear and complete, keep it close to the original; make only the minimal useful polish and do not over-expand.',
    '- Respond in the same language as the draft (English draft -> English prompt, Chinese draft -> Chinese prompt).',
    '- Output ONLY the refined prompt text. No explanation, preamble, quotation marks, Markdown code fences, or labels.',
    '- The refined prompt must never begin with "/" (a leading slash triggers a slash command in the chat UI). If the draft is a "/" command, keep the command intact but do not put it at the very start of the refined prompt (for example, lead with a short natural request sentence).',
  ].join('\n') + trimNote
}

function buildUserInput({ transcript, draft, chinese }) {
  const historyJson = JSON.stringify(transcript)
  const draftJson = JSON.stringify(draft)
  if (chinese) {
    return [
      '对话历史（JSON 数组，按时间从旧到新）：',
      historyJson,
      '',
      '当前草稿（JSON 字符串）：',
      draftJson,
      '',
      '请只输出改写后的提示词正文。',
    ].join('\n')
  }
  return [
    'Conversation history (JSON array, oldest first):',
    historyJson,
    '',
    'Current draft (JSON string):',
    draftJson,
    '',
    'Output only the refined prompt.',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Stream assembly (no third-party imports)
// ---------------------------------------------------------------------------

/**
 * Minimal text-block assembler mirroring the canonical BlockAssembler rules:
 * deltas accumulate per block index until a block-end closes the block, and
 * stragglers after block-end are ignored. Reasoning and tool blocks are not
 * part of the refined prompt and are skipped.
 */
function createTextAccumulator() {
  const blocks = new Map() // index -> { blockType, text, closed, closedText }
  const order = []
  let usage
  let finish
  const ensure = (index, blockType) => {
    let state = blocks.get(index)
    if (!state) {
      state = { blockType, text: '', closed: false, closedText: undefined }
      blocks.set(index, state)
      order.push(index)
    }
    return state
  }
  return {
    push(chunk) {
      if (!chunk || typeof chunk !== 'object') return
      switch (chunk.type) {
        case 'block-start':
          if (!blocks.has(chunk.index)) order.push(chunk.index), blocks.set(chunk.index, { blockType: chunk.blockType, text: '', closed: false, closedText: undefined })
          return
        case 'text-delta': {
          const state = ensure(chunk.index, 'text')
          if (state.blockType !== 'text' || state.closed) return
          if (typeof chunk.text === 'string') state.text += chunk.text
          return
        }
        case 'block-end': {
          const state = ensure(chunk.index, chunk.block?.type ?? 'text')
          if (!state.closed && chunk.block?.type === 'text') {
            state.closed = true
            state.closedText = typeof chunk.block.text === 'string' ? chunk.block.text : undefined
          }
          return
        }
        case 'usage':
          usage = chunk.usage
          return
        case 'finish':
          finish = chunk.reason
          return
        default:
          return
      }
    },
    text() {
      const parts = []
      for (const index of order) {
        const state = blocks.get(index)
        if (!state || state.blockType !== 'text') continue
        const text = state.closed ? (state.closedText ?? state.text) : state.text
        if (text) parts.push(text)
      }
      return parts.join('')
    },
    get usage() {
      return usage
    },
    get finish() {
      return finish
    },
  }
}

/** Make one async step settle on abort even when an adapter ignores the signal. */
function raceAbort(promise, signal) {
  if (signal.aborted) {
    Promise.resolve(promise).catch(() => {})
    return Promise.reject(Object.assign(new Error('aborted'), { code: 'ABORTED' }))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('aborted'), { code: 'ABORTED' }))
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/** Strip only a code fence wrapping the entire output, then whitespace. */
function cleanRefined(raw) {
  let text = String(raw ?? '').replace(/\r\n/g, '\n').trim()
  const fenced = /^```[^\n`]*\n([\s\S]*?)\n```$/u.exec(text)
  if (fenced) text = fenced[1].trim()
  // A refined prompt must never start with "/" — the chat UI treats it as a command.
  text = text.replace(/^(?:[ \t]*\/+[ \t]*)+/u, '').trim()
  return text
}

// ---------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------

function briefMessage(value, fallback) {
  let text = ''
  if (value && typeof value === 'object' && typeof value.message === 'string') text = value.message
  else text = String(value ?? '')
  text = text.replace(/\s+/g, ' ').trim()
  if (text.length === 0) text = fallback
  return text.length > MAX_ERROR_MESSAGE_CHARS ? `${text.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…` : text
}

/** Map an LLM failure code / thrown error to a user-facing status + code + message. */
function mapModelFailure({ code, message, timedOut, config }) {
  if (timedOut) {
    return {
      status: 504,
      code: 'timeout',
      error: `Refinement timed out after ${Math.round(config.timeoutMs / 1000)}s. The model may be slow or unreachable; try again, or shorten the request.`,
    }
  }
  const upper = typeof code === 'string' ? code.toUpperCase() : ''
  const detail = briefMessage(message, 'The model call failed without a message.')
  if (upper === 'CONTEXT_WINDOW_EXCEEDED') {
    return {
      status: 422,
      code: 'context-overflow',
      error: 'The conversation is too long for the model\'s context window. Start a new session, or compact/shorten the conversation history, then try again.',
    }
  }
  if (upper === 'AUTH' || upper === 'MISSING_CREDENTIAL' || upper === 'INVALID_CREDENTIAL') {
    return {
      status: 502,
      code: 'model-auth',
      error: `The model provider rejected the harness credentials for ${config.provider}/${config.model}. Check the provider's API key in Settings and try again.`,
    }
  }
  if (upper === 'QUOTA' || upper === 'ACCOUNT_QUOTA') {
    return {
      status: 502,
      code: 'model-quota',
      error: `The model provider reported that the account quota or balance is exhausted for ${config.provider}. Check billing/usage and try again.`,
    }
  }
  if (upper === 'RATE_LIMIT') {
    return {
      status: 502,
      code: 'model-rate-limit',
      error: `The model provider is rate-limiting requests for ${config.provider}/${config.model}. Wait a moment and try again.`,
    }
  }
  if (upper === 'EMPTY_RESPONSE') {
    return {
      status: 502,
      code: 'empty-output',
      error: 'The model returned an empty response. Try again, or rephrase the draft.',
    }
  }
  if (upper === 'NO_ADAPTER') {
    return {
      status: 503,
      code: 'model-unavailable',
      error: `No LLM adapter is registered for provider "${config.provider}". Check the profile's LLM configuration.`,
    }
  }
  if (upper === 'TIMEOUT') {
    return {
      status: 504,
      code: 'timeout',
      error: `The model call timed out. Try again, or increase timeoutMs (currently ${config.timeoutMs}).`,
    }
  }
  const label = [config.provider, config.model].filter(Boolean).join('/')
  return {
    status: 502,
    code: 'model-error',
    error: `The model call to ${label || 'the configured model'} failed: ${detail}`,
  }
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

/** Read an injected service; undefined when the fiber no longer exposes it. */
function serviceOf(ctx, name) {
  try {
    return ctx[name]
  } catch {
    return undefined
  }
}

/**
 * Extract the harness services from the injection-scoped context. Cordis
 * enforces declared injection: these properties are readable only because the
 * caller runs inside `ctx.inject([..., 'llm', 'agents'], ...)`.
 */
function servicesOf(ctx) {
  return {
    llm: serviceOf(ctx, 'llm'),
    agents: serviceOf(ctx, 'agents'),
  }
}

/** Run one refinement. Returns { status, payload }. */
async function handleRefine(ctx, config, body) {
  const { llm, agents } = servicesOf(ctx)
  if (!llm || typeof llm.prepareCall !== 'function') {
    return { status: 503, payload: { ok: false, code: 'service-unavailable', error: 'The harness LLM service is unavailable; prompt refinement is disabled.' } }
  }
  if (!agents || typeof agents.get !== 'function') {
    return { status: 503, payload: { ok: false, code: 'service-unavailable', error: 'The harness agent service is unavailable; prompt refinement is disabled.' } }
  }

  const { sessionId, draft, locale } = body
  let agent
  try {
    agent = agents.get(sessionId)
  } catch {
    agent = undefined
  }
  if (!agent || !agent.session || typeof agent.session.deriveMessages !== 'function') {
    return {
      status: 404,
      payload: { ok: false, code: 'session-not-found', error: 'This session was not found or is no longer active. Reopen the session and try again.' },
    }
  }

  let derived
  try {
    derived = agent.session.deriveMessages()
  } catch (error) {
    console.warn(`[prompt-refractor] could not derive history for session ${sessionId}: ${briefMessage(error, 'unknown error')}`)
    return {
      status: 500,
      payload: { ok: false, code: 'history-unavailable', error: 'Could not read the conversation history for this session. Try again.' },
    }
  }

  const transcript = buildTranscript(Array.isArray(derived) ? derived : [])
  const chinese = wantsChinese(draft, locale)
  const system = buildSystemPrompt({ chinese, droppedMessages: transcript.dropped })
  const userInput = buildUserInput({ transcript: transcript.entries, draft, chinese })

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeoutMs)

  let accumulated
  let finish
  let usage
  try {
    const call = await raceAbort(
      llm.prepareCall(
        { provider: config.provider, model: config.model, maxTokens: config.maxOutputTokens },
        controller.signal,
        (controls, modelInfo) => {
          // Use the least effort the selected route actually offers. DeepSeek's
          // flash route offers off/low/high/max; never request an invalid effort.
          const efforts = Array.isArray(modelInfo?.reasoning?.efforts) ? modelInfo.reasoning.efforts.map((e) => e?.id) : []
          const effort = efforts.includes('low') ? 'low' : efforts.includes('off') ? 'off' : undefined
          return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
        },
      ),
      controller.signal,
    )
    const options = {
      ...call.config,
      messages: [{ role: 'user', content: [{ type: 'text', text: userInput }] }],
      system,
      signal: controller.signal,
    }
    if (agent.session.id !== undefined) options.sessionId = agent.session.id
    accumulated = createTextAccumulator()
    const iterator = call.stream(options)[Symbol.asyncIterator]()
    try {
      for (;;) {
        const step = await raceAbort(iterator.next(), controller.signal)
        if (step.done) break
        accumulated.push(step.value)
      }
    } catch (error) {
      // Best-effort cancellation: do not await a generator whose return() may
      // be queued behind an adapter that ignores the abort signal.
      try {
        const closing = iterator.return?.()
        if (closing && typeof closing.then === 'function') closing.catch(() => {})
      } catch {
        // the stream is already failing; ignore cleanup failure
      }
      throw error
    }
    finish = accumulated.finish ?? { kind: 'stop' }
    usage = accumulated.usage
    if (controller.signal.aborted) {
      const mapped = mapModelFailure({ code: 'ABORTED', message: '', timedOut, config })
      return { status: mapped.status, payload: { ok: false, code: mapped.code, error: mapped.error } }
    }
  } catch (error) {
    const mapped = mapModelFailure({
      code: error?.code ?? error?.cause?.code,
      message: error?.message ?? error,
      timedOut: timedOut || controller.signal.aborted,
      config,
    })
    console.warn(`[prompt-refractor] refine failed (${mapped.code}): ${briefMessage(error, 'unknown error')}`)
    return { status: mapped.status, payload: { ok: false, code: mapped.code, error: mapped.error } }
  } finally {
    clearTimeout(timer)
  }

  // Terminal failure delivered in-band as a finish chunk.
  if (finish && finish.kind === 'error') {
    const mapped = mapModelFailure({
      code: finish.failure?.code,
      message: finish.failure?.message,
      timedOut,
      config,
    })
    console.warn(`[prompt-refractor] model finished with error (${mapped.code}): ${briefMessage(finish.failure, 'no detail')}`)
    return { status: mapped.status, payload: { ok: false, code: mapped.code, error: mapped.error } }
  }
  if (finish && finish.kind === 'aborted') {
    const mapped = mapModelFailure({ code: finish.failure?.code ?? 'ABORTED', message: finish.failure?.message, timedOut, config })
    return { status: mapped.status, payload: { ok: false, code: mapped.code, error: mapped.error } }
  }
  if (finish && finish.kind === 'tool-calls') {
    return {
      status: 502,
      payload: { ok: false, code: 'model-error', error: 'The model tried to call a tool instead of returning a refined prompt. Try again.' },
    }
  }
  if (finish && finish.kind === 'max-tokens') {
    return {
      status: 502,
      payload: {
        ok: false,
        code: 'model-truncated',
        error: `The refined prompt was cut off because it exceeded the ${config.maxOutputTokens}-token output limit. Raise maxOutputTokens or shorten the draft and history.`,
      },
    }
  }

  const refined = cleanRefined(accumulated?.text?.() ?? '')
  if (refined.length === 0) {
    const mapped = mapModelFailure({ code: 'EMPTY_RESPONSE', message: 'The model returned no text.', timedOut: false, config })
    return { status: mapped.status, payload: { ok: false, code: mapped.code, error: mapped.error } }
  }

  const payload = {
    ok: true,
    refined,
    contextCount: transcript.entries.length,
    model: { provider: config.provider, model: config.model },
  }
  if (usage && typeof usage === 'object') payload.usage = usage
  return { status: 200, payload }
}

async function handleHealth(ctx, config) {
  const { llm } = servicesOf(ctx)
  if (!llm || typeof llm.prepareCall !== 'function') {
    return { status: 503, payload: { ok: false, code: 'service-unavailable', hasLlm: false, error: 'The harness LLM service is unavailable.' } }
  }
  const base = { ok: true, provider: config.provider, model: config.model, hasLlm: true }
  if (typeof llm.resolveModelInfo === 'function') {
    try {
      const info = await llm.resolveModelInfo(config.provider, config.model)
      return {
        status: 200,
        payload: { ...base, routeResolved: true, ...(typeof info?.name === 'string' ? { modelName: info.name } : {}) },
      }
    } catch (error) {
      const code = error?.code ?? error?.cause?.code
      console.warn(`[prompt-refractor] health check could not resolve ${config.provider}/${config.model}: ${briefMessage(error, 'unknown error')}`)
      return {
        status: 503,
        payload: {
          ok: false,
          code: code === 'NO_ADAPTER' ? 'model-unavailable' : 'model-route-unresolved',
          hasLlm: true,
          provider: config.provider,
          model: config.model,
          error: `The route ${config.provider}/${config.model} could not be resolved: ${briefMessage(error, 'unknown error')}`,
        },
      }
    }
  }
  return { status: 200, payload: base }
}

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------

/**
 * No top-level required services: the plugin is harmless when the web carrier
 * is absent. Routes are registered only inside the injection scope below,
 * which is where every service property is legal to read under Cordis.
 */
export const inject = []

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)

  // One injection scope owns every service the handlers touch. Cordis makes
  // `serviceCtx.webServer/connection/llm/agents` readable only here; routes
  // (and their effects) are disposed with this fiber when a service goes away.
  ctx.inject(['webServer', 'connection', 'llm', 'agents'], (serviceCtx) => {
    const register = (route, label) => {
      serviceCtx.effect(() => serviceCtx.webServer.register(route), `prompt-refractor: ${label}`)
    }

    register(
      {
        kind: 'exact',
        path: REFINE_PATH,
        handler: async (req, res) => {
          try {
            const connection = serviceOf(serviceCtx, 'connection')
            if (rejected(req, res, connection)) return
            if (req.method !== 'POST') {
              sendMethodNotAllowed(res, 'POST')
              return
            }
            let text
            try {
              text = await readBoundedBody(req, MAX_BODY_BYTES)
            } catch {
              sendError(res, 400, 'bad-request', 'The request body could not be read.')
              return
            }
            if (text === null) {
              sendError(res, 413, 'body-too-large', 'The request body is too large (limit 2 MB).')
              return
            }
            let body
            try {
              body = JSON.parse(text)
            } catch {
              sendError(res, 400, 'invalid-json', 'The request body is not valid JSON.')
              return
            }
            if (body === null || typeof body !== 'object' || Array.isArray(body)) {
              sendError(res, 400, 'invalid-body', 'The request body must be a JSON object: { sessionId, draft, locale? }.')
              return
            }
            const { sessionId, draft, locale } = body
            if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
              sendError(res, 400, 'invalid-body', 'sessionId must be a non-empty string.')
              return
            }
            if (typeof draft !== 'string') {
              sendError(res, 400, 'invalid-body', 'draft must be a string.')
              return
            }
            if (draft.trim().length === 0) {
              sendError(res, 400, 'empty-draft', 'Type a prompt before refining.')
              return
            }
            if (locale !== undefined && locale !== null && typeof locale !== 'string') {
              sendError(res, 400, 'invalid-body', 'locale must be a string when provided.')
              return
            }
            const { status, payload } = await handleRefine(serviceCtx, config, { sessionId, draft, locale })
            sendJson(res, status, payload)
          } catch (error) {
            console.warn(`[prompt-refractor] unexpected refine failure: ${briefMessage(error, 'unknown error')}`)
            sendError(res, 500, 'internal-error', 'Prompt refinement failed unexpectedly. Try again.')
          }
        },
      },
      `POST ${REFINE_PATH}`,
    )

    register(
      {
        kind: 'exact',
        path: HEALTH_PATH,
        handler: async (req, res) => {
          try {
            const connection = serviceOf(serviceCtx, 'connection')
            if (rejected(req, res, connection)) return
            if (req.method !== 'GET') {
              sendMethodNotAllowed(res, 'GET')
              return
            }
            const { status, payload } = await handleHealth(serviceCtx, config)
            sendJson(res, status, payload)
          } catch (error) {
            console.warn(`[prompt-refractor] unexpected health failure: ${briefMessage(error, 'unknown error')}`)
            sendError(res, 500, 'internal-error', 'The health check failed unexpectedly.')
          }
        },
      },
      `GET ${HEALTH_PATH}`,
    )
  })
}
