import { getAccess, getFile, getTree, listGithubRepos } from './github.js';
import { listProviders } from './providers.js';
import { addMessage, createChat, createTask, flushStore, getTask, listChats } from './store.js';
import { enqueue } from './queue.js';

type JsonObject = Record<string, unknown>;
type McpResult = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string; data?: unknown } };

const textContent = (value: unknown) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
const tool = (name: string, description: string, properties: JsonObject, required: string[] = [], readOnly = true) => ({
  name, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: true },
});
const repoSchema = { type: 'string', description: 'GitHub deposu: sahip/depo' };
const pathSchema = { type: 'string', description: 'Depo içindeki dosya yolu' };

export const MCP_PROTOCOL_VERSION = '2026-07-28';
export const MCP_LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

type McpHttpHeaders = Record<string, string | string[] | undefined>;
export type McpHttpValidationError = { statusCode: number; response: McpResult };

function headerValue(headers: McpHttpHeaders, name: string): string {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

function transportError(message: unknown, statusCode: number, text: string): McpHttpValidationError {
  const id = isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number' || message.id === null)
    ? message.id as string | number | null : null;
  return { statusCode, response: { jsonrpc: '2.0', id, error: { code: -32020, message: text } } };
}

function decodeMcpName(value: string): string | null {
  if (value.startsWith('=?base64?') && value.endsWith('?=')) {
    const encoded = value.slice(9, -2);
    if (!encoded || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return null;
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    return Buffer.from(decoded, 'utf8').toString('base64') === encoded ? decoded : null;
  }
  if (/[\\x00-\\x1f\\x7f-\\uffff]/.test(value) || value !== value.trim()) return null;
  return value;
}

/**
 * Validate Streamable HTTP metadata before processing a JSON-RPC body.
 * Supports the current per-request metadata revision and legacy initialize-based
 * clients from 2025-03-26 through 2025-11-25.
 */
export function validateMcpHttpRequest(message: unknown, headers: McpHttpHeaders): McpHttpValidationError | null {
  const accept = headerValue(headers, 'accept').split(',').map(item => item.split(';')[0].trim().toLowerCase());
  if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
    return transportError(message, 406, 'MCP istemcisi Accept başlığında application/json ve text/event-stream türlerini birlikte belirtmeli.');
  }
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return transportError(message, 400, 'Geçersiz MCP JSON-RPC isteği.');
  }

  const params = isRecord(message.params) ? message.params : {};
  const method = message.method;
  const version = headerValue(headers, 'mcp-protocol-version');
  if (version === MCP_PROTOCOL_VERSION) {
    const meta = isRecord(params._meta) ? params._meta : {};
    if (meta['io.modelcontextprotocol/protocolVersion'] !== version) {
      return transportError(message, 400, 'MCP-Protocol-Version başlığı ile JSON-RPC _meta sürümü eşleşmiyor.');
    }
    if (headerValue(headers, 'mcp-method') !== method) {
      return transportError(message, 400, 'Mcp-Method başlığı istek method alanıyla eşleşmiyor.');
    }
    const needsName = method === 'tools/call' || method === 'prompts/get' || method === 'resources/read';
    if (needsName) {
      const sourceName = method === 'resources/read' ? params.uri : params.name;
      const suppliedName = decodeMcpName(headerValue(headers, 'mcp-name'));
      if (typeof sourceName !== 'string' || !sourceName || suppliedName !== sourceName) {
        return transportError(message, 400, 'Mcp-Name başlığı istek parametresiyle eşleşmiyor veya eksik.');
      }
    }
    return null;
  }

  if (version && (MCP_LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(version)) return null;
  if (!version && method === 'initialize') {
    const requested = params.protocolVersion;
    if (typeof requested === 'string' &&
        (requested === MCP_PROTOCOL_VERSION || (MCP_LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(requested))) return null;
  }
  return transportError(message, 400, 'Desteklenmeyen veya eksik MCP protokol sürümü.');
}

export function mcpTools() {
  return [
    tool('list_github_repositories', 'Bağlı GitHub hesabının erişebildiği depoları listeler. Özel depolar yalnızca hesap sahibinin OAuth izni varsa görünür.', {}),
    tool('get_repository_tree', 'Bir GitHub deposunun güvenli dosya ağacını listeler. Gizli anahtar ve credential yolları sunucu tarafından filtrelenir.', { repository: repoSchema, ref: { type: 'string', description: 'İsteğe bağlı dal veya commit' } }, ['repository']),
    tool('read_repository_file', 'GitHub deposundaki tek bir metin dosyasını okur. .env, özel anahtar ve gizli credential dosyaları engellenir.', { repository: repoSchema, path: pathSchema, ref: { type: 'string', description: 'İsteğe bağlı dal; varsayılan dal kullanılır' } }, ['repository', 'path']),
    tool('create_project_task', 'Dev-Platform kuyruğunda seçilen AI sağlayıcısına proje görevi gönderir. Dosya değiştirme veya commit yetkisi vermez.', {
      prompt: { type: 'string', minLength: 1, maxLength: 12000 },
      repository: repoSchema,
      provider: { type: 'string', description: 'Dev-Platform sağlayıcı kimliği; boş bırakılırsa ilk uygun sağlayıcı seçilir' },
      files: { type: 'array', maxItems: 16, items: { type: 'string', maxLength: 500 }, description: 'İsteğe bağlı bağlam dosyaları' },
    }, ['prompt'], false),
    tool('get_project_task_status', 'Dev-Platform görevinin durumunu ve varsa sonucunu gösterir.', {
      task_id: { type: 'string', description: 'Dev-Platform görev kimliği' },
    }, ['task_id']),
  ];
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function requiredString(args: JsonObject, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`'${key}' alanı geçerli bir metin olmalı (en fazla ${max} karakter).`);
  return value.trim();
}
function parseRepo(value: string): [string, string] {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) throw new Error('Depo adı sahip/depo biçiminde olmalı.');
  return value.split('/') as [string, string];
}

export async function callMcpTool(userId: string, name: string, input: unknown) {
  if (!isRecord(input)) throw new Error('Araç girdisi JSON nesnesi olmalı.');
  switch (name) {
    case 'list_github_repositories': {
      const repositories = await listGithubRepos(userId);
      return { content: textContent(repositories), structuredContent: { repositories } };
    }
    case 'get_repository_tree': {
      const [owner, repo] = parseRepo(requiredString(input, 'repository', 200));
      const access = await getAccess(owner, repo, userId);
      const ref = typeof input.ref === 'string' && input.ref.trim() ? input.ref.trim() : access.defaultBranch;
      const files = await getTree(owner, repo, ref, userId);
      return { content: textContent({ repository: `${owner}/${repo}`, ref, files }), structuredContent: { repository: `${owner}/${repo}`, ref, files } };
    }
    case 'read_repository_file': {
      const [owner, repo] = parseRepo(requiredString(input, 'repository', 200));
      const filePath = requiredString(input, 'path', 500);
      const access = await getAccess(owner, repo, userId);
      const ref = typeof input.ref === 'string' && input.ref.trim() ? input.ref.trim() : access.defaultBranch;
      const file = await getFile(owner, repo, filePath, ref, userId);
      return { content: textContent(file), structuredContent: file };
    }
    case 'create_project_task': {
      const prompt = requiredString(input, 'prompt', 12000);
      const repository = typeof input.repository === 'string' && input.repository.trim()
        ? input.repository.trim() : undefined;
      if (repository) parseRepo(repository);
      const files = input.files === undefined ? [] : input.files;
      if (!Array.isArray(files) || files.length > 16 || files.some(file => typeof file !== 'string' || !file.trim() || file.length > 500)) {
        throw new Error('files en fazla 16 geçerli dosya yolu içerebilir.');
      }
      const providers = listProviders(userId).filter(provider => provider.available);
      const requestedProvider = typeof input.provider === 'string' ? input.provider.trim() : '';
      const selected = requestedProvider
        ? providers.find(provider => provider.id === requestedProvider)
        : providers[0];
      if (!selected) throw new Error(requestedProvider
        ? 'Seçilen AI sağlayıcısı bu hesapta hazır değil.'
        : 'Kullanılabilir AI bağlantısı bulunamadı. Önce Dev-Platform üzerinden bir AI hesabı veya Chrome bağlantısı ekle.');
      if (repository) {
        const [owner, repo] = parseRepo(repository);
        await getAccess(owner, repo, userId);
      }
      const existing = repository ? listChats(userId).find(chat => chat.repo === repository) : undefined;
      const chat = existing ?? createChat(userId, repository ? `${repository} MCP görevi` : 'MCP görevi', repository);
      const task = createTask({
        chatId: chat.id, userId, mode: 'single', shareId: 'owner:' + chat.id,
        requesterName: 'MCP bağlayıcısı', prompt, repo: repository,
        providers: [selected.id], historyLen: chat.messages.length,
        files: files as string[], edit: false, autoCommit: false,
        peerQuestions: true, generalQuestions: false, subtasks: [],
      });
      addMessage(chat, { role: 'user', content: '[MCP bağlayıcısı] ' + prompt });
      flushStore();
      enqueue(task.id);
      const summary = { taskId: task.id, chatId: chat.id, provider: selected.label, status: task.status, repository: repository ?? null };
      return { content: textContent(summary), structuredContent: summary };
    }
    case 'get_project_task_status': {
      const taskId = requiredString(input, 'task_id', 100);
      const task = getTask(taskId);
      if (!task || task.userId !== userId) throw new Error('Görev bulunamadı veya bu hesaba ait değil.');
      const status = { taskId: task.id, status: task.status, result: task.result ?? null, error: task.error ?? null, updatedAt: task.updatedAt };
      return { content: textContent(status), structuredContent: status };
    }
    default:
      throw new Error(`Bilinmeyen MCP aracı: ${name}`);
  }
}

export function isMcpOriginAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  // Server-to-server MCP clients generally omit Origin. Browser-originated
  // requests must match an explicitly configured Dev-Platform web origin.
  if (origin === undefined) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return false;
    return allowedOrigins.some(value => {
      try { return new URL(value).origin === parsed.origin; }
      catch { return false; }
    });
  } catch {
    return false;
  }
}

export async function handleMcpMessage(userId: string, message: unknown): Promise<McpResult | null> {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Geçersiz JSON-RPC isteği.' } };
  }
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
  if (!hasId) return message.method.startsWith('notifications/') ? null : {
    jsonrpc: '2.0', id: null, error: { code: -32600, message: 'İstek kimliği gerekli.' },
  };
  if (!(typeof message.id === 'string' || typeof message.id === 'number' || message.id === null)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Geçersiz JSON-RPC kimliği.' } };
  }
  const id = message.id as string | number | null;
  const params = isRecord(message.params) ? message.params : {};
  try {
    switch (message.method) {
      case 'initialize': {
        const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const negotiatedVersion = requestedVersion === MCP_PROTOCOL_VERSION || (MCP_LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(requestedVersion)
          ? requestedVersion : MCP_PROTOCOL_VERSION;
        return { jsonrpc: '2.0', id, result: {
          protocolVersion: negotiatedVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'dev-platform', version: '1.0.0' },
          instructions: 'Dev-Platform MCP araçları yalnızca kimliği doğrulanmış kullanıcının kendi GitHub ve Dev-Platform erişimleriyle çalışır. Dosya okuma gizli yolları filtreler. Görev araçları otomatik commit veya dosya yazma yetkisi vermez.',
        } };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: mcpTools() } };
      case 'tools/call': {
        const name = params.name;
        if (typeof name !== 'string') return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Araç adı gerekli.' } };
        const result = await callMcpTool(userId, name, params.arguments ?? {});
        return { jsonrpc: '2.0', id, result: { ...result, isError: false } };
      }
      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: [] } };
      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: [] } };
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Desteklenmeyen MCP metodu: ${message.method}` } };
    }
  } catch (error) {
    if (message.method === 'tools/call') {
      return { jsonrpc: '2.0', id, result: { content: textContent((error as Error).message), isError: true } };
    }
    return { jsonrpc: '2.0', id, error: { code: -32603, message: (error as Error).message || 'MCP sunucu hatası.' } };
  }
}
