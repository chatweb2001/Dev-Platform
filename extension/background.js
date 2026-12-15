// Sunucudan iş çeker -> doğru yapay zekâ sekmesini açar/bulur -> giriş gerekirse kullanıcıyı giriş sayfasına getirir
// -> mesajı yollar -> cevabı sunucuya iletir. MV3 service worker uyuyabilir; alarm ile her 30 sn uyandırılır.
const SITES = { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new', gemini: 'https://gemini.google.com/app', deepseek: 'https://chat.deepseek.com/' };
const HOSTS = { chatgpt: 'chatgpt.com', claude: 'claude.ai', gemini: 'gemini.google.com', deepseek: 'chat.deepseek.com' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let busy = false;

chrome.alarms.create('poll', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'poll') { heartbeat(); poll(); }
});
chrome.runtime.onStartup.addListener(() => { heartbeat(); poll(); });
chrome.runtime.onInstalled.addListener(() => { heartbeat(); poll(); });
chrome.runtime.onMessage.addListener((m, _s, send) => { if (m?.type === 'pollNow') { heartbeat(); poll(); send({ ok: true }); } });

const cfg = () => chrome.storage.local.get({ server: '', token: '', sites: Object.keys(SITES), googleLogin: true });
const badge = t => chrome.action.setBadgeText({ text: t });

async function api(path, opt = {}) {
  const { server, token } = await cfg();
  if (!server || !token) throw new Error('Önce Dev Platform sunucu adresini ve Chrome anahtarını ayarla.');
  const headers = { ...(opt.headers || {}), authorization: 'Bearer ' + token };
  // GET /bridge/pull has no request body; do not send JSON content-type without a body.
  if (opt.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(server.replace(/\/$/, '') + path, {
    ...opt,
    headers,
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok && response.status !== 204) {
    if (response.status === 401 || response.status === 403) badge('!');
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || body.error || `Dev Platform sunucu hatası (${response.status})`);
  }
  return response;
}

async function heartbeat() {
  try {
    const { server, token, sites } = await cfg();
    if (!server || !token) { badge('!'); return; }
    await api('/bridge/heartbeat', { method: 'POST', body: JSON.stringify({ sites }) });
    badge('');
  } catch (e) {
    console.debug('bridge heartbeat', e);
    badge('!');
  }
}

async function poll() {
  if (busy) return;
  busy = true;
  try {
    const { server, token, sites } = await cfg();
    if (!server || !token) return;
    for (let i = 0; i < 50; i++) {
      const r = await api('/bridge/pull?sites=' + sites.join(','));
      if (r.status !== 200) break;
      await handle(await r.json());
    }
  } catch (e) { console.warn('poll', e); }
  finally { busy = false; }
}

async function handle(job) {
  let body;
  try {
    const tab = await getTab(job.site);
    body = { id: job.id, text: await askTab(tab.id, job) };
  } catch (e) { body = { id: job.id, error: String(e.message || e) }; }
  await api('/bridge/push', { method: 'POST', body: JSON.stringify(body) });
}

async function getTab(site) {
  const tabs = await chrome.tabs.query({ url: `https://${HOSTS[site]}/*` });
  if (tabs[0]) return tabs[0];
  const tab = await chrome.tabs.create({ url: SITES[site], active: false });
  await new Promise(res => {
    const f = (id, info) => { if (id === tab.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(f); setTimeout(res, 2000); } };
    chrome.tabs.onUpdated.addListener(f);
  });
  return tab;
}

async function send(tabId, msg) {
  for (let i = 0; i < 12; i++) {
    try { return await chrome.tabs.sendMessage(tabId, msg); } catch { await sleep(1000); }
  }
  throw new Error('Sayfadaki içerik betiği yanıt vermedi (site arayüzü değişmiş olabilir)');
}

async function askTab(tabId, job) {
  const st = await send(tabId, { type: 'status' });
  if (st.needsLogin) await loginFlow(tabId);
  const res = await send(tabId, { type: 'ask', prompt: job.prompt });
  if (res.error) throw new Error(res.error);
  return res.text;
}

// Giriş istenirse: sekmeyi öne getir, istenirse "Google ile devam et" düğmesine bas, kullanıcı girene kadar bekle.
async function loginFlow(tabId) {
  const { googleLogin } = await cfg();
  await chrome.tabs.update(tabId, { active: true });
  badge('!');
  if (googleLogin) await send(tabId, { type: 'googleLogin' }).catch(() => {});
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    try { const st = await chrome.tabs.sendMessage(tabId, { type: 'status' }); if (!st.needsLogin) { badge(''); return; } } catch { /* sayfa yeniden yükleniyor */ }
  }
  badge('');
  throw new Error('Giriş yapılmadı (3 dk bekledi)');
}
