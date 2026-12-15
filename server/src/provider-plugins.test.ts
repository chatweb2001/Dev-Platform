import test from 'node:test';
import assert from 'node:assert/strict';
import { getProviderPlugin, listProviderPlugins, registerProviderPlugin } from './provider-plugins.js';

test('first-party provider plugins expose more than four API services', () => {
  const plugins = listProviderPlugins();
  assert.ok(plugins.length >= 7);
  for (const id of ['groq', 'openrouter', 'mistral', 'openai', 'deepseek', 'xai', 'together']) {
    assert.ok(getProviderPlugin(id), `missing plugin: ${id}`);
  }
  assert.ok(plugins.every(plugin => plugin.protocol === 'openai-chat-completions'));
});

test('provider plugins reject insecure endpoints and invalid ids', () => {
  assert.throws(() => registerProviderPlugin({
    id: 'insecure', label: 'Insecure', protocol: 'openai-chat-completions',
    baseUrl: 'http://localhost:1234/v1', defaultModel: 'test-model',
  }));
  assert.throws(() => registerProviderPlugin({
    id: 'Bad Plugin', label: 'Invalid ID', protocol: 'openai-chat-completions',
    baseUrl: 'https://api.example.com/v1', defaultModel: 'test-model',
  }));
});
