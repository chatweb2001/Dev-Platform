# Dev Platform for VS Code

## Package and install

```powershell
npm install -g @vscode/vsce
cd plugins/vscode
vsce package
```

In VS Code, run **Extensions: Install from VSIX...** and select the generated `.vsix` file.

## Connect

1. Open Dev Platform in your browser and sign in.
2. Click **VS Code / Unity anahtarı**.
3. In VS Code Command Palette, run **Dev-Platform: Hesabımı bağla** and paste the token.
4. Run **Dev-Platform: GitHub projesini aç** and enter `owner/repo`.
5. Use **Dev-Platform: Yapay zekâya görev ver** to assign work.

The connector token is stored using VS Code SecretStorage. The extension opens the GitHub repository as a local folder under VS Code global storage and stores a small `.devplatform.json` marker in that folder. Files are committed using the connected user's GitHub OAuth permissions. When the user has read-only access, the connector offers a GitHub view link instead of attempting a write.

`devPlatform.autoPush` controls whether saving a file in a Dev Platform workspace immediately sends that file to GitHub. Set it to `false` to review changes before pushing.
