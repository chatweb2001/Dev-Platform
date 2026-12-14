# Chrome AI Bridge

1. Open Dev Platform in Chrome and sign in.
2. Click **Chrome eklenti anahtarı** and copy the short-purpose extension token.
3. Open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select this `extension/` directory.
4. Open the extension popup. Enter the Dev Platform URL and token, select the AI sites, and save.
5. Keep the extension enabled. Sign in to each AI website manually when prompted.

Supported sites in this build: ChatGPT, Claude.ai, Gemini Web and DeepSeek. The extension polls the user's own server queue, sends only tasks assigned to a selected site, waits for the page response, and posts the result to the server. AI websites can change their UI; update selectors in `content.js` if a site stops accepting or returning messages.

Google sign-in is a normal user-controlled login flow. The extension does not create accounts, enter passwords, bypass CAPTCHA, or bypass a website's access controls. The extension token can only access the `/bridge/*` API routes.
