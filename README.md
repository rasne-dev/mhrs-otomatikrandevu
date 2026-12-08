# MHRS Randevu Takipçisi

MHRS'de sürekli gittiğin doktor/klinik için belirlediğin tarih aralığında randevu açılırsa bildirim verir; istersen telefonuna ücretsiz bildirim (`ntfy.sh`) gönderir ve opsiyonel olarak otomatik almayı dener.

> **Uyarı:** Bu proje yalnızca **test ve kişisel takip amaçlıdır**. MHRS'nin kendi alarm sistemi ileri bir tarihte randevu göründüğünde kurulamadığı için, sürekli gittiğiniz kendi doktorunuzda yakın tarihte iptal/boşluk açılırsa haberdar olabilmeniz amacıyla hazırlanmıştır. Toplu veya kötüye kullanıma yönelik değildir; kullanım sorumluluğu kullanıcıya aittir.
>
> **Durum: 0.2.7 — gerçek MHRS üzerinde test ediliyor.** Önce "Deneme modu" ile dene.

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
1. Son sürümden [mhrs-takipci.apk](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-takipci.apk) dosyasını indirip kur (Android "Bilinmeyen kaynaklar" izni isterse onayla).
2. Uygulamayı açınca bildirim iznine **İzin ver** de ve üst bardaki **Pil İzni** butonuna 1 kez basıp pil optimizasyonundan muaf tut.
3. Uygulama içinde `mhrs.gov.tr/vatandas` açılır; giriş yapıp **Favoriler** ekranında panelden **Ara butonu seç** → **Başlat** de.
4. Takip başladığında üstte kalıcı bildirim (`MHRS Takipçi aktif`) görünür; uygulamayı arka plana atsan veya ekranı kapatsan bile kontrol sürer ve randevu açılınca sesli/titreşimli Android bildirimi gelir.

### Telefon (Android — Firefox + Tampermonkey)
> Android Chrome ve Brave eklenti desteklemez; **Firefox** (veya Microsoft Edge) gerekir.
1. Google Play Store'dan **Firefox** kur.
2. Firefox `⋮` menü → **Eklentiler** → **Tampermonkey** kur.
3. Firefox içinde şu linki açıp **Yükle / Güncelle** de: [mhrs-otomatikrandevu.user.js](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-otomatikrandevu.user.js)
4. `mhrs.gov.tr`'ye gir. Panel mobilde sağ kenarda küçük bir **`● ◀`** kulakçığı olarak başlar; tek dokunuşla açıp `▶` ile tekrar gizleyebilirsin. *(Not: Telefonda arka planda sekmeler uyutulduğu için takip sırasında ekran ve Firefox açık kalmalıdır.)*

## Önerilen Ayarlar ve Kullanım

1. `mhrs.gov.tr`'ye kendin giriş yap.
   - **Favoriler (tek veya çoklu bölüm/doktor):** Takip etmek istediğin doktorları/klinikleri **Favoriler**'e ekle, Favoriler ekranında **"Ara butonu ekle"** ile istediğin kartların mavi **"Randevu Al"** butonlarını ekle (birden fazla eklersen sırayla kontrol eder).
   - **Genel Arama (tek bölüm/doktor):** Filtreleri seçip favori listesi boşken doğrudan **Başlat** diyebilirsin (otomatik `"Randevu Ara"` butonunu bulur ve geri dönünce filtreler korunur).
   - Yalnızca doktor favorisinde açılan **"Hekimler"** seçim penceresini, **"Alternatif Hastaneler" (`RND4003`)** bilgi penceresini ve *"bulunamamıştır" (`RND4023`)* penceresini script kendisi geçer/kapatır.
2. **Tarih, saat ve çalışma penceresi:** Randevu aradığın tarih aralığını (**Yarına kadar**, **3 gün**, **5 gün**, **7 gün**), isteğe bağlı randevu saat aralığını ve isteğe bağlı **Çalışma** saat penceresini (`19:00–09:00` kısayolu var, boş bırakılırsa 7/24) seç.
3. **Kontrol aralığı (sn):** Alt sınır `30` sn'dir. Hesap kısıtlaması yaşamamak için varsayılan **45 – 120 sn** aralığında bırakman önerilir.
4. **Sonuç alanı seç / Ara butonu ekle:** Favoriler ekranında **"Ara butonu ekle"** ile bir veya birden fazla doktor/bölüm kartının mavi **"Randevu Al"** butonunu ekleyebilirsin (birden fazla eklersen sırayla kontrol eder). Tek tek `×` ile veya **Temizle** ile sıfırlayabilirsin.
5. **Otomatik al & Deneme modu:**
   - Sadece bildirim almak için **Otomatik al** kapalı kalsın (önerilen).
   - Otomatik almayı deneyeceksen önce **Deneme modu** açıkken test et (tıklama yapmadan hangi elemanı seçeceğini gösterir). Gerçek modda 8 sn iptal süresi vardır.
6. **Başlat:** Tarayıcı bildirim izni sorulursa **İzin ver** de. Uygun randevu açıldığında bildirim + sesli alarm (ve ayarlıysa telefon bildirimi) gelir ve takip durur.

## Telefona Ücretsiz Bildirim (ntfy.sh)

Ek hesap veya ücret gerekmez:

1. Telefona ücretsiz **ntfy** uygulamasını kur (Android / iOS).
2. Uygulamada `+` butonuna bas ve **tahmin edilmesi zor** bir kanal adı oluştur (ör. `mhrs-takip-9x4k2`).
3. MHRS'deki panelde **ntfy kanalı** kutusuna aynı kanal adını yaz ve **Test** butonuna bas.
4. İlk gönderimde Tampermonkey `ntfy.sh` bağlantısı için onay sorarsa **Her zaman izin ver** de. Telefonuna test bildirimi geldiyse hazırsın.

> **Gizlilik:** `ntfy.sh` kanalına yalnızca bulunan randevu tarih/saat bilgisi veya takip durdurma uyarısı gönderilir; TC kimlik numarası, ad-soyad veya MHRS oturum bilgisi **asla** gönderilmez.

## Sınırlar
- Captcha, oturum düşmesi veya hız sınırı mesajında durur; aşmaya çalışmaz.
- Sekme açık kalmalı (ayrı pencere önerilir, simge durumuna küçültme zamanlayıcıyı yavaşlatır).
- Sayfa yenilenirse takip sürer, ancak alarm sesi için bir kez daha Başlat'a basman gerekir.
- Otomatik alma sonucunu MHRS'de "Randevularım"dan kontrol et.
