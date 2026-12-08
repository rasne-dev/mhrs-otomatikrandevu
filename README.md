# MHRS Randevu Takipçisi

MHRS'de sürekli gittiğin doktor/klinik için belirlediğin tarih aralığında randevu açılırsa bildirim verir; istersen telefonuna ücretsiz bildirim (`ntfy.sh`) gönderir ve opsiyonel olarak otomatik almayı dener.

> **Uyarı:** Bu proje yalnızca **test ve kişisel takip amaçlıdır**. MHRS'nin kendi alarm sistemi ileri bir tarihte randevu göründüğünde kurulamadığı için, sürekli gittiğiniz kendi doktorunuzda yakın tarihte iptal/boşluk açılırsa haberdar olabilmeniz amacıyla hazırlanmıştır. Toplu veya kötüye kullanıma yönelik değildir; kullanım sorumluluğu kullanıcıya aittir.
>
> **Durum: 0.2.6 — gerçek MHRS üzerinde test ediliyor.** Önce "Deneme modu" ile dene.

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

1. `mhrs.gov.tr`'ye kendin giriş yap. **En sorunsuz yöntem:** Takip etmek istediğin doktoru/kliniği MHRS'de **Favoriler**'e ekle, **Favoriler** ekranını aç ve paneldeki **"Ara butonu seç"** ile takip etmek istediğin kartın mavi **"Randevu Al"** butonunu işaretle. (Yalnızca doktor favorisinde açılan **"Hekimler"** seçim penceresini ve randevu bulunamadığında açılan *"bulunamamıştır / RND4023"* penceresini script kendisi geçer/kapatır ve geri okuna basarak Favoriler ekranına döner. Normal "Randevu Ara" formunda da çalışabilir, ancak geri dönüldüğünde MHRS filtreleri sıfırlarsa sonraki kontrollerde tekrar arama yapamaz; bu yüzden **Favoriler** önerilir.)
2. **Başlangıç / Bitiş tarihi ve saat aralığı:** Randevu aradığın tarih aralığını (**Yarına kadar**, **3 gün**, **5 gün**, **7 gün** kısayolları var) ve istersen saat aralığını seç.
3. **Kontrol aralığı (sn):** Alt sınır `30` sn'dir. Hesap kısıtlaması yaşamamak için varsayılan **45 – 120 sn** aralığında bırakman önerilir.
4. **Sonuç alanı seç / Ara butonu seç:** Gerekirse tıklayıp sayfadaki ilgili alanı/butonu işaretle. Yanlış seçersen yanındaki `×` butonuyla varsayılana döndürebilirsin.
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
