# Dev Platform for Unity

Use Unity Package Manager > **Add package from disk** and choose this folder's `package.json`.

1. Open **Window > Dev-Platform**.
2. Set the server URL (for local development, `http://localhost:3000`).
3. In the Dev Platform web app, click **VS Code / Unity anahtarı** and paste that integration token into Unity's key field.
4. Enter a GitHub repository as `owner/repo` and provider IDs such as `gemini,groq,web:chatgpt`.
5. Select script assets and use **Seçili script'leri bağlama ekle** to add them to the prompt.
6. Send the task. The editor polls the server; closing the Unity window does not cancel a server-side task.

AI file changes are applied only beneath the Unity project's `Assets/` or `Packages/` folders, then Unity AssetDatabase is refreshed. Turn on GitHub auto-commit only when you are ready for the AI's changes to be committed through your own connected GitHub account.

**Token saklama uyarısı:** Bu Unity başlangıç eklentisi token'ı Unity `EditorPrefs` içinde saklar; bu, VS Code SecretStorage ile aynı güvenlik seviyesinde şifreli bir kasa değildir. Yalnızca kişisel/güvenilir cihazda kullan, token'ı paylaşma ve gerektiğinde Dev Platform web arayüzünden yeni token üret.
