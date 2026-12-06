# MHRS Randevu Takipçisi

MHRS'de sürekli gittiğin doktor/klinik için belirlediğin tarih aralığında randevu açılırsa bildirim verir; istersen otomatik almayı dener.

> **Uyarı:** Bu proje yalnızca **test ve kişisel takip amaçlıdır**. MHRS'nin kendi alarm sistemi ileri bir tarihte randevu göründüğünde kurulamadığı için, sürekli gittiğiniz kendi doktorunuzda yakın tarihte iptal/boşluk açılırsa haberdar olabilmeniz amacıyla hazırlanmıştır. Toplu veya kötüye kullanıma yönelik değildir; kullanım sorumluluğu kullanıcıya aittir.
>
> **Durum: 0.1.1 — gerçek MHRS üzerinde henüz test edilmedi.** Önce "Deneme modu" ile dene.

## Kurulum
1. Tampermonkey kur.
2. `mhrs-otomatikrandevu.user.js` dosyasını Tampermonkey'e ekle.

## Kullanım
1. mhrs.gov.tr'ye kendin giriş yap; doktor/klinik aramasını kendin yap (Ara butonunun ve sonuçların göründüğü sayfada kal).
2. Sağ alttaki panelde tarih aralığını gir ("Önümüzdeki 7 gün" kısayolu var).
3. Gerekirse "Sonuç alanı seç" ve "Ara butonu seç" ile sayfada ilgili yerlere tıkla.
4. **Başlat.** Uygun slot çıkınca bildirim + alarm gelir ve script durur.
5. Otomatik alma: "Otomatik al" işaretle. Deneme modu açıkken tıklama yapmaz, hangi elemana tıklayacağını gösterir. Gerçek modda 8 sn iptal süresi vardır.

## Sınırlar
- Captcha, oturum düşmesi veya hız sınırı mesajında durur; aşmaya çalışmaz.
- Sekme açık kalmalı (ayrı pencere önerilir, simge durumuna küçültme zamanlayıcıyı yavaşlatır).
- Sayfa yenilenirse takip sürer, ancak alarm sesi için bir kez daha Başlat'a basman gerekir.
- Otomatik alma sonucunu MHRS'de "Randevularım"dan kontrol et.
