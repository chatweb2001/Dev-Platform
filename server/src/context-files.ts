const CONTEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.mod',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.scss', '.html',
  '.py', '.go', '.rs', '.java', '.cs', '.php', '.rb', '.vue', '.svelte',
  '.sql', '.sh',
]);
const CONTEXT_IGNORED_DIRS = new Set([
  '.git', '.next', '.turbo', 'node_modules', 'vendor', 'dist', 'build',
  'coverage', 'out', 'target', 'generated', 'public', 'assets',
]);
const CONTEXT_IGNORED_FILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb',
  'composer.lock', 'poetry.lock', 'cargo.lock', 'go.sum',
]);

export interface SharedContextFile { path: string; size: number }

/**
 * Select a small, source-only project snapshot for invited AI contributors.
 * GitHub's tree endpoint already removes common secret paths; this adds
 * dependency/build/binary filtering and strict file/count budgets.
 */
export function selectSharedContextFiles(
  tree: SharedContextFile[], limit = 16, maxBytes = 60000,
): string[] {
  const candidates = tree.flatMap(file => {
    const path = file.path;
    const parts = path.split('/');
    const base = parts.at(-1)?.toLowerCase() ?? '';
    const extension = base.includes('.') ? base.slice(base.lastIndexOf('.')) : '';
    const size = Number(file.size);
    if (!path || !Number.isFinite(size) || size < 0 || size > 24000 ||
        CONTEXT_IGNORED_FILES.has(base) ||
        !CONTEXT_EXTENSIONS.has(extension) ||
        parts.slice(0, -1).some(part => CONTEXT_IGNORED_DIRS.has(part.toLowerCase())) ||
        base.endsWith('.min.js') || base.endsWith('.map')) return [];
    let rank = 5;
    if (/^(readme|contributing|architecture|project)\.(md|mdx|txt)$/.test(base)) rank = 0;
    else if (parts.length === 1 && /^(package\.json|pyproject\.toml|cargo\.toml|go\.mod|composer\.json|pom\.xml)$/.test(base)) rank = 1;
    else if (parts.length === 1 && /^(tsconfig[^/]*\.json|vite\.config\.[cm]?[jt]s|next\.config\.[cm]?[jt]s|webpack\.config\.[cm]?[jt]s)$/.test(base)) rank = 2;
    else if (/^(index|main|app|server|client)\.[^.]+$/.test(base)) rank = 3;
    else if (parts[0]?.toLowerCase() === 'src' || parts[0]?.toLowerCase() === 'extension') rank = 4;
    return [{ path, size, rank, depth: parts.length }];
  }).sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.path.localeCompare(b.path));

  const selected: string[] = [];
  let totalBytes = 0;
  for (const file of candidates) {
    if (selected.length >= Math.max(0, Math.min(30, limit))) break;
    if (totalBytes + file.size > Math.max(0, maxBytes)) continue;
    selected.push(file.path);
    totalBytes += file.size;
  }
  return selected;
}
