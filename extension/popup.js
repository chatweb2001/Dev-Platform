const $ = s => document.querySelector(s);
chrome.storage.local.get({ server: '', token: '', sites: ['chatgpt', 'claude', 'gemini', 'deepseek'], googleLogin: true }, c => {
  $('#server').value = c.server; $('#token').value = c.token; $('#googleLogin').checked = c.googleLogin;
  document.querySelectorAll('.site').forEach(i => i.checked = c.sites.includes(i.value));
});
$('#save').onclick = async () => {
  const server = $('#server').value.trim().replace(/\/$/, '');
  try {
    const granted = await chrome.permissions.request({ origins: [new URL(server).origin + '/*'] });
    if (!granted) { $('#msg').textContent = 'Sunucu izni verilmedi'; return; }
  } catch { $('#msg').textContent = 'Geçersiz adres'; return; }
  await chrome.storage.local.set({
    server, token: $('#token').value.trim(), googleLogin: $('#googleLogin').checked,
    sites: [...document.querySelectorAll('.site:checked')].map(i => i.value),
  });
  chrome.runtime.sendMessage({ type: 'pollNow' });
  try { const r = await fetch(server + '/health'); $('#msg').textContent = r.ok ? 'Kaydedildi, sunucu ✓' : 'Kaydedildi, sunucu hata verdi'; }
  catch { $('#msg').textContent = 'Kaydedildi ama sunucuya ulaşılamadı'; }
};
