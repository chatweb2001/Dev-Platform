const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let token = localStorage.getItem('dp_token') || '', chatId = null, timer = null, githubConnected = false, deepLinkScrolled = false;
let sending = false, pendingSubmission = null;

async function api(path, opt = {}) {
  const headers = { ...(opt.headers || {}), ...(token ? { authorization: 'Bearer ' + token } : {}) };
  // Only declare JSON when a request body is actually present. Fastify rejects
  // empty POST requests carrying application/json (for example extension-token).
  if (opt.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(path, { ...opt, headers });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (r.status === 401 && token) { logout(); throw new Error('Oturumun sona erdi. Yeniden giriş yap.'); }
  if (!r.ok) throw new Error(j.error || t);
  return j;
}
function logout() { token = ''; localStorage.removeItem('dp_token'); location.reload(); }
function setToken(t) { token = t; localStorage.setItem('dp_token', t); start(); }

async function waitForGoogleIdentityServices() {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (window.google?.accounts?.id) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Google giriş penceresi yüklenemedi. İnternet bağlantını ve Google alan adı erişimini kontrol et.');
}

let googleLoginSetup = 0;
async function setupGoogleSignIn(clientId, linkExistingAccount = false) {
  await waitForGoogleIdentityServices();
  const setupId = ++googleLoginSetup;
  const challenge = await api('/auth/google/nonce', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!challenge?.nonce) throw new Error('Google güvenlik doğrulaması başlatılamadı. Sayfayı yenile.');

  window.google.accounts.id.initialize({
    client_id: clientId,
    nonce: challenge.nonce,
    context: 'signin',
    ux_mode: 'popup',
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: async response => {
      if (setupId !== googleLoginSetup) return;
      if (!response?.credential) {
        $('#loginErr').textContent = 'Google hesabından doğrulama yanıtı alınamadı.';
        return;
      }
      $('#loginErr').textContent = 'Google hesabın doğrulanıyor…';
      const button = $('#gbtn');
      button.classList.add('google-busy');
      try {
        const result = await api(linkExistingAccount ? '/auth/google/link' : '/auth/google', {
          method: 'POST',
          body: JSON.stringify({ idToken: response.credential, nonce: challenge.nonce }),
        });
        $('#loginErr').textContent = '';
        if (linkExistingAccount) {
          $('#loginErr').textContent = 'Google hesabın mevcut Dev Platform hesabına bağlandı.';
          await start();
        } else {
          setToken(result.token);
        }
      } catch (error) {
        $('#loginErr').textContent = error.message + ' Yeniden denemek için sayfayı yenile ve Google hesabını tekrar seç.';
      } finally {
        button.classList.remove('google-busy');
      }
    },
  });

  const target = $('#gbtn');
  target.innerHTML = '';
  target.classList.remove('google-busy');
  window.google.accounts.id.renderButton(target, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    width: 320,
    locale: 'tr',
  });
}

async function init() {
  const cfg = await api('/config');
  if (token) {
    const currentUser = await api('/me');
    if (cfg.googleClientId && !currentUser?.googleConnected) {
      // Verify and link Google to this existing account to preserve its chats and projects.
      $('#login').classList.remove('hide');
      $('#login h3').textContent = 'Google hesabını bağla';
      $('.login-description').textContent = 'Mevcut sohbetlerini ve projelerini korumak için Google hesabını bu Dev Platform hesabına bağla.';
      $('#devForm').classList.add('hide');
      $('#devOnlyNote').classList.add('hide');
      try { await setupGoogleSignIn(cfg.googleClientId, true); }
      catch (error) { $('#loginErr').textContent = error.message; }
      return;
    } else {
      return start();
    }
  }
  $('#login').classList.remove('hide');

  if (cfg.googleClientId) {
    try { await setupGoogleSignIn(cfg.googleClientId); }
    catch (error) { $('#loginErr').textContent = error.message; }
  } else if (cfg.devLogin) {
    $('#devForm').classList.remove('hide');
    $('#devOnlyNote').classList.remove('hide');
  } else {
    $('#loginErr').textContent = 'Gerçek Google girişi henüz ayarlanmamış. Sunucuya Google OAuth Web Client ID eklenmeli.';
  }
}

$('#devForm').onsubmit = async event => {
  event.preventDefault();
  try {
    const result = await api('/auth/dev', {
      method: 'POST',
      body: JSON.stringify({ email: $('#devEmail').value }),
    });
    setToken(result.token);
  } catch (error) {
    $('#loginErr').textContent = error.message;
  }
};

async function start() {
  $('#login').classList.add('hide'); $('#app').classList.remove('hide');
  $('#outBtn').classList.remove('hide'); $('#extBtn').classList.remove('hide'); $('#ideBtn').classList.remove('hide'); $('#apiBtn').classList.remove('hide');
  $('#who').textContent = (await api('/me')).email;
  $('#ghBtn').classList.remove('hide');
  $('#providerRefresh').classList.remove('hide');
  await refreshGithubStatus();
  await refreshMcpStatus();
  await refreshGithubRepos();
  await refreshProviders();
  await loadChats();
  if (chatId) await renderChat();

  // After an invited collaborator signs in, return to the exact private project room.
  const returnTo = new URLSearchParams(location.search).get('returnTo');
  if (returnTo) {
    try {
      const target = new URL(returnTo, location.origin);
      if (target.origin === location.origin &&
          target.pathname === '/collaboration' &&
          target.searchParams.has('share')) {
        location.replace(target.href);
      }
    } catch { /* Ignore malformed return targets. */ }
  }
}
$('#outBtn').onclick = logout;
$('#collabBtn').onclick = () => {
  if (!chatId) { $('#err').textContent = 'Önce bir proje sohbeti aç veya oluştur.'; return; }
  location.href = '/collaboration?chat=' + encodeURIComponent(chatId);
};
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


async function refreshMcpStatus() {
  try {
    const status = await api('/auth/integration-token/status');
    $('#mcpRevokeBtn').classList.toggle('hide', !status.active);
  } catch {
    $('#mcpRevokeBtn').classList.add('hide');
  }
}
$('#mcpRevokeBtn').onclick = async () => {
  if (!confirm('Bu Dev Platform hesabına bağlı MCP istemcilerinin erişimi hemen kesilsin mi?')) return;
  try {
    const result = await api('/auth/integration-token', { method: 'DELETE' });
    $('#mcpRevokeBtn').classList.add('hide');
    alert(result.revoked ? 'MCP anahtarı iptal edildi. Bağlı istemciler artık erişemez.' : 'İptal edilecek etkin MCP anahtarı bulunamadı.');
  } catch (e) { alert(e.message); }
};
$('#ideBtn').onclick = async () => {
  try {
    const created = await api('/auth/integration-token', { method: 'POST', body: JSON.stringify({}) });
    const t = created.token;
    await refreshMcpStatus();
    const url = location.origin + '/mcp';
    prompt('Uzak MCP sunucu adresi (Claude Connectors bölümüne gir):', url);
    prompt('API Key / Bearer token (90 gün geçerli; gizli tut ve kimseyle paylaşma):', t);
    alert('Claude bağlantısı için: Settings → Connectors → Add custom connector. Sunucu adresini gir, Sign-in method olarak API key seç ve Authorization: Bearer ile gönder. Sunucu herkese açık HTTPS üzerinde olmalı. Yeni anahtar oluşturmak önceki MCP anahtarını otomatik iptal eder.');
  } catch (e) { alert(e.message); }
};
async function refreshGithubStatus() {
  try {
    const status = await api('/auth/github/status');
    githubConnected = !!status.connected;
    $('#ghBtn').textContent = githubConnected ? 'GitHub: ' + status.login : 'GitHub hesabını bağla';
    $('#ghBtn').title = githubConnected ? 'GitHub hesabını ayırmak için tıkla' : 'Kendi GitHub hesabınla OAuth bağlantısı kur';
    const account = $('#githubAccount');
    account.innerHTML = '';
    const option = document.createElement('option');
    option.value = githubConnected ? status.login : '';
    option.textContent = githubConnected ? status.login + ' · bağlı hesap' : 'GitHub hesabı bağlanmadı';
    account.append(option);
    account.disabled = true;
    account.title = githubConnected
      ? 'Şu anda bu Dev Platform hesabına bir GitHub hesabı bağlı. Başka hesapla bağlanmak için üstteki GitHub düğmesini kullan.'
      : 'Önce üstteki GitHub hesabını bağla.';
  } catch (e) { $('#ghBtn').textContent = 'GitHub bağlantı durumu alınamadı'; }
}

async function refreshGithubRepos(preferredRepo = '') {
  const select = $('#repo');
  const refreshButton = $('#refreshRepos');
  const previous = preferredRepo || select.value;
  select.innerHTML = '';
  if (!githubConnected) {
    select.add(new Option('Önce GitHub hesabını bağla', ''));
    select.disabled = true;
    if (refreshButton) refreshButton.disabled = true;
    return;
  }
  select.add(new Option('Proje deposu seç (isteğe bağlı)', ''));
  select.disabled = true;
  if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = 'Yükleniyor…'; }
  try {
    const result = await api('/github/repos');
    const repositories = result.repositories || [];
    if (!repositories.length) {
      select.add(new Option('Bu hesapta erişilebilir depo bulunamadı', ''));
    }
    for (const repo of repositories) {
      const option = document.createElement('option');
      option.value = repo.fullName;
      option.textContent = repo.fullName + (repo.private ? ' · özel' : ' · herkese açık') +
        (repo.canWrite ? ' · yazma izni' : ' · salt okunur');
      option.dataset.defaultBranch = repo.defaultBranch || '';
      select.append(option);
    }
    if (previous && ![...select.options].some(option => option.value === previous)) {
      const option = new Option(previous + ' · kayıtlı proje', previous);
      select.add(option);
    }
    if (previous) select.value = previous;
    select.disabled = false;
  } catch (error) {
    select.innerHTML = '<option value="">Depolar yüklenemedi · Yenile düğmesini kullan</option>';
    $('#err').textContent = 'GitHub depo listesi alınamadı: ' + error.message;
  } finally {
    select.disabled = false;
    if (refreshButton) { refreshButton.disabled = false; refreshButton.textContent = '↻ Depoları yenile'; }
  }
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
  updateProviderCount();
  $('#provs').querySelectorAll('input[name=prov]').forEach(input => {
    input.addEventListener('change', () => {
      if ($('#mode').value === 'single' && input.checked) {
        $('#provs').querySelectorAll('input[name=prov]').forEach(other => {
          if (other !== input) other.checked = false;
        });
      }
      updateProviderCount();
    });
  });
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

function updateProviderCount() {
  const selected = [...document.querySelectorAll('input[name=prov]:checked')];
  const total = document.querySelectorAll('input[name=prov]').length;
  const target = $('#providerCount');
  if (target) target.textContent = selected.length
    ? `· ${selected.length} / 16 seçili`
    : `· ${total} bağlantı · seçim yap`;
}
$('#mode').addEventListener('change', () => {
  const mode = $('#mode').value;
  if (mode === 'single') {
    const checked = [...document.querySelectorAll('input[name=prov]:checked')];
    checked.slice(1).forEach(input => { input.checked = false; });
  }
  $('#mgr').classList.toggle('hide', mode !== 'manager');
  updateProviderCount();
});
$('#mode').dispatchEvent(new Event('change'));

$('#ghBtn').onclick = async () => {
  try {
    if (githubConnected) {
      if (!confirm('GitHub hesabı Dev Platform bağlantısından ayrılsın mı?')) return;
      await api('/auth/github', { method: 'DELETE' });
      await refreshGithubStatus();
      await refreshGithubRepos();
      return;
    }
    const result = await api('/auth/github/start', { method: 'POST', body: JSON.stringify({}) });
    location.href = result.url;
  } catch (e) { alert(e.message); }
};
$('#providerRefresh').onclick = () => Promise.all([refreshProviders(), refreshGithubRepos()]).catch(e => { $('#err').textContent = e.message; });
$('#refreshRepos').onclick = async () => {
  const button = $('#refreshRepos');
  button.disabled = true;
  button.textContent = 'Yükleniyor…';
  try {
    await refreshGithubStatus();
    await refreshGithubRepos();
  } catch (error) {
    $('#err').textContent = 'GitHub bağlantısı yenilenemedi: ' + error.message;
  } finally {
    button.disabled = false;
    button.textContent = '↻ Depoları yenile';
  }
};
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
  const requestedChat = new URLSearchParams(location.search).get('chat');
  if (!chatId && requestedChat && list.some(item => item.id === requestedChat)) chatId = requestedChat;
  $('#chats').innerHTML = list.map(item => `<div class="chat ${item.id === chatId ? 'on' : ''}" data-id="${item.id}"><span>${esc(item.title)}</span><a href="#" data-del="${item.id}" title="Sil">×</a></div>`).join('');
  document.querySelectorAll('.chat').forEach(el => el.onclick = e => {
    if (e.target.dataset.del) {
      e.preventDefault();
      if (confirm('Sohbet silinsin mi?')) api('/chats/' + e.target.dataset.del, { method: 'DELETE' }).then(() => {
        if (chatId === e.target.dataset.del) chatId = null;
        loadChats().then(renderChat);
      });
      return;
    }
    chatId = el.dataset.id;
    deepLinkScrolled = false;
    loadChats().then(renderChat);
  });
}
$('#newChat').onclick = async () => {
  const c = await api('/chats', { method: 'POST', body: JSON.stringify({ title: 'Sohbet ' + new Date().toLocaleString('tr-TR'), repo: $('#repo').value || undefined }) });
  chatId = c.id; deepLinkScrolled = false; await loadChats(); renderChat();
};

async function renderChat() {
  clearTimeout(timer);
  if (!chatId) {
    $('#collabBtn').classList.add('hide');
    $('#msgs').innerHTML = '<p class="task">Sol taraftan bir sohbet seç veya yeni oluştur.</p>';
    return;
  }
  $('#collabBtn').classList.remove('hide');
  const [chat, tasks] = await Promise.all([api('/chats/' + chatId), api(`/chats/${chatId}/tasks`)]);
  if (chat.repo && !$('#repo').value) $('#repo').value = chat.repo;
  const msgs = chat.messages.map(m => `<div class="m ${m.role}">${esc(m.content)}</div>`).join('');
  const running = tasks.filter(t => t.status === 'queued' || t.status === 'running' || t.status === 'waiting_permission');

  const nameFor = id => {
    const item = [...document.querySelectorAll('input[name=prov]')].find(input => input.value === id);
    const option = [...$('#mgr').options].find(entry => entry.value === id);
    return item?.dataset.label || option?.textContent || id || 'AI';
  };
  const kindLabels = {
    status: 'Durum',
    message: 'AI mesajı',
    question: 'AI sorusu',
    answer: 'AI yanıtı',
    system: 'Sistem',
  };
  const roleLabels = { manager: 'YÖNETİCİ', agent: 'ÇALIŞAN', system: 'SİSTEM', user: 'KULLANICI' };
  const taskCards = tasks.slice(-8).map(t => {
    const chatUrl = new URL(location.href);
    chatUrl.searchParams.set('chat', chat.id);
    chatUrl.searchParams.set('task', t.id);
    const managerLabel = t.mode === 'manager'
      ? (nameFor(t.manager) || t.manager || nameFor(t.providers?.[0]))
      : '';
    const participants = (t.mode === 'manager' ? [t.manager, ...(t.providers || [])] : (t.providers || []))
      .filter(Boolean);
    const eventItems = (t.events || []).slice(-80).map(event => {
      const recipient = event.recipientLabel        ? ` <span class="agent-pill">→ ${esc(event.recipientLabel)}</span>`
        : '';
      const scope = event.kind === 'question' || event.kind === 'answer'
        ? `<span class="agent-pill">${event.scope === 'general' ? 'Genel konu' : 'Görev konusu'}</span>`
        : '';
      const timestamp = event.createdAt
        ? new Date(event.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
        : '';
      return `<article class="agent-event" data-role="${esc(event.senderRole)}" data-kind="${esc(event.kind)}">
        <div class="agent-event-head">
          <strong>${esc(event.senderLabel)}</strong>
          <span class="agent-pill">${roleLabels[event.senderRole] || 'AI'}</span>
          <span class="agent-pill">${kindLabels[event.kind] || 'Mesaj'}</span>
          ${recipient}${scope}
          <span style="margin-left:auto;color:var(--muted-2)">${esc(timestamp)}</span>
        </div>
        <div class="agent-event-content">${esc(event.content)}</div>
        <div class="agent-event-foot"><a href="${esc(chatUrl.toString())}">Bu görev sohbetini aç ↗</a></div>
      </article>`;
    }).join('');
    const stateLabel = { queued: 'Sırada', running: 'Çalışıyor', waiting_permission: 'İzin bekliyor', done: 'Tamamlandı', failed: 'Başarısız' }[t.status] || t.status;
    const modeLabel = { single: 'Tekli', team: 'Birlikte', split: 'Ayrı görevler', manager: 'Yönetici + çalışanlar' }[t.mode] || t.mode;
    const summary = `Görev ${modeLabel} · ${stateLabel}`;
    const manager = managerLabel
      ? `<span class="manager-name">Yönetici: ${esc(managerLabel)}</span>`
      : '';
    const people = participants.length ? `<span>${participants.length} AI katılımcısı</span>` : '';
    const noEvents = !eventItems ? '<div class="agent-empty">Henüz AI mesajı yok.</div>' : '';
    let footer = '';
    if (t.error) footer += `<div class="agent-empty">Hata: ${esc(t.error)}</div>`;
    if (t.commit) footer += `<div class="agent-empty">GitHub commit: <a href="${esc(t.commit)}" target="_blank" rel="noopener noreferrer">değişiklikleri aç ↗</a></div>`;
    if (t.viewLinks?.length) footer += `<div class="agent-empty">${t.readOnly ? 'Yazma yetkisi yok · görüntüleme:' : 'Dosyaları görüntüle:'} ${t.viewLinks.map(link => `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link.split('/').pop())}</a>`).join(' · ')}</div>`;
    return `<section class="agent-task" id="task-${esc(t.id)}">
      <header class="agent-task-head">
        <strong>${summary}</strong>${manager}${people}
        <a href="${esc(chatUrl.toString())}" target="_blank" rel="noopener noreferrer">Sohbet bağlantısı ↗</a>
      </header>
      ${eventItems || noEvents}
      ${footer}
    </section>`;
  }).join('');
  const box = $('#msgs');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
  box.innerHTML = msgs + `<div class="agent-feed">${taskCards}</div>`;
  if (atEnd) box.scrollTop = box.scrollHeight;
  const requestedTask = new URLSearchParams(location.search).get('task');
  if (requestedTask && !deepLinkScrolled) {
    const target = document.getElementById('task-' + requestedTask);
    if (target) {
      target.scrollIntoView({ block: 'center' });
      deepLinkScrolled = true;
    }
  }
  if (running.length) timer = setTimeout(renderChat, 1500);
}

$('#send').onsubmit = async e => {
  e.preventDefault();
  if (sending) return;

  sending = true;
  const sendButton = $('#send button[type="submit"]');
  const promptInput = $('#prompt');
  const originalButtonHtml = sendButton.innerHTML;
  sendButton.disabled = true;
  promptInput.disabled = true;
  sendButton.textContent = 'Gönderiliyor…';
  $('#err').textContent = '';

  try {
    const mode = $('#mode').value;
    const text = promptInput.value.trim();
    if (!text) {
      $('#err').textContent = 'Önce göndermek istediğin görevi yaz.';
      promptInput.focus();
      return;
    }

    const body = {
      mode,
      repo: $('#repo').value || undefined,
      topic: $('#topic').value || undefined,
      files: $('#files').value ? $('#files').value.split(',').map(s => s.trim()).filter(Boolean) : undefined,
      edit: $('#edit').checked,
      autoCommit: $('#auto').checked,
      manager: mode === 'manager' ? ($('#mgr').value || undefined) : undefined,
      peerQuestions: $('#peerQuestions').checked,
      generalQuestions: $('#generalQuestions').checked,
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
      const selectedProviders = [...document.querySelectorAll('input[name=prov]:checked')].map(input => input.value);
      body.providers = mode === 'manager'
        ? selectedProviders.filter(id => id !== body.manager)
        : selectedProviders;
      if (mode === 'manager' && !body.manager) {
        $('#err').textContent = 'Yönetici + çalışanlar modunda yönetici AI hesabını da seç.';
        return;
      }
      if (mode === 'manager' && !body.providers.length) {
        $('#err').textContent = 'Yönetici dışında en az bir farklı çalışan AI hesabı seç.';
        return;
      }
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

    // Keep the same id after ambiguous network errors, so retrying cannot
    // create a second task when the server accepted the first request.
    const signature = JSON.stringify(body);
    if (!pendingSubmission || pendingSubmission.signature !== signature) {
      pendingSubmission = {
        id: globalThis.crypto?.randomUUID?.() ??
          'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const random = Math.random() * 16 | 0;
            return (c === 'x' ? random : (random & 0x3 | 0x8)).toString(16);
          }),
        signature,
      };
    }
    body.clientRequestId = pendingSubmission.id;

    const acceptedTask = await api('/chats/' + chatId + '/tasks', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    pendingSubmission = null;
    promptInput.value = '';
    $('#err').textContent = 'Görev sunucuya alındı · ' + acceptedTask.id.slice(0, 8) + ' · AI hesaplarına dağıtılıyor.';
    try {
      await renderChat();
    } catch (renderError) {
      $('#err').textContent = 'Görev sunucuya alındı (' + acceptedTask.id.slice(0, 8) + '), ancak sohbet görünümü yenilenemedi. Sayfayı yenile.';
    }
  } catch (er) {
    $('#err').textContent = 'Gönderim onaylanamadı: ' + er.message + ' Mesaj kutusu korundu; aynı metni tekrar gönderdiğinde çift görev oluşturulmaz.';
  } finally {
    sending = false;
    sendButton.disabled = false;
    sendButton.innerHTML = originalButtonHtml;
    promptInput.disabled = false;
  }
};
init().catch(e => { $('#loginErr').textContent = e.message; });