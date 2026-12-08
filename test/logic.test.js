// Saf mantık testleri: node test/logic.test.js
const assert = require('node:assert/strict');
const { extractSlots, filterSlots, randInt, todayISO, validISO, fmt, parseNtfyTopic, isNoResultText, extractCardSignature } = require('../mhrs-otomatikrandevu.user.js');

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
// saat aralığı filtresi (saat bilgisi olmayan slotlar korunur)
const ts = extractSlots('10.12.2026 08:15 · 10.12.2026 09:30 · 10.12.2026 14:00 · 11.12.2026');
assert.deepEqual(filterSlots(ts, '2026-12-10', '2026-12-11', '08:30', '12:00').map(fmt), ['10.12.2026 09:30', '11.12.2026']);
assert.deepEqual(filterSlots(ts, '2026-12-10', '2026-12-10', '09:00', '').map(fmt), ['10.12.2026 09:30', '10.12.2026 14:00']);
// favori kart imzası
assert.equal(extractCardSignature('İSTANBUL(ANADOLU)\nİç Hastalıkları (Dahiliye)\n-\nRandevu Al\nSil'), 'İSTANBUL(ANADOLU) İç Hastalıkları (Dahiliye)');
console.log('Tüm testler geçti');
