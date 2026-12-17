// GitHub işlemleri kullanıcı OAuth token'ı ile yapılır. Bağlanmayan kullanıcı public depoları salt okunur görebilir.
import { config } from './config.js';
import { readGithubToken } from './credentials.js';

const API = 'https://api.github.com';
const repoAllowed = (owner: string, repo: string) =>
  !config.githubAllowedRepos.length || config.githubAllowedRepos.includes(`${owner}/${repo}`.toLowerCase());
function validPath(p: string) {
  const parts = p.split('/');
  const base = (parts.at(-1) ?? '').toLowerCase();
  const forbidden = ['.env', '.npmrc', '.pypirc', '.netrc', 'id_rsa', 'id_ed25519', 'credentials.json', 'secrets.json'];
  const secretExt = ['.pem', '.key', '.p12', '.pfx', '.mobileprovision'].some(ext => base.endsWith(ext));
  return !!p && p.length <= 500 && !p.startsWith('/') && !p.includes(String.fromCharCode(92)) &&
    !p.includes(':') && parts.every(x => x && x !== '.' && x !== '..') &&
    !parts.some(x => ['.git', '.devplatform', '.ssh', '.aws', '.azure', 'secrets'].includes(x.toLowerCase())) &&
    !forbidden.includes(base) && !secretExt && !(base.startsWith('.env.') && base !== '.env.example');
}
function validBranch(branch: string) {
  return !!branch && branch.length <= 200 && !branch.startsWith('/') && !branch.endsWith('/') &&
    !branch.includes('..') && !branch.includes(String.fromCharCode(92)) && /^[A-Za-z0-9._/-]+$/.test(branch);
}
async function gh(userId: string | undefined, path: string, init: RequestInit = {}): Promise<any> {
  const token = userId ? readGithubToken(userId) : null;
  const r = await fetch(API + path, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'Dev-Platform',
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
    signal: init.signal ?? AbortSignal.timeout(30000),
    redirect: 'error',
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}
function assertRepo(owner: string, repo: string) {
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Geçersiz GitHub deposu');
  if (!repoAllowed(owner, repo)) throw new Error(`Bu depo sunucu izin listesinde değil: ${owner}/${repo}`);
}
export async function githubProfile(userId: string) {
  const token = readGithubToken(userId);
  if (!token) return null;
  return gh(userId, '/user');
}
export async function getAccess(owner: string, repo: string, userId?: string) {
  assertRepo(owner, repo);
  const r = await gh(userId, `/repos/${owner}/${repo}`);
  return { defaultBranch: r.default_branch as string, canWrite: !!r.permissions?.push, isPrivate: !!r.private, viewUrl: r.html_url as string, hasUserConnection: !!(userId && readGithubToken(userId)) };
}
export const fileUrl = (owner: string, repo: string, branch: string, path: string) =>
  `https://github.com/${owner}/${repo}/blob/${branch.split('/').map(encodeURIComponent).join('/')}/${path.split('/').map(encodeURIComponent).join('/')}`;
export async function getTree(owner: string, repo: string, ref: string, userId?: string) {
  assertRepo(owner, repo);
  if (!validBranch(ref)) throw new Error('Geçersiz Git dalı');
  const t = await gh(userId, `/repos/${owner}/${repo}/git/trees/${ref.split('/').map(encodeURIComponent).join('/')}?recursive=1`);
  if (t.truncated) throw new Error('GitHub dosya ağacı çok büyük; bu depo için recursive liste eksik döndü.');
  return (t.tree as any[]).filter(e => e.type === 'blob' && validPath(String(e.path ?? ''))).slice(0, 5000).map(e => ({ path: e.path as string, size: e.size as number, sha: e.sha as string }));
}
export async function getFile(owner: string, repo: string, filePath: string, ref: string, userId?: string) {
  assertRepo(owner, repo);
  if (!validPath(filePath) || !validBranch(ref)) throw new Error('Geçersiz dosya yolu veya Git dalı');
  const f = await gh(userId, `/repos/${owner}/${repo}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
  if (f.type !== 'file' || f.size > 500000 || f.encoding !== 'base64') throw new Error('Dosya türü veya boyutu desteklenmiyor');
  return { path: filePath, sha: f.sha as string, content: Buffer.from(f.content, 'base64').toString('utf8') };
}
export async function commitFiles(owner: string, repo: string, branch: string, message: string,
  files: { path: string; content: string | null }[], userId: string) {
  assertRepo(owner, repo);
  if (!readGithubToken(userId)) throw new Error('GitHub hesabını bağlamadan yazma yapılamaz');
  if (!validBranch(branch)) throw new Error('Geçersiz Git dalı');
  if (!files.length || files.length > 30) throw new Error('Bir commit 1-30 dosya içerebilir');
  if (new Set(files.map(file => file.path)).size !== files.length) throw new Error('Aynı dosya yolunu bir commit içinde birden fazla kez gönderemezsin');
  for (const f of files) {
    if (!validPath(f.path) || (f.content !== null && Buffer.byteLength(f.content, 'utf8') > 1000000)) {
      throw new Error('Güvensiz dosya yolu veya 1 MB üzerinde içerik');
    }
  }
  const base = `/repos/${owner}/${repo}`;
  const refPath = branch.split('/').map(encodeURIComponent).join('/');
  const ref = await gh(userId, `${base}/git/ref/heads/${refPath}`);
  const parentSha = ref.object.sha as string;
  const parent = await gh(userId, `${base}/git/commits/${parentSha}`);
  const tree: any[] = [];
  for (const f of files) {
    if (f.content === null) { tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue; }
    const blob = await gh(userId, `${base}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.content, encoding: 'utf-8' }) });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await gh(userId, `${base}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
  const commit = await gh(userId, `${base}/git/commits`, { method: 'POST', body: JSON.stringify({ message: message.slice(0, 200), tree: newTree.sha, parents: [parentSha] }) });
  await gh(userId, `${base}/git/refs/heads/${refPath}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
  return { commit: commit.sha as string, url: `https://github.com/${owner}/${repo}/commit/${commit.sha}` };
}

/** Kullanıcının OAuth ile bağladığı GitHub hesabında erişebildiği depolar. */
export async function listGithubRepos(userId: string) {
  if (!readGithubToken(userId)) return [];
  const repos = await gh(userId, '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member');
  return (repos as any[]).map(repo => ({
    id: repo.id as number,
    fullName: repo.full_name as string,
    name: repo.name as string,
    owner: repo.owner?.login as string,
    private: !!repo.private,
    defaultBranch: repo.default_branch as string,
    canWrite: !!repo.permissions?.push,
    htmlUrl: repo.html_url as string,
  }));
}
