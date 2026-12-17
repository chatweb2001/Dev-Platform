import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, isMcpOriginAllowed, mcpTools, MCP_PROTOCOL_VERSION } from './mcp.js';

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

test('MCP accepts initialized notifications without a JSON-RPC id', async () => {
  const result = await handleMcpMessage('user-1', { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(result, null);
});

test('MCP rejects unsupported methods and malformed JSON-RPC messages', async () => {
  const unsupported = await handleMcpMessage('user-1', { jsonrpc: '2.0', id: 2, method: 'unknown/method' });
  assert.equal(unsupported?.error?.code, -32601);
  const malformed = await handleMcpMessage('user-1', { method: 'initialize' });
  assert.equal(malformed?.error?.code, -32600);
});

test('MCP permits server-to-server requests without Origin and configured web origins', () => {
  assert.equal(isMcpOriginAllowed(undefined, ['https://app.example.com']), true);
  assert.equal(isMcpOriginAllowed('https://app.example.com', ['https://app.example.com']), true);
});

test('MCP rejects untrusted, malformed, and opaque Origin values', () => {
  const allowed = ['https://app.example.com'];
  assert.equal(isMcpOriginAllowed('https://evil.example', allowed), false);
  assert.equal(isMcpOriginAllowed('null', allowed), false);
  assert.equal(isMcpOriginAllowed('https://app.example.com.attacker.test', allowed), false);
  assert.equal(isMcpOriginAllowed('javascript://app.example.com', allowed), false);
});
