# Telegram Notifications for DeepSeek Harness

A Telegram integration plugin for **DeepSeek Harness Desktop** that allows AI agents to send messages and notifications directly to Telegram using the Telegram Bot API.

## Features

- Send Telegram messages using `send_telegram_message`.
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

## Requirements

- DeepSeek Harness Desktop `0.2.2-rc.3` or compatible version.
- A Telegram bot created through BotFather.
- Telegram Bot API connectivity.
- Cordis plugin support.

## Security

- Never commit your `.env` file or expose your bot token.
- Credentials are read from the runtime environment, not stored in the plugin source code.
- The plugin only sends messages when explicitly invoked by the AI agent.

## License

Specify your preferred open-source license in the repository (MIT is a suitable option for a permissively licensed plugin).
