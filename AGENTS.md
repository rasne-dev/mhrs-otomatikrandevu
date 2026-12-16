# AGENTS.md — mhrs-otomatikrandevu

Tampermonkey userscript: MHRS'de kullanıcının seçtiği doktor/klinik için tarih aralığında randevu açılınca bildirir; opsiyonel olarak otomatik almayı dener.

## Mimari (doğrulanmış)
- Tek kaynak userscript: `mhrs-otomatikrandevu.user.js` (derleme yok, bağımlılık yok).
- Opsiyonel Android APK sarmalayıcı (`android/`): Native WebView (`MutableContextWrapper` + `WebHolder`) + `ForegroundService` (`TrackerService`, 12s yenilenen `PARTIAL_WAKE_LOCK`, Sessiz/Rahatsız Etme uyumlu bildirim) + `AlarmManager` (`TickReceiver` ile Doze-dayanıklı takip ve zamanlayıcı uyandırması) + `ConnectivityManager.NetworkCallback` (ağ geçişi kurtarma) + `ApkFileProvider` ile uygulama içi APK güncelleme + anahtarlı JS köprüsü (shim `window.__mhrsBridge` / `GM_*` üzerinden çağırır; iframe'ler ham `AndroidBridge`'i kullanamaz) + MHRS / e-Devlet dışı dokunulan bağlantılar dış tarayıcıda açılır + cihaz temasına otomatik uyumlu karanlık mod. `mhrs-otomatikrandevu.user.js` derleme sırasında otomatik `assets/` içine kopyalanır.
- Üst kısım: saf mantık (`extractSlots`, `filterSlots`, `randInt`, `todayISO`, `parseNtfyTopic`, `isNoResultText`, `isAltHospitalText`, `stripAltHospitalText`, `isRateLimitText`, `isBookingInfoText`, `isSlotGoneText`, `workScheduleState`, `dailyQuotaState`, `nextCheckDelayMs`, `rateLimitCooldownMs`, `resolveProfileDates`, `shuffleIndices`). Node'da `require` edilince yalnızca bunlar export edilir, UI kurulmaz.
- Alt kısım: Shadow DOM panel (sağ kenar kulakçıkta canlı sayaç, dışarı dokununca gizleme, açılır `Kayıtlar` son 100 kayıt (kalıcı), kayıtlı profiller + göreli tarih, otomatik zamanlayıcı), kontrol döngüsü (`cycle`, ana sayfadan `MENÜ -> Favorilerim` otomatik dönüş; Favoriler listesi "Veri Yok" iken 15 sn bekleme, art arda boşsa 10 dk'da en fazla bir sayfa yenileme), MHRS pencere yönetimi (`RND4023`, `RND4003`, `RND4002`, `RNDS1000` kademeli dinlenme, `RNDEAH`, `RND5003` elle-onay kalkanı, `RND3029` otomatik devam), opsiyonel `ntfy.sh` bildirimi, otomatik alma (`tryBook` — çoklu doktor, mavi slot önceliği, 3 dk manuel bekleme sonrası otomatik devam).
- Sürüm betiği: `release.bat` (`--dry-run` destekli; 0–9 ondalık devir, `versionCode` artışı, `node --check`, `node test/logic.test.js`, `gradle assembleRelease` → `dist\mhrs-otomatikrandevu.user.js` ve `dist\mhrs-takipci.apk`).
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
- Dağıtım: GitHub Releases (`vX.Y.Z` etiketi; varlıklar `dist\mhrs-otomatikrandevu.user.js` ve `dist\mhrs-takipci.apk`). APK 0.6.3'ten itibaren release imzalı: `android/key.properties` + `android/keystore/mhrs-release.jks` (git dışı; yedeği Google Drive `PROJELER 🔒/mhrs-otomatikrandevu`). Bunlar yoksa `release.bat` durur. Anahtar kaybolursa kullanıcılar güncelleyemez; asla yeniden üretme, yedekten geri yükle.
- README iki dilli: `README.md` (İngilizce) + `README.tr.md` (Türkçe), karşılıklı bağlantılı.

## Doğrulama
- `node --check mhrs-otomatikrandevu.user.js`
- `node test/logic.test.js`
- Android: `android/` içinde `gradle assembleRelease --no-daemon --console=plain` (veya `.\release.bat --dry-run`)
- Gerçek MHRS üzerinde elle test gerekli.
