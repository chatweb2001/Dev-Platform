// Dev-Platform VS Code eklentisi
//  - GitHub projesini sunucu üzerinden çekip yerel klasör olarak açar
//  - Dosya kaydedilince değişikliği GitHub'a aktarır (yazma yetkisi yoksa görüntüleme bağlantısı gösterir)
//  - Yapay zekâya görev verir, dönen dosya değişikliklerini projeye uygular
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const META = '.devplatform.json';
const conf = () => vscode.workspace.getConfiguration('devPlatform');
let secureToken = '';

async function api(p, opt = {}) {
  const server = conf().get('server').replace(/\/$/, '');
  const r = await fetch(server + p, { ...opt, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (secureToken || conf().get('token', '')) } });
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
  if (!r.ok) { const e = new Error((j && j.error) || text); e.status = r.status; e.body = j; throw e; }
  return j;
}

function metaOf(filePath) {
  let dir = path.dirname(filePath);
  for (let i = 0; i < 12; i++) {
    const m = path.join(dir, META);
    if (fs.existsSync(m)) return { root: dir, ...JSON.parse(fs.readFileSync(m, 'utf8')) };
    const up = path.dirname(dir); if (up === dir) break; dir = up;
  }
  return null;
}

async function pushFile(filePath, silent) {
  const meta = metaOf(filePath);
  if (!meta) { if (!silent) vscode.window.showWarningMessage('Bu dosya bir Dev-Platform projesinde değil.'); return; }
  const [owner, repo] = meta.repo.split('/');
  const rel = path.relative(meta.root, filePath).split(path.sep).join('/');
  try {
    const r = await api(`/github/${owner}/${repo}/commit`, { method: 'POST', body: JSON.stringify({
      branch: meta.branch, message: `VS Code: ${rel}`, files: [{ path: rel, content: fs.readFileSync(filePath, 'utf8') }] }) });
    vscode.window.setStatusBarMessage(`GitHub'a aktarıldı: ${rel}`, 4000);
    return r;
  } catch (e) {
    if (e.status === 403 && e.body && e.body.readOnly) {
      const pick = await vscode.window.showWarningMessage(`${meta.repo}: yazma yetkisi yok, sadece görüntüleme.`, 'Görüntüle');
      if (pick) vscode.env.openExternal(vscode.Uri.parse(e.body.fileUrls[0]));
    } else vscode.window.showErrorMessage('Aktarım hatası: ' + e.message);
  }
}

async function openRepo(context) {
  const repoName = await vscode.window.showInputBox({ prompt: 'GitHub deposu (sahip/depo)', value: 'chatweb2001/Dev-Platform' });
  if (!repoName) return;
  const [owner, repo] = repoName.split('/');
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Proje çekiliyor...' }, async () => {
    const acc = await api(`/github/${owner}/${repo}/access`);
    const tree = (await api(`/github/${owner}/${repo}/tree?ref=${acc.defaultBranch}`)).filter(f => f.size < 300000).slice(0, 800);
    const dir = path.join(context.globalStorageUri.fsPath, `${owner}__${repo}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, META), JSON.stringify({ repo: repoName, branch: acc.defaultBranch, canWrite: acc.canWrite }));
    let i = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (i < tree.length) {
        const f = tree[i++];
        try {
          const file = await api(`/github/${owner}/${repo}/file?path=${encodeURIComponent(f.path)}&ref=${acc.defaultBranch}`);
          const target = path.join(dir, f.path);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, file.content);
        } catch { /* ikili dosyalar atlanır */ }
      }
    }));
    if (!acc.canWrite) vscode.window.showInformationMessage('Bu depoya yazma yetkin yok: değişiklikler GitHub\'a aktarılamaz, sadece görüntüleme.');
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir));
  });
}

async function sendTask() {
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const meta = folder && metaOf(path.join(folder.uri.fsPath, 'x'));
  const mode = await vscode.window.showQuickPick(['single', 'team', 'split', 'manager'], { placeHolder: 'Çalışma modu' });
  if (!mode) return;
  const providersTxt = await vscode.window.showInputBox({ prompt: 'Yapay zekâlar (virgülle: gemini,groq,web:chatgpt) — boşsa varsayılan' });
  const prompt = await vscode.window.showInputBox({ prompt: mode === 'split' ? 'Her satır: sağlayıcı-kimliği=görev (örn web:claude=UI tasarla; groq=kod incele)' : 'Görev', ignoreFocusOut: true });
  if (!prompt) return;
  const active = vscode.window.activeTextEditor;
  const files = active && meta ? [path.relative(meta.root, active.document.uri.fsPath).split(path.sep).join('/')] : undefined;
  const out = vscode.window.createOutputChannel('Dev-Platform'); out.show(true);
  try {
    const chat = await api('/chats', { method: 'POST', body: JSON.stringify({ title: 'VS Code: ' + prompt.slice(0, 40), repo: meta && meta.repo }) });
    const taskBody = {
      mode, prompt, repo: meta && meta.repo, files, edit: !!meta, autoCommit: !!(meta && meta.canWrite && conf().get('autoPush')),
      providers: providersTxt ? providersTxt.split(',').map(s => s.trim()).filter(Boolean) : undefined, manager: undefined
    };
    if (mode === 'split') {
      taskBody.subtasks = prompt.split(/\\r?\\n/).map(line => {
        const pos = line.indexOf('=');
        return pos > 0 ? { provider: line.slice(0, pos).trim(), prompt: line.slice(pos + 1).trim() } : null;
      }).filter(x => x && x.provider && x.prompt);
      delete taskBody.prompt;
      if (!taskBody.subtasks.length) throw new Error('Ayrı görev için her satıra sağlayıcı=iş yaz.');
    }
    let t = await api(`/chats/${chat.id}/tasks`, { method: 'POST', body: JSON.stringify(taskBody) });
    out.appendLine(`Görev gönderildi (${t.id}). Sunucuda çalışıyor, VS Code'u kapatsan da devam eder.`);
    while (t.status === 'queued' || t.status === 'running') { await new Promise(r => setTimeout(r, 2500)); t = await api('/tasks/' + t.id); }
    if (t.status === 'failed') { out.appendLine('Hata: ' + t.error); return; }
    out.appendLine(t.result);
    if (meta && t.changes && t.changes.length) {
      for (const c of t.changes) {
        const target = path.join(meta.root, c.path);
        if (c.action === 'delete') { if (fs.existsSync(target)) fs.unlinkSync(target); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, c.content);
      }
      out.appendLine(`\n${t.changes.length} dosya projeye uygulandı.` + (t.commit ? ' GitHub: ' + t.commit : t.readOnly ? ' (yazma yetkisi yok, GitHub\'a aktarılmadı)' : ''));
    }
  } catch (e) { out.appendLine('Hata: ' + e.message); }
}

async function activate(context) {
  secureToken = await context.secrets.get('integrationToken') || '';
  context.subscriptions.push(
    vscode.commands.registerCommand('devPlatform.connect', async () => {
      const value = await vscode.window.showInputBox({ prompt: 'Dev Platform web arayüzündeki VS Code / Unity anahtarını yapıştır', password: true, ignoreFocusOut: true });
      if (!value) return;
      await context.secrets.store('integrationToken', value.trim());
      secureToken = value.trim();
      vscode.window.showInformationMessage('Dev Platform bağlantısı kaydedildi (VS Code SecretStorage).');
    }),
    vscode.commands.registerCommand('devPlatform.openRepo', () => openRepo(context).catch(e => vscode.window.showErrorMessage(e.message))),
    vscode.commands.registerCommand('devPlatform.sendTask', sendTask),
    vscode.commands.registerCommand('devPlatform.pushFile', () => { const d = vscode.window.activeTextEditor; if (d) pushFile(d.document.uri.fsPath); }),
    vscode.workspace.onDidSaveTextDocument(doc => { if (conf().get('autoPush') && metaOf(doc.uri.fsPath)) pushFile(doc.uri.fsPath, true); }),
  );
}
module.exports = { activate, deactivate() {} };
