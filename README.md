# Telegram Notifications for DeepSeek Harness

A Telegram integration plugin for **DeepSeek Harness Desktop** that allows AI agents to send messages and notifications directly to Telegram using the Telegram Bot API.

## Features

- Send Telegram messages using `send_telegram_message`.
- Report a finished turn automatically when it ran longer than two minutes.
- Securely read bot credentials from environment variables.
- Support for HTTPS proxies.
- No hardcoded API tokens.
- Clear error handling and API response reporting.
- Built for the Cordis plugin architecture.

## Installation & Setup

Open DeepSeek Harness Desktop.
Navigate to Plugins / Plugin Manager.
Select the option to install or import a local plugin.
Choose the plugin bundle directory containing package.json and cordis.patch.yml.
Install and enable Telegram Notifications.

### 1. Configure Telegram Bot

Create a bot using [@BotFather](https://t.me/BotFather) and obtain its API token.
Get your Telegram Chat ID by messaging your bot and retrieving the `chat.id` value from the Telegram Bot API.

### 2. Configure Environment Variables

Create the following file:
```text
%USERPROFILE%\.dsh\.env
```

Add your credentials:
```dotenv
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_CHAT_ID=your_chat_id
```

If your network requires an HTTP proxy, configure it as well:
```dotenv
HTTPS_PROXY=http://127.0.0.1:10809
```

### 3. Restart DeepSeek Harness

Restart the application to load the updated environment configuration and plugin settings.

## Usage

### The tool

Once installed, the AI agent can use the registered tool:

```text
send_telegram_message
```

Example request:

```json
{
  "text": "Hello! DeepSeek Harness is connected to Telegram."
}
```

The plugin sends the message to the configured Telegram chat and returns the API result, including the message ID.

### Long-turn reports

Independently of the tool, the plugin watches each session's turn boundaries. When a turn closes after running at least two minutes, it posts one message with the duration, the step count, and the first line of the model's final reply — or the failure text when the turn ended in an error or was cancelled. Nothing in the transcript is changed and no model request is added: the notice is a side effect of the turn that already ran.

```
Ход завершён за 6 min 12 s — 9 шагов.
Готово: миграция прогнана, тесты зелёные.
Модель: gpt-6-luna
```

A turn that entered more than 200 steps is skipped, because such a turn is usually a runaway loop rather than work worth reporting.

## Configuration

All settings are row fields in `cordis.patch.yml`:

```yaml
- id: telegram-notifications
  name: '@local/dsh-telegram-notifications'
  config:
    apiBaseUrl: https://api.telegram.org
    timeoutMs: 20000
    turnNotify: true
    turnNotifyMinutes: 2
    turnNotifyStepLimit: 200
```

| Field | Default | Meaning |
|---|---|---|
| `apiBaseUrl` | `https://api.telegram.org` | Bot API origin, for a local Bot API server. |
| `timeoutMs` | `20000` | Request budget for one call. |
| `turnNotify` | `true` | Turns the automatic long-turn reports on or off. |
| `turnNotifyMinutes` | `2` | Shortest turn that is reported, in minutes; `0` reports every turn. |
| `turnNotifyStepLimit` | `200` | A turn with more steps than this is treated as runaway and stays silent. |

## Requirements

- DeepSeek Harness Desktop `0.2.2-rc.3` or compatible version.
- A Telegram bot created through BotFather.
- Telegram Bot API connectivity.
- Cordis plugin support.

## Security

- Never commit your `.env` file or expose your bot token.
- Credentials are read from the runtime environment, not stored in the plugin source code.
- Messages leave only when the AI agent calls the tool or a tracked turn exceeds the configured threshold. The report carries the turn's duration, step count, model name, and the first line of the final reply; it does not carry the full transcript.

## License

MIT.
