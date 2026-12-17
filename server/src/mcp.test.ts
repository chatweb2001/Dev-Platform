import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, isMcpOriginAllowed, mcpTools, MCP_PROTOCOL_VERSION, validateMcpHttpRequest } from './mcp.js';

test('current MCP discovery advertises versions, capabilities, identity, and cache policy', async () => {
  const result = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 1, method: 'server/discover',
    params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION,
      'io.modelcontextprotocol/clientCapabilities': {},
    } },
  });
  const discovered = result?.result as any;
  assert.equal(discovered.resultType, 'complete');
  assert.deepEqual(discovered.supportedVersions, [MCP_PROTOCOL_VERSION]);
  assert.deepEqual(discovered.capabilities.tools, {});
  assert.equal(discovered._meta['io.modelcontextprotocol/serverInfo'].name, 'dev-platform');
  assert.equal(discovered.cacheScope, 'public');
});

test('modern MCP no longer exposes the legacy initialize handshake', async () => {
  const result = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 2, method: 'initialize',
    params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION,
      'io.modelcontextprotocol/clientCapabilities': {},
    } },
  });
  assert.equal(result?.error?.code, -32601);
});

test('MCP tools list exposes read and task tools without write/commit tools', async () => {
  const names = mcpTools().map(item => item.name);
  assert.deepEqual(names, ['list_github_repositories', 'list_ai_providers', 'get_repository_tree', 'read_repository_file', 'create_project_task', 'get_project_task_status']);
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

test('current Streamable HTTP metadata and standard headers are accepted without optional capabilities', () => {
  const request = {
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: {
      name: 'list_github_repositories',
      arguments: {},
      _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION },
    },
  };
  assert.equal(validateMcpHttpRequest(request, {
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MCP_PROTOCOL_VERSION,
    'mcp-method': 'tools/call',
    'mcp-name': 'list_github_repositories',
  }), null);
});

test('current Streamable HTTP rejects missing or mismatched metadata headers', () => {
  const request = {
    jsonrpc: '2.0', id: 11, method: 'tools/call',
    params: { name: 'list_github_repositories', arguments: {}, _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION, 'io.modelcontextprotocol/clientCapabilities': {} } },
  };
  const missing = validateMcpHttpRequest(request, { accept: 'application/json, text/event-stream' });
  assert.equal(missing?.statusCode, 400);
  const mismatch = validateMcpHttpRequest(request, {
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MCP_PROTOCOL_VERSION,
    'mcp-method': 'tools/list',
    'mcp-name': 'list_github_repositories',
  });
  assert.equal(mismatch?.response.error?.code, -32020);
  const versionMismatch = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 17, method: 'tools/list',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION } },
  }, {
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-11-25',
  });
  assert.equal(versionMismatch?.response.error?.code, -32020);
});

test('modern notifications are acknowledged without requiring the standard headers', () => {
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' };
  assert.equal(validateMcpHttpRequest(notification, {}), null);
});

test('modern ping is removed while legacy ping remains available', async () => {
  const modern = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 20, method: 'ping',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION } },
  });
  assert.equal(modern?.error?.code, -32601);
  const legacy = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 21, method: 'ping', params: {},
  });
  assert.deepEqual(legacy?.result, {});
});

test('modern tools/list result includes required wire discriminator and cache hints', async () => {
  const response = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 22, method: 'tools/list',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION } },
  });
  const result = response?.result as any;
  assert.equal(result.resultType, 'complete');
  assert.equal(result.cacheScope, 'public');
  assert.equal(typeof result.ttlMs, 'number');
});

test('modern tools/call result includes the wire discriminator', async () => {
  const response = await handleMcpMessage('user-1', {
    jsonrpc: '2.0', id: 23, method: 'tools/call',
    params: {
      name: 'list_ai_providers', arguments: {},
      _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION },
    },
  });
  const result = response?.result as any;
  assert.equal(result.resultType, 'complete');
  assert.equal(result.isError, false);
  assert.ok(Array.isArray(result.content));
});

test('legacy MCP versions require their version header when one is defined', () => {
  const result = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 12, method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  }, { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' });
  assert.equal(result, null);
});

test('only the 2025-03-26 legacy version may omit MCP-Protocol-Version', () => {
  const result = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 13, method: 'initialize',
    params: { protocolVersion: '2025-03-26' },
  }, { accept: 'application/json, text/event-stream' });
  assert.equal(result, null);
  const unsupported = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 14, method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  }, { accept: 'application/json, text/event-stream' });
  assert.equal(unsupported?.statusCode, 400);
});

test('2025-03-26 follow-up requests remain valid without modern metadata headers', () => {
  const result = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 15, method: 'tools/list', params: {},
  }, { accept: 'application/json, text/event-stream' });
  assert.equal(result, null);
});

test('unknown protocol versions return UnsupportedProtocolVersionError', () => {
  const result = validateMcpHttpRequest({
    jsonrpc: '2.0', id: 16, method: 'server/discover',
    params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': '1900-01-01',
      'io.modelcontextprotocol/clientCapabilities': {},
    } },
  }, { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '1900-01-01' });
  assert.equal(result?.statusCode, 400);
  assert.equal(result?.response.error?.code, -32022);
  assert.deepEqual(result?.response.error?.data, {
    supported: [MCP_PROTOCOL_VERSION, '2025-11-25', '2025-06-18', '2025-03-26'],
    requested: '1900-01-01',
  });
});

test('modern MCP notification messages are not accepted over Streamable HTTP', () => {
  const result = validateMcpHttpRequest({
    jsonrpc: '2.0', method: 'notifications/initialized',
  }, { accept: 'application/json, text/event-stream', 'mcp-protocol-version': MCP_PROTOCOL_VERSION });
  assert.equal(result?.statusCode, 400);
});
