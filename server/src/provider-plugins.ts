export interface OpenAiCompatiblePlugin {
  id: string;
  label: string;
  protocol: 'openai-chat-completions';
  baseUrl: string;
  defaultModel: string;
}

const plugins = new Map<string, OpenAiCompatiblePlugin>();

export function registerProviderPlugin(plugin: OpenAiCompatiblePlugin) {
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(plugin.id)) {
    throw new Error('AI provider plugin id must be a lowercase slug.');
  }
  if (!plugin.label.trim() || plugin.label.length > 80 || !plugin.defaultModel.trim()) {
    throw new Error(`Invalid metadata for AI provider plugin: ${plugin.id}`);
  }
  const url = new URL(plugin.baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`AI provider plugin ${plugin.id} must use a clean HTTPS base URL.`);
  }
  plugins.set(plugin.id, Object.freeze({ ...plugin, baseUrl: url.toString().replace(/\/$/, '') }));
}

export function getProviderPlugin(id: string) {
  return plugins.get(id);
}

export function listProviderPlugins() {
  return [...plugins.values()].map(({ id, label, protocol, defaultModel }) => ({
    id, label, protocol, defaultModel,
  }));
}

// First-party plugins use a shared, well-defined OpenAI Chat Completions adapter.
// Third-party adapters can register trusted code against this contract at server startup.
const firstPartyPlugins: OpenAiCompatiblePlugin[] = [
  { id: 'groq', label: 'Groq', protocol: 'openai-chat-completions', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile' },
  { id: 'openrouter', label: 'OpenRouter', protocol: 'openai-chat-completions', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openrouter/free' },
  { id: 'mistral', label: 'Mistral', protocol: 'openai-chat-completions', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest' },
  { id: 'openai', label: 'OpenAI', protocol: 'openai-chat-completions', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4.1-mini' },
  { id: 'deepseek', label: 'DeepSeek API', protocol: 'openai-chat-completions', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-chat' },
  { id: 'xai', label: 'xAI', protocol: 'openai-chat-completions', baseUrl: 'https://api.x.ai/v1', defaultModel: 'grok-3-mini' },
  { id: 'together', label: 'Together AI', protocol: 'openai-chat-completions', baseUrl: 'https://api.together.xyz/v1', defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
];
firstPartyPlugins.forEach(registerProviderPlugin);
