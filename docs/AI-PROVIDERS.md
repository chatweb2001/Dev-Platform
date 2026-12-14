# AI providers

## Browser providers

The Chrome extension currently supports the web interfaces of ChatGPT, Claude.ai, Gemini and DeepSeek. A provider is marked available only after the user's extension has recently polled the server with that site enabled. If disconnected, the web app provides a link to open the site and sign in; the task cannot be routed automatically until the bridge is connected.

The extension uses selectors in `extension/content.js`. Website UI updates may require selector maintenance. The user completes password entry, account choice, CAPTCHA and security prompts.

## API providers

The server supports:
- Gemini API, default model `gemini-3.8-flash`.
- Groq OpenAI-compatible chat completions.
- OpenRouter OpenAI-compatible chat completions, default router `openrouter/free`.
- Mistral chat completions.

Set the corresponding API key in `server/.env`. API keys remain server-side and are not sent to the Chrome extension. Free plans and models are subject to account eligibility, model availability, request caps and provider policy. Do not promise unlimited free inference.
