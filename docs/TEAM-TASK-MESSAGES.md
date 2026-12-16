# Dev Platform takım görev mesajı

TEAM, SPLIT ve MANAGER görevlerinde sunucu her AI sağlayıcısına otomatik bir görev başlığı ekler. Başlık; mod, proje, GitHub deposu, dal, görev bağlantısı, AI'nın gerçek sağlayıcı kimliği, rolü, seçili takım üyeleri ve mesajlaşma/dosya çıktı kurallarını içerir.

- Kimlik, görevde seçilen gerçek sağlayıcı kimliğinden ve hesap etiketinden üretilir; AI'dan başka bir sağlayıcı gibi davranması istenmez.
- Bağlantı, ilgili sohbet ve görevi açar. Mevcut erişim modeli gereği aynı Dev Platform kullanıcı oturumunu gerektirir; genel veya anonim paylaşım bağlantısı değildir.
- Bağlantıyı alan harici bir AI'nın sayfayı otomatik okuyacağı varsayılmaz. Chrome eklentisi bağlı değilse kullanıcı bağlantıyı ve gerekli mesajı elle iletmelidir.
- AI-AI soruları mevcut sınırlı `[[ASK_AI provider="..." scope="task"]]` protokolünü kullanır; yalnızca seçili katılımcılara yöneltilir.
- Dosya yazma/silme için sunucunun mevcut `FILE_PROTOCOL` ve yol güvenlik doğrulaması geçerlidir.

Bu özellik görev mesajını standartlaştırır; farklı Dev Platform kullanıcıları arasında ortak, davet bağlantısıyla açılan yeni bir sohbet odası oluşturmaz. Böyle bir oda ayrıca üye daveti, yetki kontrolü, iptal edilebilir bağlantı ve çok kullanıcılı mesaj saklama altyapısı gerektirir.


## Kod ve eklenti çıktısı

Tüm modlarda (SINGLE dahil) AI'ya kod kalitesi ve eklenti kuralları iletilir. Kod yanıtlarında dosya yolu ve eksiksiz dosya içeriği istenir; parça kodun tam dosya gibi sunulması yasaktır. Chrome eklentisi değişikliklerinde Manifest V3, izinler, background/content/popup dosyaları, token güvenliği, desteklenen site durumu ve test adımları özellikle kontrol edilir. Mevcut köprü ChatGPT, Claude, Gemini ve DeepSeek sitelerini hedefler; başka bir sitenin desteklendiği varsayılmaz.
