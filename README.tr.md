# MHRS Randevu Takipçisi

[English](README.md) | **Türkçe**

MHRS'de sürekli gittiğin doktor/klinik için belirlediğin tarih aralığında randevu açılırsa bildirim verir; istersen telefonuna ücretsiz bildirim (`ntfy.sh`) gönderir ve opsiyonel olarak otomatik almayı dener.

> **Uyarı:** Bu proje yalnızca **test ve kişisel takip amaçlıdır**. MHRS'nin kendi alarm sistemi ileri bir tarihte randevu göründüğünde kurulamadığı için, sürekli gittiğiniz kendi doktorunuzda yakın tarihte iptal/boşluk açılırsa haberdar olabilmeniz amacıyla hazırlanmıştır. Toplu veya kötüye kullanıma yönelik değildir; kullanım sorumluluğu kullanıcıya aittir.
>
> **Durum:** Gerçek MHRS üzerinde aktif olarak test ediliyor. İlk kullanımda "Otomatik al" kapalıyken denemen önerilir.

## Kurulum (Adım Adım Tampermonkey)

### Bilgisayar (Chrome / Edge / Brave / Firefox)
1. **Tampermonkey eklentisini kur:** Tarayıcı eklenti mağazasından **Tampermonkey** kur.
2. **Kullanıcı betiklerine izin ver (Chrome / Edge / Brave):**
   - Tarayıcıda `chrome://extensions` (Edge'de `edge://extensions`) sayfasını aç.
   - Sağ üstten **Geliştirici modu**nu aç **veya** Tampermonkey → **Ayrıntılar** bölümünden **Kullanıcı betiklerine izin ver (Allow User Scripts)** seçeneğini etkinleştir.
3. **Betiği yükle (iki yoldan biri):**
   - **Tek tıkla (önerilen):** Son sürüm bağlantısını aç: [mhrs-otomatikrandevu.user.js](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-otomatikrandevu.user.js) (veya [Releases](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases) sayfası); Tampermonkey kurulum ekranı açılınca **Yükle / Güncelle** butonuna bas.
   - **Elle:** Tampermonkey simgesi → **Yeni betik oluştur** → varsayılan içeriği silip `mhrs-otomatikrandevu.user.js` içeriğini yapıştır → `Ctrl+S` ile kaydet.
4. **Doğrula:** `mhrs.gov.tr` adresini açtığında (veya güncellediysen sekmeyi yenilediğinde) sağ kenarda **MHRS Takipçi** görünmelidir.

### Telefon (Android — Uygulama APK, Ekran Kapalı / Arka Plan Destekli)
Firefox veya Tampermonkey kurmadan doğrudan Android uygulaması olarak kullanabilirsin:
1. Son sürümden [mhrs-takipci.apk](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-takipci.apk) dosyasını indirip kur (Android "Bilinmeyen kaynaklar" izni isterse onayla). *0.6.2 veya daha eski bir sürüm kuruluysa bir kez kaldırıp yeniden kur; sonraki güncellemeler normal çalışır.*
2. Uygulamayı açınca bildirim iznine **İzin ver** de ve üst bardaki **Pil İzni** butonuna 1 kez basıp pil optimizasyonundan muaf tut.
3. Uygulama içinde `mhrs.gov.tr/vatandas` açılır; giriş yapıp **Favoriler** ekranında panelden **+ Favori / Ara butonu ekle** → **▶ Takibi Başlat** de.
4. Takip başladığında üstte kalıcı bildirim (`MHRS Takipçi aktif`) görünür; uygulamayı arka plana atsan veya ekranı kapatsan bile kontrol sürer. Uygun randevu açılınca **4 sn sesli alarm** + titreşimli Android bildirimi gelir.
5. Üst yeşil çubuktaki **`⋮` menüden** güncelleme kontrolü yapabilir (yeni sürüm çıkınca üstteki şeritten doğrudan uygulama içi indirip kurabilirsin), **Bildirim & Alarm testi** çalıştırabilir veya pil/uygulama ayarlarına tek tıkla gidebilirsin. *(Akıllı saat kullanıyorsan — ör. Huawei Sağlık — saat uygulamasının Bildirimler listesinden "MHRS Takipçi"yi açmayı unutma. İsteğe bağlı konum izni yalnızca `mhrs.gov.tr` için verilir.)*

### Telefon (Android — Firefox + Tampermonkey)
> Android Chrome ve Brave eklenti desteklemez; **Firefox** (veya Microsoft Edge) gerekir.
1. Google Play Store'dan **Firefox** kur.
2. Firefox `⋮` menü → **Eklentiler** → **Tampermonkey** kur.
3. Firefox içinde şu linki açıp **Yükle / Güncelle** de: [mhrs-otomatikrandevu.user.js](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-otomatikrandevu.user.js)
4. `mhrs.gov.tr`'ye gir. Panel mobilde sağ kenarda küçük bir **`● ◀`** kulakçığı olarak başlar; tek dokunuşla açıp `▶` ile tekrar gizleyebilirsin. *(Not: Telefonda arka planda sekmeler uyutulduğu için takip sırasında ekran ve Firefox açık kalmalıdır.)*

## Önerilen Ayarlar ve Kullanım

1. `mhrs.gov.tr`'ye kendin giriş yap.
   - **Favoriler ve Profiller:** Takip etmek istediğin doktorları/klinikleri **Favoriler**'e ekle, Favoriler ekranında **"+ Favori / Ara butonu ekle"** ile istediğin kartların mavi **"Randevu Al"** butonlarını ekle (birden fazla eklersen her turda karışık sırayla kontrol eder). Farklı bölüm/doktor gruplarını **Profil seç / Kaydet** ile kaydedip tek dokunuşla değiştirebilirsin.
   - **Genel Arama (tek bölüm/doktor):** Filtreleri seçip takip listesi boşken doğrudan **▶ Takibi Başlat** diyebilirsin (otomatik `"Randevu Ara"` butonunu bulur ve geri dönünce filtreler korunur).
   - Yalnızca doktor favorisinde açılan **"Hekimler"** seçim penceresini, **"Alternatif Hastaneler" (`RND4003`)**, **"Semt Polikliniği / Ek Bina" (`RND4002`)** bilgi pencerelerini ve *"bulunamamıştır" (`RND4023`)* penceresini script kendisi geçer/kapatır.
2. **Tarih Aralığı:** Randevu aradığın başlangıç–bitiş tarihini seç (**Yarına kadar**, **3 gün**, **5 gün**, **7 gün** kısayolları var).
3. **Otomatik al (deneysel / test aşamasında):**
   - **Kapalıyken (varsayılan):** Gerçek müsait tarih/saat doğrulandığında hastane adı, tarih ve saat bilgisiyle bildirim + uyarı verir (Sessiz / Rahatsız Etme modunda yalnızca titreşimle). Android bildirimindeki **Randevuyu Al** veya **Aramaya Devam Et** butonlarıyla uygulamayı açmadan karar verebilirsin; 3 dk içinde işlem yapılmazsa aramaya otomatik devam eder. **Aramaya Devam Et** dediğin randevu (aynı tarih, saat, hastane ve hekim) sonraki aramalarda tekrar bildirilmez; listeyi **Gelişmiş Ayarlar → Atlanan randevu → Sıfırla** ile temizleyebilirsin.
   - **Açıkken:** Uygun boşluk bulduğunda **Gelişmiş Ayarlar**'daki bekleme süresi (`0–15 sn`, varsayılan `3 sn`) kadar bekleyip mavi müsait saati ve `Randevu Onayla` adımını dener *(deneysel özellik — sonucu MHRS'de "Randevularım"dan kontrol et)*.
   - `RNDEAH` bilgilendirmesini otomatik geçer; randevu kapılırsa (`RND3029` veya uzak tarihe düşme) otomatik devam eder; mevcut/çakışan randevu (`RND5003` / iptal sorusu) çıkarsa eski randevunu korumak için durup elle onay ister.
4. **Gelişmiş Ayarlar (isteğe bağlı, açılır-kapanır):**
   - **Randevu saati:** Sadece belirli saat aralığındaki randevuları filtreler.
   - **Zamanlayıcı (Baş./Bit.):** Belirlenen saat aralığında (`19:00–09:00` kısayolu var) 30 dk önce hatırlatma bildirimi gönderir, başlangıç saatinde otomatik başlatır (zaten açıksa ellemez) ve bitiş saatinde otomatik durdurur. Elle başlat/durdur her zaman bağımsız çalışır. *(Android uygulamada zamanlayıcının tetiklenmesi için uygulamanın arka planda açık kalması gerekir.)*
   - **Kontrol aralığı (sn):** Alt sınır `30` sn'dir; varsayılan **60–120 sn** ile başlar. MHRS `RNDS1000` sorgu kısıtlamasına takılmamak için her **12–18 kontrolde** 6–10 dk otomatik dinlenme molası verir ve uzun süreli kesintisiz takipte aralığı kademeli genişletir (20+ kontrolde `2x`, 45+ kontrolde `3x`, 80+ kontrolde `4x`).
   - **Günlük limit:** Varsayılan **200 kontrol/gün**; dolunca gece yarısına kadar bekleyip ertesi gün otomatik sıfırlanır (`0` girilirse sınırsız). Güncelleme yapınca sayaç sıfırlanmaz.
   - **Sonuç alanı seç / `ntfy` kanalı:** İsteğe bağlı alan daraltma ve uzaktan telefon bildirimi.
5. **▶ Takibi Başlat:** Tarayıcı bildirim izni sorulursa **İzin ver** de. Uygun randevu açıldığında bildirim + sesli alarm gelir.

## Telefona Ücretsiz Bildirim (ntfy.sh)

Ek hesap veya ücret gerekmez:

1. Telefona ücretsiz **ntfy** uygulamasını kur (Android / iOS).
2. Uygulamada `+` butonuna bas ve **tahmin edilmesi zor** bir kanal adı oluştur (ör. `mhrs-takip-9x4k2`).
3. MHRS'deki panelde **ntfy kanalı** kutusuna aynı kanal adını yaz ve **Test** butonuna bas.
4. İlk gönderimde Tampermonkey `ntfy.sh` bağlantısı için onay sorarsa **Her zaman izin ver** de. Telefonuna test bildirimi geldiyse hazırsın.

> **Gizlilik:** `ntfy.sh` kanalına yalnızca bulunan randevu tarih/saat bilgisi veya takip durdurma uyarısı gönderilir; TC kimlik numarası, ad-soyad veya MHRS oturum bilgisi **asla** gönderilmez.

## Sınırlar
- Captcha, oturum düşmesi veya hız sınırı mesajında durur; aşmaya çalışmaz.
- İnternet kesildiğinde boş tıklama yapmaz; bağlantı geri geldiğinde otomatik devam eder.
- Bağlantı yavaşsa Favoriler listesinin yüklenmesini bekler; liste hiç gelmezse sayfayı kendisi yeniler.
- Tarayıcı (Tampermonkey) kullanımında sekme açık kalmalı (ekran kapalı/arka planda çalışma için Android APK kullanılır).
- Otomatik alma sonucunu MHRS'de "Randevularım"dan kontrol et.
