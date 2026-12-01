/**
 * Telegram Notifications — a model-callable Host tool that posts one message to
 * a Telegram chat through the Bot API `sendMessage` method.
 *
 * Credentials never appear in this file. The tool resolves `TELEGRAM_BOT_TOKEN`
 * and `TELEGRAM_CHAT_ID` at call time from the launch environment snapshot the
 * DSH launcher installs on the command context (inherited environment, the
 * invocation directory's `.env`, then `$DSH_HOME/.env`), falling back to
 * `process.env` when no launcher booted this tree.
 *
 * Nothing is sent unless the agent calls `send_telegram_message`.
 */

/** Telegram's documented limit for one message text, in characters. */
export const TELEGRAM_TEXT_LIMIT = 4096

/** Default Bot API origin; overridable through the row's `apiBaseUrl`. */
export const DEFAULT_API_BASE_URL = 'https://api.telegram.org'

/** Default cooperative request budget in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 20_000

/** Stable Loader identity used by patch diagnostics. */
export const name = 'telegram-notifications'

/** The tool registry is the only service this plugin needs. */
export const inject = ['tools']

/** Environment variable names this plugin reads; never stored in source. */
export const BOT_TOKEN_VARIABLE = 'TELEGRAM_BOT_TOKEN'
export const CHAT_ID_VARIABLE = 'TELEGRAM_CHAT_ID'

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
 * Register `send_telegram_message` on the tool registry.
 *
 * The registration is fiber-scoped: unloading the plugin or removing the entry
 * from the profile disposes the tool through the registry's own effect.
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
      + 'Nothing is sent unless this tool is called.',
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

      const token = readEnvironment(ctx, BOT_TOKEN_VARIABLE)
      const chatId = readEnvironment(ctx, CHAT_ID_VARIABLE)
      const missing = []
      if (token === undefined || token.trim().length === 0) missing.push(BOT_TOKEN_VARIABLE)
      if (chatId === undefined || chatId.trim().length === 0) missing.push(CHAT_ID_VARIABLE)
      if (missing.length > 0) {
        throw new Error(
          `Telegram is not configured: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set. `
          + 'Define them in the environment DeepSeek Harness is launched from, or in the .env file of the DSH home, '
          + 'then restart DeepSeek Harness; the launcher reads the environment once at startup.',
        )
      }

      return await sendTelegramMessage({
        token: token.trim(),
        chatId: chatId.trim(),
        text,
        apiBaseUrl,
        timeoutMs,
        signal: exec?.signal,
      })
    },
  })
}
