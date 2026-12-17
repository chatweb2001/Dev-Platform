import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, mcpTools, MCP_PROTOCOL_VERSION } from './mcp.js';

test('MCP initialize advertises tool capability and server identity', async () => {
  const result = await handleMcpMessage('user-1', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION } });
  assert.equal(result?.result && (result.result as any).serverInfo.name, 'dev-platform');
  assert.deepEqual((result?.result as any).capabilities.tools, { listChanged: false });
});

test('MCP tools list exposes read and task tools without write/commit tools', async () => {
  const names = mcpTools().map(item => item.name);
  assert.deepEqual(names, ['list_github_repositories', 'get_repository_tree', 'read_repository_file', 'create_project_task', 'get_project_task_status']);
  assert.equal(names.some(name => /commit|write|delete/i.test(name)), false);
});

test('MCP accepts initialized notifications without a JSON-RPC id', async () => {\n  const result = await handleMcpMessage('user-1', { jsonrpc: '2.0', method: 'notifications/initialized' });\n  assert.equal(result, null);\n});\n\ntest('MCP rejects unsupported methods and malformed JSON-RPC messages', async () => {
  const unsupported = await handleMcpMessage('user-1', { jsonrpc: '2.0', id: 2, method: 'unknown/method' });
  assert.equal(unsupported?.error?.code, -32601);
  const malformed = await handleMcpMessage('user-1', { method: 'initialize' });
  assert.equal(malformed?.error?.code, -32600);
});
