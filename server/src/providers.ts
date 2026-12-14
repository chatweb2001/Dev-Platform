import { config } from './config.js';
import { isBridgeConnected, submitBridge } from './bridge.js';
import type { ChatMsg, Ctx, Provider } from './types.js';

const ctxLine = (c: Ctx) =>
  [c.repo && `Bu görev GitHub deposu "${c.repo}" ile ilgili.`, c.topic && `Konu: ${c.topic}.`].filter(Boolean).join(' ');

function openaiCompat(id: string, label: string, baseUrl: string, model: string, key: () => string): Provider {
  return {
    id, label, kind: 'api', available: () => !!key(),
    async complete(messages, ctx) {
      const sys = ctxLine(ctx);
      const msgs = sys ? [{ role: 'system', content: sys }, ...messages] : messages;
      const r = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
        body: JSON.stringify({ model, messages: msgs }),
      });
      if (!r.ok) throw new Error(`${label} ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const j: any = await r.json();
      return j.choices?.[0]?.message?.content ?? '';
    },
  };
}

const gemini: Provider = {
  id: 'gemini', label: 'Google Gemini API (ücretsiz kota; API anahtarı gerekli)', kind: 'api',
  available: () => !!config.keys.gemini(),
  async complete(messages, ctx) {
    const sys = ctxLine(ctx);
    const model = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.keys.gemini() },
      body: JSON.stringify({
        systemInstruction: sys ? { parts: [{ text: sys }] } : undefined,
        contents: messages.filter(m => m.role !== 'system')
          .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j: any = await r.json();
    return (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  },
};

function bridge(site: string, label: string): Provider {
  return {
    id: `web:${site}`, label: `${label} (Chrome eklentisi)`, kind: 'bridge',
    available: () => true,
    async complete(messages: ChatMsg[], ctx: Ctx) {
      const last = [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
      const header = [ctx.repo && `[Depo: ${ctx.repo}]`, ctx.topic && `[Konu: ${ctx.topic}]`].filter(Boolean).join('\n');
      return submitBridge(ctx.userId ?? "", site, header ? `${header}\n\n${last}` : last, ctx);
    },
  };
}

const all: Provider[] = [
  gemini,
  openaiCompat('groq', 'Groq API (ücretsiz kullanım kotası olabilir)', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile', config.keys.groq),
  openaiCompat('openrouter', 'OpenRouter Free Router (kota sınırlı)', 'https://openrouter.ai/api/v1', process.env.OPENROUTER_MODEL ?? 'openrouter/free', config.keys.openrouter),
  openaiCompat('mistral', 'Mistral API (planına göre ücret/kota)', 'https://api.mistral.ai/v1', 'mistral-small-latest', config.keys.mistral),
  bridge('chatgpt', 'ChatGPT'),
  bridge('claude', 'Claude.ai'),
  bridge('gemini', 'Gemini web'),
  bridge('deepseek', 'DeepSeek'),
];

const siteUrls: Record<string, string> = {
  'web:chatgpt': 'https://chatgpt.com/',
  'web:claude': 'https://claude.ai/new',
  'web:gemini': 'https://gemini.google.com/app',
  'web:deepseek': 'https://chat.deepseek.com/',
};
export const listProviders = (userId?: string) => all.map(p => {
  const connected = p.kind === 'bridge' && !!userId ? isBridgeConnected(userId, p.id.slice(4)) : false;
  return { id: p.id, label: p.label, kind: p.kind, connected, available: p.kind === 'api' ? p.available() : connected, siteUrl: siteUrls[p.id] };
});
export const getProvider = (id: string) => all.find(p => p.id === id);
export const firstApiProvider = () => all.find(p => p.kind === 'api' && p.available());
