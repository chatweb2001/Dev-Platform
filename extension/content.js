// Her yapay zekâ sitesi için seçiciler. Siteler arayüzünü sık değiştirir: bozulursa SADECE burayı güncelle.
const SITES = {
  'chatgpt.com': {
    input: '#prompt-textarea',
    send: 'button[data-testid="send-button"]',
    stop: 'button[data-testid="stop-button"]',
    reply: '[data-message-author-role="assistant"]',
  },
  'claude.ai': {
    input: 'div[contenteditable="true"]',
    send: 'button[aria-label*="Send" i], button[aria-label*="Gönder" i]',
    stop: 'button[aria-label*="Stop" i], button[aria-label*="Durdur" i]',
    reply: '.font-claude-response, [data-is-streaming]',
  },
  'gemini.google.com': {
    input: 'rich-textarea div[contenteditable="true"], .ql-editor',
    send: 'button.send-button, button[aria-label*="Send" i], button[aria-label*="Gönder" i]',
    stop: 'button[aria-label*="Stop" i], button[aria-label*="Durdur" i]',
    reply: 'message-content, .model-response-text',
  },
  'chat.deepseek.com': {
    input: 'textarea',
    send: 'div[role="button"][aria-disabled="false"]',
    stop: '',
    reply: '.ds-markdown',
  },
};
const cfg = SITES[location.hostname];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = s => (s ? document.querySelector(s) : null);
const lastReply = () => { const all = cfg.reply ? document.querySelectorAll(cfg.reply) : []; return all[all.length - 1]; };
const replyCount = () => (cfg.reply ? document.querySelectorAll(cfg.reply).length : 0);

function setInput(el, text) {
  el.focus();
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    document.execCommand('selectAll', false);
    document.execCommand('insertText', false, text);
  }
}

async function submit(input) {
  for (let i = 0; i < 20; i++) {
    const btn = $(cfg.send);
    if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') { btn.click(); return; }
    await sleep(250);
  }
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
}

async function ask(prompt) {
  const input = $(cfg.input);
  if (!input) throw new Error('Mesaj kutusu bulunamadı (giriş gerekli veya arayüz değişmiş)');
  const before = replyCount(), beforeText = lastReply()?.innerText ?? '';
  setInput(input, prompt);
  await sleep(300);
  await submit(input);
  // Cevap başlayana kadar bekle
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    await sleep(500);
    if (replyCount() > before || (lastReply()?.innerText ?? '') !== beforeText) break;
  }
  // Cevap bitene kadar bekle: metin 4 kontrol boyunca değişmiyor ve "durdur" düğmesi yok
  let prev = '', stable = 0;
  while (Date.now() - t0 < 280000) {
    await sleep(1000);
    const cur = lastReply()?.innerText ?? '';
    const streaming = cfg.stop && $(cfg.stop);
    if (cur && cur === prev && !streaming) { if (++stable >= 4) return cur; } else stable = 0;
    prev = cur;
  }
  throw new Error('Cevap zaman aşımına uğradı');
}

function needsLogin() { return !$(cfg.input); }

function googleLogin() {
  const el = [...document.querySelectorAll('button, a, div[role="button"]')].find(e => /google/i.test(e.innerText || e.getAttribute('aria-label') || ''));
  if (el) { el.click(); return true; }
  return false;
}

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (!cfg) { respond({ error: 'Desteklenmeyen site' }); return; }
  if (msg.type === 'status') respond({ needsLogin: needsLogin() });
  else if (msg.type === 'googleLogin') respond({ clicked: googleLogin() });
  else if (msg.type === 'ask') {
    ask(msg.prompt).then(text => respond({ text })).catch(e => respond({ error: String(e.message || e) }));
    return true; // asenkron cevap
  }
});
