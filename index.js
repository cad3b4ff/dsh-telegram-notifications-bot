/**
 * Telegram Notifications — a model-callable Host tool that posts one message to
 * a Telegram chat through the Bot API `sendMessage` method, plus a completion
 * notifier that reports turns which ran longer than a configured threshold.
 *
 * Credentials never appear in this file. The tool resolves `TELEGRAM_BOT_TOKEN`
 * and `TELEGRAM_CHAT_ID` at call time from the launch environment snapshot the
 * DSH launcher installs on the command context (inherited environment, the
 * invocation directory's `.env`, then `$DSH_HOME/.env`), falling back to
 * `process.env` when no launcher booted this tree.
 *
 * Nothing is sent unless the agent calls `send_telegram_message` or a turn that
 * outlasted the threshold closes.
 */

/** Telegram's documented limit for one message text, in characters. */
export const TELEGRAM_TEXT_LIMIT = 4096

/** Default Bot API origin; overridable through the row's `apiBaseUrl`. */
export const DEFAULT_API_BASE_URL = 'https://api.telegram.org'

/** Default cooperative request budget in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 20_000

/** Stable Loader identity used by patch diagnostics. */
export const name = 'telegram-notifications'

/** The tool registry is the only service this plugin requires. */
export const inject = ['tools']

/** Environment variable names this plugin reads; never stored in source. */
export const BOT_TOKEN_VARIABLE = 'TELEGRAM_BOT_TOKEN'
export const CHAT_ID_VARIABLE = 'TELEGRAM_CHAT_ID'

/** A turn shorter than this many minutes is not announced; `turnNotifyMinutes` overrides it. */
export const DEFAULT_TURN_NOTIFY_MINUTES = 2

/** A turn that entered more steps than this is treated as runaway and stays silent. */
export const DEFAULT_TURN_STEP_LIMIT = 200

/** Characters kept from the final assistant reply in one notification line. */
export const NOTIFY_SUMMARY_CHARS = 300

/**
 * Resolve one environment variable through the launcher snapshot when present.
 * @param ctx - the plugin context, whose `launchEnvironment` slot the launcher fills.
 * @param variable - exact variable name to read.
 * @returns the resolved value, or `undefined` when no layer supplies it.
 */
export function readEnvironment(ctx, variable) {
  const snapshot = ctx.get('launchEnvironment')
  const resolved = snapshot?.get(variable)?.value
  if (resolved !== undefined) return resolved
  return process.env[variable]
}

/**
 * Describe a thrown value for a model-facing error message.
 * @param error - any value caught from `fetch`.
 * @returns a short human-readable cause.
 */
function describeFailure(error) {
  if (error instanceof Error) {
    const cause = error.cause
    return cause instanceof Error ? `${error.message} (${cause.message})` : error.message
  }
  return String(error)
}

/**
 * Whether an outbound failure looks like blocked name resolution or a refused
 * connection, which on a restricted network usually means no proxy is set.
 * @param error - the caught transport failure.
 * @returns whether the hint about proxy variables applies.
 */
function looksUnreachable(error) {
  const text = String(error?.message ?? error) + ' ' + String(error?.cause?.message ?? '')
  return /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|Connect Timeout|certificate|socket/i.test(text)
}

/**
 * Post one message through the Bot API `sendMessage` method.
 *
 * Credentials are passed in by the caller; this function performs no storage and
 * no logging of the token. Every failure is thrown as an `Error` whose message
 * names the concrete cause so the agent can act on it.
 *
 * @param options - token, chat id, message text, and transport settings.
 * @returns the accepted message identity reported by Telegram.
 * @throws when the credentials are rejected, the chat is unreachable, the
 *   network call fails, or the request exceeds its time budget.
 */
export async function sendTelegramMessage(options) {
  const { token, chatId, text } = options
  const apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout])

  let response
  try {
    response = await fetch(`${apiBaseUrl}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal,
    })
  } catch (error) {
    // A cancelled turn is the caller's own cancellation; keep it recognizable.
    if (options.signal?.aborted === true) throw error
    if (timeout.aborted) {
      throw new Error(`Telegram did not answer within ${timeoutMs} ms. Retry, or raise the row's timeoutMs.`)
    }
    const proxySet = Boolean(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy)
    const hint = looksUnreachable(error) && !proxySet
      ? ' If this network requires a proxy, set HTTPS_PROXY in the environment DeepSeek Harness is launched from and restart it; a Windows system proxy alone is not read.'
      : ''
    throw new Error(`Cannot reach ${apiBaseUrl}: ${describeFailure(error)}.${hint}`)
  }

  const body = await response.text()
  let payload
  try {
    payload = JSON.parse(body)
  } catch {
    payload = undefined
  }
  if (payload === undefined || typeof payload !== 'object' || payload === null) {
    throw new Error(`Telegram returned HTTP ${response.status} with a non-JSON body: ${body.slice(0, 200)}`)
  }
  if (payload.ok !== true) {
    const description = typeof payload.description === 'string' ? payload.description : 'no description'
    const code = payload.error_code === undefined ? response.status : payload.error_code
    throw new Error(`Telegram rejected the message (HTTP ${response.status}, error ${code}): ${description}`)
  }

  const result = payload.result ?? {}
  const chat = result.chat ?? {}
  const sent = { ok: true }
  if (Number.isInteger(result.message_id)) sent.messageId = result.message_id
  if (Number.isInteger(chat.id)) sent.chatId = chat.id
  const label = chat.title ?? chat.username ?? chat.first_name
  if (typeof label === 'string' && label.length > 0) sent.chatTitle = label
  return sent
}

/**
 * Read the credentials, or throw the model-facing configuration error.
 *
 * @param ctx - the plugin context that may carry the launcher environment snapshot.
 * @returns the trimmed token and chat id.
 * @throws when either variable is unset or blank.
 */
function requireCredentials(ctx) {
  const rawToken = readEnvironment(ctx, BOT_TOKEN_VARIABLE)
  const rawChatId = readEnvironment(ctx, CHAT_ID_VARIABLE)
  const missing = []
  if (rawToken === undefined || rawToken.trim().length === 0) missing.push(BOT_TOKEN_VARIABLE)
  if (rawChatId === undefined || rawChatId.trim().length === 0) missing.push(CHAT_ID_VARIABLE)
  if (missing.length > 0) {
    throw new Error(
      `Telegram is not configured: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set. `
      + 'Define them in the environment DeepSeek Harness is launched from, or in the .env file of the DSH home, '
      + 'then restart DeepSeek Harness; the launcher reads the environment once at startup.',
    )
  }
  return { token: rawToken.trim(), chatId: rawChatId.trim() }
}

/**
 * Resolve the completion-notification settings from the row config.
 *
 * @param settings - the row's `config` object.
 * @returns whether to notify, the threshold in milliseconds, and the step bound.
 */
export function resolveTurnSettings(settings) {
  const enabled = settings?.turnNotify !== false
  const minutes = Number.isFinite(settings?.turnNotifyMinutes) && settings.turnNotifyMinutes >= 0
    ? settings.turnNotifyMinutes
    : DEFAULT_TURN_NOTIFY_MINUTES
  const maxSteps = Number.isFinite(settings?.turnNotifyStepLimit) && settings.turnNotifyStepLimit > 0
    ? Math.floor(settings.turnNotifyStepLimit)
    : DEFAULT_TURN_STEP_LIMIT
  return { enabled, thresholdMs: Math.round(minutes * 60_000), maxSteps }
}

/**
 * Describe a duration the way a reader expects in a notification.
 *
 * @param ms - elapsed milliseconds, never negative.
 * @returns a compact duration such as `3 min 20 s`.
 */
export function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} s`
  if (seconds === 0) return `${minutes} min`
  return `${minutes} min ${seconds} s`
}

/**
 * Pick the plural form for a step count.
 *
 * @param count - number of steps.
 * @returns the matching word form.
 */
export function pluralSteps(count) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'шаг'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'шага'
  return 'шагов'
}

/**
 * Collect the plain text of a message's text blocks.
 *
 * @param message - any session message carrying content blocks.
 * @returns the concatenated text, or an empty string.
 */
export function messageText(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

/**
 * Reduce one model reply to a single readable line.
 *
 * @param text - the raw reply text.
 * @param limit - maximum characters to keep.
 * @returns one line, ellipsized at the bound.
 */
export function firstLine(text, limit = NOTIFY_SUMMARY_CHARS) {
  const collapsed = String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? ''
  return collapsed.length <= limit ? collapsed : `${collapsed.slice(0, limit - 1)}…`
}

/**
 * Summarize why a turn closed, as the notification's outcome line.
 *
 * @param reason - the recorded `turn/end` reason.
 * @param summary - first line of the last assistant text, or an empty string.
 * @returns the body line describing the outcome.
 */
export function describeOutcome(reason, summary) {
  const kind = reason?.kind ?? 'completed'
  if (kind === 'completed') return summary.length > 0 ? summary : 'Ход завершён, модель не оставила текста.'
  if (kind === 'error') {
    const message = typeof reason.error?.message === 'string' && reason.error.message.length > 0
      ? reason.error.message
      : 'неизвестная ошибка'
    return `Завершилось с ошибкой: ${firstLine(message)}`
  }
  if (kind === 'aborted') {
    return reason.reason?.kind === 'user' ? 'Прервано вами.' : 'Прервано.'
  }
  if (kind === 'max-tokens') return 'Остановлено на лимите токенов.'
  if (kind === 'blocked') return 'Ход заблокирован.'
  if (kind === 'interrupted') return 'Ход прерван перезапуском сессии.'
  return `Завершено: ${kind}.`
}

/**
 * Build the body text for one completion notification.
 *
 * @param facts - elapsed milliseconds, step count, outcome line, and model name.
 * @returns the plain-text message, bounded to Telegram's limit.
 */
export function composeNotification(facts) {
  const lines = [
    `Ход завершён за ${formatDuration(facts.elapsedMs)} — ${facts.steps} ${pluralSteps(facts.steps)}.`,
  ]
  if (typeof facts.body === 'string' && facts.body.length > 0) lines.push(facts.body)
  if (typeof facts.model === 'string' && facts.model.length > 0) lines.push(`Модель: ${facts.model}`)
  const text = lines.join('\n')
  return text.length <= TELEGRAM_TEXT_LIMIT ? text : `${text.slice(0, TELEGRAM_TEXT_LIMIT - 1)}…`
}

/**
 * Fold one live session's events into the facts one turn accumulates.
 *
 * Only what a notification needs is kept: the open turn number, its start time,
 * how many steps it entered, the last assistant text, and the model route.
 */
class TurnTracker {
  constructor() {
    this.turn = 0
    this.startedAt = 0
    this.steps = 0
    this.summary = ''
    this.model = ''
  }

  /**
   * Fold one committed session event.
   * @param event - the event just appended to the log.
   * @returns the closed turn's facts when this event closed the tracked turn, otherwise `undefined`.
   */
  observe(event) {
    switch (event.type) {
      case 'turn/start':
        this.turn = event.data.turn
        this.startedAt = event.time
        this.steps = 0
        this.summary = ''
        return undefined
      case 'step/start':
        if (event.data.turn === this.turn) this.steps += 1
        return undefined
      case 'assistant/message':
        if (event.data.turn === this.turn) this.summary = messageText(event.data.message)
        return undefined
      case 'request/context':
        if (typeof event.data.model === 'string') this.model = event.data.model
        return undefined
      case 'turn/end': {
        if (event.data.turn !== this.turn) return undefined
        const elapsedMs = Math.max(0, event.time - this.startedAt)
        const facts = {
          turn: this.turn,
          elapsedMs,
          steps: this.steps,
          summary: this.summary,
          model: this.model,
          reason: event.data.reason,
        }
        this.turn = 0
        this.startedAt = 0
        this.steps = 0
        this.summary = ''
        return facts
      }
      default:
        return undefined
    }
  }
}

/**
 * Watch each agent's turns and announce the long ones when they close.
 *
 * The listeners live on the agent's own scoped context, so one agent's turns are
 * the only ones observed and everything unwinds when that agent is disposed. The
 * per-agent disposer is also held by the plugin's effect, so unloading the plugin
 * removes the listeners even while the agent keeps running.
 *
 * @param ctx - Host context providing the `agent/created` lifecycle event.
 * @param options - transport settings and the notification policy.
 * @returns a disposer that clears the watchers this call installed.
 */
function watchTurns(ctx, options) {
  const { apiBaseUrl, timeoutMs, thresholdMs, maxSteps } = options
  const disposers = new Map()

  const send = (facts) => {
    let credentials
    try {
      credentials = requireCredentials(ctx)
    } catch {
      return
    }
    const body = describeOutcome(facts.reason, firstLine(facts.summary))
    void sendTelegramMessage({
      token: credentials.token,
      chatId: credentials.chatId,
      text: composeNotification({ elapsedMs: facts.elapsedMs, steps: facts.steps, body, model: facts.model }),
      apiBaseUrl,
      timeoutMs,
    }).catch((error) => {
      ctx.logger?.warn?.(`telegram-notifications: completion notice failed: ${String(error)}`)
    })
  }

  const stop = ctx.on('agent/created', ({ agent }) => {
    if (typeof agent?.ctx?.on !== 'function') return
    // A resumed identity replaces its earlier watcher instead of silently keeping a stale one.
    const previous = disposers.get(agent.id)
    if (previous !== undefined) {
      disposers.delete(agent.id)
      previous()
    }
    const tracker = new TurnTracker()
    const dispose = agent.ctx.on('session/event', (_session, event) => {
      const facts = tracker.observe(event)
      if (facts === undefined) return
      // A turn below the threshold or above the step bound is background noise.
      if (facts.elapsedMs < thresholdMs || facts.steps > maxSteps) return
      send(facts)
    })
    disposers.set(agent.id, typeof dispose === 'function' ? dispose : () => {})
  })

  const stopGone = ctx.on('agent/disposed', ({ agent }) => {
    const dispose = disposers.get(agent?.id)
    if (dispose === undefined) return
    disposers.delete(agent.id)
    dispose()
  })

  return () => {
    if (typeof stop === 'function') stop()
    if (typeof stopGone === 'function') stopGone()
    for (const dispose of disposers.values()) dispose()
    disposers.clear()
  }
}

/**
 * Register `send_telegram_message` and the long-turn notifier.
 *
 * Both registrations are fiber-scoped: unloading the plugin or removing the entry
 * from the profile disposes them through the registry's own effects.
 *
 * @param ctx - Host context carrying the `tools` service.
 * @param config - optional row configuration; every field is optional.
 */
export function apply(ctx, config) {
  const settings = config ?? {}
  const apiBaseUrl = typeof settings.apiBaseUrl === 'string' && settings.apiBaseUrl.length > 0
    ? settings.apiBaseUrl
    : DEFAULT_API_BASE_URL
  const timeoutMs = Number.isFinite(settings.timeoutMs) && settings.timeoutMs > 0
    ? settings.timeoutMs
    : DEFAULT_TIMEOUT_MS

  ctx.tools.register({
    name: 'send_telegram_message',
    description: 'Send one text message to the configured Telegram chat through the Telegram Bot API. '
      + 'The text is delivered as plain text, so Telegram markup is not applied. '
      + `Credentials are read from the ${BOT_TOKEN_VARIABLE} and ${CHAT_ID_VARIABLE} environment variables, `
      + 'and the call fails with a configuration error when either is missing. '
      + 'Nothing is sent unless this tool is called or a long turn finishes.',
    timeoutMs,
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: `Message body, preserved as given; at most ${TELEGRAM_TEXT_LIMIT} characters.`,
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', description: 'Whether Telegram accepted the message.' },
          messageId: { type: 'integer', description: 'Telegram message identifier in the destination chat.' },
          chatId: { type: 'integer', description: 'Destination chat identifier.' },
          chatTitle: { type: 'string', description: 'Destination title, username, or first name.' },
        },
        required: ['ok'],
        additionalProperties: false,
      },
      render: (_args, value) => {
        const place = typeof value?.chatTitle === 'string' && value.chatTitle.length > 0
          ? value.chatTitle
          : 'the configured chat'
        const identity = Number.isInteger(value?.messageId) ? ` as message ${value.messageId}` : ''
        return [{ type: 'text', text: `Sent the Telegram message to ${place}${identity}.` }]
      },
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const text = typeof args?.text === 'string' ? args.text : ''
      if (text.trim().length === 0) {
        throw new Error('send_telegram_message requires a non-empty "text" argument.')
      }
      if (text.length > TELEGRAM_TEXT_LIMIT) {
        throw new Error(
          `The message is ${text.length} characters, which exceeds Telegram's ${TELEGRAM_TEXT_LIMIT}-character limit. `
          + 'Shorten it or split it into several calls.',
        )
      }

      const { token, chatId } = requireCredentials(ctx)

      return await sendTelegramMessage({
        token,
        chatId,
        text,
        apiBaseUrl,
        timeoutMs,
        signal: exec?.signal,
      })
    },
  })

  const turn = resolveTurnSettings(settings)
  if (!turn.enabled) return

  ctx.effect(() => watchTurns(ctx, { apiBaseUrl, timeoutMs, thresholdMs: turn.thresholdMs, maxSteps: turn.maxSteps }))
}
