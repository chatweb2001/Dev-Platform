// GitHub bağlantısı: proje dosyalarını çek, değişiklikleri tek commit olarak aktar.
// Yazma yetkisi yoksa (canWrite=false) sadece görüntüleme bağlantıları döner.
import { config } from './config.js';

const API = 'https://api.github.com';
async function gh(path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(API + path, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      ...(config.githubToken ? { authorization: `Bearer ${config.githubToken}` } : {}),
    },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}

export async function getAccess(owner: string, repo: string) {
  const r = await gh(`/repos/${owner}/${repo}`);
  return { defaultBranch: r.default_branch as string, canWrite: !!r.permissions?.push, isPrivate: !!r.private, viewUrl: r.html_url as string };
}
export const fileUrl = (owner: string, repo: string, branch: string, path: string) =>
  `https://github.com/${owner}/${repo}/blob/${branch}/${path}`;

export async function getTree(owner: string, repo: string, ref: string) {
  const t = await gh(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  return (t.tree as any[]).filter(e => e.type === 'blob').map(e => ({ path: e.path as string, size: e.size as number, sha: e.sha as string }));
}
export async function getFile(owner: string, repo: string, path: string, ref: string) {
  const f = await gh(`/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
  return { path, sha: f.sha as string, content: Buffer.from(f.content, 'base64').toString('utf8') };
}

// content === null -> dosyayı sil
export async function commitFiles(owner: string, repo: string, branch: string, message: string,
  files: { path: string; content: string | null }[]) {
  const base = `/repos/${owner}/${repo}`;
  const ref = await gh(`${base}/git/ref/heads/${branch}`);
  const parentSha = ref.object.sha as string;
  const parent = await gh(`${base}/git/commits/${parentSha}`);
  const tree: any[] = [];
  for (const f of files) {
    if (f.content === null) { tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue; }
    const blob = await gh(`${base}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.content, encoding: 'utf-8' }) });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await gh(`${base}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
  const commit = await gh(`${base}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: newTree.sha, parents: [parentSha] }) });
  await gh(`${base}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
  return { commit: commit.sha as string, url: `https://github.com/${owner}/${repo}/commit/${commit.sha}` };
}
