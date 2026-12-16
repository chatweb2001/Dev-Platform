import { config } from './config.js';
import { AI_PROVIDERS, getAiAccount, listAiAccounts, type AiAccount, type AiProviderKey } from './ai-credentials.js';
import { BRIDGE_SITES, listBridgeInstances, submitBridge, type BridgeSite } from './bridge.js';
import { getProviderPlugin, listProviderPlugins } from './provider-plugins.js';
import type { ChatMsg, Ctx, Provider } from './types.js';
import { isShareMember, listShareMembers } from './collaboration.js';

const ctxLine = (c: Ctx) =>
  [c.repo && `Bu görev GitHub deposu "${c.repo}" ile ilgili.`, c.topic && `Konu: ${c.topic}.`].filter(Boolean).join(' ');

const apiInfo: Record<AiProviderKey, { label: string; baseUrl?: string; model: string }> = {
  gemini: { label: 'Google Gemini API', model: process.env.GEMINI_MODEL ?? 'gemini-3.8-flash' },
  ...Object.fromEntries(listProviderPlugins().map(plugin => {
    const definition = getProviderPlugin(plugin.id)!;
    return [plugin.id, {
      label: plugin.label,
      baseUrl: definition.baseUrl,
      model: definition.defaultModel,
    }];
  })),
} as Record<AiProviderKey, { label: string; baseUrl?: string; model: string }>;

function openaiCompat(id: string, label: string, baseUrl: string, model: string, key: () => string): Provider {
  return {
    id, label, kind: 'api', available: () => !!key(),
    async complete(messages, ctx) {
      const sys = ctxLine(ctx);
      const msgs = sys ? [{ role: 'system' as const, content: sys }, ...messages] : messages;
      const r = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
        body: JSON.stringify({ model, messages: msgs }),
        signal: AbortSignal.timeout(90000),
        redirect: 'error',
      });
      if (!r.ok) throw new Error(`${label} ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const j: any = await r.json();
      return j.choices?.[0]?.message?.content ?? '';
    },
  };
}

function geminiProvider(id: string, label: string, key: () => string, model: string): Provider {
  return {
    id, label, kind: 'api', available: () => !!key(),
    async complete(messages, ctx) {
      const sys = ctxLine(ctx);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
        body: JSON.stringify({
          systemInstruction: sys ? { parts: [{ text: sys }] } : undefined,
          contents: messages.filter(m => m.role !== 'system')
            .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        }),
        signal: AbortSignal.timeout(90000),
        redirect: 'error',
      });
      if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const j: any = await r.json();
      return (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
    },
  };
}

function accountProvider(account: AiAccount): Provider {
  const info = apiInfo[account.provider];
  const id = `api-account:${account.provider}:${account.id}`;
  const label = `${account.label} · ${info.label}`;
  const key = () => getAiAccount(account.userId, account.id)?.apiKey ?? '';
  const model = account.model || info.model;
  if (account.provider === 'gemini') return geminiProvider(id, label, key, model);
  const plugin = getProviderPlugin(account.provider);
  if (!plugin) throw new Error(`AI sağlayıcı eklentisi kayıtlı değil: ${account.provider}`);
  return openaiCompat(id, label, plugin.baseUrl, model, key);
}

function bridge(site: BridgeSite, instanceId: string, instanceLabel: string, bridgeUserId?: string): Provider {
  const id = `web:${site}:${instanceId}`;
  return {
    id,
    label: `${siteLabels[site]} · ${instanceLabel}`,
    kind: 'bridge',
    available: () => true,
    async complete(messages: ChatMsg[], ctx: Ctx) {
      const last = [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
      const header = [ctx.repo && `[Depo: ${ctx.repo}]`, ctx.topic && `[Konu: ${ctx.topic}]`].filter(Boolean).join('\n');
      return submitBridge(bridgeUserId ?? ctx.userId ?? '', site, header ? `${header}\n\n${last}` : last, ctx, instanceId);
    },
  };
}

const siteLabels: Record<BridgeSite, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude.ai',
  gemini: 'Gemini Web',
  deepseek: 'DeepSeek',
};
const siteUrls: Record<BridgeSite, string> = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
  deepseek: 'https://chat.deepseek.com/',
};

const builtInApi: Provider[] = [
  geminiProvider('gemini', 'Google Gemini API (sunucu API anahtarı)', config.keys.gemini, apiInfo.gemini.model),
  ...listProviderPlugins().map(plugin => {
    const definition = getProviderPlugin(plugin.id)!;
    const key = () => (config.keys as Record<string, () => string>)[plugin.id]?.() ?? '';
    return openaiCompat(plugin.id, `${plugin.label} (sunucu API anahtarı)`, definition.baseUrl, definition.defaultModel, key);
  }),
];

export const listProviders = (userId?: string, shareId?: string) => {
  const api = builtInApi.map(p => ({
    id: p.id, label: p.label, kind: p.kind, connected: false,
    available: p.available(),
  }));
  const savedAccounts = userId ? listAiAccounts(userId).map(account => ({
    id: `api-account:${account.provider}:${account.id}`,
    label: `${account.label} · ${apiInfo[account.provider].label}`,
    kind: 'api' as const,
    connected: true,
    available: true,
    accountId: account.id,
    accountProvider: account.provider,
  })) : [];

  const instances = userId ? listBridgeInstances(userId) : [];
  const web = BRIDGE_SITES.flatMap(site => {
    const matching = instances.filter(instance => instance.sites.includes(site));
    if (!matching.length) return [{
      id: `web:${site}`,
      label: `${siteLabels[site]} (Chrome eklentisi)`,
      kind: 'bridge' as const,
      connected: false,
      available: false,
      siteUrl: siteUrls[site],
    }];
    return matching.map(instance => ({
      id: `web:${site}:${instance.instanceId}`,
      label: `${siteLabels[site]} · ${instance.label}`,
      kind: 'bridge' as const,
      connected: true,
      available: true,
      siteUrl: siteUrls[site],
      accountId: instance.instanceId,
    }));
  });
  const sharedWeb = userId && shareId
    ? listShareMembers(shareId).flatMap(member =>
        listBridgeInstances(member.userId).flatMap(instance =>
          instance.sites.map(site => ({
            id: `web-member:${shareId}:${member.userId}:${site}:${instance.instanceId}`,
            label: `${siteLabels[site]} · ${instance.label} · ${member.name}`,
            kind: 'bridge' as const,
            connected: true,
            available: true,
            siteUrl: siteUrls[site],
            accountId: instance.instanceId,
            memberId: member.userId,
            memberName: member.name,
          })),
        ),
      )
    : [];
  return [...api, ...savedAccounts, ...web, ...sharedWeb];
};

export const getProvider = (id: string, userId?: string): Provider | undefined => {
  const builtin = builtInApi.find(p => p.id === id);
  if (builtin) return builtin;
  if (!userId) return undefined;

  const apiMatch = /^api-account:(gemini|groq|openrouter|mistral|openai|deepseek|xai|together):([a-f0-9-]{36})$/i.exec(id);
  if (apiMatch && (AI_PROVIDERS as readonly string[]).includes(apiMatch[1])) {
    const account = getAiAccount(userId, apiMatch[2]);
    if (account && account.provider === apiMatch[1]) return accountProvider(account);
  }

  const memberBridgeMatch = /^web-member:([a-f0-9-]{36}):([a-f0-9-]{36}):(chatgpt|claude|gemini|deepseek):(legacy|[a-f0-9-]{36})$/i.exec(id);
  if (memberBridgeMatch) {
    const shareId = memberBridgeMatch[1];
    const memberUserId = memberBridgeMatch[2];
    const site = memberBridgeMatch[3] as BridgeSite;
    const instanceId = memberBridgeMatch[4];
    if (isShareMember(shareId, memberUserId)) {
      const instance = listBridgeInstances(memberUserId).find(item =>
        item.instanceId === instanceId && item.sites.includes(site));
      if (instance) return bridge(site, instanceId, instance.label, memberUserId);
    }
  }

  const bridgeMatch = /^web:(chatgpt|claude|gemini|deepseek):(legacy|[a-f0-9-]{36})$/i.exec(id);
  if (bridgeMatch) {
    const site = bridgeMatch[1] as BridgeSite;
    const instanceId = bridgeMatch[2];
    const instance = listBridgeInstances(userId).find(item =>
      item.instanceId === instanceId && item.sites.includes(site));
    if (instance) return bridge(site, instanceId, instance.label);
  }
  return undefined;
};

export const firstApiProvider = (userId?: string) => {
  const builtin = builtInApi.find(p => p.available());
  if (builtin) return builtin;
  if (userId) {
    const account = listAiAccounts(userId)[0];
    if (account) {
      const full = getAiAccount(userId, account.id);
      if (full) return accountProvider(full);
    }
  }
  return undefined;
};
