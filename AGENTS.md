# AGENTS.md — mhrs-otomatikrandevu

Tampermonkey userscript: MHRS'de kullanıcının seçtiği doktor/klinik için tarih aralığında randevu açılınca bildirir; opsiyonel olarak otomatik almayı dener.

## Mimari (doğrulanmış)
- Tek kaynak userscript: `mhrs-otomatikrandevu.user.js` (derleme yok, bağımlılık yok).
- Opsiyonel Android APK sarmalayıcı (`android/`): Native WebView + `ForegroundService` (`TrackerService`) + `PARTIAL_WAKE_LOCK` ile ekran kapalı/arka planda çalışma. `mhrs-otomatikrandevu.user.js` dosyasını derleme sırasında otomatik `assets/` içine kopyalar ve `AndroidBridge` ile yerel bildirim/servis bağlantısı kurar.
- Üst kısım: saf mantık (`extractSlots`, `filterSlots`, `randInt`, `todayISO`, `parseNtfyTopic`). Node'da `require` edilince yalnızca bunlar export edilir, UI kurulmaz.
- Alt kısım: Shadow DOM panel, kontrol döngüsü (`cycle`), captcha/oturum/hız sınırı tespiti (`detectBlock`), opsiyonel `ntfy.sh` telefon bildirimi (`sendNtfy`, `@grant GM_xmlhttpRequest` + `@connect ntfy.sh`), otomatik alma (`tryBook`).
- Ayarlar `GM_getValue/GM_setValue` ile `cfg` anahtarında JSON saklanır.
- MHRS DOM seçicileri **doğrulanmadı**; metin tabanlı bulma + kullanıcının "alan seç" ile kaydettiği CSS yolu kullanılır.

## Kurallar
- Kullanıcı kimlik bilgisine (TC/şifre) dokunma, loglama, saklama.
- Captcha/güvenlik doğrulamasını aşmaya çalışma; algılayınca dur ve bildir.
- Otomatik alma varsayılan kapalı kalmalı (kapalıyken sadece bildirim + alarm verir).
- Kontrol aralığı alt sınırı 30 sn; sabit aralık kullanma (jitter + backoff).
- Dış servise veri gönderen özellik (ör. ntfy/Telegram) eklemeden önce kullanıcıya sor.
- Yeni davranış/ayar eklenirse `@version` artır (Tampermonkey yalnızca artışta günceller).
- Bu proje Google Play'de yayınlanmıyor; sürümlerde ayrıca Google Play (`<tr-TR>`/`<en-US>`) sürüm notu üretme.

## Doğrulama
- `node --check mhrs-otomatikrandevu.user.js`
- `node test/logic.test.js`
- Gerçek MHRS üzerinde elle test gerekli (otomatik test yok).
