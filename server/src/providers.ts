import { config } from './config.js';
import { submitBridge } from './bridge.js';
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
  id: 'gemini', label: 'Google Gemini (ücretsiz API)', kind: 'api',
  available: () => !!config.keys.gemini(),
  async complete(messages, ctx) {
    const sys = ctxLine(ctx);
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent', {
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
  openaiCompat('groq', 'Groq (ücretsiz API)', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile', config.keys.groq),
  openaiCompat('openrouter', 'OpenRouter (ücretsiz modeller)', 'https://openrouter.ai/api/v1', 'meta-llama/llama-3.3-70b-instruct:free', config.keys.openrouter),
  openaiCompat('mistral', 'Mistral (ücretsiz API)', 'https://api.mistral.ai/v1', 'mistral-small-latest', config.keys.mistral),
  bridge('chatgpt', 'ChatGPT'),
  bridge('claude', 'Claude.ai'),
  bridge('gemini', 'Gemini web'),
  bridge('deepseek', 'DeepSeek'),
];

export const listProviders = () => all.map(p => ({ id: p.id, label: p.label, kind: p.kind, available: p.available() }));
export const getProvider = (id: string) => all.find(p => p.id === id);
export const firstApiProvider = () => all.find(p => p.kind === 'api' && p.available());
