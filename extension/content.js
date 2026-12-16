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

function readInput(el) {
  if (!el || !el.isConnected) return '';
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el.value ?? '';
  return el.innerText ?? el.textContent ?? '';
}

const normalizeText = value => String(value ?? '')
  .replace(/\\u00a0/g, ' ')
  .replace(/\\r\\n/g, '\\n')
  .trim();

function setInput(el, text) {
  el.focus();
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (!setter) throw new Error('Mesaj kutusuna yazılamadı: metin alanı desteklenmiyor.');
    setter.call(el, text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const selected = document.execCommand('selectAll', false);
    const inserted = document.execCommand('insertText', false, text);
    if (!selected || !inserted) {
      throw new Error('Mesaj kutusuna yazılamadı. AI sitesinin mesaj editörü değişmiş olabilir.');
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }
}

async function submit(input) {
  for (let i = 0; i < 20; i++) {
    const btn = $(cfg.send);
    if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
      btn.click();
      return 'button';
    }
    await sleep(250);
  }
  input.focus();
  input.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true,
  }));
  input.dispatchEvent(new KeyboardEvent('keyup', {
    key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true,
  }));
  return 'enter';
}

async function ask(prompt) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 30000) {
    throw new Error('Görev mesajı boş veya çok uzun.');
  }
  const input = $(cfg.input);
  if (!input) throw new Error('Mesaj kutusu bulunamadı. AI sitesinde oturum aç veya sayfayı yenile.');

  const beforeCount = replyCount();
  const beforeText = lastReply()?.innerText ?? '';
  setInput(input, prompt);
  await sleep(350);

  // Verify the exact prompt reached the site's real composer before clicking Send.
  if (normalizeText(readInput(input)) !== normalizeText(prompt)) {
    throw new Error('Mesaj AI sitesinin kutusuna eksiksiz yazılamadı; gönderilmedi. Sayfayı yenileyip tekrar dene.');
  }

  await submit(input);

  // A click is not proof of delivery. Confirm the composer accepted the prompt
  // (cleared/changed) or an actual new assistant response appeared.
  const confirmDeadline = Date.now() + 15000;
  let responseStarted = false;
  let submissionConfirmed = false;
  while (Date.now() < confirmDeadline) {
    await sleep(400);
    const current = (lastReply()?.innerText ?? '').trim();
    const isNewReply = replyCount() > beforeCount || current !== beforeText;
    if (isNewReply && current) {
      responseStarted = true;
      submissionConfirmed = true;
      break;
    }

    const remaining = readInput(input);
    if (!input.isConnected || normalizeText(remaining) !== normalizeText(prompt)) {
      submissionConfirmed = true;
      break;
    }
  }
  if (!submissionConfirmed) {
    throw new Error('Gönderme doğrulanmadı: mesaj hâlâ AI kutusunda duruyor. Mesaj gönderilmedi; tekrar denemeden önce kutuyu kontrol et.');
  }

  // The message is confirmed as submitted; now wait for the new answer to start.
  const responseDeadline = Date.now() + 60000;
  while (!responseStarted && Date.now() < responseDeadline) {
    await sleep(500);
    const current = (lastReply()?.innerText ?? '').trim();
    const isNewReply = replyCount() > beforeCount || current !== beforeText;
    if (isNewReply && current) responseStarted = true;
  }
  if (!responseStarted) {
    throw new Error('Mesaj gönderildi ancak AI 60 saniye içinde yanıt başlatmadı. Oturumunu ve AI sitesini kontrol et.');
  }

  // Yanıt metni durulmadan sunucuya gönderilmez. DeepSeek için stop düğmesi
  // seçicisi daha değişken olduğundan daha uzun bir kararlılık aralığı kullanılır.
  const stableSeconds = location.hostname === 'chat.deepseek.com' ? 8 : 5;
  const deadline = Date.now() + 220000;
  let previous = '';
  let stable = 0;

  while (Date.now() < deadline) {
    await sleep(1000);
    const current = (lastReply()?.innerText ?? '').trim();
    const stopButton = cfg.stop ? $(cfg.stop) : null;
    const isStreaming = !!stopButton && stopButton.getClientRects().length > 0 && !stopButton.disabled;

    if (current.length > 100000) {
      throw new Error('AI yanıtı 100.000 karakter sınırını aştı.');
    }
    if (current && current === previous && !isStreaming) {
      stable++;
      if (stable >= stableSeconds) return current;
    } else {
      stable = 0;
    }
    previous = current;
  }

  throw new Error('AI yanıtı tamamlanmadı; zaman aşımına uğradı. Tekrar deneyebilirsin.');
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
