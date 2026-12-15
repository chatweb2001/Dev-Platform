const $ = s => document.querySelector(s);

chrome.storage.local.get(
  { server: '', token: '', sites: ['chatgpt', 'claude', 'gemini', 'deepseek'], googleLogin: true },
  settings => {
    $('#server').value = settings.server;
    $('#token').value = settings.token;
    $('#googleLogin').checked = settings.googleLogin;
    document.querySelectorAll('.site').forEach(input => {
      input.checked = settings.sites.includes(input.value);
    });
  },
);

$('#save').onclick = async () => {
  const server = $('#server').value.trim().replace(/\/+$/, '');
  const token = $('#token').value.trim();
  const sites = [...document.querySelectorAll('.site:checked')].map(input => input.value);

  let parsed;
  try {
    parsed = new URL(server);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.search || parsed.hash || parsed.pathname !== '/') {
      throw new Error('Geçerli bir sunucu kök adresi gir.');
    }
  } catch {
    $('#msg').textContent = 'Geçerli bir sunucu adresi gir.';
    return;
  }

  if (!token) {
    $('#msg').textContent = 'Eklenti anahtarı gerekli.';
    return;
  }
  if (!sites.length) {
    $('#msg').textContent = 'En az bir AI sitesi seç.';
    return;
  }

  $('#save').disabled = true;
  $('#msg').textContent = 'Sunucu ve token doğrulanıyor…';
  try {
    const granted = await chrome.permissions.request({ origins: [parsed.origin + '/*'] });
    if (!granted) {
      $('#msg').textContent = 'Sunucu izni verilmedi.';
      return;
    }

    const response = await fetch(server + '/bridge/heartbeat', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ sites }),
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(10000),
    });

    if (response.status === 401 || response.status === 403) {
      $('#msg').textContent = 'Token geçersiz veya süresi dolmuş. Web panelinden yeni Chrome anahtarı oluştur.';
      return;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      $('#msg').textContent = body.message || body.error || `Sunucu hatası (${response.status}).`;
      return;
    }

    await chrome.storage.local.set({
      server,
      token,
      googleLogin: $('#googleLogin').checked,
      sites,
    });

    chrome.runtime.sendMessage({ type: 'pollNow' }).catch(() => undefined);
    $('#msg').textContent = 'Kaydedildi · token doğrulandı · köprü bağlı ✓';
  } catch (error) {
    $('#msg').textContent = error?.name === 'TimeoutError'
      ? 'Sunucu yanıt vermedi (zaman aşımı).'
      : 'Sunucuya ulaşılamadı. Sunucunun çalıştığını ve adresi kontrol et.';
  } finally {
    $('#save').disabled = false;
  }
};
