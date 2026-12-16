// Saf mantık testleri: node test/logic.test.js
const assert = require('node:assert/strict');
const { isEmptyListText, slotSkipKey, pruneSkippedSlots, skippedTimesFor, extractSlots, filterSlots, randInt, todayISO, validISO, fmt, parseNtfyTopic, isNoResultText, isAltHospitalText, stripAltHospitalText, isRateLimitText, isAppErrorText, appErrorReloadPlan, isBookingInfoText, isSlotGoneText, extractCardSignature, nextTargetIndex, shuffleIndices, targetDisplayName, msUntilWorkWindow, workScheduleState, multiWorkScheduleState, dailyQuotaState, nextCheckDelayMs, rateLimitCooldownMs, resolveProfileDates, extractMinuteTime, timeInRange, extractHospitalName, extractDoctorName, parseExcludeTerms, matchesExcludeTerms, formatMatchNotification, isFavoritesLinkText, isMenuBtnText, computeMhrsFilterBuckets, matchMhrsFilterBucket, shouldAdvancePage } = require('../mhrs-otomatikrandevu.user.js');

// tarih biçimleri
assert.deepEqual(extractSlots('Randevu: 12.12.2026 09:30'), [{ iso: '2026-12-12', time: '09:30' }]);
assert.deepEqual(extractSlots('5/1/2027'), [{ iso: '2027-01-05', time: '' }]);
assert.deepEqual(extractSlots('12 Aralık 2026 Cumartesi 09:30'), [{ iso: '2026-12-12', time: '09:30' }]);
assert.deepEqual(extractSlots('3 Mayıs 2027'), [{ iso: '2027-05-03', time: '' }]);
// büyük harfli Türkçe aylar (İ/I dönüşümü)
assert.deepEqual(extractSlots('12 ARALIK 2026 09:30'), [{ iso: '2026-12-12', time: '09:30' }]);
assert.deepEqual(extractSlots('5 NİSAN 2027 · 3 MAYIS 2027 · 15 HAZİRAN 2027 · 20 EKİM 2026 · 10 KASIM 2026').map((s) => s.iso), [
  '2026-10-20',
  '2026-11-10',
  '2027-04-05',
  '2027-05-03',
  '2027-06-15',
]);
// geçersiz tarih ve yinelenen
assert.deepEqual(extractSlots('31.02.2026'), []);
assert.equal(extractSlots('12.12.2026 09:30 ... 12.12.2026 09:30').length, 1);
// sıralama
assert.deepEqual(extractSlots('20.12.2026 ve 10.12.2026').map((s) => s.iso), ['2026-12-10', '2026-12-20']);
// aralık filtresi (uçlar dahil)
const s = extractSlots('07.12.2026 14.12.2026 15.12.2026');
assert.deepEqual(filterSlots(s, '2026-12-07', '2026-12-14').map(fmt), ['07.12.2026', '14.12.2026']);
assert.equal(filterSlots(s, '2026-12-08', '').length, 2);
assert.equal(filterSlots(s, '', '').length, 3);
// yardımcılar
assert.equal(todayISO(7, new Date(2026, 11, 28)), '2027-01-04');
assert.equal(validISO(2026, 2, 30), null);
assert.equal(randInt(45, 120, () => 0), 45);
assert.equal(randInt(45, 120, () => 0.999999), 120);
// ntfy kanal adı ayrıştırma
assert.equal(parseNtfyTopic('mhrs-takip_123'), 'mhrs-takip_123');
assert.equal(parseNtfyTopic('  https://ntfy.sh/mhrs-gizli-9x/  '), 'mhrs-gizli-9x');
assert.equal(parseNtfyTopic('http://ntfy.sh/test_kanal'), 'test_kanal');
assert.equal(parseNtfyTopic(''), '');
assert.equal(parseNtfyTopic('geçersiz kanal!'), '');
assert.equal(parseNtfyTopic('https://baskasite.com/abc'), '');
// MHRS sonuç yok / RND4023 tespiti
assert.equal(isNoResultText('Aradığınız kriterlerde özelliklerinize uygun randevu bulunamamıştır. "Alternatif Hastaneler" sekmesinden en erken 08.12.2026 09:00 tarihine randevu alabilirsiniz. (RND4023)'), true);
assert.equal(isNoResultText('Aradığınız kriterlere uygun sonuç bulunamamıştır.'), true);
assert.equal(isNoResultText('Dr. Örnek - 12.12.2026 09:30 Randevu Al'), false);
// MHRS Alternatif Hastaneler (RND4003) ve Semt Polikliniği / Ek Bina (RND4002) tarihini yok sayma
const rnd4003 = 'Bilgi\nAradığınız kriterlerde uygun randevu bulunmaktadır.\n"Alternatif Hastaneler" sekmesinden daha erken 08.12.2026 16:05 tarihine de randevu alabilirsiniz. (RND4003)\nEn Erken Tarih\n24.12.2026 Perşembe';
assert.equal(isAltHospitalText(rnd4003), true);
assert.equal(isNoResultText(rnd4003), false);
assert.deepEqual(extractSlots(stripAltHospitalText(rnd4003)), [{ iso: '2026-12-24', time: '' }]);
const rnd4002 = 'Bilgi\nAradığınız kriterlerde uygun randevu bulunmaktadır.\n"Semt Polikliniği / Ek Bina" sekmesinden daha erken 09.12.2026 14:15 tarihine de randevu alabilirsiniz. (RND4002)\nEn Erken Tarih\n25.12.2026 Cuma';
assert.equal(isAltHospitalText(rnd4002), true);
assert.equal(isNoResultText(rnd4002), false);
assert.deepEqual(extractSlots(stripAltHospitalText(rnd4002)), [{ iso: '2026-12-25', time: '' }]);
// Sekme başlığındaki "Semt Polikliniği / Ek Bina" veya "Alternatif Hastaneler" sonuç tarihlerini silmemeli
const tabBarPage = 'Hastane\nSemt Polikliniği / Ek Bina\nAlternatif Hastaneler\nMEHMET HAN BOZKURT\nEn Erken Tarih\n10.12.2026 Perşembe';
assert.deepEqual(extractSlots(stripAltHospitalText(tabBarPage)), [{ iso: '2026-12-10', time: '' }]);
// MHRS hız sınırı / aşırı sorgulama (RNDS1000) tespiti
assert.equal(isRateLimitText('Belirli bir süre içerisinde hayatın olağan akışına aykırı bir şekilde çok fazla randevu sorgulaması yaptınız. Lütfen randevu işleminize Alo 182 hattı arayarak devam ediniz. (RNDS1000)'), true);
assert.equal(isRateLimitText('Çok fazla istek gönderildi'), true);
assert.equal(isRateLimitText('Aradığınız kriterlerde uygun randevu bulunamamıştır. (RND4023)'), false);
// MHRS hata ekranı / chunk hatası
assert.equal(isAppErrorText('Beklenmeyen hata ile karşılaşılmıştır. Yaptığınız işlemin adımları ve ekran görüntüsü ile birlikte mhrsyardim@saglik.gov.tr adresine mail atınız.'), true);
assert.equal(isAppErrorText('Loading chunk 9 failed. (timeout: https://mhrs.gov.tr/vatandas/vatandas-9-chunk.js?t=1)'), true);
assert.equal(isAppErrorText('Aradığınız kriterlerde uygun randevu bulunamamıştır. (RND4023)'), false);
assert.equal(isAppErrorText(''), false);
assert.equal(appErrorReloadPlan([], 1000000).reload, true);
assert.equal(appErrorReloadPlan([999000, 998000, 997000], 1000000).reload, true);
assert.equal(appErrorReloadPlan([999000, 998000, 997000, 996000], 1000000).reload, false);
assert.equal(appErrorReloadPlan([1, 2, 3, 4, 5], 1000000).reload, true); // eski kayıtlar sayılmaz
// saat aralığı filtresi (saat bilgisi olmayan slotlar korunur)
const ts = extractSlots('10.12.2026 08:15 · 10.12.2026 09:30 · 10.12.2026 14:00 · 11.12.2026');
assert.deepEqual(filterSlots(ts, '2026-12-10', '2026-12-11', '08:30', '12:00').map(fmt), ['10.12.2026 09:30', '11.12.2026']);
assert.deepEqual(filterSlots(ts, '2026-12-10', '2026-12-10', '09:00', '').map(fmt), ['10.12.2026 09:30', '10.12.2026 14:00']);
// favori kart imzası
assert.equal(extractCardSignature('İSTANBUL(ANADOLU)\nİç Hastalıkları (Dahiliye)\n-\nRandevu Al\nSil'), 'İSTANBUL(ANADOLU) İç Hastalıkları (Dahiliye)');
// çoklu favori sırayla kontrol yardımcıları
assert.equal(nextTargetIndex(0, 2), 1);
assert.equal(nextTargetIndex(1, 2), 0);
assert.equal(nextTargetIndex(0, 0), 0);
assert.equal(targetDisplayName({ cardText: 'İç Hastalıkları (Dahiliye)' }, 0), 'İç Hastalıkları (Dahiliye)');
assert.equal(targetDisplayName({ cardText: 'İSTANBUL ANADOLU GÖZTEPE ŞEHİR HASTANESİ PSİKİYATRİ' }, 0).endsWith('…'), true);
assert.equal(targetDisplayName({}, 1), 'Favori 2');
// çalışma saati penceresi (gündüz + gece yarısını geçen 19:50–09:00)
assert.equal(msUntilWorkWindow('', '', new Date(2026, 11, 8, 14, 0, 0)), 0);
assert.equal(msUntilWorkWindow('19:50', '09:00', new Date(2026, 11, 8, 21, 0, 0)), 0);
assert.equal(msUntilWorkWindow('19:50', '09:00', new Date(2026, 11, 8, 3, 30, 0)), 0);
assert.equal(msUntilWorkWindow('19:50', '09:00', new Date(2026, 11, 8, 19, 0, 0)), 50 * 60 * 1000);
assert.equal(msUntilWorkWindow('08:00', '18:00', new Date(2026, 11, 8, 10, 0, 0)), 0);
assert.equal(msUntilWorkWindow('08:00', '18:00', new Date(2026, 11, 8, 7, 30, 0)), 30 * 60 * 1000);
// zamanlayıcı durumu (30 dk ön uyarı, otomatik başlangıç/bitiş, gece yarısını geçen pencere)
assert.equal(workScheduleState('', '', new Date(2026, 11, 8, 14, 0, 0)).enabled, false);
const wsPre = workScheduleState('19:00', '09:00', new Date(2026, 11, 8, 18, 30, 0));
assert.equal(wsPre.enabled, true);
assert.equal(wsPre.inside, false);
assert.equal(wsPre.preWarn, true);
assert.equal(wsPre.cycleKey, '2026-12-08|19:00-09:00');
const wsStart = workScheduleState('19:00', '09:00', new Date(2026, 11, 8, 19, 2, 0));
assert.equal(wsStart.inside, true);
assert.equal(wsStart.msSinceStart, 2 * 60 * 1000);
assert.equal(wsStart.cycleKey, '2026-12-08|19:00-09:00');
const wsMidnight = workScheduleState('19:00', '09:00', new Date(2026, 11, 9, 3, 0, 0));
assert.equal(wsMidnight.inside, true);
assert.equal(wsMidnight.cycleKey, '2026-12-08|19:00-09:00');
const wsEnd = workScheduleState('19:00', '09:00', new Date(2026, 11, 9, 9, 1, 0));
assert.equal(wsEnd.inside, false);
assert.equal(wsEnd.msSinceEnd, 60 * 1000);
assert.equal(wsEnd.lastEndedKey, '2026-12-08|19:00-09:00');
assert.equal(wsEnd.cycleKey, '2026-12-09|19:00-09:00');
const wsDayEnd = workScheduleState('08:00', '18:00', new Date(2026, 11, 8, 18, 5, 0));
assert.equal(wsDayEnd.inside, false);
assert.equal(wsDayEnd.msSinceEnd, 5 * 60 * 1000);
assert.equal(wsDayEnd.lastEndedKey, '2026-12-08|08:00-18:00');
// günlük kontrol limiti
const dNow = new Date(2026, 11, 8, 23, 0, 0);
assert.equal(dailyQuotaState(299, '2026-12-08', 300, dNow).reached, false);
const dqHit = dailyQuotaState(300, '2026-12-08', 300, dNow);
assert.equal(dqHit.reached, true);
assert.equal(dqHit.msUntilMidnight > 59 * 60 * 1000, true);
assert.equal(dailyQuotaState(300, '2026-12-07', 300, dNow).used, 0); // ertesi gün sıfırlanır
assert.equal(dailyQuotaState(500, '2026-12-08', 0, dNow).reached, false); // 0 = sınırsız
// dinlenme molası ve çalışma süresine göre kademeli tempo + karıştırılmış hedef sırası
const shuf = shuffleIndices(4, () => 0.25);
assert.deepEqual([...shuf].sort((a, b) => a - b), [0, 1, 2, 3]);
const pEarly = nextCheckDelayMs(60, 120, 3, 1, () => 0, false, 2, 10);
assert.equal(pEarly.isBreak, false);
assert.equal(pEarly.paceMult, 1);
assert.equal(pEarly.delayMs, 45 * 1000); // ilk 10 dk & günlük <40 sorgu: ~45-96 sn
const pDailyHigh = nextCheckDelayMs(60, 120, 2, 1, () => 0, false, 2, 130);
assert.equal(pDailyHigh.paceMult, 2); // uygulama yeniden açılsa da günlük 120+ sorguda 2x sakin tempo
assert.equal(pDailyHigh.delayMs, 120 * 1000);
const pNight = nextCheckDelayMs(60, 120, 2, 1, () => 0, false, 2, 10, 3);
assert.equal(pNight.paceMult, 2.5); // gece 01:00-07:00 otomatik sakin mod
assert.equal(pNight.delayMs, 150 * 1000);
const pNormal = nextCheckDelayMs(60, 120, 16, 1, () => 0, false, 20);
assert.equal(pNormal.isBreak, false);
assert.equal(pNormal.paceMult, 1);
assert.equal(pNormal.delayMs, 60 * 1000);
const pBreak = nextCheckDelayMs(60, 120, 18, 1, () => 0, true, 25);
assert.equal(pBreak.isBreak, true);
assert.equal(pBreak.delayMs, 180 * 1000); // 15-60 dk: 3-5 dk mola
const pBreakMid = nextCheckDelayMs(60, 120, 36, 1, () => 0, true, 75);
assert.equal(pBreakMid.isBreak, true);
assert.equal(pBreakMid.delayMs, 300 * 1000); // 1-3 saat: 5-8 dk mola
const pBreakLong = nextCheckDelayMs(60, 120, 54, 1, () => 0, true, 190);
assert.equal(pBreakLong.isBreak, true);
assert.equal(pBreakLong.delayMs, 360 * 1000); // 3+ saat: 6-10 dk mola
const pMid = nextCheckDelayMs(60, 120, 20, 1, () => 0, false, 50);
assert.equal(pMid.isBreak, false);
assert.equal(pMid.paceMult, 1.5);
assert.equal(pMid.delayMs, 90 * 1000);
const pLong = nextCheckDelayMs(60, 120, 30, 1, () => 0, false, 100);
assert.equal(pLong.paceMult, 2);
assert.equal(pLong.delayMs, 120 * 1000);
const pVeryLong = nextCheckDelayMs(60, 120, 40, 1, () => 0, false, 190);
assert.equal(pVeryLong.paceMult, 2.5);
assert.equal(pVeryLong.delayMs, 150 * 1000);
// RNDS1000 kademeli dinlenme süresi
assert.equal(rateLimitCooldownMs(1), 60 * 60 * 1000);
assert.equal(rateLimitCooldownMs(2), 120 * 60 * 1000);
assert.equal(rateLimitCooldownMs(3), 0);
// MHRS saat seçimi sonrası ara bilgilendirme (RNDEAH) ve slot kapıldı (RND3029) tespiti
assert.equal(isBookingInfoText('Bilgi\nBu hastane bir eğitim ve araştırma hastanesidir. Bu klinikte hizmet uzman ve ekibi tarafından verilmektedir. (RNDEAH)'), true);
assert.equal(isBookingInfoText('Mevcut randevunuzu iptal edip almak istiyor musunuz?'), false);
assert.equal(isSlotGoneText('Bilgi\nRandevu bilgilerine ulaşılamamıştır.\n(RND3029)'), true);
assert.equal(isSlotGoneText('Bu hastane bir eğitim ve araştırma hastanesidir. (RNDEAH)'), false);
// profil göreli ve sabit tarih çözümü
const pNow = new Date(2026, 11, 20, 10, 0, 0);
assert.deepEqual(resolveProfileDates({ relDays: 3, from: '2026-12-01', to: '2026-12-04' }, '', '', pNow), { from: '2026-12-20', to: '2026-12-23', relDays: 3, expired: false });
assert.deepEqual(resolveProfileDates({ relDays: 0, from: '2026-12-01', to: '2026-12-04' }, '2026-12-20', '2026-12-25', pNow), { from: '2026-12-20', to: '2026-12-25', relDays: 0, expired: true });
assert.deepEqual(resolveProfileDates({ relDays: 0, from: '2026-12-18', to: '2026-12-28' }, '', '', pNow), { from: '2026-12-20', to: '2026-12-28', relDays: 0, expired: false });
// dakika slot ayrıştırma ve saat aralığı eşleştirme
assert.equal(extractMinuteTime('15:45'), '15:45');
assert.equal(extractMinuteTime('15.45'), '15:45');
assert.equal(extractMinuteTime('9:30 - 09:45'), '09:30');
assert.equal(extractMinuteTime('15:45\nMüsait'), '15:45');
assert.equal(extractMinuteTime('15:45 Dolu'), '');
assert.equal(timeInRange('15:45', '15:30', '22:00'), true);
assert.equal(timeInRange('15.45', '15:30', '22:00'), true);
assert.equal(timeInRange('15:15', '15:30', '22:00'), false);
assert.equal(timeInRange('22:00', '15:30', '22:00'), true);
// hastane adı ayıklama ve bildirim biçimlendirme
assert.equal(extractHospitalName('Hastane\nSemt Polikliniği / Ek Bina\nSERKAN KÖSE\nEn Erken Tarih\n11.12.2026 Cuma\nİSTANBUL- (ANADOLU)- SANCAKTEPE AĞIZ VE DİŞ SAĞLIĞI MERKEZİ\nDiş Hekimliği (Genel Diş)'), 'İSTANBUL- (ANADOLU)- SANCAKTEPE AĞIZ VE DİŞ SAĞLIĞI MERKEZİ');
assert.equal(extractHospitalName('Randevu Al\nİSTANBUL KARTAL DR. LÜTFİ KIRDAR ŞEHİR HASTANESİ\nDiş Hekimliği\n11.12.2026'), 'İSTANBUL KARTAL DR. LÜTFİ KIRDAR ŞEHİR HASTANESİ');
assert.equal(extractHospitalName('Alternatif Hastaneler sekmesinden randevu alabilirsiniz.\nİSTANBUL PENDİK AĞIZ VE DİŞ SAĞLIĞI MERKEZİ'), 'İSTANBUL PENDİK AĞIZ VE DİŞ SAĞLIĞI MERKEZİ');
assert.equal(extractHospitalName('Hastane\nSadece tarih 11.12.2026', 'İSTANBUL(ANADOLU) Diş Hekimliği'), 'İSTANBUL(ANADOLU) Diş Hekimliği');
assert.equal(formatMatchNotification({ hospital: 'KARTAL ŞEHİR HASTANESİ', date: '11.12.2026', time: '15:45' }), 'KARTAL ŞEHİR HASTANESİ\n11.12.2026 · 15:45');
assert.equal(formatMatchNotification({ hospital: '', date: '11.12.2026', time: '15:45' }), '11.12.2026 · 15:45');
// favoriler / menü etiket tanıma (Türkçe İ/ü duyarlı)
assert.equal(isFavoritesLinkText('FAVORİLERİM'), true);
assert.equal(isFavoritesLinkText('Favorilerim (3)'), true);
assert.equal(isFavoritesLinkText('Favori Randevularım'), true);
assert.equal(isFavoritesLinkText('Favori Hekimlerim'), true);
assert.equal(isFavoritesLinkText('Randevularım'), false);
assert.equal(isMenuBtnText('MENÜ'), true);
assert.equal(isMenuBtnText('Menü'), true);
assert.equal(isMenuBtnText('Ana Sayfa'), false);
// MHRS Randevu Kriterleri saat filtresi dilimleri
assert.deepEqual(computeMhrsFilterBuckets('2026-12-11', '2026-12-11', '15:30', '22:00'), ['wd_afternoon', 'wd_evening']);
assert.deepEqual(computeMhrsFilterBuckets('2026-12-11', '2026-12-12', '15:30', '22:00'), ['wd_afternoon', 'wd_evening', 'weekend']);
assert.deepEqual(computeMhrsFilterBuckets('2026-12-11', '2026-12-11', '08:30', '12:00'), ['wd_morning']);
assert.equal(matchMhrsFilterBucket('Hafta İçi (08:30-12:00)'), 'wd_morning');
assert.equal(matchMhrsFilterBucket('Hafta İçi (12:00-17:30)'), 'wd_afternoon');
assert.equal(matchMhrsFilterBucket('Hafta İçi (17:30 Sonrası -23:59 Öncesi)'), 'wd_evening');
assert.equal(matchMhrsFilterBucket('Hafta içi (00:00 Sonrası- 08:30 Öncesi)'), 'wd_early');
assert.equal(matchMhrsFilterBucket('Hafta Sonu(Cumartesi-Pazar)'), 'weekend');
// hariç tutma listesi ve hekim adı ayıklama
const ex = parseExcludeTerms('Şile, Sultanbeyli; şile, a');
assert.deepEqual(ex, ['şile', 'sultanbeyli']);
assert.equal(matchesExcludeTerms('İSTANBUL- (ANADOLU)- ŞİLE DEVLET HASTANESİ', ex), true);
assert.equal(matchesExcludeTerms('İSTANBUL- (ANADOLU)- ATAŞEHİR AĞIZ VE DİŞ SAĞLIĞI HASTANESİ', ex), false);
assert.equal(extractDoctorName('Randevu Al\nHekim : SERKAN KÖSE ☆\n11.12.2026'), 'SERKAN KÖSE');
assert.equal(formatMatchNotification({ hospital: 'ATAŞEHİR ADSH', doctor: 'SERKAN KÖSE', date: '11.12.2026', time: '16:00' }), 'ATAŞEHİR ADSH · SERKAN KÖSE\n11.12.2026 · 16:00');
// akıllı sayfalama (yalnızca sayfadaki son tarih aralık içindeyse sonraki sayfaya geç)
assert.equal(shouldAdvancePage([{ iso: '2026-12-11', time: '' }, { iso: '2026-12-15', time: '' }], '2026-12-17'), true);
assert.equal(shouldAdvancePage([{ iso: '2026-12-11', time: '' }, { iso: '2026-12-21', time: '' }], '2026-12-17'), false);
assert.equal(shouldAdvancePage([], '2026-12-17'), false);
// çoklu zamanlayıcı durumu (19:30–00:00 ve 09:55–10:15 birlikte)
const mwList = [{ from: '19:30', to: '00:00' }, { from: '09:55', to: '10:15' }];
const mwMorn = multiWorkScheduleState(mwList, new Date(2026, 11, 11, 10, 0, 0));
assert.equal(mwMorn.enabled, true);
assert.equal(mwMorn.inside, true);
assert.equal(mwMorn.active.label, '09:55–10:15');
const mwPre = multiWorkScheduleState(mwList, new Date(2026, 11, 11, 19, 10, 0));
assert.equal(mwPre.inside, false);
assert.equal(mwPre.preWarn.from, '19:30');
const mwEnd = multiWorkScheduleState(mwList, new Date(2026, 11, 11, 10, 20, 0));
assert.equal(mwEnd.inside, false);
assert.equal(mwEnd.justEnded.to, '10:15');
// "Aramaya Devam" ile atlanan randevular
const skA = slotSkipKey('2026-12-20', '09:30', 'Ankara  Şehir Hastanesi', 'Dr. Ayşe Yılmaz');
assert.equal(skA, slotSkipKey('2026-12-20', '09:30', 'ANKARA ŞEHİR HASTANESİ', 'dr. ayşe yılmaz'));
assert.equal(slotSkipKey('2026-12-20', '09:30', 'A|B', '').split('|').length, 4);
const skList = pruneSkippedSlots([skA, skA, slotSkipKey('2026-12-01', '10:00', 'X', 'Y'), 5], '2026-12-12');
assert.deepEqual(skList, [skA]);
assert.deepEqual([...skippedTimesFor(skList, '2026-12-20', 'Ankara Şehir Hastanesi', 'Dr. Ayşe Yılmaz')], ['09:30']);
assert.equal(skippedTimesFor(skList, '2026-12-20', 'Başka Hastane', 'Dr. Ayşe Yılmaz').size, 0);
assert.equal(skippedTimesFor(skList, '2026-12-21', 'Ankara Şehir Hastanesi', 'Dr. Ayşe Yılmaz').size, 0);
assert.equal(pruneSkippedSlots(Array.from({ length: 150 }, (_, i) => slotSkipKey('2027-01-01', String(i), '', '')), '2026-12-12').length, 100);
// Favoriler listesi boş/yükleniyor yazısı
assert.equal(isEmptyListText('Favorilerim\nVeri Yok\n< 0 >'), true);
assert.equal(isEmptyListText('No Data'), true);
assert.equal(isEmptyListText('Dr. Ayşe Yılmaz · Randevu Ara'), false);
assert.equal(isEmptyListText(''), false);
// Ekran görüntüsündeki durum: 17:30 sonrası, 16–21 Aralık (hafta sonu dahil)
assert.deepEqual(computeMhrsFilterBuckets('2026-12-16', '2026-12-21', '17:30', ''), ['wd_evening', 'weekend']);
assert.equal(matchMhrsFilterBucket('Hafta İçi (17:30 Sonrası -23:59 Öncesi)'), 'wd_evening');
assert.equal(matchMhrsFilterBucket('Hafta Sonu(Cumartesi-Pazar)'), 'weekend');
assert.equal(matchMhrsFilterBucket('Hafta içi (00:00 Sonrası- 08:30 Öncesi)'), 'wd_early');
console.log('Tüm testler geçti');
