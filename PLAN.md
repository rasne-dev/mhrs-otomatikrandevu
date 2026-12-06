# Proje Planı — MHRS Randevu Takipçisi

## Hedef
MHRS'nin kendi alarmı yalnızca "hiç randevu yoksa" çalışıyor. Hedef: sürekli gidilen doktor/klinikte, belirlenen tarih aralığında (ör. 1 hafta içinde) slot açılınca bildirim; mümkünse otomatik alma.

## Why This Approach?
- **Userscript, kullanıcının kendi oturumunda:** Giriş, token, çerez tarayıcıda zaten var; kimlik bilgisi script'e girmiyor. Ayrı bot/API istemcisine göre hem daha güvenli hem engellenme riski daha düşük.
- **Arama kullanıcıdan, izleme script'ten:** Doktor/klinik seçimini kullanıcı MHRS arayüzünde yapar, script yalnızca "Ara"ya basıp sonucu okur. MHRS'nin iç yapısını (doğrulanmamış) tahmin etmeye gerek kalmaz.
- **Metin/regex tabanlı tarih okuma + "alan seç":** Seçiciler doğrulanamadığı için kırılgan CSS yerine görünen tarihleri okur; yanlış alanı taramamak için kullanıcı sonuç alanını seçebilir.
- **Güvenli otomatik alma:** Varsayılan kapalı → açılınca deneme modu → gerçek modda 8 sn iptal penceresi, yalnızca açılan onay penceresindeki butona tıklar, bir denemeden sonra durur.

## Sürümler
| Sürüm | Kapsam | Durum |
|---|---|---|
| 0.1.0 | Panel, tarih aralığı, jitter'lı kontrol, tarayıcı bildirimi + alarm, captcha/oturum/hız sınırı durdurma, alan/buton seçici, otomatik alma (deneme modlu) | Yazıldı, gerçek MHRS'de **test edilmedi** |
| 0.2.0 | Gerçek MHRS testinden çıkan seçici/akış düzeltmeleri; saat aralığı filtresi (ör. sadece sabah) | Planlı |
| 0.3.0 | Telefona ücretsiz bildirim (`ntfy.sh`) — yalnızca tarih/saat veya durma uyarısı gider | Eklendi (kullanıcı onayıyla) |
| 0.4.0 | Birden çok doktor/profil, günlük istek tavanı, çalışma saati penceresi | Fikir |

## Riskler
- MHRS arayüzü değişirse tarih okuma/buton bulma bozulabilir (0.1.0'da seçiciler tahmini).
- Arka plan sekmesinde tarayıcı zamanlayıcıları yavaşlatır; sekme ayrı pencerede açık kalmalı.
- Otomatik alma yanlış slot seçebilir; MHRS'de alınıp gidilmeyen randevuların sonuçları olabilir (kural doğrulanmadı).
- Sık sorgu hesap kısıtlamasına yol açabilir; alt sınır 30 sn, öneri 45–120 sn.
- MHRS kullanım koşullarının otomasyona bakışı doğrulanmadı.

## Açık kararlar
1. Telefon bildirimi (0.3.0) için ntfy/Telegram kullanılsın mı?
2. Sadece bildirim mi, otomatik alma ilk testten sonra mı açılsın?
