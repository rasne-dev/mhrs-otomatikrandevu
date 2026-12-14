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
| 0.1–0.3 | Panel, tarih aralığı, bildirim + alarm, captcha/oturum/hız sınırı durdurma, `ntfy.sh` | Tamamlandı |
| 0.4–0.5 | Çoklu doktor/profil, günlük limit, zamanlayıcı, Android APK (arka plan servisi), otomatik alma akışı | Tamamlandı |
| 0.6.x | Atlanan randevular, bildirimden karar verme, `RNDS1000` dinlenmesi, ağ kesintisi kurtarma | Gerçek MHRS'de test ediliyor |

## Riskler
- MHRS arayüzü değişirse tarih okuma/buton bulma bozulabilir (seçiciler hâlâ tahmini).
- Arka plan sekmesinde tarayıcı zamanlayıcıları yavaşlatır; sekme ayrı pencerede açık kalmalı.
- Otomatik alma yanlış slot seçebilir; MHRS'de alınıp gidilmeyen randevuların sonuçları olabilir (kural doğrulanmadı).
- Sık sorgu hesap kısıtlamasına yol açabilir; alt sınır 30 sn, öneri 45–120 sn.
- MHRS kullanım koşullarının otomasyona bakışı doğrulanmadı.

## Açık kararlar
1. Dağıtılan APK hata ayıklama (debug) imzalı; kalıcı bir release anahtarına geçilsin mi?
