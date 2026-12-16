import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';

test('Chrome bridge runs different AI sites in parallel and serializes the same site', async () => {
  const source = fs.readFileSync(new URL('./background.js', import.meta.url), 'utf8');
  const pending = [
    { id: 'job-chatgpt-1', site: 'chatgpt', prompt: 'first ChatGPT prompt' },
    { id: 'job-chatgpt-2', site: 'chatgpt', prompt: 'second ChatGPT prompt' },
    { id: 'job-claude-1', site: 'claude', prompt: 'Claude prompt' },
  ];
  const delivered = [];
  const hosts = {
    chatgpt: 'chatgpt.com',
    claude: 'claude.ai',
    gemini: 'gemini.google.com',
    deepseek: 'chat.deepseek.com',
  };
  const tabIds = Object.fromEntries(Object.keys(hosts).map((site, index) => [index + 1, site]));
  const activeBySite = new Map();
  let activeTotal = 0;
  let peakTotal = 0;
  let peakPerSite = 0;

  const chrome = {
    alarms: { create() {}, onAlarm: { addListener() {} } },
    runtime: {
      onStartup: { addListener() {} },
      onInstalled: { addListener() {} },
      onMessage: { addListener() {} },
    },
    storage: {
      local: {
        async get() {
          return {
            server: 'http://dev-platform.test',
            token: 'test-token',
            sites: Object.keys(hosts),
            googleLogin: false,
          };
        },
      },
    },
    action: { async setBadgeText() {} },
    tabs: {
      async query({ url }) {
        const site = Object.keys(hosts).find(key => url.includes(hosts[key]));
        return site ? [{ id: Object.entries(tabIds).find(([, value]) => value === site)[0] * 1 }] : [];
      },
      async sendMessage(tabId, message) {
        const site = tabIds[tabId];
        if (message.type === 'status') return { needsLogin: false };
        if (message.type !== 'ask') throw new Error('Unexpected message type');

        const current = (activeBySite.get(site) ?? 0) + 1;
        activeBySite.set(site, current);
        activeTotal++;
        peakTotal = Math.max(peakTotal, activeTotal);
        peakPerSite = Math.max(peakPerSite, current);
        await delay(80);
        activeBySite.set(site, activeBySite.get(site) - 1);
        activeTotal--;
        return { text: 'answer from ' + site };
      },
    },
  };

  async function fakeFetch(rawUrl, options = {}) {
    const url = new URL(rawUrl);
    if (url.pathname.endsWith('/bridge/pull')) {
      const allowed = new Set((url.searchParams.get('sites') || '').split(',').filter(Boolean));
      const index = pending.findIndex(job => allowed.has(job.site));
      if (index < 0) return { ok: true, status: 204, async json() { return null; } };
      const [job] = pending.splice(index, 1);
      return { ok: true, status: 200, async json() { return job; } };
    }
    if (url.pathname.endsWith('/bridge/push')) {
      delivered.push(JSON.parse(options.body));
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
    if (url.pathname.endsWith('/bridge/heartbeat')) {
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
    throw new Error('Unexpected bridge URL: ' + rawUrl);
  }

  const context = vm.createContext({
    chrome,
    fetch: fakeFetch,
    AbortSignal,
    URL,
    Promise,
    Set,
    Map,
    Math,
    console,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(source, context, { filename: 'background.js' });
  await vm.runInContext('poll()', context);

  const deadline = Date.now() + 3000;
  while (delivered.length < 3 && Date.now() < deadline) await delay(10);

  assert.equal(delivered.length, 3, 'all queued prompts should return to the server');
  assert.equal(pending.length, 0, 'all prompts should be claimed');
  assert.ok(peakTotal >= 2, 'different AI sites should be processing simultaneously');
  assert.equal(peakPerSite, 1, 'one AI tab must never receive two prompts concurrently');
  assert.deepEqual(
    delivered.map(item => item.id).sort(),
    ['job-chatgpt-1', 'job-chatgpt-2', 'job-claude-1'].sort(),
  );
});
