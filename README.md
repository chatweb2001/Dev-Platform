# Dev Platform

Bu dev bir platform için kullanilmiş depo.

## Amaç
Windows masaüstünden yönetilen, isteğe bağlı uzak sunucuya bağlanabilen AI geliştirme merkezi. Chrome, VS Code, Unity ve Minecraft bağlantıları üzerinden görevleri merkezi API'ye iletir.

## İlk sürüm kapsamı
- Node.js REST API
- PostgreSQL görev kayıtları
- Redis + BullMQ arka plan kuyruğu
- OpenAI uyumlu API kullanan worker
- Electron + React masaüstü başlangıç arayüzü
- Chrome Manifest V3 seçili metin gönderici
- VS Code seçili kod/görev gönderici
- Unity Editor seçili nesne gönderici başlangıcı
- Minecraft Paper entegrasyon yönergesi

> Bu depo başlangıç altyapısıdır. Chrome/VS Code/Unity bağlantıları görev gönderir; uygulamalarda otomatik ve sınırsız işlem yapmaz. Dosya değiştirme, komut çalıştırma veya oyun dünyasına müdahale gibi işlemler için izin ve kullanıcı onayı eklenmelidir.

## Windows 10/11 hızlı kurulum
Gereksinimler: Node.js 20+, pnpm 9+, Docker Desktop.

PowerShell:
```powershell
corepack enable
pnpm install
Copy-Item .env.example .env
docker compose up -d
pnpm db:migrate
```
Ayrı terminallerde:
```powershell
pnpm dev:server
pnpm dev:worker
pnpm dev:desktop
```

API: `http://127.0.0.1:8787`

`.env` içindeki `DEV_PLATFORM_API_TOKEN` değerini uzun ve rastgele bir sırla değiştirin. AI görevleri için `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` alanlarını doldurun. Sağlayıcı ayarlanmamışsa görev `needs_configuration` durumuna geçer.

## Klasörler
- `apps/server`: API ve veritabanı migration
- `apps/worker`: AI görev işleyicisi
- `apps/desktop`: Electron/React arayüzü
- `apps/chrome-extension`: Chrome eklentisi
- `integrations/vscode-extension`: VS Code eklentisi
- `integrations/unity`: Unity Editor C# bağlantısı
- `integrations/minecraft-paper`: Paper eklenti planı

## Uzak sunucu güvenliği
Uzak kullanımda HTTPS kullanın; API'yi internete doğrudan açmayın. PostgreSQL ve Redis portlarını genel internete açmayın. CORS'u yalnızca izin verilen istemcilere kısıtlayın. Gerçek çok kullanıcılı dağıtım öncesinde kullanıcı kimlik doğrulaması, rol/izin sistemi, denetim kayıtları, hız sınırı ve secret rotasyonu eklenmelidir. `.env` dosyasını GitHub'a yüklemeyin.
