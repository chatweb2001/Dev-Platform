const $ = s => document.querySelector(s);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));
const params = new URLSearchParams(location.search);
const shareToken = params.get('share') || '';
const chatId = params.get('chat') || '';
const sessionToken = localStorage.getItem('dp_token') || '';
const state = {
  owner: false, share: null, chat: null, messages: [], providers: [], memberJoined: false,
  permissionRequests: [], tasks: [], shares: [], selected: new Set(), mode: 'team',
  lastMessageSequence: 0, pollTimer: null, busy: false, joinAttempted: false,
};
const guestName = shareToken
  ? (localStorage.getItem('dp_guest_name') || prompt('Proje sohbetinde görünecek adın:', 'Davetli') || 'Davetli').trim().slice(0,80)
  : '';

if (shareToken && !localStorage.getItem('dp_guest_name')) {
  localStorage.setItem('dp_guest_name', guestName || 'Davetli');
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (sessionToken) headers.authorization = 'Bearer ' + sessionToken;
  const response = await fetch(path, { ...options, headers, cache: 'no-store' });
  const raw = await response.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = { error: raw }; }
  if (!response.ok) throw new Error(body.message || body.error || 'Sunucu isteği başarısız (' + response.status + ')');
  return body;
}
function showError(target, error) {
  if ($(target)) $(target).textContent = error?.message || String(error);
}
function formatTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString('tr-TR', { hour:'2-digit', minute:'2-digit' });
}
function providerIcon(provider) {
  const name = (provider.label || provider.id || '').toLowerCase();
  if (name.includes('chatgpt') || name.includes('openai')) return '◉';
  if (name.includes('gemini')) return 'G';
  if (name.includes('deepseek')) return '◈';
  if (name.includes('claude')) return '✳';
  if (name.includes('groq')) return 'ϟ';
  return (provider.label || 'AI').slice(0,1).toUpperCase();
}
function roleName(role) {
  return ({ owner:'Proje sahibi', guest:'Katılımcı', system:'Sistem', ai:'Yapay zekâ' })[role] || 'Katılımcı';
}
function setMode(mode) {
  state.mode = mode;
  if (mode === 'single' && state.selected.size > 1) {
    const first = state.providers.find(p => state.selected.has(p.id));
    state.selected.clear();
    if (first) state.selected.add(first.id);
  }
  document.querySelectorAll('[data-mode]').forEach(button => {
    button.classList.toggle('selected', button.dataset.mode === mode);
  });
  const managerRow = $('#managerRow');
  if (managerRow) managerRow.classList.toggle('hide', mode !== 'manager');
  const managerSelect = $('#managerSelect');
  if (managerSelect) managerSelect.disabled = mode !== 'manager';
  if (state.providers.length) renderProviders();
}

async function loadData() {
  if (shareToken) {
    const data = await api('/share/' + encodeURIComponent(shareToken));
    state.owner = false;
    state.share = data.share;
    state.chat = data.chat;
    state.messages = data.messages || [];
    state.permissionRequests = data.permissionRequests || [];
    state.providers = [];
    state.memberJoined = false;
    state.tasks = [];
    state.permissionRequests = [];
    if (state.share.permissions.includes('ai') && sessionToken) {
      if (!state.joinAttempted) {
        state.joinAttempted = true;
        try {
          const joined = await api('/share/' + encodeURIComponent(shareToken) + '/join', {
            method: 'POST',
            body: JSON.stringify({ name: guestName }),
          });
          state.memberJoined = !!joined.joined;
          state.providers = joined.providers || [];
          $('#systemDetail').textContent = 'Hesap bağlandı · kendi AI eklenti bağlantıların kullanılabilir';
        } catch (joinError) {
          console.info('Project collaborator join:', joinError.message);
        }
      } else {
        // A signed-in member remains registered between refreshes.
        const joinData = await api('/share/' + encodeURIComponent(shareToken) + '/join', {
          method: 'POST',
          body: JSON.stringify({ name: guestName }),
        }).catch(() => null);
        state.memberJoined = !!joinData?.joined;
        state.providers = joinData?.providers || [];
      }
      if (state.memberJoined) {
        const taskData = await api('/share/' + encodeURIComponent(shareToken) + '/tasks');
        state.tasks = taskData.tasks || [];
        state.permissionRequests = taskData.permissionRequests || [];
      }
    }
  } else {
    if (!sessionToken) {
      location.replace('/');
      throw new Error('Proje sahibinin hesabıyla giriş yapmalısın.');
    }
    if (!chatId) throw new Error('Proje sohbeti için chat kimliği eksik. Ana sohbetten Proje sohbeti düğmesini kullan.');
    const data = await api('/chats/' + encodeURIComponent(chatId) + '/collaboration');
    state.owner = true;
    state.chat = data.chat;
    state.share = null;
    state.messages = data.messages || [];
    state.permissionRequests = data.permissionRequests || [];
    state.tasks = data.tasks || [];
    state.shares = data.shares || [];
    state.providers = (await api('/providers')).filter(p => p.available).map(p => ({ id:p.id, label:p.label, kind:p.kind }));
  }
  state.lastMessageSequence = Math.max(state.lastMessageSequence,
    ...state.messages.map(message => Number(message.sequence) || 0), 0);
  render();
}
function renderHeader() {
  const chat = state.chat || {};
  const title = chat.title || 'Proje sohbeti';
  $('#topProjectTitle').textContent = title;
  $('#projectTitle').textContent = title;
  const repo = chat.repo || '';
  const repoLink = $('#repoLink');
  if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo)) {
    repoLink.textContent = 'github.com/' + repo;
    repoLink.href = 'https://github.com/' + repo;
    repoLink.classList.remove('muted');
    $('#projectBranch').textContent = 'GitHub projesi · Varsayılan dal';
  } else {
    repoLink.textContent = 'GitHub deposu bağlanmamış';
    repoLink.removeAttribute('href');
    $('#projectBranch').textContent = 'Özel proje sohbeti';
  }
  const name = state.owner ? 'Proje sahibi' : guestName || 'Davetli';
  $('#identity').textContent = name;
  $('#avatar').textContent = (name[0] || 'K').toUpperCase();
  $('#roleChip').textContent = state.owner ? 'Proje sahibi' : 'Davetli';
  $('#systemStatus').textContent = 'Sistem hazır';
  $('#systemDetail').textContent = state.owner ? 'Proje sahibi oturumu' : 'Özel bağlantı · ' + (state.share?.permissions || []).join(', ');
  $('.share-panel').classList.toggle('hide', !state.owner);
  $('.permission-panel').classList.toggle('hide', !state.owner);
  $('.ai-request').classList.toggle('hide', !(state.owner || state.share?.permissions.includes('ai')));
  $('#chatInput').disabled = !state.owner && !state.share?.permissions.includes('chat');
  $('#chatForm button').disabled = $('#chatInput').disabled;
  const accountLink = $('#accountLink');
  if (accountLink) {
    const needsOwnAccount = !state.owner && !sessionToken && state.share?.permissions.includes('ai');
    accountLink.classList.toggle('hide', !needsOwnAccount);
    if (needsOwnAccount) {
      accountLink.href = '/?returnTo=' + encodeURIComponent(location.href);
      accountLink.textContent = 'Kendi AI hesabını bağla';
    }
  }
  if (!state.owner) {
    if (!state.share.permissions.includes('ai') || !state.memberJoined) $('#askAi').disabled = true;
    if (state.share.permissions.includes('ai') && !sessionToken) $('#systemDetail').textContent = 'AI bağlantısı için kendi hesabınla giriş yap';
  }
}
function renderProviders() {
  const list = $('#providerList');
  const available = state.providers || [];
  $('#providerCount').textContent = available.length + ' bağlı';
  if (!available.length) {
    list.innerHTML = '<p class="muted">Proje sahibinin hazır AI bağlantısı bulunamadı.</p>';
    return;
  }
  if (!state.selected.size) available.forEach((provider, index) => {
    if (state.mode === 'single' && index > 0) return;
    state.selected.add(provider.id);
  });
  for (const id of [...state.selected]) {
    if (!available.some(p => p.id === id)) state.selected.delete(id);
  }
  list.innerHTML = available.map(provider => {
    const selected = state.selected.has(provider.id);
    const connected = provider.kind === 'bridge' ? 'Tarayıcı bağlantısı' : 'API bağlantısı';
    return `<label class="provider-card">
      <span class="provider-icon">${escapeHtml(providerIcon(provider))}</span>
      <span class="provider-detail"><strong>${escapeHtml(provider.label)}</strong><small>${escapeHtml(connected)}</small></span>
      <span class="provider-state">Bağlı</span>
      <input type="checkbox" data-provider="${escapeHtml(provider.id)}" ${selected ? 'checked' : ''}>
    </label>`;
  }).join('');
  list.querySelectorAll('[data-provider]').forEach(input => {
    input.addEventListener('change', () => {
      if (state.mode === 'single' && input.checked) state.selected.clear();
      if (input.checked) state.selected.add(input.dataset.provider);
      else state.selected.delete(input.dataset.provider);
      if (state.mode === 'single' && !input.checked && state.selected.size === 0) {
        // Keep the user's intentional empty selection; do not silently reselect.
      }
      renderProviders();
    });
  });
  const manager = $('#managerSelect');
  if (manager) {
    const old = manager.value;
    manager.innerHTML = '<option value="">Yönetici AI hesabını seç</option>' +
      available.map(p =>
        `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
    if ([...manager.options].some(option => option.value === old)) manager.value = old;
  }
  $('#askAi').disabled = !state.owner && !state.share?.permissions.includes('ai');
}
function renderMessages() {
  const list = $('#chatMessages');
  if (!state.messages.length) {
    list.innerHTML = '<p class="muted">Henüz mesaj yok. Proje sohbetinden ilk mesajı gönder.</p>';
    return;
  }
  list.innerHTML = state.messages.map(message => {
    const avatar = message.senderRole === 'system' ? '◇' :
      message.senderRole === 'owner' ? 'K' : (message.senderName || 'A')[0].toUpperCase();
    return `<article class="chat-message ${escapeHtml(message.senderRole)}">
      <div class="avatar-small">${escapeHtml(avatar)}</div>
      <div class="message-body">
        <div class="message-head"><strong>${escapeHtml(message.senderName)}</strong><span>· ${escapeHtml(roleName(message.senderRole))}</span></div>
        <div class="message-content">${escapeHtml(message.content)}</div>
      </div>
      <time class="message-time">${escapeHtml(formatTime(message.createdAt))}</time>
    </article>`;
  }).join('');
  list.scrollTop = list.scrollHeight;
}
function renderTasks() {
  const tasks = state.tasks || [];
  $('#taskCount').textContent = tasks.length + ' görev';
  if (!tasks.length) {
    $('#taskList').innerHTML = '<p class="muted">Henüz AI görevi yok.</p>';
    return;
  }
  const labels = { queued:'Sırada', running:'Çalışıyor', waiting_permission:'İzin bekliyor', done:'Tamamlandı', failed:'Başarısız' };
  $('#taskList').innerHTML = tasks.slice(-12).map(task => {
    const participants = (task.providers || []).map(id => {
      const provider = state.providers.find(item => item.id === id);
      return provider?.label || id;
    }).join(', ');
    const events = (task.events || []).slice(-12).map(event =>
      `<div class="task-card-body"><strong>${escapeHtml(event.senderLabel)}:</strong> ${escapeHtml(event.content)}</div>`
    ).join('');
    return `<article class="task-card">
      <div class="task-card-header"><strong>${escapeHtml(participants || 'AI görevi')}</strong><span class="status-pill">${escapeHtml(labels[task.status] || task.status)}</span><time class="muted">${escapeHtml(formatTime(task.updatedAt))}</time></div>
      <div class="task-card-body">${escapeHtml(task.prompt || '')}</div>
      ${events}
      ${task.result ? `<div class="task-card-body"><strong>Nihai yanıt</strong>\n${escapeHtml(task.result)}</div>` : ''}
      ${task.error ? `<div class="task-card-error">${escapeHtml(task.error)}</div>` : ''}
      ${task.commit ? `<a href="${escapeHtml(task.commit)}" target="_blank" rel="noopener noreferrer">GitHub commit'i aç ↗</a>` : ''}
    </article>`;
  }).join('');
}
function renderPermissions() {
  const pending = (state.permissionRequests || []).filter(request => request.status === 'pending');
  $('#pendingCount').textContent = String(pending.length);
  if (!state.owner) {
    $('#permissionList').innerHTML = '<p class="muted">İzin istekleri proje sahibinin ekranında görünür.</p>';
    return;
  }
  if (!pending.length) {
    $('#permissionList').innerHTML = '<p class="muted">Bekleyen izin isteği yok.</p>';
    return;
  }
  $('#permissionList').innerHTML = pending.map(request => {
    const names = request.providers.map(id => state.providers.find(p => p.id === id)?.label || id).join(', ');
    const options = (request.choices || []).map(choice =>
      `<button type="button" data-request="${escapeHtml(request.id)}" data-choice="${escapeHtml(choice.id)}" data-effect="${escapeHtml(choice.effect)}">${escapeHtml(choice.label)}</button>`
    ).join('');
    const capability = ({ 'ai.run':'AI görevi', 'project.edit':'Proje dosyalarını değiştirme', 'github.commit':'GitHub commit işlemi' })[request.capability] || request.capability;
    return `<article class="permission-card">
      <div class="permission-meta">${escapeHtml(request.requesterName)} · ${escapeHtml(capability)} · ${escapeHtml(formatTime(request.createdAt))}</div>
      <h3>${escapeHtml(names || 'AI katılımcısı')} izin istiyor</h3>
      <div class="permission-question">${escapeHtml(request.question || request.prompt)}</div>
      <div class="permission-options">${options}</div>
    </article>`;
  }).join('');
  $('#permissionList').querySelectorAll('[data-request]').forEach(button => {
    button.addEventListener('click', async () => {
      const requestId = button.dataset.request;
      const choiceId = button.dataset.choice;
      const card = button.closest('.permission-card');
      card.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        const result = await api(`/chats/${encodeURIComponent(chatId)}/permissions/${encodeURIComponent(requestId)}/decision`, {
          method:'POST', body:JSON.stringify({ choiceId }),
        });
        $('#chatStatus').textContent = result.status === 'approved'
          ? 'İzin verildi. AI görevi başlatıldı.'
          : 'İstek reddedildi.';
        await loadData();
      } catch (error) {
        showError('#chatStatus', error);
        card.querySelectorAll('button').forEach(b => b.disabled = false);
      }
    });
  });
}
function renderShares() {
  if (!state.owner) return;
  const shares = state.shares || [];
  $('#shareList').innerHTML = shares.length ? shares.map(share => `
    <article class="share-item">
      <strong>${escapeHtml(share.label)}</strong>
      <span class="muted">${escapeHtml(share.permissions.join(' · '))} · ${share.revoked ? 'İptal edildi' : 'Aktif'}</span>
      <span class="muted">Son: ${escapeHtml(new Date(share.expiresAt).toLocaleString('tr-TR'))}</span>
      ${share.revoked ? '' : `<button type="button" data-revoke="${escapeHtml(share.id)}">Bağlantıyı iptal et</button>`}
    </article>`).join('') : '<p class="muted">Henüz davet bağlantısı yok.</p>';
  $('#shareList').querySelectorAll('[data-revoke]').forEach(button => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/chats/${encodeURIComponent(chatId)}/shares/${encodeURIComponent(button.dataset.revoke)}`, { method:'DELETE' });
        await loadData();
      } catch (error) { showError('#shareResult', error); button.disabled = false; }
    });
  });
}
function render() {
  renderHeader();
  renderProviders();
  renderMessages();
  renderTasks();
  renderPermissions();
  renderShares();
}
async function poll() {
  try { await loadData(); }
  catch (error) { showError('#chatStatus', error); }
  finally { state.pollTimer = setTimeout(poll, 1000); }
}

document.querySelectorAll('[data-mode]').forEach(button => {
  button.addEventListener('click', () => setMode(button.dataset.mode));
});
$('#askAi').addEventListener('click', async () => {
  if (state.busy) return;
  const prompt = $('#aiPrompt').value.trim();
  const providers = [...state.selected];
  const mode = state.mode;
  if (!prompt) { $('#aiStatus').textContent = 'Önce AI için bir soru veya görev yaz.'; return; }
  if (!providers.length) { $('#aiStatus').textContent = 'En az bir AI seç.'; return; }
  if (mode === 'single' && providers.length !== 1) { $('#aiStatus').textContent = 'Single modda yalnızca bir AI seç.'; return; }
  const manager = mode === 'manager' ? $('#managerSelect').value : undefined;
  if (mode === 'manager' && (!manager || !providers.includes(manager) || providers.length < 2)) {
    $('#aiStatus').textContent = 'Manager modunda bir yönetici ve en az bir çalışan seç.'; return;
  }
  const body = {
    name: guestName || undefined, prompt, providers, mode,
    manager, edit: $('#editProject').checked || $('#autoCommit').checked,
    autoCommit: $('#autoCommit').checked,
  };
  if (mode === 'split') {
    const known = state.providers
      .map(p => ({ id:p.id, label:p.label }))
      .sort((a,b) => Math.max(b.id.length,b.label.length)-Math.max(a.id.length,a.label.length));
    body.subtasks = prompt.split(/\r?\n/).map(line => {
      const text = line.trim();
      const item = known.find(p =>
        text.startsWith(p.id + ':') ||
        text.toLocaleLowerCase('tr-TR').startsWith(p.label.toLocaleLowerCase('tr-TR') + ':')
      );
      if (!item) return null;
      const prefix = text.startsWith(item.id + ':') ? item.id : item.label;
      return { provider:item.id, prompt:text.slice(prefix.length + 1).trim() };
    }).filter(item => item && item.prompt);
    if (!body.subtasks.length || body.subtasks.length !== providers.length) {
      $('#aiStatus').textContent = 'Split modunda her seçili AI için ayrı satır yaz: AI adı: görev.';
      return;
    }
  }
  state.busy = true;
  $('#askAi').disabled = true;
  $('#aiStatus').textContent = 'İstek gönderiliyor…';
  try {
    let result;
    if (state.owner) {
      const ownerBody = {
        mode, prompt, providers: mode === 'manager' ? providers.filter(id => id !== manager) : providers,
        manager, edit: body.edit, autoCommit: body.autoCommit,
        peerQuestions:true, generalQuestions:false,
        ...(body.subtasks ? { subtasks:body.subtasks } : {}),
      };
      result = await api('/chats/' + encodeURIComponent(chatId) + '/tasks', {
        method:'POST', body:JSON.stringify(ownerBody),
      });
      $('#aiStatus').textContent = 'Görev proje sahibinin AI bağlantılarına gönderildi.';
    } else {
      result = await api('/share/' + encodeURIComponent(shareToken) + '/tasks', {
        method:'POST', body:JSON.stringify(body),
      });
      $('#aiStatus').textContent = result.status === 'approval_required'
        ? 'İzin isteği proje sahibine anlık olarak iletildi.'
        : 'İstek kabul edildi ve AI görevi başlatıldı.';
    }
    $('#aiPrompt').value = '';
    await loadData();
  } catch (error) { showError('#aiStatus', error); }
  finally { state.busy = false; renderProviders(); }
});
$('#chatForm').addEventListener('submit', async event => {
  event.preventDefault();
  if ($('#chatInput').disabled) return;
  const content = $('#chatInput').value.trim();
  if (!content) return;
  const button = $('#chatForm button');
  button.disabled = true;
  try {
    if (state.owner) {
      await api('/chats/' + encodeURIComponent(chatId) + '/room/messages', {
        method:'POST', body:JSON.stringify({ content }),
      });
    } else {
      await api('/share/' + encodeURIComponent(shareToken) + '/messages', {
        method:'POST', body:JSON.stringify({ name:guestName, content }),
      });
    }
    $('#chatInput').value = '';
    await loadData();
  } catch (error) { showError('#chatStatus', error); }
  finally { button.disabled = $('#chatInput').disabled; }
});
$('#createShare').addEventListener('click', async () => {
  const permissions = ['view'];
  if ($('#shareChat').checked) permissions.push('chat');
  if ($('#shareAi').checked) permissions.push('ai');
  const button = $('#createShare');
  button.disabled = true;
  try {
    const result = await api('/chats/' + encodeURIComponent(chatId) + '/shares', {
      method:'POST',
      body:JSON.stringify({
        label:'Proje daveti',
        permissions,
        expiresInHours:Number($('#shareExpiry').value),
      }),
    });
    const url = new URL(result.url, location.origin).toString();
    $('#shareResult').innerHTML = `<strong>Özel bağlantı oluşturuldu</strong><br><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a><br><button type="button" id="copyShare">Bağlantıyı kopyala</button>`;
    $('#copyShare').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); $('#shareResult').insertAdjacentHTML('beforeend','<p>Bağlantı kopyalandı.</p>'); }
      catch { $('#shareResult').textContent = url; }
    });
    await loadData();
  } catch (error) { showError('#shareResult', error); }
  finally { button.disabled = false; }
});

(async () => {
  try {
    if (!shareToken && !sessionToken) {
      location.replace('/');
      return;
    }
    const requestedMode = params.get('mode');
    if (requestedMode && ['single','team','split','manager'].includes(requestedMode)) setMode(requestedMode);
    if (shareToken) {
      state.owner = false;
      $('#askAi').disabled = true;
    }
    await loadData();
    if (state.owner && !state.providers.length) $('#systemDetail').textContent = 'Henüz hazır AI hesabı yok';
    poll();
  } catch (error) {
    $('#chatMessages').innerHTML = '<p class="muted">' + escapeHtml(error.message) + '</p>';
    $('#systemStatus').textContent = 'Bağlantı hatası';
    $('#systemDetail').textContent = error.message;
  }
})();
