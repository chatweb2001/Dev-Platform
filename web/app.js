const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let token = localStorage.getItem('dp_token') || '', chatId = null, timer = null, githubConnected = false;

async function api(path, opt = {}) {
  const headers = { ...(opt.headers || {}), ...(token ? { authorization: 'Bearer ' + token } : {}) };
  // Only declare JSON when a request body is actually present. Fastify rejects
  // empty POST requests carrying application/json (for example extension-token).
  if (opt.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(path, { ...opt, headers });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (r.status === 401) { logout(); throw new Error('Giriş gerekli'); }
  if (!r.ok) throw new Error(j.error || t);
  return j;
}
function logout() { token = ''; localStorage.removeItem('dp_token'); location.reload(); }
function setToken(t) { token = t; localStorage.setItem('dp_token', t); start(); }

async function init() {
  const cfg = await api('/config');
  if (token) return start();
  $('#login').classList.remove('hide');
  if (cfg.devLogin) $('#devForm').classList.remove('hide');
  if (cfg.googleClientId) {
    const wait = setInterval(() => {
      if (!window.google) return; clearInterval(wait);
      google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: async r => {
        try { setToken((await api('/auth/google', { method: 'POST', body: JSON.stringify({ idToken: r.credential }) })).token); }
        catch (e) { $('#loginErr').textContent = e.message; }
      } });
      google.accounts.id.renderButton($('#gbtn'), { theme: 'outline', size: 'large', text: 'continue_with' });
    }, 200);
  } else if (!cfg.devLogin) $('#loginErr').textContent = 'Sunucuda GOOGLE_CLIENT_ID veya ALLOW_DEV_LOGIN ayarlanmamış.';
}
$('#devForm').onsubmit = async e => {
  e.preventDefault();
  try { setToken((await api('/auth/dev', { method: 'POST', body: JSON.stringify({ email: $('#devEmail').value }) })).token); }
  catch (er) { $('#loginErr').textContent = er.message; }
};

async function start() {
  $('#login').classList.add('hide'); $('#app').classList.remove('hide');
  $('#outBtn').classList.remove('hide'); $('#extBtn').classList.remove('hide'); $('#ideBtn').classList.remove('hide'); $('#apiBtn').classList.remove('hide');
  $('#who').textContent = (await api('/me')).email;
  $('#ghBtn').classList.remove('hide');
  $('#providerRefresh').classList.remove('hide');
  await refreshGithubStatus();
  await refreshProviders();
  await loadChats();
}
$('#outBtn').onclick = logout;
$('#extBtn').onclick = async () => {
  const label = prompt('Bu Chrome profilindeki AI hesabına bir ad ver. Örn: ChatGPT kişisel veya Claude iş. Her ayrı Chrome profili için ayrı anahtar oluştur.', 'Chrome AI hesabı');
  if (!label || !label.trim()) return;
  try {
    const created = await api('/auth/extension-token', {
      method: 'POST',
      body: JSON.stringify({ label: label.trim() }),
    });
    prompt(`${created.label} bağlantı anahtarı · yalnızca bu Chrome profili için:`, created.token);
  } catch (e) { alert(e.message); }
};


$('#ideBtn').onclick = async () => {
  try {
    const t = (await api('/auth/integration-token', { method: 'POST', body: JSON.stringify({}) })).token;
    prompt('VS Code / Unity ayarlarına yapıştır (90 gün geçerli; gizli tut):', t);
  } catch (e) { alert(e.message); }
};

async function refreshGithubStatus() {
  try {
    const status = await api('/auth/github/status');
    githubConnected = !!status.connected;
    $('#ghBtn').textContent = githubConnected ? 'GitHub: ' + status.login : 'GitHub hesabını bağla';
    $('#ghBtn').title = githubConnected ? 'GitHub hesabını ayırmak için tıkla' : 'Kendi GitHub hesabınla OAuth bağlantısı kur';
  } catch (e) { $('#ghBtn').textContent = 'GitHub bağlantı durumu alınamadı'; }
}
async function refreshProviders() {
  const selected = new Set([...document.querySelectorAll('input[name=prov]:checked')].map(input => input.value));
  const provs = await api('/providers');
  $('#provs').innerHTML = provs.map(p => {
    const connected = p.kind === 'bridge' ? !!p.connected : !!p.available;
    const state = p.kind === 'bridge'
      ? (connected ? 'Bağlı · Chrome' : 'Eklenti bekleniyor')
      : (connected ? 'API hazır' : 'API anahtarı yok');
    const detail = p.kind === 'bridge'
      ? 'Chrome profilindeki oturum üzerinden'
      : (p.accountProvider ? 'Kişisel API hesabı · sunucuda şifreli' : 'Sunucu API bağlantısı');
    const site = p.siteUrl
      ? `<a class="provider-site" href="${esc(p.siteUrl)}" target="_blank" rel="noopener noreferrer">Siteyi aç / giriş yap ↗</a>`
      : '';
    const remove = p.accountProvider && p.accountId
      ? `<button type="button" class="provider-remove" data-remove-account="${esc(p.accountId)}">Hesabı sil</button>`
      : '';
    return `<div class="provider-shell">
      <label class="provider-card" title="${esc(p.label)}">
        <input type="checkbox" name="prov" value="${esc(p.id)}" data-label="${esc(p.label)}" ${p.available ? '' : 'disabled'} ${selected.has(p.id) && p.available ? 'checked' : ''}>
        <span class="provider-copy"><strong>${esc(p.label)}</strong><small>${detail}</small></span>
        <span class="provider-state ${connected ? '' : 'offline'}">${state}</span>
        ${site}
      </label>
      ${remove}
    </div>`;
  }).join('');
  const manager = $('#mgr');
  const managerValue = manager.value;
  manager.innerHTML = '<option value="">Yönetici AI hesabını seç</option>' +
    provs.filter(p => p.available).map(p => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
  if ([...manager.options].some(option => option.value === managerValue)) manager.value = managerValue;

  document.querySelectorAll('[data-remove-account]').forEach(button => {
    button.onclick = async event => {
      event.preventDefault();
      event.stopPropagation();
      const id = button.dataset.removeAccount;
      if (!confirm('Bu API hesabının şifreli anahtarı sunucudan silinsin mi?')) return;
      try {
        await api('/ai-accounts/' + encodeURIComponent(id), { method: 'DELETE' });
        await refreshProviders();
      } catch (error) { $('#err').textContent = error.message; }
    };
  });
}
$('#ghBtn').onclick = async () => {
  try {
    if (githubConnected) {
      if (!confirm('GitHub hesabı Dev Platform bağlantısından ayrılsın mı?')) return;
      await api('/auth/github', { method: 'DELETE' });
      await refreshGithubStatus();
      return;
    }
    const result = await api('/auth/github/start', { method: 'POST', body: JSON.stringify({}) });
    location.href = result.url;
  } catch (e) { alert(e.message); }
};
$('#providerRefresh').onclick = () => refreshProviders().catch(e => { $('#err').textContent = e.message; });
$('#apiBtn').onclick = () => $('#apiAccountDialog').showModal();
$('#apiAccountCancel').onclick = () => $('#apiAccountDialog').close();
$('#apiAccountForm').onsubmit = async event => {
  event.preventDefault();
  $('#apiAccountErr').textContent = '';
  const body = {
    provider: $('#apiProvider').value,
    label: $('#apiLabel').value.trim(),
    apiKey: $('#apiKey').value.trim(),
    model: $('#apiModel').value.trim() || undefined,
  };
  try {
    await api('/ai-accounts', { method: 'POST', body: JSON.stringify(body) });
    $('#apiKey').value = '';
    $('#apiAccountDialog').close();
    await refreshProviders();
  } catch (error) {
    $('#apiAccountErr').textContent = error.message;
  }
};

async function loadChats() {
  const list = await api('/chats');
  $('#chats').innerHTML = list.map(c => `<div class="chat ${c.id === chatId ? 'on' : ''}" data-id="${c.id}"><span>${esc(c.title)}</span><a href="#" data-del="${c.id}" title="Sil">×</a></div>`).join('');
  document.querySelectorAll('.chat').forEach(el => el.onclick = e => {
    if (e.target.dataset.del) { e.preventDefault(); if (confirm('Sohbet silinsin mi?')) api('/chats/' + e.target.dataset.del, { method: 'DELETE' }).then(() => { if (chatId === e.target.dataset.del) chatId = null; loadChats(); renderChat(); }); return; }
    chatId = el.dataset.id; loadChats(); renderChat();
  });
}
$('#newChat').onclick = async () => {
  const c = await api('/chats', { method: 'POST', body: JSON.stringify({ title: 'Sohbet ' + new Date().toLocaleString('tr-TR'), repo: $('#repo').value || undefined }) });
  chatId = c.id; await loadChats(); renderChat();
};

async function renderChat() {
  clearTimeout(timer);
  if (!chatId) { $('#msgs').innerHTML = '<p class="task">Sol taraftan bir sohbet seç veya yeni oluştur.</p>'; return; }
  const [chat, tasks] = await Promise.all([api('/chats/' + chatId), api(`/chats/${chatId}/tasks`)]);
  if (chat.repo && !$('#repo').value) $('#repo').value = chat.repo;
  const msgs = chat.messages.map(m => `<div class="m ${m.role}">${esc(m.content)}</div>`).join('');
  const running = tasks.filter(t => t.status === 'queued' || t.status === 'running');
  const info = tasks.slice(-5).map(t => {
    let s = `Görev ${t.mode} · ${t.status}` + (t.subtasks.length ? ' · ' + t.subtasks.map(x => `${x.provider}:${x.status}`).join(', ') : '');
    if (t.error) s += ' · hata: ' + t.error;
    if (t.commit) s += ` · <a href="${esc(t.commit)}" target="_blank">commit</a>`;
    if (t.readOnly && t.viewLinks?.length) s += ' · yazma yetkisi yok, görüntüle: ' + t.viewLinks.map(l => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(l.split('/').pop())}</a>`).join(', ');
    else if (t.viewLinks?.length) s += ' · dosyaları görüntüle: ' + t.viewLinks.map(l => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(l.split('/').pop())}</a>`).join(', ');
    return `<div class="task">${s}</div>`;
  }).join('');
  const box = $('#msgs'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = msgs + info; if (atEnd) box.scrollTop = box.scrollHeight;
  if (running.length) timer = setTimeout(renderChat, 2000);
}

$('#send').onsubmit = async e => {
  e.preventDefault();
  $('#err').textContent = '';
  try {
    const mode = $('#mode').value;
    const text = $('#prompt').value.trim();
    if (!text) {
      $('#err').textContent = 'Önce göndermek istediğin görevi yaz.';
      $('#prompt').focus();
      return;
    }

    const body = {
      mode,
      repo: $('#repo').value || undefined,
      topic: $('#topic').value || undefined,
      files: $('#files').value ? $('#files').value.split(',').map(s => s.trim()).filter(Boolean) : undefined,
      edit: $('#edit').checked,
      autoCommit: $('#auto').checked,
      manager: $('#mgr').value || undefined,
    };

    if (mode === 'split') {
      const knownProviders = [...document.querySelectorAll('input[name=prov]')]
        .map(input => ({ id: input.value, label: input.dataset.label || input.value }))
        .sort((a, b) => Math.max(b.id.length, b.label.length) - Math.max(a.id.length, a.label.length));
      body.subtasks = text.split(/\r?\n/).map(line => {
        const value = line.trimStart();
        const provider = knownProviders.find(item =>
          value.startsWith(item.id + ':') ||
          value.toLocaleLowerCase('tr-TR').startsWith(item.label.toLocaleLowerCase('tr-TR') + ':')
        );
        if (!provider) return null;
        const prefix = value.startsWith(provider.id + ':') ? provider.id : provider.label;
        return { provider: provider.id, prompt: value.slice(prefix.length + 1).trim() };
      }).filter(item => item && item.prompt);
      if (!body.subtasks.length) {
        $('#err').textContent = 'Her satıra ekrandaki AI hesap adı: görev biçiminde yaz. Örn: ChatGPT · kişisel: UI tasarla.';
        return;
      }
    } else {
      body.prompt = text;
      body.providers = [...document.querySelectorAll('input[name=prov]:checked')].map(input => input.value);
      if (!body.providers.length) {
        $('#err').textContent = 'Henüz hazır bir AI seçilmedi. Sağlayıcı kartından en az bir bağlı AI seç veya eklentiyi bağlayıp sağlayıcıları yenile.';
        return;
      }
      if (mode === 'single' && body.providers.length !== 1) {
        $('#err').textContent = 'Tekli modda yalnızca bir AI sağlayıcısı seç.';
        return;
      }
    }

    if (!chatId) await $('#newChat').onclick();
    await api(`/chats/${chatId}/tasks`, { method: 'POST', body: JSON.stringify(body) });
    $('#prompt').value = '';
    renderChat();
  } catch (er) {
    $('#err').textContent = er.message;
  }
};
init().catch(e => { $('#loginErr').textContent = e.message; });
