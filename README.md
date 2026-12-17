# Dev Platform

**Web + çoklu AI sağlayıcı eklentileri + canlı AI takım sohbeti + Chrome AI köprüsü + GitHub + VS Code + Unity + Minecraft.**

Dev Platform, kullanıcı mesajını seçilen AI sağlayıcısına yönlendirir; cevabı, sohbeti ve arka plandaki görevi sunucuda saklar. GitHub dosyalarını okur, AI tarafından üretilen dosya değişikliklerini doğrular ve kullanıcının GitHub hesabında yazma izni varsa seçili depoya aktarır.

> Bu depo çalışan bir başlangıç uygulaması ve entegrasyon iskeletidir; ticari ölçekte, çok sunuculu üretim sistemi olarak henüz doğrulanmamıştır. Özellikle Minecraft özel karakter modeli üretimi ve gerçek oyun içi canlı simülasyon bu sürümde tamamlanmış değildir.

## 1. Mimari

| Parça | Yol | Görevi |
|---|---|---|
| Ana sunucu ve API | `server/` | Fastify 5.12.9 tabanlı API; Google girişi, sohbetler, görev kuyruğu, GitHub OAuth ve AI yönlendirme |
| Web arayüzü | `web/` | Sohbet, dört çalışma modu, proje seçimi, görev durumu |
| Chrome eklentisi | `extension/` | ChatGPT, Claude, Gemini Web ve DeepSeek sayfalarına görev gönderip cevabı sunucuya geri taşır |
| VS Code eklentisi | `plugins/vscode/` | GitHub deposunu açar, dosya değişikliklerini senkronlar ve AI görevleri gönderir |
| Unity eklentisi | `plugins/unity/` | Seçili script'leri bağlama ekler; AI dosyalarını Unity projesine uygular |
| Minecraft üreticisi | `plugins/minecraft/` | Veri/kaynak paketi, blok, eşya, zırh, yapı, harita ve önizleme üretir |
| Masaüstü uygulaması | `apps/desktop/` | Aynı Dev Platform web uygulamasını Electron penceresinde açar |

`apps/server`, `apps/worker`, `apps/chrome-extension` ve `integrations/` klasörleri önceki deneme/örnek bağlantılarıdır. Ana çalışan sistemin sunucusu `server/`, Chrome eklentisi `extension/`, VS Code bağlantısı `plugins/vscode/` yoludur.

## 2. Dört AI çalışma modu

1. **Tekli:** Seçilen tek AI görevi yapar.
2. **Birlikte:** Birden fazla AI aynı görevi ayrı ayrı yanıtlar; sunucu yanıtları birleştirir.
3. **Farklı görevler:** Her AI hesabına ayrı görev verilir. Her satıra sağlayıcı kartında görünen hesap adını ve ardından `:` yaz. Örnek: `ChatGPT · kişisel: UI tasarla` ve `Gemini iş: API tasarımı yap`. Sistem aynı sağlayıcının farklı hesaplarını ayrı kimliklerle yönlendirir; tam sağlayıcı kimliği de kabul edilir.
4. **Yönetici + çalışanlar:** Bir AI planı çıkarır, diğer seçilen AI'lara işler dağıtır ve sonuçları toparlar.

Görevler sunucu tarafında yürütülür. Web sayfasını, Chrome sekmesini veya Electron penceresini kapatmak işi durdurmaz. Sunucu açık kaldığı sürece görev devam eder. Görev ve sohbet verileri sunucunun kalıcı veri klasörüne yazılır; sunucu yeniden başladığında `queued/running` görevler kuyruğa alınır.

### Canlı AI takım sohbeti

- Bir görevde yönetici dahil en fazla **16 AI katılımcısı** seçilebilir. Hesap ekleme sayısı için dört hesap sınırı yoktur.
- Her AI başladığında, mesaj yazdığında, başka bir AI'ya soru gönderdiğinde, yanıt aldığında veya tamamlandığında olay akışına kaydedilir. Arayüz bu akışı yaklaşık 1,5 saniyede bir yeniler.
- Her mesaj gönderen AI'nın hesap adı ve rolünü (Yönetici / Çalışan) gösterir. Soru ve yanıt mesajlarında alıcı ile konu kapsamı (Görev / Genel) de görünür.
- Her görev akışında, kullanıcı hesabı ile oturum açıldığında aynı sohbeti ve görevi açan paylaşılabilir bağlantı vardır. Sohbet bağlantısı herkese açık anonim erişim vermez; aynı kullanıcı hesabıyla giriş gerekir.
- AI, yalnızca göreve seçilmiş başka AI katılımcılarına soru gönderebilir. Bu, özel `[[ASK_AI provider="tam-provider-kimliği" scope="task"]]soru[[/ASK_AI]]` mesaj biçimiyle çalışır. Soru sormak isteğe bağlıdır; Dev Platform soru sayısını görev başına 12 ile sınırlar.
- **AI'lar gerektiğinde birbirine soru sorabilsin** varsayılan olarak açıktır. **Görev dışı/genel sorulara da izin ver** seçeneği varsayılan olarak kapalıdır. Bu seçenek kapalıyken genel konulu mesajlar gönderilmez.
- Takım/ayrı görevler modlarında AI'lar seçtikleri takım arkadaşlarıyla haberleşebilir. Yönetici modunda yönetici planı hazırlar, çalışanlara görev dağıtır, aralarındaki soruları ve sonuçları takip eder, ardından nihai değerlendirmeyi yazar.

## 3. AI sağlayıcıları ve ücretsiz kullanım

İki bağlantı şekli vardır:

- **Sunucu API bağlantıları:** Gemini API, Groq, OpenRouter ve Mistral. İstersen sunucunun `server/.env` dosyasına ortak anahtar tanımlarsın.
- **Kişisel API hesapları:** Web panelindeki **API hesabı ekle** düğmesinden Gemini, Groq, OpenRouter, Mistral, OpenAI, DeepSeek API, xAI veya Together AI anahtarını kullanıcı hesabına bağlarsın. Aynı sağlayıcıdan birden fazla hesap eklenebilir. Anahtarlar AES-GCM ile şifrelenerek `server/data/ai-credentials.json` dosyasında tutulur; API yanıtı hiçbir zaman tarayıcıya geri göndermez.
- **Web sağlayıcıları:** ChatGPT, Claude.ai, Gemini Web ve DeepSeek. Chrome eklentisi, bağlı Chrome profilindeki oturumu kullanır. Aynı web sağlayıcısının farklı hesaplarını kullanmak için her AI hesabını ayrı bir Chrome profiline ekleyip her profil için ayrı Dev Platform Chrome bağlantı anahtarı oluştur.

Ücretsiz kullanım sınırsız veya garanti değildir. Ücretsiz API modellerinde istek/gün kotası, model erişimi ve hesap uygunluğu sağlayıcı tarafından belirlenir. Örneğin OpenRouter ücretsiz model yönlendiricisi ücretsiz modelleri seçebilir ama ücretsiz kullanım oran sınırlıdır; Gemini API ücretsiz katmanı da her proje/hesap için garanti değildir. Güncel kotaları sağlayıcının kendi panelinden kontrol et.

- OpenRouter ücretsiz modeller: https://openrouter.ai/collections/free-models
- OpenRouter Free Router: https://openrouter.ai/openrouter/free
- Groq API oran sınırları: https://console.groq.com/docs/rate-limits
- Gemini API modelleri ve kullanım koşulları: https://ai.google.dev/gemini-api/docs

Chrome köprüsü giriş sayfasını açabilir ve uygun olduğunda “Google ile devam et” düğmesini tetikleyebilir; hesap oluşturma, şifre girme, CAPTCHA veya ek güvenlik onayı kullanıcı tarafından tamamlanır. Eklenti giriş korumalarını aşmaz ve yeni Google/AI hesabı otomatik oluşturmaz. Web sitelerinin arayüzü değiştiğinde `extension/content.js` seçicilerinin güncellenmesi gerekebilir.
### Aynı AI sağlayıcısından birden fazla hesap

- Web panelinde **Chrome eklenti anahtarı** düğmesine her ayrı Chrome profili için bir kez bas; bağlantıya ayırt edici bir ad ver (ör. `ChatGPT kişisel`, `ChatGPT iş`).
- Chrome'da sağ üstteki profil simgesinden yeni bir profil oluştur. O profilde ilgili AI sitesine kendi hesabınla giriş yap, Dev Platform eklentisini yükle ve o profil için üretilen anahtarı eklentiye gir.
- Her profilin eklentisi ayrı bir imzalı bağlantı kimliği taşır. Web panelindeki **AI bağlantılarını yenile** düğmesi sonrasında aynı sağlayıcı farklı hesap adlarıyla ayrı kartlar halinde görünür ve aynı görevde birlikte seçilebilir.
- Aynı Chrome profilinde aynı siteye iki ayrı web hesabı bağlanamaz; tarayıcı çerezleri ortaktır. Bu nedenle gerçekten farklı web hesapları için ayrı Chrome profilleri gerekir. Eski, profilsiz eklenti anahtarları geriye dönük uyumluluk amacıyla tek bir eski bağlantı olarak gösterilir.
- AI sitesinde oturum açma, Google doğrulaması, CAPTCHA ve güvenlik adımları kullanıcı tarafından yapılır. Eklenti parola toplamaz, otomatik hesap açmaz ve giriş korumalarını aşmaz.

### Kullanıcı hesabı ve GitHub hesabı

Google ile giriş, Dev Platform kullanıcı hesabını oluşturur. Her kullanıcı ayrıca kendi GitHub OAuth hesabını bağlar; bir kullanıcının GitHub erişim anahtarı diğer kullanıcılarla paylaşılmaz. API anahtarları ve Chrome bağlantıları da kullanıcı kimliğine göre ayrılır. Yerel geliştirici girişi yalnızca `NODE_ENV=development` ve `ALLOW_DEV_LOGIN=1` birlikteyken kullanılmalıdır.


### AI sağlayıcı eklenti mimarisi

API sağlayıcıları `server/src/provider-plugins.ts` içindeki güvenilir sağlayıcı eklenti kayıt defterinden yüklenir. OpenAI Chat Completions protokolüyle uyumlu yeni bir servis eklemek için:
1. Sunucu tarafında yalnızca resmi HTTPS API uç noktasını ve varsayılan modelini tanımlayan bir eklenti kaydı ekle.
2. Servis kimliğini `server/src/ai-credentials.ts` içindeki `AI_PROVIDERS` listesine ve hesap kimlik doğrulama/sağlayıcı seçimi eşlemesine ekle.
3. Web arayüzündeki API sağlayıcı listesine ekle; yeni sağlayıcıyı testlerle doğrula.

Örnek eklentiler Groq, OpenRouter, Mistral, OpenAI, DeepSeek API, xAI ve Together AI'dır. Web arayüzünde API anahtarları kullanıcı bazında şifreli saklanır. Özel protokol kullanan bir AI servisi için `Provider` arayüzünü uygulayan güvenilir sunucu adaptörü gerekir. Kullanıcıdan rastgele bir API URL'si alıp sunucunun ona istek atmasına izin verilmez; bu, sunucuyu SSRF saldırılarına açabilir.

## 4. Windows'ta yerel çalıştırma

Gereksinimler:
- Windows 10/11
- Node.js 20.6 veya üzeri
- Chrome
- Git
- VS Code / Unity / Minecraft yalnızca ilgili entegrasyonu kullanacaksan

PowerShell'de depo kök dizininde:

```powershell
Copy-Item server/.env.example server/.env
notepad server/.env
pnpm install:server
pnpm dev:server
```

Sunucu varsayılan olarak `http://localhost:3000` adresinde açılır. Tarayıcıda bu adresi aç.

### Yerel sunucu güvenliği ve bağlantı izinleri

- Yerel geliştirme örneği `127.0.0.1:3000` üzerinde dinler; aynı bilgisayardan erişim için kullanılır.
- Chrome eklentisi bağlantıları için `chrome-extension://` origin'leri, web paneli için `WEB_ORIGINS` listesi kullanılır. Uzak web arayüzü kuruyorsan buraya yalnızca kendi HTTPS alan adını ekle.
- Docker Compose sunucuyu konteyner içinde `0.0.0.0` üzerinde dinletir, fakat host portunu varsayılan olarak `127.0.0.1:3000` ile sınırlar.
- Oturum ve köprü anahtarları HMAC imzalıdır. GitHub OAuth `state` değeri tek kullanımlıdır ve sunucu yeniden başlarsa eski OAuth işlemi yeniden başlatılmalıdır.
- Geliştirici girişi yalnızca `NODE_ENV=development` iken kullanılabilir; internet erişimine açık sistemde kapalı tut.

### Gerçek Google hesabıyla giriş

Dev Platform, Google Identity Services ile gerçek Google hesabından giriş yapar. Kullanıcı Google'ın kendi penceresinde hesabını seçer; sunucu Google'dan gelen imzalı ID token'ı resmi `google-auth-library` ile doğrular. E-posta alanına adres yazmak gerçek Google doğrulaması değildir ve üretim girişinde kullanılmamalıdır.

1. [Google Cloud Console](https://console.cloud.google.com/) içinde bir proje oluştur veya mevcut projeyi seç.
2. Google Auth Platform / OAuth consent screen bölümünde uygulama adını, destek e-postasını ve istenen kullanıcı tipini ayarla. Uygulama test modundaysa kullanacağın Google hesaplarını **Test users** listesine ekle.
3. Clients bölümünde **Create client → Web application** seç. Bir ad belirle.
4. **Authorized JavaScript origins** listesine uygulamanın tam origin'lerini ekle:
   - Yerel: `http://localhost:3000`
   - Yerel alternatif: `http://127.0.0.1:3000`
   - Üretim: `https://SENIN-DOMAININ`
   Buraya yol (`/auth/google`) yazılmaz; yalnızca şema, alan adı ve gerekiyorsa port yazılır.
5. Oluşturulan **Client ID** değerini sunucu ortamındaki `GOOGLE_CLIENT_ID` alanına yaz. Popup tabanlı Google Identity Services akışı için Client ID yeterlidir; bu akışta Client Secret kullanılmaz.
6. `ALLOW_DEV_LOGIN=0` bırak. İstersen kayıt olabilecek kullanıcıları `ALLOWED_EMAILS` içinde virgülle ayırarak sınırla. Boş bırakılırsa Google tarafından doğrulanmış hesaplarla kayıt mümkün olur.
7. Sunucuyu yeniden başlat ve Dev Platform'u aynı izin verdiğin origin üzerinden aç.

Örnek `server/.env`:

```env
GOOGLE_CLIENT_ID=123456789-example.apps.googleusercontent.com
ALLOW_DEV_LOGIN=0
ALLOWED_EMAILS=
```

Bu sistem Google parolanı Dev Platform'a göndermez. Google hesabını Google'ın kendi penceresinde doğrular; Dev Platform yalnızca imzalı kimlik bilgisini alır ve kendi oturumunu oluşturur. Sunucu ayrıca her giriş denemesi için tek kullanımlık nonce doğrular.

Daha önce e-posta ile oluşturulmuş bir hesabın oturumu açıksa, Google Client ID etkinleştirildiğinde yeni kullanıcı oluşturmak yerine **Google hesabını bağla** adımı çıkar. Google kimliği mevcut kullanıcıya bağlanır; sohbetler, projeler ve kullanıcıya ait kayıtlar aynı Dev Platform kullanıcı kimliğinde kalır. Google hesabı başka bir Dev Platform kullanıcısına bağlıysa bağlantı reddedilir.

Yerel geliştirme sırasında Google istemcisi henüz tanımlı değilse ve `ALLOW_DEV_LOGIN=1` ise e-posta alanı yalnızca açıkça işaretlenmiş geliştirme modu olarak görünür. Bu mod gerçek hesap doğrulaması yapmaz ve Google Client ID tanımlandığında otomatik kapanır. Üretimde kesinlikle kapalı tutulmalıdır.

## 5. GitHub hesabını bağlama

Dev Platform'daki **GitHub hesabını bağla** düğmesi, her kullanıcının kendi GitHub OAuth bağlantısını kurar. Sunucu, token'ı `server/data/github-credentials.json` içinde AES-GCM ile şifreli saklar; şifreleme anahtarı `SESSION_SECRET` değerinden türetilir.

GitHub OAuth App oluştururken:
- Homepage URL: Dev Platform adresin
- Authorization callback URL: `https://SENIN-DOMAININ/auth/github/callback`
- `GITHUB_OAUTH_CLIENT_ID` ve `GITHUB_OAUTH_CLIENT_SECRET` değerlerini sunucu ortamına gir.
- `GITHUB_OAUTH_CALLBACK_URL` alanı GitHub ayarındaki callback adresiyle karakter karakter aynı olmalı.

Varsayılan `GITHUB_OAUTH_SCOPE=public_repo` yalnızca herkese açık depolar için gerekli erişimi ister. Özel depolarla çalışacaksan `repo` kapsamını seçmen gerekir; bu daha geniş izin verir. Yalnızca güvendiğin sunucuya bu erişimi ver.

Kullanıcının gerçek GitHub hesabının depo izinleri kontrol edilir. Yazma izni yoksa sistem commit atmaz; bunun yerine görüntülenebilir GitHub dosya bağlantıları sunar. Bağlantısı olmayan kullanıcı herkese açık depoları salt okunur görüntüleyebilir; özel depolar için GitHub bağlantısı gerekir.

Sadece belirli depoların kullanılmasını istiyorsan `GITHUB_ALLOWED_REPOS=chatweb2001/Dev-Platform,owner/other-repo` biçiminde bir izin listesi tanımla.

## 6. Chrome eklentisi kurulumu

1. Dev Platform web sayfasına giriş yap.
2. **Chrome eklenti anahtarı** düğmesine bas, bu Chrome profilindeki AI hesabına bir ad ver ve üretilen anahtarı kopyala. Her Chrome profili için ayrı anahtar oluştur.
3. Chrome'da `chrome://extensions` adresini aç ve Developer mode'u etkinleştir.
4. **Load unpacked** seçip depodaki `extension/` klasörünü göster.
5. Eklenti simgesinden sunucu adresini ve anahtarı gir. Yerelde `http://localhost:3000`, uzak sunucuda HTTPS adresini kullan.
6. Kullanacağın ChatGPT, Claude, Gemini ve DeepSeek seçeneklerini işaretle ve kaydet.
7. İlgili AI sayfasında oturum aç. Web arayüzünde **AI bağlantılarını yenile** düğmesine bas; bağlantılı hesaplar ayrı kartlar halinde görünür. Farklı ChatGPT/Claude/Gemini/DeepSeek hesapları için 6. adımı ayrı Chrome profillerinde tekrarla.

Eklenti anahtarı yalnızca Chrome köprüsü uç noktalarına erişir. VS Code/Unity için ayrı entegrasyon anahtarı üret. Chrome depolamasındaki anahtarı paylaşılan bilgisayarlarda kullanma.

Eklenti desteklenmeyen veya bağlı olmayan bir AI için doğrudan web sayfası bağlantısı gösterir; otomatik görev gönderimi için o siteye yönelik Chrome köprüsünün açık ve giriş yapılmış olması gerekir.

## 7. VS Code

1. VS Code'da `plugins/vscode/` klasörünü VS Code eklentisi olarak paketle.
2. İstersen `npm install -g @vscode/vsce` ardından `cd plugins/vscode; vsce package` komutuyla VSIX üret ve VS Code'a yükle.
3. Web arayüzünde **VS Code / Unity anahtarı** düğmesine bas.
4. VS Code Command Palette içinden **Dev-Platform: Hesabımı bağla** komutunu açıp anahtarı yapıştır.
5. **GitHub projesini aç** komutuyla `owner/repo` yaz. Depo yerel çalışma klasörüne indirilir.
6. Dosyaları düzenle. `devPlatform.autoPush` etkinse kaydettiğin dosyalar GitHub'a aktarılır. İstersen bu ayarı kapatıp elle aktarım komutunu kullan.

Eklenti anahtarı VS Code SecretStorage'da saklanır. GitHub işlemleri web'de bağladığın kullanıcı GitHub hesabının yetkileriyle yapılır.

## 8. Unity

Unity Package Manager > **Add package from disk** üzerinden `plugins/unity/package.json` dosyasını seç. Unity'de **Window > Dev-Platform** menüsünü aç:
- Sunucu adresini gir.
- Web arayüzünden oluşturduğun VS Code/Unity entegrasyon anahtarını gir.
- GitHub deposunu seç.
- AI sağlayıcılarını belirt.
- Seçili script'leri bağlama ekle ve görev gönder.

Üretilen dosyalar için güvenlik sınırı olarak yalnızca Unity projesindeki `Assets/` veya `Packages/` dizinlerine yazılır. Otomatik GitHub aktarımı seçeneği ayrıca etkinleştirilmelidir.

## 9. Minecraft üreticisi

Mevcut araç Java Edition için veri paketi ve kaynak paketi çıktısı üretir. Örnek tanım dosyası:

`plugins/minecraft/spec.example.json`

PowerShell'de depo kök dizininden:

```powershell
node plugins/minecraft/generate.mjs plugins/minecraft/spec.example.json out
node plugins/minecraft/test.mjs plugins/minecraft/spec.example.json out
```

Çıktı klasöründe:
- `*_datapack/`: fonksiyonlar, tarifler ve dünya/yapı işlemleri
- `*_resourcepack/`: eşya/blok/zırh dokuları ve ses dosyaları
- `preview.html`: izometrik yapı/harita önizlemesi, dokular, animasyon kareleri ve ses oynatımı

Örnek tanım; küçük/büyük arazi haritası, katmanlı dünya oluşturma, yapı komutları, özel eşya/blok dokuları, zırh, animasyonlu doku ve ses alanlarını kapsar. Üretilen paketi Minecraft'ın ilgili dünya klasörlerine kurup gerçek oyun içinde ayrıca test et.

**Bu sürümün Minecraft sınırı:** özel mob/oyuncu karakteri için tam 3D model-rig/animasyon üretimi ve canlı oyun motoru içi simülasyon henüz uygulanmış değildir. `preview.html` izometrik bir önizlemedir; gerçek Minecraft istemcisinin yerine geçmez.

## 10. Uzak sunucu / Docker

Sunucunun veri klasörü kalıcı tutulmalıdır. Önce örnek ortam dosyasını kopyala ve doldur:

```powershell
Copy-Item server/.env.example server/.env
notepad server/.env
docker compose up -d --build
docker compose logs -f
```

Compose servisi `127.0.0.1:3000` üzerinde dinler; genel internete doğrudan açılmaz. Uzak cihazlardan erişmek için alan adı, HTTPS ve ters proxy (Caddy/Nginx) kur. Google OAuth origin ve GitHub callback ayarlarında HTTPS alan adını kullan. Veriler `dev_platform_data` Docker volume içinde kalır.

### Veri ve ölçek sınırları

Bu başlangıç sürümünde sohbet/görev kayıtları JSON dosyasında, görev kuyruğu tek Node.js sunucu sürecindedir. Docker volume ile tek sunucuda kalıcıdır ve yeniden başlatmada tamamlanmamış görevler yeniden kuyruğa alınır. Birden fazla sunucu örneği, yüksek eşzamanlı kullanıcı sayısı veya yüksek güvenilirlik hedefi için JSON depo ve bellek kuyruğu PostgreSQL + kalıcı Redis/BullMQ altyapısına taşınmalıdır.

## 11. Güvenlik notları

- `server/.env` dosyasını Git'e ekleme; `.dockerignore` Docker imajına kopyalanmasını engeller.
- `SESSION_SECRET` sabit ve güçlü olmalı. Boş bırakılırsa `server/data/secret.key` otomatik üretilir; veri volume'unu koru. Secret değişirse şifrelenmiş GitHub token'ları çözülemez ve hesapların yeniden bağlanması gerekir.
- İnternet üzerinden daima HTTPS kullan.
- GitHub OAuth izin kapsamını ihtiyacın olan en düşük seviyede tut.
- AI'nın ürettiği dosya yolları, gizli anahtar dosyaları ve sistem dizinlerine yazmayı engelleyen sunucu doğrulamasından geçer.
- Otomatik commit ve otomatik VS Code senkronizasyonunu yalnızca güvendiğin depolarda aç.
- Eklenti, AI web sitelerinin arayüz seçicilerine bağlıdır; site güncellemeleri sonrası manuel bakım gerekebilir.

## Durum

Ana web/Chrome/GitHub/VS Code/Unity/Minecraft başlangıç parçaları depoda bulunur. Bu commit serisinde kullanıcı başına GitHub OAuth, şifreli token saklama, sunucu/masaüstü tek oturum yaklaşımı, Chrome sağlayıcı durumları ve kalıcı Docker volume yapılandırması eklendi. Gerçek Windows/Chrome/Unity/Minecraft kurulum testi bu ortamda yapılmadı; ilk çalıştırmada CI ve kullanıcı ortamındaki hatalar ayrıca giderilmelidir.
