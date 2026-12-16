// ==UserScript==
// @name         MHRS Randevu Takipçisi
// @namespace    https://github.com/rasne-dev/mhrs-otomatikrandevu
// @version      0.6.3
// @description  MHRS'de seçtiğin doktor/klinik için belirlediğin tarih aralığında randevu açılınca bildirir; istenirse otomatik almayı dener.
// @author       rasne-dev
// @match        https://mhrs.gov.tr/*
// @match        https://*.mhrs.gov.tr/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      ntfy.sh
// ==/UserScript==

(function () {
  'use strict';

  /* ================= Saf mantık (Node ile test edilebilir) ================= */

  const TR_MONTHS = { ocak: 1, şubat: 2, mart: 3, nisan: 4, mayıs: 5, haziran: 6, temmuz: 7, ağustos: 8, eylül: 9, ekim: 10, kasım: 11, aralık: 12 };
  const pad = (n) => String(n).padStart(2, '0');

  function validISO(y, m, d) {
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  // Metindeki tarihleri (+ varsa saatleri) bulur: 12.12.2026 09:30 / 12/12/2026 / 12 Aralık 2026 Cumartesi 09:30
  function extractSlots(text) {
    const out = [];
    const seen = new Set();
    const push = (iso, time) => {
      if (!iso) return;
      const key = iso + '|' + (time || '');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ iso, time: time || '' });
    };
    const reNum = /(?<!\d)(0?[1-9]|[12]\d|3[01])[./-](0?[1-9]|1[0-2])[./-](20\d{2})(?!\d)(?:[\sT,–-]{0,3}([01]?\d|2[0-3]):([0-5]\d))?/g;
    const reTr = /(?<!\d)(\d{1,2})\s+(Ocak|Şubat|Mart|N[iİ]san|May[ıI]s|Haz[iİ]ran|Temmuz|Ağustos|Eylül|Ek[iİ]m|Kas[ıI]m|Aral[ıI]k)\s+(20\d{2})(?!\d)(?:[\sT,–-]{0,3}(?:[A-Za-zÇĞİÖŞÜçğıöşü]+\s+)?([01]?\d|2[0-3]):([0-5]\d))?/gi;
    let m;
    while ((m = reNum.exec(text))) push(validISO(+m[3], +m[2], +m[1]), m[4] ? `${pad(+m[4])}:${m[5]}` : '');
    while ((m = reTr.exec(text))) push(validISO(+m[3], TR_MONTHS[m[2].toLocaleLowerCase('tr')], +m[1]), m[4] ? `${pad(+m[4])}:${m[5]}` : '');
    return out.sort((a, b) => (a.iso + a.time).localeCompare(b.iso + b.time));
  }

  // from/to: 'YYYY-MM-DD' (dahil). timeFrom/timeTo: 'HH:MM' (dahil, sadece saat bilgisi olan slotlara uygulanır). Boş = sınırsız.
  function filterSlots(slots, from, to, timeFrom = '', timeTo = '') {
    return slots.filter((s) => {
      if (from && s.iso < from) return false;
      if (to && s.iso > to) return false;
      if (s.time) {
        if (timeFrom && s.time < timeFrom) return false;
        if (timeTo && s.time > timeTo) return false;
      }
      return true;
    });
  }

  function randInt(min, max, rnd = Math.random) {
    return Math.floor(min + rnd() * (max - min + 1));
  }

  function todayISO(offsetDays = 0, now = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
    return validISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  const fmt = (s) => s.iso.split('-').reverse().join('.') + (s.time ? ' ' + s.time : '');

  // Kullanıcı sadece kanal adı (mhrs-abc123) ya da tam URL (https://ntfy.sh/mhrs-abc123) girebilir.
  function parseNtfyTopic(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw.trim().replace(/^https?:\/\/ntfy\.sh\//i, '').replace(/^\/+|\/+$/g, '');
    return /^[A-Za-z0-9_-]{1,64}$/.test(cleaned) ? cleaned : '';
  }

  // MHRS "randevu bulunamamıştır / RND4023" uyarı metnini tanır (Alternatif Hastaneler tarihi yanlış alarm vermesin diye).
  function isNoResultText(text) {
    return /uygun\s+(randevu|sonuç)\s+bulunam(amıştır|adı)|\bRND4023\b/i.test(text || '');
  }

  // MHRS'nin boş liste yazısı ("Veri Yok"): Favoriler listesi henüz yüklenmemişken de görünür.
  function isEmptyListText(text) {
    return /\bVeri\s+Yok\b|\bNo\s+Data\b/i.test(text || '');
  }

  // MHRS "Alternatif Hastaneler / RND4003" ve "Semt Polikliniği / Ek Bina / RND4002" bilgi pencerelerini tanır ve içindeki alternatif tarih cümlesini temizler.
  function isAltHospitalText(text) {
    return /Alternatif\s+Hastaneler|Semt\s+Polikliniği\s*\/\s*Ek\s+Bina|\bRND400[23]\b/i.test(text || '');
  }

  function stripAltHospitalText(text) {
    if (typeof text !== 'string') return '';
    return text.replace(/"?(?:Alternatif\s+Hastaneler|Semt\s+Polikliniği\s*\/\s*Ek\s+Bina)"?\s+sekmesinden[\s\S]{0,220}?(?:randevu\s+alabilirsiniz\.?|\(RND400[23]\))/gi, ' ');
  }

  // MHRS'nin kendi "Beklenmeyen hata" ekranını veya JS parçası (chunk) yükleme hatasını tanır.
  function isAppErrorText(text) {
    return /Beklenmeyen\s+hata\s+ile\s+karşılaşılmıştır|Loading\s+chunk\s+\d+\s+failed|ChunkLoadError/i.test(text || '');
  }

  // Art arda hata ekranı sayısına göre sayfa yenileme kararı: son 10 dk'da 4+ hata varsa yenilemeyi bırakıp normal tempoda beklemeye döner.
  function appErrorReloadPlan(timestamps, now) {
    const recent = (Array.isArray(timestamps) ? timestamps : []).filter((t) => Number.isFinite(t) && now - t < 10 * 60 * 1000);
    if (recent.length >= 4) return { reload: false, recent };
    return { reload: true, recent };
  }

  // MHRS hız sınırı / aşırı sorgulama (RNDS1000) uyarı metnini tanır.
  function isRateLimitText(text) {
    return /\bRNDS1000\b|olağan\s+akışına\s+aykırı|çok\s+fazla\s+(?:randevu\s+)?(sorgulaması|sorgu|istek|deneme)|erişiminiz\s*(?:geçici\s*olarak\s*)?engellen/i.test(text || '');
  }

  // MHRS saat seçimi sonrası çıkabilen zararsız bilgilendirme penceresini (ör. RNDEAH) tanır.
  function isBookingInfoText(text) {
    return /\bRNDEAH\b|eğitim\s+ve\s+araştırma\s+hastanesi|uzman\s+ve\s+ekibi/i.test(text || '');
  }

  // MHRS'de randevu o saniyede başkası tarafından kapılınca çıkan (ör. RND3029) bilgi penceresini tanır.
  function isSlotGoneText(text) {
    return /\bRND3029\b|randevu\s+bilgilerine\s+ulaşılamamıştır|randevu\s+(?:dolu|kapıldı|artık\s+müsait\s+değil)/i.test(text || '');
  }

  // Favori kartındaki doktor/klinik metnini buton etiketlerinden temizleyerek özetler.
  function extractCardSignature(rawText) {
    if (typeof rawText !== 'string') return '';
    return rawText
      .replace(/\b(Randevu\s*Al|Randevu\s*Ara|Sil)\b/gi, ' ')
      .replace(/[•|·\-–—]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  function nextTargetIndex(currentIdx, count) {
    return count > 0 ? (currentIdx + 1) % count : 0;
  }

  // Çoklu favorilerde robotik 1-2-3-1-2-3 sırası yerine her turda karıştırılmış sıra üretir.
  function shuffleIndices(count, rnd = Math.random) {
    const arr = Array.from({ length: Math.max(0, count) }, (_, i) => i);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function targetDisplayName(target, idx = 0) {
    const raw = (target && (target.cardText || target.label)) || `Favori ${idx + 1}`;
    return raw.length > 28 ? raw.slice(0, 27) + '…' : raw;
  }

  function parseHM(hm) {
    const m = /^(\d{2}):(\d{2})$/.exec(hm || '');
    return m ? (+m[1] * 60 + +m[2]) : null;
  }

  // Çalışma saati penceresi (gece yarısını geçen 19:50–09:00 gibi aralıkları destekler).
  // Pencere içindeyse 0, dışındaysa başlangıca kalan ms döner.
  function msUntilWorkWindow(workFrom, workTo, now = new Date()) {
    if (!workFrom || !workTo || workFrom === workTo) return 0;
    const start = parseHM(workFrom);
    const end = parseHM(workTo);
    if (start === null || end === null) return 0;
    const curMin = now.getHours() * 60 + now.getMinutes();
    const curSec = now.getSeconds();
    const inside = start < end ? (curMin >= start && curMin < end) : (curMin >= start || curMin < end);
    if (inside) return 0;
    let diffMin = start - curMin;
    if (diffMin <= 0) diffMin += 24 * 60;
    return Math.max(1000, diffMin * 60 * 1000 - curSec * 1000);
  }

  // Zamanlayıcı durumu: 30 dk ön uyarı, otomatik başlangıç ve bitiş tetiklemeleri için saf hesaplama.
  function workScheduleState(workFrom, workTo, now = new Date()) {
    const start = parseHM(workFrom);
    const end = parseHM(workTo);
    if (start === null || end === null || start === end) {
      return { enabled: false, inside: false, preWarn: false, cycleKey: '', lastEndedKey: '', msUntilStart: 0, msSinceStart: -1, msSinceEnd: -1 };
    }
    const overnight = start > end;
    const curSecOfDay = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const startSec = start * 60;
    const endSec = end * 60;
    const inside = overnight
      ? (curSecOfDay >= startSec || curSecOfDay < endSec)
      : (curSecOfDay >= startSec && curSecOfDay < endSec);

    const tag = `${workFrom}-${workTo}`;
    let cycleKey = '';
    let lastEndedKey = '';
    let msUntilStart = 0;
    let msSinceStart = -1;
    let msSinceEnd = -1;

    if (inside) {
      const startDayOffset = overnight && curSecOfDay < endSec ? -1 : 0;
      cycleKey = `${todayISO(startDayOffset, now)}|${tag}`;
      const elapsedSec = curSecOfDay >= startSec
        ? (curSecOfDay - startSec)
        : (24 * 3600 - startSec + curSecOfDay);
      msSinceStart = elapsedSec * 1000;
    } else {
      const nextStartDayOffset = curSecOfDay < startSec ? 0 : 1;
      cycleKey = `${todayISO(nextStartDayOffset, now)}|${tag}`;
      const waitSec = curSecOfDay < startSec
        ? (startSec - curSecOfDay)
        : (24 * 3600 - curSecOfDay + startSec);
      msUntilStart = Math.max(1000, waitSec * 1000);

      const endPassedToday = curSecOfDay >= endSec;
      const sinceEndSec = endPassedToday
        ? (curSecOfDay - endSec)
        : (24 * 3600 - endSec + curSecOfDay);
      msSinceEnd = sinceEndSec * 1000;
      const endedStartOffset = overnight
        ? (endPassedToday ? -1 : -2)
        : (endPassedToday ? 0 : -1);
      lastEndedKey = `${todayISO(endedStartOffset, now)}|${tag}`;
    }

    const preWarn = !inside && msUntilStart > 0 && msUntilStart <= 30 * 60 * 1000;
    return { enabled: true, inside, preWarn, cycleKey, lastEndedKey, msUntilStart, msSinceStart, msSinceEnd };
  }

  // Birden fazla zamanlayıcı penceresini (ör. 19:30–00:00 ve 09:55–10:15) tek durumda birleştirir.
  function multiWorkScheduleState(schedules, now = new Date()) {
    const list = Array.isArray(schedules) ? schedules : [];
    const states = [];
    for (const s of list) {
      if (!s || typeof s.from !== 'string' || typeof s.to !== 'string') continue;
      const st = workScheduleState(s.from, s.to, now);
      if (st.enabled) states.push({ from: s.from, to: s.to, label: `${s.from}–${s.to}`, st });
    }
    if (!states.length) {
      return { enabled: false, inside: false, active: null, preWarn: null, justEnded: null };
    }
    const active = states.find((x) => x.st.inside) || null;
    if (active) {
      return { enabled: true, inside: true, active, preWarn: null, justEnded: null };
    }
    const preWarns = states.filter((x) => x.st.preWarn).sort((a, b) => a.st.msUntilStart - b.st.msUntilStart);
    const ended = states.filter((x) => x.st.msSinceEnd >= 0 && x.st.msSinceEnd <= 15 * 60 * 1000).sort((a, b) => a.st.msSinceEnd - b.st.msSinceEnd);
    return {
      enabled: true,
      inside: false,
      active: null,
      preWarn: preWarns[0] || null,
      justEnded: ended[0] || null,
    };
  }

  // Günlük kontrol limiti durumu (limit=0 ise sınırsız; gün değişince otomatik sıfırlanır).
  function dailyQuotaState(count, date, limit, now = new Date()) {
    const today = todayISO(0, now);
    const used = date === today ? Math.max(0, Math.floor(Number(count) || 0)) : 0;
    const lim = Math.max(0, Math.floor(Number(limit) || 0));
    const reached = lim > 0 && used >= lim;
    let msUntilMidnight = 0;
    if (reached) {
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
      msUntilMidnight = Math.max(1000, nextDay.getTime() - now.getTime());
    }
    return { today, used, limit: lim, reached, msUntilMidnight };
  }

  // Çalışma süresi, günlük toplam sorgu sayısı ve gece saatine (01:00–07:00) göre insan benzeri ritim:
  // Günlük sorgu <40 ve ilk 10 dk daha canlı (~45–96 sn, min 30 sn); süre veya günlük sorgu arttıkça sakinleşir (1x → 1.5x → 2x → 2.5x).
  // Gece 01:00–07:00 arasında otomatik sakin mod (en az 2.5x + uzun mola); 10 dk sonrası her ~12–18 kontrolde kademeli dinlenme molası verir.
  function nextCheckDelayMs(minSec, maxSec, sessionChecks, backoff = 1, rnd = Math.random, breakDue = false, elapsedMin = 0, dailyUsed = 0, nowHour = -1) {
    const MAX_MS = 10 * 60 * 1000;
    const checks = Math.max(0, Math.floor(Number(sessionChecks) || 0));
    const mins = Math.max(0, Number(elapsedMin) || 0);
    const daily = Math.max(0, Math.floor(Number(dailyUsed) || 0));
    const nightQuiet = Number.isInteger(nowHour) && nowHour >= 1 && nowHour < 7;
    const byTime = mins >= 180 ? 2.5 : mins >= 90 ? 2 : mins >= 45 ? 1.5 : 1;
    const byChecks = checks >= 80 ? 2.5 : checks >= 50 ? 2 : checks >= 25 ? 1.5 : 1;
    const byDaily = daily >= 160 ? 2.5 : daily >= 120 ? 2 : daily >= 80 ? 1.5 : 1;
    const paceMult = Math.max(byTime, byChecks, byDaily, nightQuiet ? 2.5 : 1);
    const early = !nightQuiet && mins < 10 && checks < 10 && daily < 40;
    if (!early && (breakDue || (checks > 0 && checks % 15 === 0 && breakDue !== false)) && backoff === 1) {
      const breakSec = (nightQuiet || mins >= 180 || daily >= 140) ? randInt(360, 600, rnd)
        : (mins >= 60 || daily >= 80) ? randInt(300, 480, rnd)
          : randInt(180, 300, rnd);
      return { delayMs: Math.min(breakSec * 1000, MAX_MS), isBreak: true, paceMult };
    }
    const effMin = early ? Math.max(30, Math.round(minSec * 0.75)) : Math.max(30, minSec);
    const effMax = early ? Math.max(effMin + 15, Math.round(maxSec * 0.8)) : Math.max(effMin + 10, maxSec);
    const baseSec = randInt(effMin, effMax, rnd);
    const delayMs = Math.min(Math.round(baseSec * 1000 * paceMult * backoff), MAX_MS);
    return { delayMs, isBreak: false, paceMult };
  }

  // RNDS1000 kısıtlamasında kademeli dinlenme süresi: 1. uyarı 60 dk, 2. uyarı 120 dk, 3.+ uyarıda tamamen dur (0).
  function rateLimitCooldownMs(hits) {
    const n = Math.max(0, Math.floor(Number(hits) || 0));
    if (n === 1) return 60 * 60 * 1000;
    if (n === 2) return 120 * 60 * 1000;
    return 0;
  }

  // Profil yüklenirken tarih aralığını çözer: relDays>0 ise bugünden +relDays gün üretir; sabit tarih geçmişteyse mevcut aralığı korur.
  function resolveProfileDates(profile, curFrom = '', curTo = '', now = new Date()) {
    const today = todayISO(0, now);
    const rel = Number.isFinite(Number(profile && profile.relDays)) ? Math.max(0, Math.min(30, Math.round(Number(profile.relDays)))) : 0;
    if (rel > 0) {
      return { from: today, to: todayISO(rel, now), relDays: rel, expired: false };
    }
    const pFrom = (profile && typeof profile.from === 'string') ? profile.from : '';
    const pTo = (profile && typeof profile.to === 'string') ? profile.to : '';
    const expired = !!(pTo && pTo < today);
    if (expired) {
      return { from: curFrom, to: curTo, relDays: 0, expired: true };
    }
    return {
      from: pFrom ? (pFrom < today ? today : pFrom) : curFrom,
      to: pTo || curTo,
      relDays: 0,
      expired: false,
    };
  }

  // Slot butonundaki saat bilgisini ayrıştırır (ör. "15:45", "15.45", "15:45 - 16:00", "15:45 Müsait").
  function extractMinuteTime(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length > 32) return '';
    if (/\b(dolu|kapal[ıi]|pasif)\b/i.test(cleaned)) return '';
    const m = /^([01]?\d|2[0-3])[:.]([0-5]\d)(?:\s*[-–]\s*[01]?\d[:.][0-5]\d)?(?:\s+[^\d]{1,16})?$/.exec(cleaned);
    return m ? `${pad(+m[1])}:${m[2]}` : '';
  }

  function timeInRange(hhmm, timeFrom = '', timeTo = '') {
    const norm = extractMinuteTime(hhmm);
    if (!norm) return false;
    if (timeFrom && norm < timeFrom) return false;
    if (timeTo && norm > timeTo) return false;
    return true;
  }

  // MHRS kart/ekran metninden hastane/kurum adını ayıklar; bulamazsa yedek etiketi döndürür.
  function extractHospitalName(text, fallback = '') {
    const cleanFb = typeof fallback === 'string' ? fallback.replace(/\s+/g, ' ').trim().slice(0, 90) : '';
    if (typeof text !== 'string' || !text.trim()) return cleanFb;
    const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const hospitalRe = /(hastane(si)?|ağız\s+ve\s+diş\s+sağlığı(\s+merkezi)?|tıp\s+fakültesi|eğitim\s+ve\s+araştırma|şehir\s+hastanesi|devlet\s+hastanesi|polikliniği|tıp\s+merkezi|sağlık\s+merkezi)/;
    const genericRe = /^(hastane(ler)?|semt\s+polikliniği|ek\s+bina|poliklinik|polikliniği|merkezi|tıp\s+merkezi|sağlık\s+merkezi|devlet\s+hastanesi|şehir\s+hastanesi|hastane\s+randevusu\s+al)$/;
    const noiseRe = /(alternatif\s+hastaneler|semt\s+polikliniği\s*\/\s*ek\s+bina|bu\s+hastane\s+bir\s+eğitim|hastanede\s+bulunan|sekmesinden|randevu\s+alabilirsiniz|uzman\s+ve\s+ekibi)/;
    for (const rawLine of lines) {
      const line = rawLine.replace(/^(?:\(?H\)?\s+)/, '').trim();
      if (line.length < 10 || line.length > 140) continue;
      const low = line.toLocaleLowerCase('tr');
      if (genericRe.test(low) || noiseRe.test(low)) continue;
      if (hospitalRe.test(low)) return line;
    }
    return cleanFb;
  }

  function parseExcludeTerms(raw) {
    if (typeof raw !== 'string') return [];
    const seen = new Set();
    const out = [];
    for (const part of raw.split(/[,;\r\n]+/)) {
      const t = part.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
      if (t.length < 2 || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= 20) break;
    }
    return out;
  }

  function matchesExcludeTerms(text, terms) {
    if (!text || !Array.isArray(terms) || !terms.length) return false;
    const low = String(text).toLocaleLowerCase('tr');
    return terms.some((t) => t && low.includes(t));
  }

  function extractDoctorName(text) {
    if (typeof text !== 'string' || !text.trim()) return '';
    const m = /hekim\s*:\s*([^\r\n]{3,60})/i.exec(text);
    if (!m) return '';
    return m[1].replace(/[★☆]+/g, '').replace(/\s+/g, ' ').trim();
  }

  function formatMatchNotification({ hospital = '', doctor = '', date = '', time = '', fallback = '' } = {}) {
    const dt = [date, time].filter(Boolean).join(' · ');
    const head = [(hospital || '').trim(), (doctor || '').trim()].filter(Boolean).join(' · ');
    if (head && dt) return `${head}\n${dt}`;
    return head || dt || fallback || '';
  }

  function isFavoritesLinkText(raw) {
    if (typeof raw !== 'string') return false;
    const low = raw.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
    return /^favoriler(im)?(\s*\(\d+\))?$/.test(low) || /^favori\s+(randevular[ıi]m|hekimler(im)?)$/.test(low);
  }

  function isMenuBtnText(raw) {
    if (typeof raw !== 'string') return false;
    return raw.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr') === 'menü';
  }

  // MHRS "Randevu Kriterleri" filtresi için seçili tarih ve saat aralığına karşılık gelen zaman dilimlerini hesaplar.
  function computeMhrsFilterBuckets(fromISO = '', toISO = '', timeFrom = '', timeTo = '') {
    if (!timeFrom && !timeTo) return [];
    const tf = timeFrom || '00:00';
    const tt = timeTo || '23:59';
    let hasWeekday = false;
    let hasWeekend = false;
    if (fromISO) {
      const start = new Date(fromISO + 'T12:00:00');
      const end = new Date((toISO || fromISO) + 'T12:00:00');
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end >= start) {
        const cur = new Date(start.getTime());
        for (let i = 0; i < 14 && cur <= end; i++, cur.setDate(cur.getDate() + 1)) {
          const day = cur.getDay();
          if (day === 0 || day === 6) hasWeekend = true;
          else hasWeekday = true;
        }
      }
    }
    if (!hasWeekday && !hasWeekend) { hasWeekday = true; hasWeekend = true; }
    const buckets = [];
    if (hasWeekday) {
      if (tf < '08:30' && tt > '00:00') buckets.push('wd_early');     // 00:00 Sonrası - 08:30 Öncesi
      if (tf < '12:00' && tt > '08:30') buckets.push('wd_morning');   // 08:30-12:00
      if (tf < '17:30' && tt > '12:00') buckets.push('wd_afternoon'); // 12:00-17:30
      if (tf <= '23:59' && tt > '17:30') buckets.push('wd_evening');  // 17:30 Sonrası - 23:59 Öncesi
    }
    if (hasWeekend) buckets.push('weekend');                          // Hafta Sonu (Cumartesi-Pazar)
    return buckets;
  }

  function matchMhrsFilterBucket(labelText) {
    const low = (labelText || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
    if (!low) return '';
    if (low.includes('hafta sonu') || low.includes('cumartesi')) return 'weekend';
    if (low.includes('00:00') && low.includes('08:30')) return 'wd_early';
    if (low.includes('08:30') && low.includes('12:00')) return 'wd_morning';
    if (low.includes('12:00') && low.includes('17:30')) return 'wd_afternoon';
    if (low.includes('17:30') && low.includes('23:59')) return 'wd_evening';
    return '';
  }

  function shouldAdvancePage(pageSlots, toISO = '') {
    if (!Array.isArray(pageSlots) || !pageSlots.length) return false;
    if (!toISO) return true;
    const lastIso = pageSlots[pageSlots.length - 1] && pageSlots[pageSlots.length - 1].iso;
    return !!(lastIso && lastIso <= toISO);
  }

  // "Aramaya Devam" ile geçilen randevunun kimliği: tarih + saat + hastane + hekim (büyük/küçük harf ve boşluk duyarsız).
  function slotSkipKey(iso, time, hospital, doctor) {
    const norm = (s) => String(s || '').replace(/[|\s]+/g, ' ').trim().toLocaleLowerCase('tr');
    return [norm(iso), norm(time), norm(hospital), norm(doctor)].join('|');
  }

  // Atlanan randevu listesini temizler: geçmiş tarihleri ve yinelenenleri atar, en yeni 100 kaydı tutar.
  function pruneSkippedSlots(list, today) {
    const seen = new Set();
    const out = [];
    for (const k of (Array.isArray(list) ? list : [])) {
      if (typeof k !== 'string' || !k || seen.has(k)) continue;
      if (today && k.slice(0, 10) < today) continue;
      seen.add(k);
      out.push(k);
    }
    return out.slice(-100);
  }

  // Belirli tarih + hastane + hekim için daha önce atlanmış saatleri döndürür.
  function skippedTimesFor(list, iso, hospital, doctor) {
    const want = slotSkipKey(iso, '', hospital, doctor).split('|');
    const times = new Set();
    for (const k of (Array.isArray(list) ? list : [])) {
      if (typeof k !== 'string') continue;
      const p = k.split('|');
      if (p.length === 4 && p[0] === want[0] && p[2] === want[2] && p[3] === want[3]) times.add(p[1]);
    }
    return times;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isEmptyListText, slotSkipKey, pruneSkippedSlots, skippedTimesFor,extractSlots, filterSlots, randInt, todayISO, validISO, fmt, parseNtfyTopic, isNoResultText, isAltHospitalText, stripAltHospitalText, isRateLimitText, isAppErrorText, appErrorReloadPlan, isBookingInfoText, isSlotGoneText, extractCardSignature, nextTargetIndex, shuffleIndices, targetDisplayName, msUntilWorkWindow, workScheduleState, multiWorkScheduleState, dailyQuotaState, nextCheckDelayMs, rateLimitCooldownMs, resolveProfileDates, extractMinuteTime, timeInRange, extractHospitalName, extractDoctorName, parseExcludeTerms, matchesExcludeTerms, formatMatchNotification, isFavoritesLinkText, isMenuBtnText, computeMhrsFilterBuckets, matchMhrsFilterBucket, shouldAdvancePage };
    return;
  }

  /* ================= Ayarlar & durum ================= */

  const DEFAULTS = { from: '', to: '', relDays: 0, timeFrom: '', timeTo: '', workFrom: '19:30', workTo: '00:00', workSchedules: [{ from: '19:30', to: '00:00' }], lastWorkWarn: '', lastWorkStart: '', lastWorkStop: '', minSec: 60, maxSec: 120, dailyLimit: 200, dailyCount: 0, dailyDate: '', favMode: true, favUrl: '', excludeTerms: '', autoBook: false, bookDelaySec: 3, scopeSel: '', searchSel: '', searchLabel: '', searchCardText: '', targets: [], profiles: [], activeProfile: '', ntfyTopic: '', skippedSlots: [], cooldownUntil: 0, rateLimitHits: 0, stats: null, running: false };
  function normalizeCfg(raw) {
    const c = Object.assign({}, DEFAULTS, raw && typeof raw === 'object' ? raw : {});
    c.minSec = Math.max(30, Number(c.minSec) || DEFAULTS.minSec);
    c.maxSec = Math.max(c.minSec + 10, Number(c.maxSec) || DEFAULTS.maxSec);
    c.dailyLimit = Number.isFinite(Number(c.dailyLimit)) ? Math.max(0, Math.min(2000, Math.round(Number(c.dailyLimit)))) : DEFAULTS.dailyLimit;
    c.dailyCount = Math.max(0, Math.floor(Number(c.dailyCount) || 0));
    c.dailyDate = typeof c.dailyDate === 'string' ? c.dailyDate : '';
    c.favMode = c.favMode !== false;
    c.favUrl = typeof c.favUrl === 'string' && /^https:\/\/(?:[^/]+\.)?mhrs\.gov\.tr\//i.test(c.favUrl) ? c.favUrl : '';
    c.excludeTerms = typeof c.excludeTerms === 'string' ? c.excludeTerms.trim().slice(0, 200) : '';
    c.cooldownUntil = Number.isFinite(Number(c.cooldownUntil)) && Number(c.cooldownUntil) > 0 ? Math.floor(Number(c.cooldownUntil)) : 0;
    c.rateLimitHits = Number.isFinite(Number(c.rateLimitHits)) && Number(c.rateLimitHits) > 0 ? Math.min(10, Math.floor(Number(c.rateLimitHits))) : 0;
    const rawSt = c.stats && typeof c.stats === 'object' ? c.stats : null;
    c.stats = rawSt && typeof rawSt.date === 'string'
      ? {
          date: rawSt.date,
          matches: Math.max(0, Math.floor(Number(rawSt.matches) || 0)),
          rateLimits: Array.isArray(rawSt.rateLimits) ? rawSt.rateLimits.slice(-10) : [],
        }
      : { date: todayISO(), matches: 0, rateLimits: [] };
    c.autoBook = !!c.autoBook;
    c.bookDelaySec = Number.isFinite(Number(c.bookDelaySec)) ? Math.max(0, Math.min(15, Math.round(Number(c.bookDelaySec)))) : DEFAULTS.bookDelaySec;
    c.running = !!c.running;
    c.from = typeof c.from === 'string' ? c.from : '';
    c.to = typeof c.to === 'string' ? c.to : '';
    c.relDays = Number.isFinite(Number(c.relDays)) ? Math.max(0, Math.min(30, Math.round(Number(c.relDays)))) : 0;
    c.timeFrom = typeof c.timeFrom === 'string' ? c.timeFrom : '';
    c.timeTo = typeof c.timeTo === 'string' ? c.timeTo : '';
    c.workFrom = typeof c.workFrom === 'string' ? c.workFrom : '';
    c.workTo = typeof c.workTo === 'string' ? c.workTo : '';
    const rawWs = Array.isArray(raw && raw.workSchedules) ? raw.workSchedules : null;
    if (rawWs) {
      const seenWs = new Set();
      c.workSchedules = rawWs
        .filter((s) => s && typeof s.from === 'string' && typeof s.to === 'string' && parseHM(s.from) !== null && parseHM(s.to) !== null && s.from !== s.to)
        .filter((s) => { const k = `${s.from}-${s.to}`; if (seenWs.has(k)) return false; seenWs.add(k); return true; })
        .slice(0, 6)
        .map((s) => ({ from: s.from, to: s.to }));
    } else if (raw && typeof raw === 'object' && ('workFrom' in raw || 'workTo' in raw)) {
      c.workSchedules = (parseHM(c.workFrom) !== null && parseHM(c.workTo) !== null && c.workFrom !== c.workTo)
        ? [{ from: c.workFrom, to: c.workTo }]
        : [];
    } else {
      c.workSchedules = DEFAULTS.workSchedules.map((s) => ({ ...s }));
    }
    c.workFrom = c.workSchedules[0] ? c.workSchedules[0].from : '';
    c.workTo = c.workSchedules[0] ? c.workSchedules[0].to : '';
    c.lastWorkWarn = typeof c.lastWorkWarn === 'string' ? c.lastWorkWarn : '';
    c.lastWorkStart = typeof c.lastWorkStart === 'string' ? c.lastWorkStart : '';
    c.lastWorkStop = typeof c.lastWorkStop === 'string' ? c.lastWorkStop : '';
    c.scopeSel = typeof c.scopeSel === 'string' ? c.scopeSel : '';
    c.searchSel = typeof c.searchSel === 'string' ? c.searchSel : '';
    c.searchLabel = typeof c.searchLabel === 'string' ? c.searchLabel : '';
    c.searchCardText = typeof c.searchCardText === 'string' ? c.searchCardText : '';
    const rawTargets = Array.isArray(c.targets) ? c.targets : [];
    c.targets = rawTargets
      .filter((t) => t && typeof t === 'object' && (t.sel || t.cardText))
      .map((t) => ({
        sel: typeof t.sel === 'string' ? t.sel : '',
        label: typeof t.label === 'string' ? t.label : '',
        cardText: typeof t.cardText === 'string' ? t.cardText : '',
      }));
    if (!c.targets.length && (c.searchSel || c.searchCardText)) {
      c.targets.push({ sel: c.searchSel, label: c.searchLabel, cardText: c.searchCardText });
    }
    const rawProfiles = Array.isArray(c.profiles) ? c.profiles : [];
    c.profiles = rawProfiles
      .filter((p) => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim())
      .slice(0, 12)
      .map((p) => ({
        name: p.name.trim().slice(0, 32),
        from: typeof p.from === 'string' ? p.from : '',
        to: typeof p.to === 'string' ? p.to : '',
        relDays: Number.isFinite(Number(p.relDays)) ? Math.max(0, Math.min(30, Math.round(Number(p.relDays)))) : 0,
        timeFrom: typeof p.timeFrom === 'string' ? p.timeFrom : '',
        timeTo: typeof p.timeTo === 'string' ? p.timeTo : '',
        excludeTerms: typeof p.excludeTerms === 'string' ? p.excludeTerms.trim().slice(0, 200) : '',
        scopeSel: typeof p.scopeSel === 'string' ? p.scopeSel : '',
        autoBook: !!p.autoBook,
        bookDelaySec: Number.isFinite(Number(p.bookDelaySec)) ? Math.max(0, Math.min(15, Math.round(Number(p.bookDelaySec)))) : DEFAULTS.bookDelaySec,
        targets: (Array.isArray(p.targets) ? p.targets : [])
          .filter((t) => t && typeof t === 'object' && (t.sel || t.cardText))
          .map((t) => ({
            sel: typeof t.sel === 'string' ? t.sel : '',
            label: typeof t.label === 'string' ? t.label : '',
            cardText: typeof t.cardText === 'string' ? t.cardText : '',
          })),
      }));
    c.activeProfile = typeof c.activeProfile === 'string' && c.profiles.some((p) => p.name === c.activeProfile) ? c.activeProfile : '';
    c.ntfyTopic = typeof c.ntfyTopic === 'string' ? parseNtfyTopic(c.ntfyTopic) : '';
    c.skippedSlots = pruneSkippedSlots(c.skippedSlots, todayISO());
    return c;
  }
  let cfg = (() => {
    try { return normalizeCfg(JSON.parse(GM_getValue('cfg', '{}'))); } catch (e) { return { ...DEFAULTS }; }
  })();
  const save = () => GM_setValue('cfg', JSON.stringify(cfg));

  if (document.getElementById('mhrs-takipci-host')) return;

  let timer = null, tickTimer = null, nextAt = 0, backoff = 1, busy = false, busySince = 0, cancelBook = false, origTitle = null, cancelActivePick = null, targetIdx = 0, targetQueue = [], waitingOffline = false, sessionChecks = 0, sessionStartAt = 0, nextBreakAt = randInt(15, 22), lastPaceMult = 1, cooldownUntil = cfg.cooldownUntil > Date.now() ? cfg.cooldownUntil : 0, rateLimitHits = cooldownUntil > 0 ? cfg.rateLimitHits : 0, pendingMatchDecision = null, awaitingMatchDecision = false;
  const logLines = (() => {
    try {
      const parsed = JSON.parse(GM_getValue('logs', '[]'));
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(-100) : [];
    } catch (e) { return []; }
  })();
  const sleep = (ms) => (window.__nativeDelay ? window.__nativeDelay(ms) : new Promise((r) => setTimeout(r, ms)));
  const humanPause = (minMs = 700, maxMs = 1900) => sleep(randInt(minMs, maxMs));
  const isVisible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const labelOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
  const safeQuery = (sel) => { try { return sel ? document.querySelector(sel) : null; } catch (e) { return null; } };
  const CLICKABLE = 'button,[role="button"],a,input[type="button"],input[type="submit"]';

  /* ================= Panel (Shadow DOM: sayfa metnini kirletmez) ================= */

  const host = document.createElement('div');
  host.id = 'mhrs-takipci-host';
  document.documentElement.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .box{position:fixed;right:10px;bottom:10px;width:320px;max-width:calc(100vw - 20px);max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;z-index:2147483647;font:12.5px/1.4 system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 10px 28px rgba(15,23,42,.22);box-sizing:border-box}
      .box.min{right:0;bottom:76px;width:auto;max-width:none;overflow:hidden;border-right:none;border-radius:16px 0 0 16px;background:#0f766e;color:#fff;border-color:#0f766e}
      .box.min .hd{position:static;border-bottom:none;padding:8px 9px;gap:6px;cursor:pointer;border-radius:16px 0 0 16px}
      .box.min .hd b,.box.min:not(.on) #st,.box.min #bd,[hidden]{display:none !important}
      .box.min.on #st{flex:none;min-width:0;max-width:110px;padding:2px 6px;font-size:11px}
      .dot{width:8px;height:8px;border-radius:50%;background:#cbd5e1;flex:none}
      .dot.on{background:#4ade80;box-shadow:0 0 0 2px rgba(74,222,128,.35)}
      .dot.pick{background:#60a5fa}
      .box:not(.min) .dot{display:none}
      .box *{box-sizing:border-box}
      .hd{position:sticky;top:0;z-index:2;display:flex;gap:6px;align-items:center;padding:8px 9px;background:#0f766e;color:#fff;border-radius:13px 13px 0 0}
      .hd b{white-space:nowrap;font-size:12.5px;font-weight:600;letter-spacing:.1px;flex-shrink:0}
      .hd b small{font-weight:500;opacity:.85;font-size:10px;margin-left:2px}
      #st{flex:1 1 auto;min-width:54px;font-size:11px;background:rgba(255,255,255,.16);padding:2px 6px;border-radius:999px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #tg{flex:none;background:rgba(255,255,255,.18);color:#fff;border:none;border-radius:8px;padding:4px 8px;font-size:12px;line-height:1.2}
      #tg:hover{background:rgba(255,255,255,.28)}
      #bd{padding:9px;display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}
      .card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:8px 9px;display:grid;grid-template-columns:minmax(0,1fr);gap:6px;min-width:0;overflow:hidden}
      .ctitle{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;font-weight:600;color:#475569;text-transform:uppercase;letter-spacing:.3px;min-width:0}
      .grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px;min-width:0}
      .field{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;font-size:11px;color:#475569;min-width:0}
      .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0}
      .between{justify-content:space-between}
      label{display:flex;gap:5px;align-items:center;min-width:0}
      input[type=date],input[type=time],input[type=number],input[type=text],select{font:inherit;font-size:12px;padding:5px 6px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#0f172a;width:100%;max-width:100%;min-width:0}
      select{flex:1;min-width:0;width:auto;overflow:hidden;text-overflow:ellipsis}
      .prof-row{flex-wrap:nowrap;padding-top:6px;border-top:1px solid #e2e8f0;margin-top:2px}
      .box.dark .prof-row{border-top-color:#334155}
      @media (prefers-color-scheme:dark){.prof-row{border-top-color:#334155}}
      details.logbox summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:#475569;user-select:none;min-width:0;max-width:100%;overflow:hidden}
      details.logbox summary::-webkit-details-marker{display:none}
      details.logbox summary span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      details.logbox summary::after{content:'▾';font-size:11px;flex:none;transition:transform .15s}
      details.logbox[open] summary::after{transform:rotate(180deg)}
      details.logbox pre{margin-top:6px}
      .box.dark details.logbox summary{color:#94a3b8}
      @media (prefers-color-scheme:dark){details.logbox summary{color:#94a3b8}}
      input[type=number]{width:58px;text-align:center}
      input[type=checkbox]{accent-color:#0f766e;width:15px;height:15px;margin:0;flex:none}
      .grow{flex:1;min-width:0}
      #ntfy{flex:1;min-width:0}
      button{font:inherit;font-size:12px;padding:5px 9px;border:1px solid #cbd5e1;border-radius:7px;background:#f1f5f9;color:#0f172a;cursor:pointer;transition:background .15s}
      button:hover:not(:disabled){background:#e2e8f0}
      button:disabled{opacity:.5;cursor:not-allowed}
      button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid #0f766e;outline-offset:1px}
      .chips{display:flex;gap:4px;flex-wrap:wrap}
      .chips button{flex:1 1 auto;min-width:max-content;padding:4px 7px;font-size:11px;border-radius:999px;background:#f0fdfa;border-color:#99f6e4;color:#0f766e;font-weight:500;white-space:nowrap}
      .chips button:hover:not(:disabled){background:#ccfbf1}
      .btn-add{width:100%;background:#f0fdfa;border:1px dashed #14b8a6;color:#0f766e;font-weight:600;padding:6px 8px}
      .btn-add:hover:not(:disabled){background:#ccfbf1}
      .clr{padding:2px 7px;font-size:11px;line-height:1.2;border-radius:6px;flex:none}
      .tlist{display:grid;grid-template-columns:minmax(0,1fr);gap:4px;font-size:11.5px;min-width:0}
      .titem{display:flex;gap:6px;align-items:center;background:#f1f5f9;border:1px solid #e2e8f0;padding:4px 7px;border-radius:7px;min-width:0}
      .titem span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
      details.adv summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;line-height:1.3;font-weight:600;color:#475569;user-select:none;min-width:0;max-width:100%;overflow:hidden}
      details.adv summary::-webkit-details-marker{display:none}
      details.adv summary::after{content:'▾';font-size:12px;flex:none;transition:transform .15s}
      details.adv[open] summary::after{transform:rotate(180deg)}
      .adv-body{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;padding-top:6px;border-top:1px solid #e2e8f0;margin-top:4px;min-width:0}
      @media (max-width:480px){
        .box:not(.min){left:8px;right:8px;bottom:8px;width:auto;max-width:none;max-height:calc(100vh - 16px);max-height:calc(100dvh - 16px)}
      }
      @media (max-width:360px){
        .box:not(.min){left:6px;right:6px;bottom:6px;max-height:calc(100dvh - 12px)}
        #bd{padding:7px;gap:6px}
        .card{padding:7px}
      }
      #go{width:100%;padding:9px 12px;border:none;border-radius:9px;background:#0f766e;color:#fff;font-size:13px;font-weight:600;letter-spacing:.2px}
      #go:hover:not(:disabled){background:#115e59}
      #go.stop{background:#dc2626}
      #go.stop:hover:not(:disabled){background:#b91c1c}
      #skipWait{width:100%;padding:7px 10px;border:1px solid #99f6e4;border-radius:8px;background:#f0fdfa;color:#0f766e;font-weight:600}
      #skipWait:hover:not(:disabled){background:#ccfbf1}
      .box.dark #skipWait{background:#134e4a;border-color:#0d9488;color:#99f6e4}
      #cancel{width:100%;padding:7px 10px;border:none;border-radius:8px;background:#f59e0b;color:#fff;font-weight:600}
      #matchBar{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      #bookNowBtn{padding:8px 10px;border:none;border-radius:8px;background:#0f766e;color:#fff;font-weight:600}
      #bookNowBtn:hover:not(:disabled){background:#115e59}
      #contSearchBtn{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f1f5f9;color:#0f172a;font-weight:600}
      .box.dark #contSearchBtn{background:#334155;color:#f1f5f9;border-color:#475569}
      #err{color:#dc2626;background:#fef2f2;border:1px solid #fecaca;padding:5px 8px;border-radius:7px;font-size:11.5px;margin:0}
      pre{margin:0;max-height:120px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:11px/1.4 ui-monospace,monospace;background:#0f172a;color:#e2e8f0;padding:7px 8px;border-radius:8px}
      small{opacity:.8;font-size:11px}
      .box.dark{background:#0f172a;color:#e2e8f0;border-color:#334155}
      .box.dark .hd,.box.min.dark,.box.min.dark .hd{background:#0d4f4a;border-color:#0d4f4a}
      .box.dark .card{background:#1e293b;border-color:#334155}
      .box.dark .ctitle,.box.dark .field,.box.dark details.adv summary{color:#94a3b8}
      .box.dark input[type=date],.box.dark input[type=time],.box.dark input[type=number],.box.dark input[type=text],.box.dark select{background:#0f172a;color:#f1f5f9;border-color:#475569;color-scheme:dark}
      .box.dark button{background:#334155;color:#f1f5f9;border-color:#475569}
      .box.dark button:hover:not(:disabled){background:#475569}
      .box.dark .chips button,.box.dark .btn-add{background:#134e4a;border-color:#0d9488;color:#99f6e4}
      .box.dark .titem{background:#0f172a;border-color:#334155}
      .box.dark .adv-body{border-top-color:#334155}
      .box.dark #err{background:#450a0a;border-color:#991b1b;color:#fca5a5}
      @media (prefers-color-scheme:dark){
        .box{background:#0f172a;color:#e2e8f0;border-color:#334155}
        .box .hd,.box.min,.box.min .hd{background:#0d4f4a;border-color:#0d4f4a}
        .card{background:#1e293b;border-color:#334155}
        .ctitle,.field,details.adv summary{color:#94a3b8}
        input[type=date],input[type=time],input[type=number],input[type=text],select{background:#0f172a;color:#f1f5f9;border-color:#475569;color-scheme:dark}
        button{background:#334155;color:#f1f5f9;border-color:#475569}
        button:hover:not(:disabled){background:#475569}
        .chips button,.btn-add{background:#134e4a;border-color:#0d9488;color:#99f6e4}
        .titem{background:#0f172a;border-color:#334155}
        .adv-body{border-top-color:#334155}
        #err{background:#450a0a;border-color:#991b1b;color:#fca5a5}
      }
    </style>
    <div class="box" id="box" role="region" aria-label="MHRS Randevu Takipçisi">
      <div class="hd" id="hd"><span class="dot" id="dot" aria-hidden="true"></span><b>MHRS Takipçi <small id="ver"></small></b><span id="st" role="status" aria-live="polite">durdu</span><button id="tg" type="button" aria-label="Paneli gizle" aria-expanded="true">▶</button></div>
      <div id="bd">
        <div class="card">
          <div class="ctitle"><span>Tarih & Saat Aralığı</span></div>
          <div class="grid2">
            <label class="field">Başlangıç<input type="date" id="from"></label>
            <label class="field">Bitiş<input type="date" id="to"></label>
          </div>
          <div class="chips"><button id="d1" type="button">Yarına kadar</button><button id="d3" type="button">3 gün</button><button id="d5" type="button">5 gün</button><button id="d7" type="button">7 gün</button></div>
          <div class="grid2">
            <label class="field">Saat (Baş.)<input type="time" id="timeFrom"></label>
            <label class="field">Saat (Bit.)<input type="time" id="timeTo"></label>
          </div>
        </div>
        <div class="card">
          <div class="ctitle"><span>Takip Listesi</span><span class="row"><small id="btnInfo"></small><button id="clrBtn" class="clr" type="button" aria-label="Tüm ara butonlarını temizle" hidden>Temizle</button></span></div>
          <div class="row between">
            <label><input type="checkbox" id="favMode"> <b>Favorilerde ara</b></label>
            <small id="favHint">Otomatik geçer</small>
          </div>
          <div id="targets" class="tlist" hidden></div>
          <button id="pickBtn" class="btn-add" type="button">+ Favori / Ara butonu ekle</button>
          <div class="row prof-row">
            <small>Profil</small>
            <select id="profSel" aria-label="Kayıtlı profil seç"></select>
            <button id="saveProf" class="clr" type="button">Kaydet</button>
            <button id="delProf" class="clr" type="button" aria-label="Seçili profili sil" hidden>×</button>
          </div>
        </div>
        <div class="card">
          <div class="row between">
            <label><input type="checkbox" id="auto"> <b>Otomatik al</b> <small>(deneysel)</small></label>
            <small id="autoHint">Sadece bildirim</small>
          </div>
        </div>
        <details class="card adv">
          <summary id="advSum">Gelişmiş Ayarlar</summary>
          <div class="adv-body">
            <div class="ctitle"><span>Zamanlayıcılar</span><button id="clrWork" class="clr" type="button" aria-label="Tüm zamanlayıcıları temizle" hidden>Tümünü kapat</button></div>
            <div id="workList" class="tlist" hidden></div>
            <div class="row"><button id="wNight" type="button">+ 19:30–00:00</button><button id="wOpen" type="button">+ 09:55–10:15</button></div>
            <div class="row"><input type="time" id="workFrom" class="grow" aria-label="Zamanlayıcı başlangıç"><input type="time" id="workTo" class="grow" aria-label="Zamanlayıcı bitiş"><button id="addWork" type="button">+ Ekle</button></div>
            <small>Birden fazla saat aralığı ekleyebilirsin. Her aralıktan 30 dk önce uyarır; başlangıçta başlatır, bitişte durdurur.</small>
            <div class="row between"><small>Kontrol aralığı (sn)</small><span class="row"><input type="number" id="minSec" min="30"> – <input type="number" id="maxSec" min="40"></span></div>
            <div class="row between"><small>Günlük limit (0=yok)</small><span class="row"><small id="dailyInfo"></small><input type="number" id="dailyLimit" min="0" max="2000"></span></div>
            <div class="row between"><small>Otomatik alma bekleme (sn)</small><input type="number" id="bookDelay" min="0" max="15"></div>
            <div class="row between"><button id="pickScope" type="button">Sonuç alanı seç</button><span class="row"><small id="scopeInfo"></small><button id="clrScope" class="clr" type="button" aria-label="Sonuç alanını sıfırla" hidden>×</button></span></div>
            <label class="field">Hariç tut (hastane / ilçe)<input type="text" id="excludeTerms" placeholder="Şile, Sultanbeyli, ..." autocomplete="off" spellcheck="false"></label>
            <small>İstemediğin hastane veya ilçeleri virgülle ayırarak yaz (ör. Şile, Sultanbeyli); bu kartlar hiç açılmadan atlanır.</small>
            <div class="row between"><small id="skipInfo" title="Bildirimde &quot;Aramaya Devam&quot; dediğin randevular (aynı tarih, saat, hastane ve hekim) tekrar bildirilmez.">Atlanan randevu yok</small><button id="clrSkip" class="clr" type="button" aria-label="Atlanan randevu listesini sıfırla" hidden>Sıfırla</button></div>
            <div class="row"><label class="grow"><small>ntfy</small> <input type="text" id="ntfy" placeholder="ör. mhrs-gizli-8x4k" autocomplete="off" spellcheck="false"></label><button id="testNtfy" type="button">Test</button></div>
            <div class="row between"><small>Önerilen: 60–120 sn · 200/gün</small><button id="resetAdv" class="clr" type="button">Varsayılana döndür</button></div>
          </div>
        </details>
        <p id="err" role="alert" hidden></p>
        <button id="go" type="button">▶ Takibi Başlat</button>
        <button id="skipWait" type="button" hidden>⏭ Şimdi Kontrol Et</button>
        <button id="cancel" type="button" hidden>Otomatik almayı iptal et</button>
        <div id="matchBar" hidden><button id="bookNowBtn" type="button">✓ Randevuyu Al</button><button id="contSearchBtn" type="button">↻ Aramaya Devam</button></div>
        <details class="card logbox">
          <summary><span id="logLast">Kayıtlar (son 100)</span></summary>
          <div class="row between" style="margin-top:6px"><small id="statLine"></small><span class="row"><button id="copyLogs" class="clr" type="button">Kopyala</button><button id="clrLogs" class="clr" type="button">Temizle</button></span></div>
          <pre id="log" aria-live="polite"></pre>
        </details>
      </div>
    </div>`;
  const $ = (id) => root.getElementById(id);

  function getTodayStats() {
    const today = todayISO();
    if (!cfg.stats || cfg.stats.date !== today) {
      cfg.stats = { date: today, matches: 0, rateLimits: [] };
    }
    return cfg.stats;
  }

  function buildDiagnosticReport() {
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    const st = getTodayStats();
    const ver = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) ? 'v' + GM_info.script.version : '';
    const rlStr = st.rateLimits.length
      ? st.rateLimits.map((r) => `${r.at} @ ${r.daily}. sorgu (oturum ${r.session}. / ${r.mins} dk)`).join(' ; ')
      : 'yok';
    const wsList = cfg.workSchedules.length ? cfg.workSchedules.map((s) => `${s.from}-${s.to}`).join(', ') : 'kapalı';
    const header = [
      `MHRS Takipçi ${ver} | ${dq.today}`,
      `Aralık: ${cfg.minSec}-${cfg.maxSec} sn | Günlük: ${dq.used}/${cfg.dailyLimit} | Zamanlayıcı: ${wsList} | Otomatik: ${cfg.autoBook ? 'açık' : 'kapalı'}`,
      `Bugün eşleşme: ${st.matches} | RNDS1000 (${st.rateLimits.length}): ${rlStr}`,
      '--- Kayıtlar ---',
    ].join('\n');
    return header + '\n' + logLines.join('\n');
  }

  function renderLogs() {
    $('log').textContent = logLines.join('\n');
    $('log').scrollTop = 1e9;
    if ($('logLast')) $('logLast').textContent = logLines.length ? ('Kayıtlar · ' + logLines[logLines.length - 1]) : 'Kayıtlar (son 100)';
    if ($('statLine')) {
      const st = getTodayStats();
      $('statLine').textContent = `Eşleşme: ${st.matches} · RNDS1000: ${st.rateLimits.length}`;
    }
  }

  function log(msg) {
    const line = new Date().toLocaleTimeString('tr-TR') + ' ' + msg;
    logLines.push(line);
    if (logLines.length > 100) logLines.shift();
    try { GM_setValue('logs', JSON.stringify(logLines)); } catch (e) { /* yoksay */ }
    renderLogs();
  }
  const fmtHM = (ts) => new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const pushNativeStatus = (t) => {
    if (window.__mhrsBridge && window.__mhrsBridge.onStatus) {
      try { window.__mhrsBridge.onStatus(!!cfg.running, t); } catch (e) { /* yoksay */ }
    }
  };
  const setStatus = (t) => { $('st').textContent = t; $('st').title = t; $('hd').title = 'MHRS Takipçi — ' + t; };
  function setErr(msg) {
    $('err').textContent = msg || '';
    $('err').hidden = !msg;
  }
  // "Yarına kadar / 3 / 5 / 7 gün" gibi göreli aralıkları her başlatmada bugünden itibaren yeniler.
  function refreshRelativeDates() {
    if (!(cfg.relDays > 0)) return;
    const r = resolveProfileDates({ relDays: cfg.relDays }, cfg.from, cfg.to);
    if (r.from === cfg.from && r.to === cfg.to) return;
    cfg.from = r.from;
    cfg.to = r.to;
    save();
    render();
  }

  function validateRange() {
    if (cfg.to && cfg.to < todayISO()) {
      setErr('Bitiş tarihi geçmişte kaldı; yeni bir tarih aralığı seç.');
      return false;
    }
    if (cfg.to && cfg.from && cfg.to < cfg.from) {
      setErr('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return false;
    }
    if (cfg.timeTo && cfg.timeFrom && cfg.timeTo < cfg.timeFrom) {
      setErr('Bitiş saati başlangıç saatinden önce olamaz.');
      return false;
    }
    setErr('');
    return true;
  }

  function setCollapsed(min) {
    $('bd').hidden = min;
    $('box').classList.toggle('min', min);
    $('tg').textContent = min ? '◀' : '▶';
    $('tg').setAttribute('aria-expanded', String(!min));
    $('tg').setAttribute('aria-label', min ? 'Paneli aç' : 'Paneli gizle');
  }

  function isLoginScreen() {
    if ([...document.querySelectorAll('input[type="password"]')].some(isVisible)) return true;
    const t = document.body ? document.body.innerText || '' : '';
    return /e-devlet\s*ile\s*giriş|vatandaş\s*giriş/i.test(t);
  }

  function render() {
    $('from').value = cfg.from; $('to').value = cfg.to;
    $('timeFrom').value = cfg.timeFrom; $('timeTo').value = cfg.timeTo;
    $('clrWork').hidden = !cfg.workSchedules.length;
    const wBox = $('workList');
    wBox.hidden = !cfg.workSchedules.length;
    wBox.textContent = '';
    cfg.workSchedules.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'titem';
      const sp = document.createElement('span');
      sp.textContent = `⏰ ${s.from}–${s.to}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'clr';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `${s.from}–${s.to} zamanlayıcısını kaldır`);
      rm.addEventListener('click', () => {
        cfg.workSchedules.splice(i, 1);
        cfg.workFrom = cfg.workSchedules[0] ? cfg.workSchedules[0].from : '';
        cfg.workTo = cfg.workSchedules[0] ? cfg.workSchedules[0].to : '';
        save(); render(); syncNativeSchedule();
        log(`Zamanlayıcı kaldırıldı: ${s.from}–${s.to}.`);
      });
      row.appendChild(sp);
      row.appendChild(rm);
      wBox.appendChild(row);
    });
    $('minSec').value = cfg.minSec; $('maxSec').value = cfg.maxSec;
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    $('dailyLimit').value = cfg.dailyLimit;
    $('dailyInfo').textContent = cfg.dailyLimit > 0 ? `${dq.used}/${cfg.dailyLimit}` : `${dq.used} bugün`;
    $('favMode').checked = cfg.favMode;
    $('favHint').textContent = cfg.favMode ? 'Ana sayfadan geçer' : 'Normal arama';
    $('auto').checked = cfg.autoBook;
    $('autoHint').textContent = cfg.autoBook ? `${cfg.bookDelaySec} sn bekleyip alır` : 'Sadece bildirim';
    $('bookDelay').value = cfg.bookDelaySec;
    $('bookDelay').disabled = !cfg.autoBook;
    $('scopeInfo').textContent = cfg.scopeSel ? 'seçili' : 'tüm sayfa';
    $('clrScope').hidden = !cfg.scopeSel;
    $('btnInfo').textContent = cfg.targets.length ? `${cfg.targets.length} favori seçili` : 'otomatik ("Randevu Ara")';
    $('clrBtn').hidden = !cfg.targets.length;
    const tBox = $('targets');
    tBox.hidden = !cfg.targets.length;
    tBox.textContent = '';
    cfg.targets.forEach((t, i) => {
      const row = document.createElement('div');
      row.className = 'titem';
      const sp = document.createElement('span');
      const full = t.cardText || t.label || `Favori ${i + 1}`;
      sp.textContent = `${i + 1}. ${targetDisplayName(t, i)}`;
      sp.title = full;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'clr';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `${full} favorisini kaldır`);
      rm.addEventListener('click', () => {
        cfg.targets.splice(i, 1);
        if (targetIdx >= cfg.targets.length) targetIdx = 0;
        targetQueue = [];
        cfg.searchSel = cfg.targets[0] ? cfg.targets[0].sel : '';
        cfg.searchLabel = cfg.targets[0] ? cfg.targets[0].label : '';
        cfg.searchCardText = cfg.targets[0] ? cfg.targets[0].cardText : '';
        save(); render();
        log(`Favori kaldırıldı (${cfg.targets.length} kaldı).`);
      });
      row.appendChild(sp);
      row.appendChild(rm);
      tBox.appendChild(row);
    });
    const pSel = $('profSel');
    pSel.textContent = '';
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = cfg.profiles.length ? '— Profil seç —' : '— Kayıtlı profil yok —';
    pSel.appendChild(emptyOpt);
    cfg.profiles.forEach((p) => {
      const o = document.createElement('option');
      o.value = p.name;
      o.textContent = `${p.name} (${p.targets.length})`;
      pSel.appendChild(o);
    });
    pSel.value = cfg.activeProfile || '';
    $('delProf').hidden = !cfg.activeProfile;
    $('ntfy').value = cfg.ntfyTopic;
    $('testNtfy').disabled = !cfg.ntfyTopic;
    $('excludeTerms').value = cfg.excludeTerms;
    $('skipInfo').textContent = cfg.skippedSlots.length ? `Atlanan randevu: ${cfg.skippedSlots.length} (tekrar bildirilmez)` : 'Atlanan randevu yok';
    $('clrSkip').hidden = !cfg.skippedSlots.length;
    $('go').textContent = cfg.running ? '■ Takibi Durdur' : '▶ Takibi Başlat';
    $('go').classList.toggle('stop', cfg.running);
    $('skipWait').hidden = !cfg.running;
    $('skipWait').disabled = !cfg.running || busy || cooldownUntil > Date.now() || dq.reached;
    $('dot').classList.toggle('on', cfg.running);
    $('box').classList.toggle('on', cfg.running);
    const advTags = [];
    if (cfg.workSchedules.length === 1) advTags.push(`⏰${cfg.workSchedules[0].from}–${cfg.workSchedules[0].to}`);
    else if (cfg.workSchedules.length > 1) advTags.push(`⏰${cfg.workSchedules.length} aralık`);
    if (cfg.dailyLimit > 0) advTags.push(`${dq.used}/${cfg.dailyLimit}`);
    const exclCount = parseExcludeTerms(cfg.excludeTerms).length;
    if (exclCount > 0) advTags.push(`hariç:${exclCount}`);
    if (cfg.ntfyTopic) advTags.push('ntfy');
    $('advSum').textContent = advTags.length ? `Gelişmiş · ${advTags.join(' · ')}` : 'Gelişmiş Ayarlar';
    validateRange();
  }

  /* ================= Bildirim / alarm ================= */

  let audioCtx = null;
  function ensureAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* ses yoksa sessiz devam */ }
  }
  function alarm(n = 6) {
    // Android APK'da ses/titreşim yönetimi yerel bildirim servisine bırakılır (Sessiz / Rahatsız Etme moduna uyum için).
    if (window.__mhrsBridge && window.__mhrsBridge.notify) return;
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    for (let i = 0; i < n; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = t0 + i * 0.35;
      o.frequency.value = i % 2 ? 880 : 660;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.32);
    }
  }
  const toAsciiHeader = (s) => s
    .replace(/ğ/g, 'g').replace(/Ğ/g, 'G')
    .replace(/ü/g, 'u').replace(/Ü/g, 'U')
    .replace(/ş/g, 's').replace(/Ş/g, 'S')
    .replace(/ı/g, 'i').replace(/İ/g, 'I')
    .replace(/ö/g, 'o').replace(/Ö/g, 'O')
    .replace(/ç/g, 'c').replace(/Ç/g, 'C')
    .replace(/[^\x20-\x7E]/g, '');

  function sendNtfy(title, body, opts = {}) {
    const topic = opts.topic || cfg.ntfyTopic;
    if (!topic || typeof GM_xmlhttpRequest !== 'function') return Promise.resolve(false);
    return new Promise((resolve) => {
      try {
        GM_xmlhttpRequest({
          method: 'POST',
          url: 'https://ntfy.sh/' + encodeURIComponent(topic),
          data: body,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Title: toAsciiHeader(title),
            Priority: opts.priority || 'high',
            Tags: opts.tags || 'bell',
          },
          timeout: 8000,
          onload: (r) => resolve(r.status >= 200 && r.status < 300),
          onerror: () => resolve(false),
          ontimeout: () => resolve(false),
        });
      } catch (e) {
        console.warn('[MHRS Takipçi] ntfy hatası:', e);
        resolve(false);
      }
    });
  }

  function notify(title, body, ntfyOpts) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, requireInteraction: true });
    } catch (e) { /* bildirim desteklenmiyor */ }
    if (origTitle === null) {
      origTitle = document.title;
      window.addEventListener('focus', () => {
        if (origTitle !== null) { document.title = origTitle; origTitle = null; }
      }, { once: true });
    }
    document.title = '🔔 ' + title;
    if (window.__mhrsBridge && window.__mhrsBridge.notify) {
      try { window.__mhrsBridge.notify(title, body, !ntfyOpts || ntfyOpts.priority === 'high'); } catch (e) { /* yoksay */ }
    }
    if (cfg.ntfyTopic) sendNtfy(title, body, ntfyOpts);
  }

  function notifyMatch(title, body, ntfyOpts) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, requireInteraction: true });
    } catch (e) { /* bildirim desteklenmiyor */ }
    if (origTitle === null) {
      origTitle = document.title;
      window.addEventListener('focus', () => {
        if (origTitle !== null) { document.title = origTitle; origTitle = null; }
      }, { once: true });
    }
    document.title = '🔔 ' + title;
    if (window.__mhrsBridge && window.__mhrsBridge.notifyMatch) {
      try { window.__mhrsBridge.notifyMatch(title, body); } catch (e) { /* yoksay */ }
    } else if (window.__mhrsBridge && window.__mhrsBridge.notify) {
      try { window.__mhrsBridge.notify(title, body, true); } catch (e) { /* yoksay */ }
    }
    if (cfg.ntfyTopic) sendNtfy(title, body, ntfyOpts);
  }

  function clearMatchNotif() {
    if (window.__mhrsBridge && window.__mhrsBridge.clearMatchNotif) {
      try { window.__mhrsBridge.clearMatchNotif(); } catch (e) { /* yoksay */ }
    }
  }

  /* ================= Sayfa etkileşimi ================= */

  function cssPath(el) {
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) {
        parts.unshift('#' + CSS.escape(el.id)); break;
      }
      const p = el.parentElement;
      let part = el.tagName.toLowerCase();
      if (p) {
        const same = [...p.children].filter((c) => c.tagName === el.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(el) + 1})`;
      }
      parts.unshift(part);
      el = p;
    }
    return parts.join(' > ');
  }

  // Seçilen butonun bulunduğu favori kartının metin imzasını bulur (sıra değişse de aynı kartı bulmak için).
  function cardTextOf(btn) {
    let node = btn && btn.parentElement;
    const btnLbl = labelOf(btn).toLocaleLowerCase('tr');
    for (let i = 0; node && i < 6 && node !== document.body; i++, node = node.parentElement) {
      const sameBtns = btnLbl ? [...node.querySelectorAll(CLICKABLE)].filter((b) => isVisible(b) && labelOf(b).toLocaleLowerCase('tr') === btnLbl).length : 1;
      if (sameBtns > 1) break;
      const sig = extractCardSignature(node.innerText || '');
      if (sig.length >= 6) return sig;
    }
    return '';
  }

  function pick(what, preferClickable = false) {
    if (cancelActivePick) cancelActivePick();
    const wasCollapsed = $('bd').hidden;
    setCollapsed(true);
    $('dot').classList.add('pick');
    setStatus(`${what} seç…`);
    return new Promise((resolve) => {
      let last = null;
      const targetOf = (el) => (preferClickable && el && el.closest ? el.closest(CLICKABLE) || el : el);
      const finish = (val) => {
        cleanup();
        if (cancelActivePick === cancel) cancelActivePick = null;
        $('dot').classList.remove('pick');
        setCollapsed(wasCollapsed);
        if (!cfg.running) setStatus('durdu');
        resolve(val);
      };
      const cancel = () => finish(null);
      const over = (e) => { if (e.target === host) return; if (last) last.style.outline = ''; last = targetOf(e.target); last.style.outline = '2px dashed #08f'; };
      const block = (e) => { if (e.target !== host) { e.preventDefault(); e.stopPropagation(); } };
      const click = (e) => { if (e.target === host) return; block(e); const picked = targetOf(e.target) || last; finish(picked ? { sel: cssPath(picked), label: labelOf(picked), cardText: preferClickable ? cardTextOf(picked) : '' } : null); };
      const key = (e) => { if (e.key === 'Escape') cancel(); };
      const cleanup = () => {
        if (last) last.style.outline = '';
        document.removeEventListener('mouseover', over, true);
        document.removeEventListener('pointerdown', block, true);
        document.removeEventListener('mousedown', block, true);
        document.removeEventListener('mouseup', block, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
      };
      cancelActivePick = cancel;
      document.addEventListener('mouseover', over, true);
      document.addEventListener('pointerdown', block, true);
      document.addEventListener('mousedown', block, true);
      document.addEventListener('mouseup', block, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
      log(`${what} için sayfada ilgili yere tıkla (Esc: iptal).`);
    });
  }

  function getScope() {
    if (cfg.scopeSel) {
      const el = safeQuery(cfg.scopeSel);
      if (el) return el;
      log('Seçili sonuç alanı bulunamadı, tüm sayfa taranıyor.');
    }
    return document.body;
  }

  function findSearchButtonFor(target) {
    if (!target) return null;
    if (target.cardText) {
      const wantCard = target.cardText.toLocaleLowerCase('tr');
      const wantLbl = target.label ? target.label.toLocaleLowerCase('tr') : '';
      const byCard = [...document.querySelectorAll(CLICKABLE)].find((b) => {
        if (!isVisible(b) || b.closest('header,nav,.ant-layout-header')) return false;
        if (wantLbl && labelOf(b).toLocaleLowerCase('tr') !== wantLbl) return false;
        const sig = cardTextOf(b).toLocaleLowerCase('tr');
        return sig && (sig === wantCard || sig.includes(wantCard) || wantCard.includes(sig));
      });
      if (byCard) return byCard;
    }
    if (target.sel) {
      const el = safeQuery(target.sel);
      if (!el || !isVisible(el)) return null;
      if (target.label && labelOf(el).toLocaleLowerCase('tr') !== target.label.toLocaleLowerCase('tr')) return null;
      return el;
    }
    return null;
  }

  function findSearchButton(target) {
    if (target) return findSearchButtonFor(target);
    if (cfg.targets.length) {
      for (const t of cfg.targets) {
        const el = findSearchButtonFor(t);
        if (el) return el;
      }
      return null;
    }
    return [...document.querySelectorAll(CLICKABLE)].find((b) => {
      if (!isVisible(b) || b.closest('header,nav,.ant-layout-header')) return false;
      const t = (b.innerText || b.value || '').trim();
      if (cfg.favMode && isFavoritesScreen()) return /^randevu\s*(al|ara)$/i.test(t);
      return /^randevu\s*ara$/i.test(t);
    }) || null;
  }

  // DOM bir süre sakinleşene kadar bekler (sonuçlar yüklensin diye). APK'da yerel zamanlayıcı kullanır.
  function settle(quietMs = 1500, maxMs = 12000) {
    if (!document.body) return sleep(quietMs);
    if (window.__nativeDelay) {
      return (async () => {
        let lastMut = Date.now();
        const obs = new MutationObserver(() => { lastMut = Date.now(); });
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
        const step = Math.min(300, Math.max(80, Math.floor(quietMs / 2)));
        const end = Date.now() + maxMs;
        try {
          while (Date.now() < end) {
            await sleep(step);
            if (Date.now() - lastMut >= quietMs) break;
          }
        } finally {
          obs.disconnect();
        }
      })();
    }
    return new Promise((resolve) => {
      let t;
      const obs = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, quietMs); });
      const done = () => { obs.disconnect(); clearTimeout(t); clearTimeout(cap); resolve(); };
      const cap = setTimeout(done, maxMs);
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      t = setTimeout(done, quietMs);
    });
  }

  async function waitFor(fn, ms, stepMs = 250) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const r = fn(); if (r) return r; await sleep(stepMs); }
    return null;
  }

  // Captcha / hız sınırı / oturum düşmesi: aşmaya çalışmaz, durur ve haber verir.
  function detectBlock() {
    if (document.querySelector('iframe[src*="captcha" i], .g-recaptcha, [class*="captcha" i]')) return 'Güvenlik doğrulaması (captcha) göründü';
    if ([...document.querySelectorAll('input[type="password"]')].some(isVisible)) return 'Giriş ekranı göründü (oturum düşmüş olabilir)';
    const t = document.body ? document.body.innerText || '' : '';
    if (/robot\s*değil|güvenlik\s*doğrulama/i.test(t)) return 'Güvenlik doğrulaması istendi';
    if (isRateLimitText(t)) return '__RATE_LIMIT__';
    if (isAppErrorText(t)) return '__APP_ERROR__';
    if (/oturum(unuz)?\s*(süresi|sonlan|zaman\s*aşım)/i.test(t)) return 'Oturum süresi doldu';
    return '';
  }

  function isLoadingSpinnerVisible() {
    return [...document.querySelectorAll('.ant-spin-spinning, .ant-skeleton, [aria-busy="true"]')].some(isVisible);
  }

  function findTempErrorModal() {
    const dialogs = [...document.querySelectorAll('[role="dialog"],.ant-modal,.ant-modal-confirm')].filter(isVisible);
    for (const d of dialogs) {
      const t = d.innerText || '';
      if (/bağlantı\s*hatası|sunucuya\s*ulaşılamadı|network\s*error|bir\s*hata\s*oluştu|işlem\s*sırasında\s*hata/i.test(t) && !isRateLimitText(t)) {
        const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|kapat|ok)$/i.test(labelOf(b)));
        return { dialog: d, okBtn: okBtn || null };
      }
    }
    return null;
  }

  function findRateLimitModal() {
    const dialogs = [...document.querySelectorAll('[role="dialog"],.ant-modal,.ant-modal-confirm')].filter(isVisible);
    for (const d of dialogs) {
      if (!isRateLimitText(d.innerText || '')) continue;
      const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|kapat|ok)$/i.test(labelOf(b)));
      return { dialog: d, okBtn: okBtn || null };
    }
    return null;
  }

  // Eşleşen tarihlerden herhangi birinin tıklanabilir "Randevu Al/Seç" elemanını döndürür (en erken tarihten başlayarak, hariç tutulanları atlayıp skipCount ile sıradaki doktora geçer).
  function findSlotEntry(scope, slotOrList, skipCount = 0) {
    const slotList = Array.isArray(slotOrList) ? slotOrList : (slotOrList ? [slotOrList] : []);
    if (!slotList.length) return null;
    const exclTerms = parseExcludeTerms(cfg.excludeTerms);
    const hits = [];
    for (const el of scope.querySelectorAll('*')) {
      if (!isVisible(el) || el.closest('#mhrs-takipci-host')) continue;
      const txt = el.textContent || '';
      if (txt.length > 160) continue;
      const found = extractSlots(txt).find((s) => slotList.some((w) => s.iso === w.iso && (!w.time || s.time === w.time)));
      if (found) hits.push({ el, slot: found });
    }
    const leaves = hits.filter((h) => !hits.some((other) => other.el !== h.el && h.el.contains(other.el)));
    const targets = [];
    const seen = new Set();
    for (const leaf of leaves) {
      if (exclTerms.length) {
        const card = leaf.el.closest && leaf.el.closest('.ant-list-item, .ant-card, tr, li');
        if (card && matchesExcludeTerms(card.innerText || '', exclTerms)) continue;
      }
      let node = leaf.el;
      let chosen = leaf.el;
      for (let i = 0; node && i < 6; i++, node = node.parentElement) {
        if (i > 0 && extractSlots(node.textContent || '').length > 1) break;
        const b = [...node.querySelectorAll(CLICKABLE)].filter(isVisible).find((x) => /^(randevu\s*al|seç|randevuyu\s*seç|al)$/i.test(labelOf(x)));
        if (b) { chosen = b; break; }
        if (node.matches && node.matches(CLICKABLE)) { chosen = node; break; }
      }
      if (!seen.has(chosen)) {
        seen.add(chosen);
        targets.push({ el: chosen, slot: leaf.slot });
      }
    }
    targets.sort((a, b) => (a.slot.iso + a.slot.time).localeCompare(b.slot.iso + b.slot.time));
    return targets[skipCount] || null;
  }

  function findSlotClickable(scope, slotOrList, skipCount = 0) {
    const entry = findSlotEntry(scope, slotOrList, skipCount);
    return entry ? entry.el : null;
  }

  const DIALOG_SEL = '[role="dialog"],[aria-modal="true"],.ant-modal,.ant-modal-wrap,.modal,mat-dialog-container,.cdk-overlay-container';

  function isExistingApptDialog(el) {
    return /iptal|çakışan|\bRND5003\b|zaten\s+.*randevu|mevcut\s+randevu|aktif\s+randevu|başka\s+bir\s+randevu|aynı\s+(?:branş|klinik|poliklinik).*randevu/i.test((el && el.innerText) || '');
  }

  function findBookingInfoModal() {
    const visible = [...document.querySelectorAll(DIALOG_SEL)].filter(isVisible);
    if (visible.some(isExistingApptDialog)) return null;
    for (const d of visible) {
      const txt = d.innerText || '';
      if (!isBookingInfoText(txt) || isRateLimitText(txt)) continue;
      const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|ok|devam)$/i.test(labelOf(b)));
      if (okBtn) return { dialog: d, okBtn };
    }
    return null;
  }

  function findSlotGoneModal() {
    const visible = [...document.querySelectorAll(DIALOG_SEL)].filter(isVisible);
    for (const d of visible) {
      const txt = d.innerText || '';
      if (!isSlotGoneText(txt)) continue;
      const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|kapat|ok)$/i.test(labelOf(b)));
      return { dialog: d, okBtn: okBtn || null };
    }
    return null;
  }

  function findDialogConfirm() {
    const visible = [...document.querySelectorAll(DIALOG_SEL)].filter(isVisible);
    // Önce tüm açık pencerelerde mevcut randevu/iptal uyarısı var mı kontrol et; varsa asla otomatik tıklama.
    if (visible.some(isExistingApptDialog)) return 'EXISTING_APPT';
    for (const d of visible) {
      for (const b of d.querySelectorAll(CLICKABLE)) {
        if (isVisible(b) && !isDisabledEl(b) && /^(randevu(yu)?\s*(onayla|al)|onayla|evet)$/i.test(labelOf(b))) return b;
      }
    }
    // Bazı MHRS ekranlarında özet görünümü modal yerine sayfa/çekmece içinde olabilir; yalnızca açık "Randevu Onayla" butonunu ara.
    if (!isExistingApptDialog(document.body)) {
      const pageConfirm = [...document.querySelectorAll(CLICKABLE)].find(
        (b) => isVisible(b) && !isDisabledEl(b) && !b.closest('#mhrs-takipci-host, header, nav') && /^randevu(yu)?\s*onayla$/i.test(labelOf(b))
      );
      if (pageConfirm) return pageConfirm;
    }
    return null;
  }

  // MHRS'de randevu bulunamayınca açılan "Bilgi / RND4023" penceresini bulur ve "Tamam" butonunu döndürür.
  function findNoResultModal() {
    for (const d of document.querySelectorAll(DIALOG_SEL)) {
      if (!isVisible(d)) continue;
      if (!isNoResultText(d.innerText || '')) continue;
      const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|kapat|ok)$/i.test(labelOf(b))) || null;
      return { dialog: d, okBtn };
    }
    return null;
  }

  // MHRS'de randevu varken açılan "Alternatif Hastaneler / RND4003" bilgi penceresini bulur (kapatılıp gerçek sonuç okunur).
  function findAltHospitalModal() {
    for (const d of document.querySelectorAll(DIALOG_SEL)) {
      if (!isVisible(d)) continue;
      const txt = d.innerText || '';
      if (isNoResultText(txt) || !isAltHospitalText(txt)) continue;
      const okBtn = [...d.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(tamam|kapat|ok)$/i.test(labelOf(b))) || null;
      return { dialog: d, okBtn };
    }
    return null;
  }

  // Favori sadece hekim içeriyorsa açılan "Hekimler" seçim penceresindeki tıklanabilir hekim/hastane kartını bulur.
  function findDoctorModalItem() {
    for (const d of document.querySelectorAll(DIALOG_SEL)) {
      if (!isVisible(d)) continue;
      const txt = d.innerText || '';
      if (!/\bHekimler\b/i.test(txt) || isNoResultText(txt)) continue;
      const body = d.querySelector('.ant-modal-body, .modal-body') || d;
      const ok = (el) => {
        if (!isVisible(el) || el.closest('.ant-modal-close, .ant-modal-header')) return false;
        const t = (el.innerText || '').trim();
        return t.length >= 15 && t.length <= 320 && !/^hekimler$/i.test(t);
      };
      const direct = [...body.querySelectorAll('.ant-list-item, .ant-card, [role="button"], li, button, a, tr')].find(ok);
      if (direct) return direct;
      const pointer = [...body.querySelectorAll('div')].reverse().find((el) => ok(el) && getComputedStyle(el).cursor === 'pointer');
      if (pointer) return pointer;
      const deepest = [...body.querySelectorAll('div')].reverse().find((el) => ok(el) && el.children.length <= 6);
      if (deepest) return deepest;
    }
    return null;
  }

  // MHRS sonuç listesindeki "Randevu Kriterleri" filtresini seçili saat/tarih aralığına göre uygular (genel aramalarda hız kazandırır).
  function findMhrsFilterButton() {
    const icon = [...document.querySelectorAll('.anticon-filter, [data-icon="filter"]')].find(
      (el) => isVisible(el) && !el.closest('#mhrs-takipci-host, header, nav')
    );
    if (icon) {
      const t = icon.closest(CLICKABLE) || icon.parentElement || icon;
      if (isVisible(t)) return t;
    }
    // Ekran dışında (sayfa kaydırılmış) olsa da bulunur; tıklamadan önce görünür alana kaydırılır.
    return [...document.querySelectorAll(CLICKABLE)].find((b) => {
      if (!isVisible(b) || b.closest('#mhrs-takipci-host, header, nav')) return false;
      return /^(arama\s*)?filtre(le|leme)?$|^randevu\s*kriterleri$/i.test(labelOf(b));
    }) || null;
  }

  function findMhrsFilterModal() {
    for (const d of document.querySelectorAll(DIALOG_SEL)) {
      if (!isVisible(d)) continue;
      const t = (d.innerText || '').toLocaleLowerCase('tr');
      if (t.includes('randevu kriterleri') && t.includes('seçimi uygula')) return d;
    }
    return null;
  }

  // Onay kutusunun yazısını bulur: label yoksa yalnızca bu kutuyu içeren en yakın üst öğenin metni kullanılır.
  function filterCheckboxLabel(inp) {
    let el = inp.closest('label, .ant-checkbox-wrapper') || inp.parentElement;
    for (let up = 0; el && up < 4; up++, el = el.parentElement) {
      const t = (el.innerText || '').trim();
      if (t) return el.querySelectorAll('input[type="checkbox"]').length === 1 ? { el, text: t } : null;
    }
    return null;
  }

  let filterMissLogged = false;
  async function applyMhrsTimeFilterIfAvailable() {
    if (!cfg.timeFrom && !cfg.timeTo) return false;
    const want = new Set(computeMhrsFilterBuckets(cfg.from || todayISO(), cfg.to, cfg.timeFrom, cfg.timeTo));
    if (!want.size || want.size >= 5) return false; // tüm dilimler seçiliyse filtrelemeye gerek yok
    // Önceki turdan geç açılmış bir filtre penceresi varsa doğrudan onu kullan.
    let modal = findMhrsFilterModal();
    if (!modal) {
      const filterBtn = findMhrsFilterButton() || await waitFor(findMhrsFilterButton, 3000, 200);
      if (!filterBtn) {
        if (!filterMissLogged) {
          filterMissLogged = true;
          log('MHRS saat filtresi bulunamadı; saatler sonuçlardan ayıklanacak.');
        }
        return false;
      }
      filterMissLogged = false;
      if (filterBtn.scrollIntoView) filterBtn.scrollIntoView({ block: 'center' });
      await humanPause(250, 600);
      filterBtn.click();
      // Yavaş bağlantıda pencere geç açılabilir; erken vazgeçilirse pencere boş seçimle açık kalır.
      modal = await waitFor(findMhrsFilterModal, 8000, 150);
      if (!modal) {
        log('MHRS saat filtresi penceresi açılmadı; saatler sonuçlardan ayıklanacak.');
        return false;
      }
    }
    await settle(200, 900);
    let changed = false;
    let mismatch = 0;
    const inputs = [...modal.querySelectorAll('input[type="checkbox"]')];
    for (const inp of inputs) {
      const lbl = filterCheckboxLabel(inp);
      const bucket = lbl ? matchMhrsFilterBucket(lbl.text) : '';
      if (!bucket) continue;
      const shouldCheck = want.has(bucket);
      if (!!inp.checked === shouldCheck) continue;
      await humanPause(90, 220);
      lbl.el.click();
      await sleep(300);
      if (!!inp.checked !== shouldCheck) {
        inp.click();
        await sleep(300);
      }
      if (!!inp.checked !== shouldCheck) mismatch++;
      else changed = true;
    }
    if (mismatch) log('MHRS saat filtresinde bazı seçimler işaretlenemedi; saatler sonuçlardan ayıklanacak.');
    if (changed) {
      const applyBtn = [...modal.querySelectorAll(CLICKABLE)].find(
        (b) => isVisible(b) && /^seçimi\s*uygula$/i.test(labelOf(b))
      );
      if (applyBtn) {
        await humanPause(150, 350);
        applyBtn.click();
        await waitFor(() => !findMhrsFilterModal() && !isLoadingSpinnerVisible(), 8000, 150);
        await settle(300, 1800);
        log(`MHRS saat filtresi uygulandı (${cfg.timeFrom || '00:00'}–${cfg.timeTo || '23:59'}).`);
        return true;
      }
    }
    // Değişiklik gerekmediyse veya Uygula bulunamadıysa pencereyi kapat
    const closeBtn = modal.querySelector('.ant-modal-close, button[aria-label*="close" i], button[aria-label*="kapat" i]');
    if (closeBtn && isVisible(closeBtn)) {
      closeBtn.click();
      await settle(200, 1000);
    }
    return false;
  }

  function findNextPaginationBtn() {
    const li = document.querySelector('.ant-pagination-next:not(.ant-pagination-disabled)');
    if (!li || !isVisible(li) || li.getAttribute('aria-disabled') === 'true' || li.closest('#mhrs-takipci-host')) return null;
    const btn = li.querySelector('button, a') || li;
    if (!isVisible(btn) || isDisabledEl(btn)) return null;
    return btn;
  }

  // Sonuç ekranından Favoriler / arama ekranına dönmek için MHRS geri okunu bulur.
  function findBackButton() {
    const direct = document.querySelector('.ant-page-header-back-button, button[aria-label*="geri" i], button[aria-label*="back" i], [class*="back-btn" i], [class*="backButton" i]');
    if (direct && isVisible(direct)) return direct;
    const arrow = document.querySelector('.anticon-arrow-left, [data-icon="arrow-left"]');
    if (arrow) {
      const target = arrow.closest(CLICKABLE) || arrow.parentElement || arrow;
      if (isVisible(target)) return target;
    }
    return [...document.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(geri|←|‹)$/i.test(labelOf(b))) || null;
  }

  async function returnToSearchScreen(allowHistoryFallback = true) {
    for (let step = 0; step < 2; step++) {
      if (findSearchButton()) return;
      const backBtn = findBackButton();
      await humanPause(700, 1800);
      if (backBtn) backBtn.click();
      else if (allowHistoryFallback) window.history.back();
      else return;
      await waitFor(() => findSearchButton() || findBackButton(), 3500);
      await settle(500, 2500);
    }
  }

  // Sayfa yenilenince veya Ana Sayfa'da başlatılınca: açık duyuru/bilgi penceresini kapatıp MENÜ -> Favorilerim'e otomatik geçer.
  function isFavoritesScreen() {
    const hash = (location.hash || '').toLocaleLowerCase('tr');
    if (hash.includes('favori')) return true;
    return [...document.querySelectorAll('h1,h2,h3,h4,.ant-page-header-heading-title,.ant-card-head-title')].some(
      (el) => isOnScreenVisible(el) && !el.closest('#mhrs-takipci-host') && isFavoritesLinkText(el.innerText || '')
    );
  }

  // Favoriler ekranında liste henüz gelmemişse (boş liste yazısı veya yükleniyor göstergesi) true döner.
  function isFavoritesListLoading() {
    if (!isFavoritesScreen() || findSearchButton()) return false;
    if (isLoadingSpinnerVisible()) return true;
    const emptyEl = [...document.querySelectorAll('.ant-empty, .ant-empty-description')].some(isVisible);
    return emptyEl || isEmptyListText(document.body ? document.body.innerText || '' : '');
  }

  let favEmptyStrikes = 0;
  // Liste art arda boş kalırsa sayfayı yeniler; 10 dk içinde en fazla bir kez (gerçekten boş favori listesinde döngüye girmesin).
  function reloadForEmptyFavorites() {
    const now = Date.now();
    let last = 0;
    try { last = Number(sessionStorage.getItem('__mhrsFavReload') || 0); } catch (e) { last = 0; }
    if (last && now - last < 10 * 60 * 1000) return false;
    try { sessionStorage.setItem('__mhrsFavReload', String(now)); } catch (e) { /* yoksay */ }
    favEmptyStrikes = 0;
    log('Favoriler listesi yüklenmedi; sayfa yenileniyor…');
    pushNativeStatus('Favoriler yüklenmedi, sayfa yenileniyor…');
    setTimeout(() => { try { location.reload(); } catch (e) { /* yoksay */ } }, randInt(1500, 3500));
    return true;
  }

  function isMhrsHomeScreen() {
    if (isLoginScreen() || isFavoritesScreen()) return false;
    const hash = (location.hash || '').toLocaleLowerCase('tr');
    if (hash === '' || hash === '#' || hash === '#/' || hash.includes('anasayfa') || hash.includes('home')) return true;
    const t = (document.body ? document.body.innerText || '' : '').toLocaleLowerCase('tr');
    return /hastane\s+randevusu\s+al/.test(t) && /aile\s+hekimi\s+randevusu\s+al/.test(t);
  }

  function isOnScreenVisible(el) {
    if (!el || !isVisible(el)) return false;
    if (el.closest && el.closest('.ant-drawer:not(.ant-drawer-open), .ant-modal-wrap[style*="display: none"]')) return false;
    try {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 360;
      const vh = window.innerHeight || document.documentElement.clientHeight || 640;
      if (r.width <= 0 || r.height <= 0) return false;
      if (r.right <= 2 || r.left >= vw - 2 || r.bottom <= 2 || r.top >= vh - 2) return false;
    } catch (e) { /* yoksay */ }
    return true;
  }

  function findFavoritesLink() {
    const hit = [...document.querySelectorAll('.ant-drawer-open a, .ant-drawer-open li, .ant-drawer-open .ant-menu-item, .ant-drawer-open [role="menuitem"], .ant-drawer-open button, .ant-drawer-open span, .ant-drawer-open div, a, button, [role="menuitem"], [role="button"], li, .ant-menu-item, span, div')].find((el) => {
      if (!isOnScreenVisible(el) || el.closest('#mhrs-takipci-host') || el.children.length > 4) return false;
      return isFavoritesLinkText(el.innerText || '');
    }) || null;
    if (!hit) return null;
    const clickableParent = hit.closest('a, button, [role="menuitem"], .ant-menu-item, li');
    return (clickableParent && isOnScreenVisible(clickableParent) && !clickableParent.closest('#mhrs-takipci-host')) ? clickableParent : hit;
  }

  function recordFavUrlIfHere() {
    if (!isFavoritesScreen()) return;
    const href = location.href || '';
    if (/^https:\/\/(?:[^/]+\.)?mhrs\.gov\.tr\//i.test(href) && href !== cfg.favUrl) {
      cfg.favUrl = href;
      save();
    }
  }

  function findHamburgerMenuBtn() {
    const vw = window.innerWidth || document.documentElement.clientWidth || 360;
    const isHomeLink = (el) => el && el.tagName === 'A' && /^#?\/?$/.test((el.getAttribute('href') || '').trim());
    const directSel =
      'header .anticon-menu, header [data-icon="menu"], .ant-layout-header .anticon-menu, .ant-layout-header [data-icon="menu"], .anticon-menu, [data-icon="menu"], ' +
      'button[aria-label*="menü" i], button[aria-label*="menu" i], [role="button"][aria-label*="menü" i], [role="button"][aria-label*="menu" i], ' +
      'img[src*="menu" i], img[alt*="menü" i], img[alt*="menu" i], [class*="hamburger" i], [class*="menu-btn" i], [class*="menuBtn" i], [class*="menuIcon" i]';
    for (const el of document.querySelectorAll(directSel)) {
      if (el.closest('#mhrs-takipci-host')) continue;
      const target = el.closest(CLICKABLE) || el.parentElement || el;
      if (!target || target.closest('#mhrs-takipci-host') || isHomeLink(target)) continue;
      if (isOnScreenVisible(target)) {
        try {
          const r = target.getBoundingClientRect();
          if (r.top >= 0 && r.top < 150 && r.left >= vw * 0.65) return target;
        } catch (e) { return target; }
      }
    }
    const byText = [...document.querySelectorAll('header button, header [role="button"], header div, header span, .ant-layout-header button, .ant-layout-header [role="button"], .ant-layout-header div, .ant-layout-header span, button, a, [role="button"], div, span')].find((b) => {
      if (!isOnScreenVisible(b) || b.closest('#mhrs-takipci-host') || b.children.length > 4 || isHomeLink(b)) return false;
      if (!isMenuBtnText(labelOf(b))) return false;
      try {
        const r = b.getBoundingClientRect();
        return r.top >= 0 && r.top < 160 && r.left >= vw * 0.65;
      } catch (e) { return true; }
    }) || null;
    if (byText) return byText.closest(CLICKABLE) || byText.parentElement || byText;

    // Yedek 1: MHRS üst çubuğunun en sağ köşesindeki menü ikonu (SVG/IMG/ikon/div).
    let best = null;
    let bestRight = -1;
    const topNodes = document.querySelectorAll('header *, .ant-layout-header *, button, a, [role="button"], svg, img, i');
    for (const el of topNodes) {
      if (!isOnScreenVisible(el) || el.closest('#mhrs-takipci-host')) continue;
      let r;
      try { r = el.getBoundingClientRect(); } catch (e) { continue; }
      if (r.top < 0 || r.top > 120 || r.bottom > 150) continue;
      if (r.width < 16 || r.width > 120 || r.height < 16 || r.height > 100) continue;
      if (r.left < vw * 0.72 || r.right < vw - 90) continue;
      const cand = el.closest(CLICKABLE) || el;
      if (!cand || cand.closest('#mhrs-takipci-host') || isHomeLink(cand)) continue;
      let cr = r;
      try { cr = cand.getBoundingClientRect(); } catch (e) { /* yoksay */ }
      if (cr.width > 130 || cr.height > 110 || cr.left < vw * 0.68) continue;
      if (cr.right > bestRight) {
        bestRight = cr.right;
        best = cand;
      }
    }
    if (best) return best;

    // Yedek 2: Sağ üst köşedeki (≡ MENÜ) koordinatından elementsFromPoint ile doğrudan elemanı bul.
    if (typeof document.elementsFromPoint === 'function') {
      const xs = [vw - 24, vw - 38];
      const ys = [28, 44, 58];
      for (const y of ys) {
        for (const x of xs) {
          const stack = document.elementsFromPoint(Math.max(0, x), y) || [];
          for (const el of stack) {
            if (!el || el === document.body || el === document.documentElement || el.closest('#mhrs-takipci-host') || isHomeLink(el)) continue;
            let r;
            try { r = el.getBoundingClientRect(); } catch (e) { continue; }
            if (r.width >= 16 && r.width <= 130 && r.height >= 16 && r.height <= 110 && r.left >= vw * 0.68) {
              const cand = el.closest(CLICKABLE) || el;
              if (!isHomeLink(cand)) return cand;
            }
          }
        }
      }
    }
    return null;
  }

  function clickWithFallback(el) {
    if (!el) return;
    ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach((ev) => {
      el.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true }));
    });
  }

  let autoFavNavBusy = false;
  async function navigateToFavoritesIfNeeded(target = null, forStartup = false) {
    if (!cfg.favMode || isLoginScreen()) return false;
    if (target && findSearchButton(target)) return false;
    if (forStartup && isFavoritesScreen()) return false;
    if (autoFavNavBusy) return false;
    autoFavNavBusy = true;
    try {
      // 1) Ana sayfadaki duyuru / bilgilendirme penceresini kapat
      for (let k = 0; k < 2; k++) {
        const modal = [...document.querySelectorAll(DIALOG_SEL)].find((d) => isVisible(d) && !isRateLimitText(d.innerText || '') && !/\bHekimler\b/i.test(d.innerText || ''));
        if (!modal) break;
        const closeBtn = [...modal.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(kapat|tamam|ok|anladım)$/i.test(labelOf(b)))
          || modal.querySelector('.ant-modal-close, button[aria-label*="close" i], button[aria-label*="kapat" i]');
        if (!closeBtn || !isVisible(closeBtn)) break;
        await humanPause(600, 1400);
        if (closeBtn.isConnected && isOnScreenVisible(closeBtn)) {
          closeBtn.click();
          await settle(400, 2000);
        }
      }
      if ((target && findSearchButton(target)) || (forStartup && isFavoritesScreen())) {
        recordFavUrlIfHere();
        return true;
      }
      // 1.5) Daha önce öğrenilmiş doğrulanmış Favoriler adresi varsa doğrudan hash/URL ile geç (en kararlı yol)
      if (cfg.favUrl && cfg.favUrl !== location.href) {
        try {
          const targetUrl = new URL(cfg.favUrl);
          if (targetUrl.origin === location.origin && targetUrl.hash && targetUrl.hash !== location.hash) {
            await humanPause(500, 1200);
            location.hash = targetUrl.hash;
            const byUrl = await waitFor(() => !isLoadingSpinnerVisible() && (isFavoritesScreen() || (target ? !!findSearchButton(target) : !!findSearchButton())), 5000);
            await settle(400, 2000);
            if (byUrl || isFavoritesScreen() || (target ? findSearchButton(target) : findSearchButton())) {
              log('Ana sayfadan Favoriler ekranına otomatik geçildi.');
              return true;
            }
          }
        } catch (e) { /* menü yoluna düş */ }
      }
      // 2) Favorilerim bağlantısı ekrandaysa tıkla; yoksa sağ üst MENÜ'yü açıp Favorilerim'e tıkla
      let fav = findFavoritesLink();
      if (!fav) {
        const menuBtn = findHamburgerMenuBtn();
        if (!menuBtn) {
          log('Favoriler geçişi: sağ üst MENÜ butonu bulunamadı.');
          return false;
        }
        await humanPause(700, 1700);
        const menuTargets = [];
        const addTarget = (el) => { if (el && !menuTargets.includes(el)) menuTargets.push(el); };
        addTarget(menuBtn);
        let p = menuBtn.parentElement;
        for (let up = 0; p && up < 3 && p !== document.body; up++, p = p.parentElement) {
          try {
            const pr = p.getBoundingClientRect();
            if (pr.width <= 130 && pr.height <= 110) addTarget(p);
          } catch (e) { break; }
        }
        if (menuBtn.firstElementChild) addTarget(menuBtn.firstElementChild);
        menuBtn.click();
        fav = await waitFor(findFavoritesLink, 1800);
        for (let i = 0; !fav && i < menuTargets.length; i++) {
          clickWithFallback(menuTargets[i]);
          fav = await waitFor(findFavoritesLink, 1800);
        }
        if (!fav) {
          let info = menuBtn.tagName.toLowerCase();
          try {
            const r = menuBtn.getBoundingClientRect();
            info += ` (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)})`;
          } catch (e) { /* yoksay */ }
          log(`Favoriler geçişi: MENÜ açılmadı [${info}]. Favorilerim'i bir kez elle açarsan adresi kaydedilir.`);
          return false;
        }
      }
      await humanPause(650, 1600);
      fav.click();
      await sleep(350);
      if (fav.isConnected && isOnScreenVisible(fav) && !isFavoritesScreen()) {
        const inner = fav.querySelector('a, span') || fav;
        ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach((ev) => {
          inner.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true }));
        });
      }
      const arrived = await waitFor(() => !isLoadingSpinnerVisible() && (isFavoritesScreen() || (target ? !!findSearchButton(target) : !!findSearchButton())), 6000);
      await settle(500, 2500);
      if (arrived || isFavoritesScreen() || (target ? findSearchButton(target) : findSearchButton())) {
        recordFavUrlIfHere();
        log('Ana sayfadan Favoriler ekranına otomatik geçildi.');
        return true;
      }
      log('Favoriler geçişi: Favorilerim tıklandı ancak sayfa açılmadı.');
      return false;
    } finally {
      autoFavNavBusy = false;
    }
  }

  /* ================= Döngü ================= */

  function bumpDailyCount() {
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    cfg.dailyDate = dq.today;
    cfg.dailyCount = dq.used + 1;
    sessionChecks++;
    save();
    render();
  }

  function schedule(first, summary) {
    clearTimeout(timer);
    if (!cfg.running) return;
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    const cdRem = cooldownUntil > Date.now() ? (cooldownUntil - Date.now()) : 0;
    let delay;
    let isBreak = false;
    if (cdRem > 0) {
      delay = Math.min(cdRem, 10 * 60 * 1000);
    } else if (dq.reached) {
      delay = Math.min(dq.msUntilMidnight, 10 * 60 * 1000);
    } else if (first) {
      delay = randInt(3000, 5000);
    } else {
      const elapsedMin = sessionStartAt > 0 ? (Date.now() - sessionStartAt) / 60000 : 0;
      const breakDue = sessionChecks >= nextBreakAt;
      const pace = nextCheckDelayMs(cfg.minSec, cfg.maxSec, sessionChecks, backoff, Math.random, breakDue, elapsedMin, dq.used, new Date().getHours());
      delay = pace.delayMs;
      isBreak = pace.isBreak;
      if (isBreak) {
        nextBreakAt = sessionChecks + randInt(12, 18);
      }
      if (pace.paceMult > lastPaceMult) {
        lastPaceMult = pace.paceMult;
        log(`Uzun süreli takip: kontrol aralığı otomatik genişletildi (${pace.paceMult}x).`);
      }
      if (isBreak) {
        log(`Dinlenme molası (${sessionChecks}. kontrol): ~${Math.max(1, Math.round(delay / 60000))} dk sonra devam edilecek.`);
      }
    }
    nextAt = Date.now() + delay;
    if (cdRem > 0) {
      const remMin = Math.max(1, Math.ceil(cdRem / 60000));
      setStatus(`⏸ ${remMin} dk`);
      pushNativeStatus(`Kısıtlama dinlenmesi · ~${fmtHM(cooldownUntil)}`);
    } else if (dq.reached) {
      setStatus(`günlük limit doldu (${dq.used}/${dq.limit})`);
      pushNativeStatus(`Günlük limit doldu (${dq.used}/${dq.limit})`);
    } else if (isBreak) {
      pushNativeStatus(`Dinlenme molası · Sonraki ~${fmtHM(nextAt)}`);
    } else if (summary) {
      pushNativeStatus(`${summary} · Sonraki ~${fmtHM(nextAt)}`);
    } else if (first) {
      pushNativeStatus(`Başladı · İlk kontrol ~${fmtHM(nextAt)}`);
    } else {
      pushNativeStatus(`Son kontrol: ${fmtHM(Date.now())} · Sonraki ~${fmtHM(nextAt)}`);
    }
    if (window.__mhrsBridge && window.__mhrsBridge.scheduleNext) {
      try {
        window.__mhrsBridge.scheduleNext(delay);
        return;
      } catch (e) { /* JS zamanlayıcıya düş */ }
    }
    timer = setTimeout(cycle, delay);
  }

  function stop(reason) {
    cfg.running = false;
    if (cooldownUntil <= Date.now()) {
      cooldownUntil = 0; rateLimitHits = 0;
      cfg.cooldownUntil = 0; cfg.rateLimitHits = 0;
    }
    save();
    clearTimeout(timer); backoff = 1; waitingOffline = false; sessionChecks = 0; sessionStartAt = 0; nextBreakAt = randInt(15, 22); lastPaceMult = 1;
    cancelBook = true;
    pendingMatchDecision = null;
    awaitingMatchDecision = false;
    $('cancel').hidden = true;
    $('matchBar').hidden = true;
    clearMatchNotif();
    if (window.__mhrsBridge && window.__mhrsBridge.setTracking) {
      try { window.__mhrsBridge.setTracking(false); } catch (e) { /* yoksay */ }
    }
    setStatus(reason ? 'durdu: ' + reason : 'durdu');
    render();
  }

  function halt(reason) {
    log('DURDU: ' + reason);
    notify('MHRS Takipçi durdu', reason, { priority: 'default', tags: 'warning' }); alarm(3);
    stop(reason);
  }

  const TIME_ONLY_RE = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/;

  function timeMatchesCfg(hhmm) {
    if (!hhmm) return true;
    return timeInRange(hhmm, cfg.timeFrom, cfg.timeTo);
  }

  function isDisabledEl(el) {
    if (!el) return true;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('ant-btn-disabled') || el.classList.contains('disabled')) return true;
    try {
      const cs = getComputedStyle(el);
      if (cs.pointerEvents === 'none' || cs.cursor === 'not-allowed') return true;
    } catch (e) { /* yoksay */ }
    return false;
  }

  function cleanHourText(el) {
    return ((el && el.innerText) || '').replace(/^[>›▾⌄v\s]+/, '').trim();
  }

  function parseHourGroupHH(el) {
    const t = extractMinuteTime(cleanHourText(el));
    return t ? t.slice(0, 2) : '';
  }

  // "Randevu Al" ekranındaki saat grubu başlıklarını (> 08:00, > 09:00 ...) bulur.
  function findHourGroups() {
    const collapseHeaders = [...document.querySelectorAll('.ant-collapse-header')].filter((el) => {
      if (!isVisible(el) || isDisabledEl(el) || el.closest('#mhrs-takipci-host, header, nav, .ant-collapse-item-disabled')) return false;
      return !!parseHourGroupHH(el);
    });
    if (collapseHeaders.length) return collapseHeaders;
    const raw = [...document.querySelectorAll('[role="button"], button, div')].filter((el) => {
      if (!isVisible(el) || isDisabledEl(el) || el.closest('#mhrs-takipci-host, header, nav, .ant-collapse-item-disabled')) return false;
      return !!parseHourGroupHH(el) && (el.matches('[role="button"],button') || el.querySelector('.anticon-right, .anticon-down, svg'));
    });
    return raw.filter((el) => !raw.some((other) => other !== el && other.contains(el)));
  }

  function isColoredNonRed(colorStr, minSat = 35) {
    const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/.exec(colorStr || '');
    if (!m) return false;
    const r = +m[1], g = +m[2], b = +m[3], a = m[4] === undefined ? 1 : +m[4];
    if (a <= 0.5) return false;
    if (r > 170 && r > g + 50 && r > b + 50) return false; // kırmızı / dolu uyarısı
    return (Math.max(r, g, b) - Math.min(r, g, b)) >= minSat;
  }

  function isAvailableSlotBtn(el) {
    if (!el || isDisabledEl(el)) return false;
    if (el.classList && (el.classList.contains('ant-btn-dangerous') || el.classList.contains('ant-btn-danger'))) return false;
    if (el.classList && (el.classList.contains('ant-btn-primary') || el.classList.contains('ant-tag-blue') || el.classList.contains('ant-tag-green') || el.classList.contains('ant-tag-cyan'))) return true;
    const nodes = [el, el.firstElementChild].filter(Boolean);
    for (const n of nodes) {
      try {
        const cs = getComputedStyle(n);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
        if (isColoredNonRed(cs.backgroundColor, 35)) return true;
        if (isColoredNonRed(cs.borderTopColor || cs.borderColor, 45) && isColoredNonRed(cs.color, 45)) return true;
      } catch (e) { /* yoksay */ }
    }
    return false;
  }

  function getHourGroupContainer(groupEl) {
    const item = groupEl && groupEl.closest ? groupEl.closest('.ant-collapse-item') : null;
    if (item) {
      return item.querySelector('.ant-collapse-content-box, .ant-collapse-content') || null;
    }
    return (groupEl && groupEl.nextElementSibling)
      || document.querySelector('.ant-collapse-content-active')
      || document.body;
  }

  function collectGroupTimes(groupEl, allGroups = []) {
    const container = getHourGroupContainer(groupEl);
    if (!container) return [];
    const isGroupHeader = (el) => el === groupEl || (groupEl && groupEl.contains(el)) || allGroups.some((g) => g === el || g.contains(el));
    const found = [];
    for (const b of container.querySelectorAll(`${CLICKABLE}, .ant-btn, .ant-tag, [class*="slot" i], [class*="saat" i], span`)) {
      if (!isVisible(b) || b.closest('#mhrs-takipci-host, .ant-collapse-header, header, nav') || isGroupHeader(b)) continue;
      if (b.children.length > 4) continue;
      const t = extractMinuteTime(labelOf(b) || b.textContent || '');
      if (t && !found.includes(t)) {
        found.push(t);
        if (found.length >= 6) break;
      }
    }
    return found;
  }

  // Açılan saat grubunun içindeki ilk müsait (renkli/aktif) dakika butonunu (ör. 15:45) bulur.
  function findAvailableMinuteSlot(groupEl, allGroups = [], skipTimes = null) {
    const container = getHourGroupContainer(groupEl);
    if (!container) return null;
    const isGroupHeader = (el) => el === groupEl || (groupEl && groupEl.contains(el)) || allGroups.some((g) => g === el || g.contains(el));
    const candidates = [...container.querySelectorAll(`${CLICKABLE}, .ant-btn, .ant-tag, [class*="slot" i], [class*="saat" i], span, div`)];
    let fallback = null;
    for (const b of candidates) {
      if (!isVisible(b) || isDisabledEl(b) || b.closest('#mhrs-takipci-host, .ant-collapse-header, header, nav') || isGroupHeader(b)) continue;
      if (b.children.length > 4) continue;
      const t = extractMinuteTime(labelOf(b) || b.textContent || '');
      if (!t || !timeMatchesCfg(t) || (skipTimes && skipTimes.has(t))) continue;
      const clickTarget = b.closest(CLICKABLE + ', .ant-btn, .ant-tag') || b;
      if (isDisabledEl(clickTarget) || isGroupHeader(clickTarget)) continue;
      if (isAvailableSlotBtn(clickTarget)) return clickTarget;
      // Kenarlıklı/dolgusuz gri .ant-btn slotları MHRS'de dolu demektir; yalnızca standart .ant-btn dışı yapılarda yedeğe düş.
      if (!fallback && !(clickTarget.classList && clickTarget.classList.contains('ant-btn'))) fallback = clickTarget;
    }
    return fallback;
  }

  function cardHospitalOf(el, fallback = '') {
    const card = el && el.closest ? el.closest('.ant-list-item, .ant-card, tr, li') : null;
    if (card && !card.closest('#mhrs-takipci-host')) {
      const h = extractHospitalName(card.innerText || '', '');
      if (h) return h;
    }
    let node = el;
    for (let i = 0; node && i < 6 && node !== document.body; i++, node = node.parentElement) {
      const t = (node.innerText || '').trim();
      if (i > 0 && extractSlots(t).length > 1) break;
      if (t.length >= 15 && t.length <= 600) {
        const h = extractHospitalName(t, '');
        if (h) return h;
      }
      if (t.length > 600) break;
    }
    return extractHospitalName('', fallback);
  }

  function rememberSkippedSlot(iso, time, hospital, doctor) {
    if (!iso) return;
    cfg.skippedSlots = pruneSkippedSlots([...cfg.skippedSlots, slotSkipKey(iso, time, hospital, doctor)], todayISO());
    save();
    render();
    const what = [hospital, doctor].filter(Boolean).join(' · ');
    log(`Atlananlara eklendi: ${fmt({ iso, time })}${what ? ' · ' + what : ''}. Bu randevu için tekrar bildirim verilmeyecek.`);
  }

  async function tryBook(scope, slotOrList, detail = '', notifyOnly = false, skipCount = 0, fallbackHospital = '') {
    const entry = findSlotEntry(scope, slotOrList, skipCount);
    const el = entry ? entry.el : null;
    const slot = (entry && entry.slot) || (Array.isArray(slotOrList) ? slotOrList[0] : slotOrList);
    if (!el) {
      if (skipCount > 0) return '__NO_MORE__';
      notify('MHRS: randevu açıldı!', detail || fmt(slot), { priority: 'high', tags: 'calendar,bell' }); alarm();
      log('Slot elemanı bulunamadı; MHRS’de elle al.');
      return 'slot bulunamadı';
    }
    const cardHospital = cardHospitalOf(el, fallbackHospital);
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    el.style.outline = '3px solid #e11';
    cancelBook = false;
    await humanPause(skipCount === 0 ? 150 : 350, skipCount === 0 ? 380 : 850);
    el.click();
    await waitFor(() => findHourGroups().length > 0 || findDialogConfirm(), 6000, 120);
    await settle(200, 1200);
    if (cancelBook) { log('Otomatik alma iptal edildi.'); return 'otomatik alma iptal edildi'; }

    // Güvenlik: MHRS randevu kapılınca uzak bir tarihe (ör. 21.12) düşmüş olabilir; ekrandaki tarihi doğrula.
    const pageText = stripAltHospitalText(document.body ? document.body.innerText || '' : '');
    const pageDates = extractSlots(pageText);
    const validDates = filterSlots(pageDates, cfg.from || todayISO(), cfg.to);
    if (pageDates.length && !validDates.length) {
      log(`Uygun tarih kapılmış (ekrandaki en yakın: ${fmt(pageDates[0])}); takibe devam ediliyor.`);
      return '__RESUME__';
    }
    const pageHospital = (cardHospital && cardHospital !== fallbackHospital)
      ? cardHospital
      : extractHospitalName(pageText, cardHospital);
    const pageDoctor = extractDoctorName(pageText);
    const exclTerms = parseExcludeTerms(cfg.excludeTerms);
    if (exclTerms.length && matchesExcludeTerms(`${pageHospital} ${pageDoctor}`, exclTerms)) {
      log(`Hariç tutulan kurum/hekim atlandı (${pageHospital || pageDoctor}); devam ediliyor.`);
      return '__RESUME__';
    }

    // Saat grubu akordiyonu (> 08:00, > 09:00 ...) varsa uygun saati aç ve dakika slotunu doğrula.
    // Kullanıcı "Aramaya Devam Et" derse bu hekimdeki diğer uygun saatleri kontrol etmeye devam eder; kalmazsa sıradaki hekime geçer.
    const groups = findHourGroups();
    if (!groups.length && !findDialogConfirm()) {
      log('Hekim ekranında müsait saat grubu görünmedi; devam ediliyor.');
      return '__RESUME__';
    }
    const matchingGroups = groups.filter((g) => {
      const hh = parseHourGroupHH(g);
      if (!hh) return false;
      if (cfg.timeFrom && hh < cfg.timeFrom.slice(0, 2)) return false;
      if (cfg.timeTo && hh > cfg.timeTo.slice(0, 2)) return false;
      return true;
    });
    // Kullanıcının daha önce "Aramaya Devam" ile geçtiği (aynı tarih + hastane + hekim) saatleri baştan ele.
    const baseIso = (validDates.length && validDates[0].iso) ? validDates[0].iso : slot.iso;
    const rejectedTimes = skippedTimesFor(cfg.skippedSlots, baseIso, pageHospital, pageDoctor);
    let pickedSlot = null;
    let pickedTime = '';
    let matchBody = '';
    let fromActionBook = false;

    while (true) {
      busySince = Date.now();
      pickedSlot = null;
      const seenInGroups = [];
      if (groups.length) {
        for (const g of matchingGroups) {
          if (cancelBook) { log('Otomatik alma iptal edildi.'); return 'otomatik alma iptal edildi'; }
          pickedSlot = findAvailableMinuteSlot(g, groups, rejectedTimes);
          if (pickedSlot) break;
          const item = g.closest ? g.closest('.ant-collapse-item') : null;
          if (g.scrollIntoView) g.scrollIntoView({ block: 'center' });
          if (!item || !item.classList.contains('ant-collapse-item-active')) {
            await humanPause(150, 380);
            g.click();
            await sleep(160);
            if (item && !item.classList.contains('ant-collapse-item-active')) {
              clickWithFallback(g);
              await sleep(150);
            }
            if (item && !item.classList.contains('ant-collapse-item-active')) {
              const inner = g.querySelector('.ant-collapse-expand-icon, [role="img"], svg, span') || g;
              clickWithFallback(inner);
            }
          }
          pickedSlot = await waitFor(() => findAvailableMinuteSlot(g, groups, rejectedTimes), 3500, 120);
          if (pickedSlot) break;
          collectGroupTimes(g, groups).forEach((t) => { if (!seenInGroups.includes(t)) seenInGroups.push(t); });
        }
        if (!pickedSlot) {
          if (rejectedTimes.size > 0) {
            log('Bu hekimde başka uygun saat yok; sıradaki hekime geçiliyor.');
          } else {
            const gNames = matchingGroups.map(cleanHourText).join(', ');
            const seenNote = seenInGroups.length ? ` (görülen: ${seenInGroups.slice(0, 5).join(', ')})` : '';
            log(gNames ? `Uygun saat diliminde (${gNames}) müsait dakika bulunamadı${seenNote}; devam ediliyor.` : 'Seçili saat aralığına uyan saat grubu yok; devam ediliyor.');
          }
          return '__RESUME__';
        }
      }

      // Gerçek müsait tarih + saat + hastane + hekim doğrulandı; şimdi bildirim + alarm ver.
      pickedTime = pickedSlot ? (extractMinuteTime(labelOf(pickedSlot)) || labelOf(pickedSlot)) : (slot.time || '');
      const confirmedIso = baseIso;
      if (!pickedSlot && rejectedTimes.has(slotSkipKey('', pickedTime, '', '').split('|')[1])) {
        log(`Daha önce atladığın randevu (${fmt({ iso: confirmedIso, time: pickedTime })}); bildirim verilmeden geçiliyor.`);
        return '__RESUME__';
      }
      const dateStr = fmt({ iso: confirmedIso, time: '' });
      matchBody = formatMatchNotification({
        hospital: pageHospital,
        doctor: pageDoctor,
        date: dateStr,
        time: pickedTime,
        fallback: detail || fmt(slot),
      });
      log('UYGUN: ' + matchBody.replace(/\n/g, ' · '));
      getTodayStats().matches++;
      save();
      renderLogs();

      if (!notifyOnly) {
        notify('MHRS: randevu açıldı!', matchBody, { priority: 'high', tags: 'calendar,bell' });
        alarm();
        break;
      }

      notifyMatch('MHRS: Randevu bulundu!', matchBody, { priority: 'high', tags: 'calendar,bell' });
      alarm();
      if (pickedSlot) pickedSlot.style.outline = '3px solid #e11';
      awaitingMatchDecision = true;
      pendingMatchDecision = null;
      $('matchBar').hidden = false;
      log('Bildirimden "Randevuyu Al" veya "Aramaya Devam Et" seçilebilir (3 dk bekleniyor)…');
      const endDecision = () => {
        awaitingMatchDecision = false;
        pendingMatchDecision = null;
        $('matchBar').hidden = true;
        clearMatchNotif();
      };
      let userContinued = false;
      for (let s = 180; s > 0; s--) {
        busySince = Date.now();
        if (!cfg.running) { endDecision(); return 'durduruldu'; }
        if (pendingMatchDecision === 'continue') {
          endDecision();
          if (pickedSlot) pickedSlot.style.outline = '';
          userContinued = true;
          break;
        }
        if (pendingMatchDecision === 'book') {
          endDecision();
          fromActionBook = true;
          log('Bildirimden "Randevuyu Al" seçildi; randevu alınıyor…');
          break;
        }
        const gone = findSlotGoneModal();
        if (gone) {
          endDecision();
          if (gone.okBtn) gone.okBtn.click();
          await settle(400, 2000);
          log('Bu randevu başkası tarafından kapılmış; takibe devam ediliyor.');
          return '__RESUME__';
        }
        if (findDialogConfirm() || findBookingInfoModal()) {
          endDecision();
          return 'eşleşme bulundu';
        }
        setStatus(`karar bekleniyor (${s} sn)`);
        await sleep(1000);
      }
      if (fromActionBook) break;
      if (userContinued) {
        rememberSkippedSlot(confirmedIso, pickedTime, pageHospital, pageDoctor);
        if (groups.length && pickedTime) {
          rejectedTimes.add(pickedTime);
          log('Kullanıcı seçimi: aynı hekimdeki diğer uygun saatler kontrol ediliyor…');
          await humanPause(500, 1200);
          continue;
        }
        log('Kullanıcı seçimi: sıradaki hekime geçiliyor…');
        return '__RESUME__';
      }
      endDecision();
      if (!cfg.running) return 'durduruldu';
      log('3 dk içinde işlem yapılmadı; aramaya otomatik devam ediliyor.');
      return '__RESUME__';
    }

    if (!fromActionBook && cfg.bookDelaySec > 0) {
      $('cancel').hidden = false;
      for (let s = cfg.bookDelaySec; s > 0; s--) {
        setStatus(`otomatik alma ${s} sn`);
        await sleep(1000);
        if (cancelBook) { log('Otomatik alma iptal edildi.'); $('cancel').hidden = true; return 'otomatik alma iptal edildi'; }
      }
      $('cancel').hidden = true;
    }
    setStatus('saat seçiliyor…');

    if (pickedSlot) {
      log('Saat seçildi: ' + pickedTime);
      if (pickedSlot.scrollIntoView) pickedSlot.scrollIntoView({ block: 'center' });
      await humanPause(80, 220);
      pickedSlot.click();
      await sleep(220);
      // Bazı mobil WebView durumlarında .click() React dinleyicisini tetiklemezse yedek MouseEvent gönder.
      if (!findDialogConfirm() && !findBookingInfoModal() && pickedSlot.isConnected) {
        pickedSlot.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
    }

    // Saat seçimi sonrası RNDEAH ("eğitim ve araştırma hastanesi") veya RND3029 ("randevu bilgilerine ulaşılamamıştır") penceresini bekle.
    await waitFor(() => findDialogConfirm() || findBookingInfoModal() || findSlotGoneModal(), 6000, 120);
    if (cancelBook) { log('Otomatik alma iptal edildi.'); return 'otomatik alma iptal edildi'; }
    const goneModal = findSlotGoneModal();
    if (goneModal) {
      if (goneModal.okBtn) goneModal.okBtn.click();
      await settle(300, 1500);
      log('Bu randevu başkası tarafından kapılmış; takibe devam ediliyor.');
      if (fromActionBook) notify('MHRS: Randevu kapılmış', `${matchBody}\nBaşkası tarafından alınmış; aramaya devam ediliyor.`, { priority: 'default', tags: 'repeat' });
      return '__RESUME__';
    }
    const infoModal = findBookingInfoModal();
    if (infoModal && infoModal.okBtn) {
      log('Hastane bilgilendirme penceresi geçildi.');
      await humanPause(100, 240);
      infoModal.okBtn.click();
      await settle(150, 900);
    }

    const confirmBtn = await waitFor(findDialogConfirm, 6000, 120);
    if (cancelBook) { log('Otomatik alma iptal edildi.'); return 'otomatik alma iptal edildi'; }
    if (confirmBtn === 'EXISTING_APPT') {
      log('Mevcut randevu iptal onayı istendi; MHRS’de elle onayla.');
      notify('MHRS: elle onay gerekli', 'Mevcut randevuyu iptal etme sorusu çıktı; uygulamayı açıp onayla.', { priority: 'high', tags: 'warning' });
      alarm();
      return 'elle onay gerekli';
    }
    if (!confirmBtn) {
      const dlgBtns = [...document.querySelectorAll(DIALOG_SEL)].filter(isVisible)
        .flatMap((d) => [...d.querySelectorAll(CLICKABLE)].filter(isVisible).map(labelOf))
        .filter(Boolean).slice(0, 4).join(', ');
      log(`Onay butonu bulunamadı${dlgBtns ? ' (' + dlgBtns + ')' : ''}; MHRS’de elle onayla.`);
      if (fromActionBook) notify('MHRS: elle onay gerekli', `${matchBody}\nOnay butonu bulunamadı; uygulamayı açıp kontrol et.`, { priority: 'high', tags: 'warning' });
      alarm();
      return 'elle onay gerekli';
    }
    if (confirmBtn.scrollIntoView) confirmBtn.scrollIntoView({ block: 'center' });
    await humanPause(80, 220);
    setStatus('onaylanıyor…');
    log('Onay butonuna tıklanıyor: ' + labelOf(confirmBtn));
    confirmBtn.click();
    await sleep(300);
    if (confirmBtn.isConnected && isVisible(confirmBtn) && findDialogConfirm() === confirmBtn) {
      confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    // 1. onay sonrası mevcut/çakışan randevu (ör. RND5003) veya slot kapıldı (RND3029) uyarısını kontrol et.
    const afterConfirm = await waitFor(() => (findDialogConfirm() === 'EXISTING_APPT' ? 'EXISTING_APPT' : findSlotGoneModal()), 2500);
    if (afterConfirm === 'EXISTING_APPT') {
      log('Mevcut veya çakışan randevu uyarısı çıktı; MHRS’de elle kontrol et.');
      notify('MHRS: elle onay gerekli', 'Mevcut/çakışan randevu uyarısı çıktı; uygulamayı açıp kontrol et.', { priority: 'high', tags: 'warning' });
      alarm();
      return 'elle onay gerekli';
    }
    if (afterConfirm) {
      if (afterConfirm.okBtn) afterConfirm.okBtn.click();
      await settle(400, 2000);
      log('Bu randevu başkası tarafından kapılmış; takibe devam ediliyor.');
      if (fromActionBook) notify('MHRS: Randevu kapılmış', `${matchBody}\nBaşkası tarafından alınmış; aramaya devam ediliyor.`, { priority: 'default', tags: 'repeat' });
      return '__RESUME__';
    }
    log('Onay tıklandı. Sonucu MHRS’de "Randevularım"dan kontrol et.');
    if (fromActionBook) {
      notify('MHRS: Randevu alındı!', `${matchBody}\nSonucu MHRS "Randevularım"dan kontrol et.`, { priority: 'high', tags: 'white_check_mark' });
    }
    alarm(3);
    return fromActionBook ? 'bildirimden alındı' : 'otomatik alma denendi';
  }

  async function onMatch(scope, matches, targetName, fallbackHospital = '') {
    const list = matches.slice(0, 5).map(fmt).join(', ');
    const detail = targetName ? `${targetName}: ${list}` : list;
    clearTimeout(timer);
    const hasExcl = parseExcludeTerms(cfg.excludeTerms).length > 0;
    const needsHourCheck = !!(cfg.autoBook || ((cfg.timeFrom || cfg.timeTo) && !matches[0].time) || findSlotClickable(scope, matches) || hasExcl);
    if (needsHourCheck) {
      log(`Tarih eşleşti (${detail}); saat/müsaitlik doğrulanıyor…`);
      let reason = '__RESUME__';
      let pageMatches = matches;
      for (let pageTry = 0; pageTry < 5; pageTry++) {
        if (!cfg.running) return;
        const pageScope = getScope();
        if (pageTry > 0) {
          const pSlots = extractSlots(stripAltHospitalText(pageScope.innerText || ''));
          let pMatches = filterSlots(pSlots, cfg.from || todayISO(), cfg.to, cfg.timeFrom, cfg.timeTo);
          if (!pMatches.length && (cfg.timeFrom || cfg.timeTo)) {
            const pDateOnly = filterSlots(pSlots, cfg.from || todayISO(), cfg.to);
            if (pDateOnly.length) pMatches = pDateOnly.map((s) => ({ iso: s.iso, time: '' }));
          }
          if (!pMatches.length) break;
          pageMatches = pMatches;
        }
        if (findSlotClickable(pageScope, pageMatches)) {
          for (let docTry = 0; docTry < 8; docTry++) {
            busySince = Date.now();
            if (!cfg.running) return;
            const curScope = getScope();
            reason = await tryBook(curScope, pageMatches, detail, !cfg.autoBook, docTry, fallbackHospital);
            if (reason === '__NO_MORE__') { reason = '__RESUME__'; break; }
            if (reason !== '__RESUME__') break;
            // İlk doktorda seçili saat aralığında boşluk yoksa bir geriye dönüp sıradaki doktora bak (en fazla 8 doktor).
            const backBtn = findBackButton();
            if (backBtn) {
              await humanPause(800, 2100);
              backBtn.click();
              await waitFor(() => !isLoadingSpinnerVisible() && !!findSlotClickable(getScope(), pageMatches, docTry + 1), 4500);
              await settle(400, 2000);
            } else {
              break;
            }
          }
        } else if (hasExcl) {
          log(`Sayfa ${pageTry + 1}: eşleşen kartlar hariç tutulan kurumlara ait.`);
        }
        if (reason !== '__RESUME__') break;
        // Akıllı sayfalama: yalnızca mevcut sayfadaki son tarih hâlâ bitiş aralığının içindeyse sonraki sayfaya geç.
        const afterScope = getScope();
        const pageAllSlots = extractSlots(stripAltHospitalText(afterScope.innerText || ''));
        const nextBtn = shouldAdvancePage(pageAllSlots, cfg.to) ? findNextPaginationBtn() : null;
        if (!nextBtn) break;
        if (nextBtn.scrollIntoView) nextBtn.scrollIntoView({ block: 'center' });
        await humanPause(400, 1000);
        nextBtn.click();
        log(`Sonraki sonuç sayfasına geçiliyor (${pageTry + 2}. sayfa)…`);
        await waitFor(() => !isLoadingSpinnerVisible(), 8000, 150);
        await settle(350, 1800);
      }
      if (reason === '__RESUME__' && cfg.running) {
        await returnToSearchScreen();
        const sum = `Son kontrol: ${fmtHM(Date.now())} · uygun saat yok, devam`;
        setStatus(sum);
        schedule(false, sum);
        return;
      }
      stop(reason);
      return;
    }
    const body = formatMatchNotification({
      hospital: extractHospitalName(scope.innerText || '', fallbackHospital),
      date: fmt({ iso: matches[0].iso, time: '' }),
      time: matches[0].time || '',
      fallback: detail,
    });
    log('UYGUN: ' + body.replace(/\n/g, ' · '));
    notify('MHRS: randevu açıldı!', body, { priority: 'high', tags: 'calendar,bell' }); alarm();
    stop('eşleşme bulundu');
  }

  // MHRS "Beklenmeyen hata" / chunk yükleme hatası: sayfayı yeniler; art arda sürerse yenilemeyi bırakıp bekler.
  function handleAppError() {
    const now = Date.now();
    let stamps = [];
    try { stamps = JSON.parse(sessionStorage.getItem('__mhrsAppErr') || '[]'); } catch (e) { stamps = []; }
    const plan = appErrorReloadPlan(stamps, now);
    plan.recent.push(now);
    try { sessionStorage.setItem('__mhrsAppErr', JSON.stringify(plan.recent.slice(-10))); } catch (e) { /* yoksay */ }
    if (!plan.reload) {
      log('MHRS hata sayfası art arda geldi; yenileme bırakıldı, normal tempoda tekrar denenecek.');
      pushNativeStatus('MHRS hata veriyor, bekleniyor…');
      backoff = Math.min(backoff * 2, 8);
      return schedule(false);
    }
    log('MHRS hata sayfası algılandı (sayfa parçası yüklenemedi); sayfa yenileniyor…');
    pushNativeStatus('MHRS hata verdi, sayfa yenileniyor…');
    setTimeout(() => { try { location.reload(); } catch (e) { /* yoksay */ } }, randInt(2000, 5000));
  }

  async function handleRateLimit() {
    rateLimitHits++;
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    const st = getTodayStats();
    const minsElapsed = sessionStartAt > 0 ? Math.max(0, Math.round((Date.now() - sessionStartAt) / 60000)) : 0;
    st.rateLimits.push({ at: fmtHM(Date.now()), daily: dq.used, session: sessionChecks, mins: minsElapsed });
    if (st.rateLimits.length > 10) st.rateLimits.shift();
    const rlModal = findRateLimitModal();
    if (rlModal && rlModal.okBtn) {
      rlModal.okBtn.click();
      await settle(400, 2000);
    }
    const cd = rateLimitCooldownMs(rateLimitHits);
    if (!cd) {
      cooldownUntil = 0;
      cfg.cooldownUntil = 0;
      cfg.rateLimitHits = 0;
      save();
      return halt('MHRS geçici sorgu kısıtlaması sürüyor; hesabını korumak için takip durduruldu.');
    }
    cooldownUntil = Date.now() + cd;
    cfg.cooldownUntil = cooldownUntil;
    cfg.rateLimitHits = rateLimitHits;
    save();
    const mins = Math.round(cd / 60000);
    const msg = `MHRS geçici sorgu kısıtlaması algılandı: ${mins} dk dinlenme moduna geçildi; ~${fmtHM(cooldownUntil)} civarı tekrar denenecek.`;
    log(msg);
    notify('MHRS Takipçi: dinlenme modu', msg, { priority: 'default', tags: 'hourglass_flowing_sand' });
    alarm(2);
    return schedule(false);
  }

  async function cycle() {
    if (!cfg.running || busy) return;
    if (cooldownUntil > Date.now()) return schedule(false);
    if (cooldownUntil > 0) {
      cooldownUntil = 0;
      cfg.cooldownUntil = 0;
      save();
      log('Dinlenme süresi bitti; tekrar deneniyor…');
    }
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    if (dq.reached) {
      if (!$('st').textContent.includes('günlük limit')) {
        log(`Günlük kontrol limitine ulaşıldı (${dq.used}/${dq.limit}); yarın 00:00'da devam edilecek.`);
      }
      return schedule(false);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!waitingOffline) {
        waitingOffline = true;
        log('İnternet bağlantısı yok; bağlantı gelince devam edilecek.');
        pushNativeStatus('İnternet bağlantısı bekleniyor…');
      }
      setStatus('internet bekleniyor…');
      backoff = Math.min(backoff * 2, 4);
      return schedule(false);
    }
    waitingOffline = false;
    busy = true;
    busySince = Date.now();
    const pickQueuedIdx = () => {
      if (cfg.targets.length <= 1) return 0;
      targetQueue = targetQueue.filter((i) => i >= 0 && i < cfg.targets.length);
      if (!targetQueue.length) targetQueue = shuffleIndices(cfg.targets.length);
      return targetQueue[0];
    };
    const activeIdx = pickQueuedIdx();
    const activeTarget = cfg.targets.length ? cfg.targets[activeIdx] : null;
    const targetName = cfg.targets.length > 1 ? targetDisplayName(activeTarget, activeIdx) : '';
    const prefix = targetName ? `[${activeIdx + 1}/${cfg.targets.length}] ${targetName} · ` : '';
    const advanceTarget = () => {
      if (cfg.targets.length > 1) {
        targetQueue.shift();
        targetIdx = targetQueue.length ? targetQueue[0] : nextTargetIndex(activeIdx, cfg.targets.length);
      }
    };
    setStatus(targetName ? `kontrol: ${targetName}…` : 'kontrol ediliyor…');
    try {
      let b = detectBlock();
      if (b === '__RATE_LIMIT__') return handleRateLimit();
      if (b === '__APP_ERROR__') return handleAppError();
      if (b) return halt(b);
      const staleModal = findNoResultModal();
      if (staleModal && staleModal.okBtn) {
        staleModal.okBtn.click();
        await settle(500, 3000);
      }
      const openDoc = findDoctorModalItem();
      const hasOpenResultsOnScreen = () => !findSearchButton(activeTarget) && !isMhrsHomeScreen() && !isFavoritesScreen() && !findHourGroups().length && extractSlots(stripAltHospitalText(getScope().innerText || '')).length > 0;
      if (openDoc) {
        log('Açık Hekimler penceresinde kart seçildi.');
        openDoc.click();
        await settle(350, 1800);
        if (!cfg.running) return;
      } else if (findHourGroups().length > 0 && findBackButton()) {
        // Hekim saat ekranında durdurulup tekrar başlatıldıysa tek adım geriye (sonuç listesine) dönüp kaldığı yerden devam et.
        log('Hekim ekranından sonuç listesine dönülüp kaldığı yerden devam ediliyor…');
        findBackButton().click();
        await waitFor(() => !isLoadingSpinnerVisible() && !findHourGroups().length, 4500, 150);
        await settle(350, 1800);
        if (!cfg.running) return;
      } else if (hasOpenResultsOnScreen()) {
        // Zaten açık olan arama sonuçları ekranında durdurulup başlatıldıysa yeni sorgu harcamadan doğrudan mevcut sonuçlardan devam et.
        log('Açık arama sonuçları ekranından kaldığı yerden devam ediliyor…');
      } else {
        if (!findSearchButton(activeTarget)) await returnToSearchScreen(false);
        if (!cfg.running) return;
        if (!findSearchButton(activeTarget)) await navigateToFavoritesIfNeeded(activeTarget);
        if (!cfg.running) return;
        let btn = findSearchButton(activeTarget);
        if (!btn && isFavoritesListLoading()) {
          // Yavaş bağlantıda Favoriler listesi bir süre "Veri Yok" gösterir; liste gelene kadar bekle.
          setStatus('Favoriler yükleniyor…');
          btn = await waitFor(() => findSearchButton(activeTarget), 15000, 300);
          if (!cfg.running) return;
        }
        if (!btn && isFavoritesListLoading()) {
          favEmptyStrikes++;
          if (favEmptyStrikes >= 2 && reloadForEmptyFavorites()) return;
          if (favEmptyStrikes < 2) {
            log(`${prefix}Favoriler listesi henüz yüklenmedi (bağlantı yavaş olabilir); birazdan tekrar denenecek.`);
            return schedule(true);
          }
        }
        favEmptyStrikes = 0;
        if (!btn) {
          backoff = Math.min(backoff * 2, 2);
          log(`${prefix}Ara butonu bulunamadı. Favoriler ekranında ol ya da "Ara butonu ekle" kullan.`);
          advanceTarget();
          return schedule();
        }
        if (btn.scrollIntoView) btn.scrollIntoView({ block: 'center' });
        await humanPause(500, 1400);
        btn.click();
        bumpDailyCount();
        const hasOutcome = () => !!(findDoctorModalItem() || findNoResultModal() || findAltHospitalModal() || findRateLimitModal() || findTempErrorModal() || extractSlots(stripAltHospitalText(document.body ? document.body.innerText || '' : '')).length);
        await waitFor(() => !isLoadingSpinnerVisible() && hasOutcome(), 12000, 150);
        await settle(350, 1800);
        if (!cfg.running) return;
        const docItem = findDoctorModalItem();
        if (docItem) {
          log(`${prefix}Hekimler penceresinde kart seçildi.`);
          await humanPause(250, 650);
          docItem.click();
          await waitFor(() => !isLoadingSpinnerVisible() && !findDoctorModalItem() && (findNoResultModal() || findAltHospitalModal() || findRateLimitModal() || findTempErrorModal() || extractSlots(stripAltHospitalText(document.body ? document.body.innerText || '' : '')).length > 0), 12000, 150);
          await settle(350, 1800);
          if (!cfg.running) return;
        }
      }
      b = detectBlock();
      if (b === '__RATE_LIMIT__') return handleRateLimit();
      if (b === '__APP_ERROR__') return handleAppError();
      if (b) return halt(b);
      rateLimitHits = 0;
      if (cfg.rateLimitHits || cfg.cooldownUntil) {
        cfg.rateLimitHits = 0;
        cfg.cooldownUntil = 0;
        save();
      }
      const errModal = findTempErrorModal();
      if (errModal) {
        if (errModal.okBtn) {
          errModal.okBtn.click();
          await settle(500, 2500);
        }
        await returnToSearchScreen();
        backoff = Math.min(backoff * 2, 4);
        log(`${prefix}MHRS geçici bağlantı hatası verdi; biraz sonra tekrar denenecek.`);
        return schedule(false, `${prefix}Geçici hata`);
      }
      if (isLoadingSpinnerVisible()) {
        await returnToSearchScreen();
        backoff = Math.min(backoff * 2, 4);
        log(`${prefix}MHRS sonuçları yüklenemedi (zaman aşımı); tekrar denenecek.`);
        return schedule(false, `${prefix}Yükleme zaman aşımı`);
      }
      const noResModal = findNoResultModal();
      if (noResModal) {
        if (noResModal.okBtn) {
          noResModal.okBtn.click();
          await settle(600, 4000);
        }
        await returnToSearchScreen();
        backoff = 1;
        advanceTarget();
        log(`${prefix}Uygun randevu bulunamadı; önceki ekrana dönüldü.`);
        const sum = `${prefix}Son kontrol: ${fmtHM(Date.now())} · randevu yok`;
        setStatus(sum);
        return schedule(false, sum);
      }
      const altModal = findAltHospitalModal();
      if (altModal && altModal.okBtn) {
        altModal.okBtn.click();
        await settle(600, 3500);
        if (!cfg.running) return;
      }
      if (cfg.timeFrom || cfg.timeTo) {
        await applyMhrsTimeFilterIfAvailable();
        if (!cfg.running) return;
        const postFilterNoRes = findNoResultModal();
        if (postFilterNoRes) {
          if (postFilterNoRes.okBtn) {
            postFilterNoRes.okBtn.click();
            await settle(400, 2000);
          }
          await returnToSearchScreen();
          backoff = 1;
          advanceTarget();
          log(`${prefix}Seçili saat filtresinde uygun randevu bulunamadı; önceki ekrana dönüldü.`);
          const sum = `${prefix}Son kontrol: ${fmtHM(Date.now())} · uygun saat yok`;
          setStatus(sum);
          return schedule(false, sum);
        }
      }
      const scope = getScope();
      const scopeText = stripAltHospitalText(scope.innerText || '');
      if (isNoResultText(scopeText)) {
        await returnToSearchScreen();
        backoff = 1;
        advanceTarget();
        log(`${prefix}Kriterlere uygun randevu bulunamadı; önceki ekrana dönüldü.`);
        const sum = `${prefix}Son kontrol: ${fmtHM(Date.now())} · randevu yok`;
        setStatus(sum);
        return schedule(false, sum);
      }
      const slots = extractSlots(scopeText);
      let matches = filterSlots(slots, cfg.from || todayISO(), cfg.to, cfg.timeFrom, cfg.timeTo);
      if (!matches.length && (cfg.timeFrom || cfg.timeTo)) {
        // Doktor listesinde "En Erken Tarih" ör. 15:00 görünürken içeride 15:45 boşluğu olabileceği için tarih eşleşen kartı da saat kontrolüne al.
        const dateOnly = filterSlots(slots, cfg.from || todayISO(), cfg.to);
        if (dateOnly.length && findSlotClickable(scope, dateOnly[0])) {
          matches = dateOnly.map((s) => ({ iso: s.iso, time: '' }));
        }
      }
      backoff = 1;
      if (!matches.length) {
        log(`${prefix}` + (slots.length ? `Aralıkta yok (en yakın görülen: ${fmt(slots[0])}).` : 'Sayfada hiç tarih görünmedi (randevu yok ya da alan yanlış).'));
        const sum = `${prefix}Son kontrol: ${fmtHM(Date.now())} · ${slots.length ? fmt(slots[0]) : 'randevu yok'}`;
        setStatus(sum);
        await returnToSearchScreen();
        advanceTarget();
        return schedule(false, sum);
      }
      const fallbackHospital = (activeTarget && (activeTarget.cardText || activeTarget.label)) || '';
      await onMatch(scope, matches, targetName, fallbackHospital);
    } catch (e) {
      console.warn('[MHRS Takipçi]', e);
      log('Kontrol sırasında beklenmeyen bir sorun oluştu; biraz sonra tekrar denenecek.');
      backoff = Math.min(backoff * 2, 8);
      schedule();
    } finally {
      busy = false;
      busySince = 0;
    }
  }

  /* ================= Olaylar ================= */

  const syncNativeSchedule = () => {
    if (window.__mhrsBridge && window.__mhrsBridge.setWorkSchedule) {
      try { window.__mhrsBridge.setWorkSchedule(multiWorkScheduleState(cfg.workSchedules).enabled); } catch (e) { /* yoksay */ }
    }
  };

  function addWorkSchedule(from, to) {
    if (parseHM(from) === null || parseHM(to) === null || from === to) {
      setErr('Geçerli bir başlangıç ve bitiş saati seç (aynı olamaz).');
      return;
    }
    setErr('');
    if (cfg.workSchedules.some((s) => s.from === from && s.to === to)) {
      log(`Zamanlayıcı zaten ekli: ${from}–${to}.`);
      return;
    }
    if (cfg.workSchedules.length >= 6) {
      log('En fazla 6 zamanlayıcı aralığı eklenebilir.');
      return;
    }
    cfg.workSchedules.push({ from, to });
    cfg.workFrom = cfg.workSchedules[0].from;
    cfg.workTo = cfg.workSchedules[0].to;
    cfg.lastWorkStart = ''; cfg.lastWorkStop = '';
    save(); render(); syncNativeSchedule(); checkWorkSchedule();
    log(`Zamanlayıcı eklendi: ${from}–${to}.`);
  }

  const readCfg = () => {
    cfg.from = $('from').value; cfg.to = $('to').value;
    cfg.timeFrom = $('timeFrom').value; cfg.timeTo = $('timeTo').value;
    cfg.minSec = Math.max(30, +$('minSec').value || DEFAULTS.minSec);
    cfg.maxSec = Math.max(cfg.minSec + 10, +$('maxSec').value || DEFAULTS.maxSec);
    const rawDaily = $('dailyLimit').value;
    cfg.dailyLimit = rawDaily === '' ? DEFAULTS.dailyLimit : Math.max(0, Math.min(2000, Math.round(Number(rawDaily) || 0)));
    cfg.favMode = $('favMode').checked;
    cfg.autoBook = $('auto').checked;
    const rawDelay = $('bookDelay').value;
    cfg.bookDelaySec = rawDelay === '' ? DEFAULTS.bookDelaySec : Math.max(0, Math.min(15, Math.round(Number(rawDelay) || 0)));
    const rawNtfy = $('ntfy').value.trim();
    const parsedNtfy = parseNtfyTopic(rawNtfy);
    if (rawNtfy && !parsedNtfy) {
      setErr('ntfy kanalı yalnızca harf, rakam, "-" ve "_" içerebilir.');
      return false;
    }
    cfg.ntfyTopic = parsedNtfy;
    cfg.excludeTerms = $('excludeTerms').value.trim().slice(0, 200);
    save(); render(); syncNativeSchedule(); checkWorkSchedule();
    return true;
  };
  ['from', 'to'].forEach((id) => $(id).addEventListener('change', () => { cfg.relDays = 0; readCfg(); }));
  ['timeFrom', 'timeTo', 'minSec', 'maxSec', 'dailyLimit', 'favMode', 'auto', 'bookDelay', 'excludeTerms', 'ntfy'].forEach((id) => $(id).addEventListener('change', readCfg));
  $('wNight').addEventListener('click', () => addWorkSchedule('19:30', '00:00'));
  $('wOpen').addEventListener('click', () => addWorkSchedule('09:55', '10:15'));
  $('addWork').addEventListener('click', () => {
    addWorkSchedule($('workFrom').value, $('workTo').value);
    $('workFrom').value = ''; $('workTo').value = '';
  });
  $('clrWork').addEventListener('click', () => {
    cfg.workSchedules = []; cfg.workFrom = ''; cfg.workTo = '';
    save(); render(); syncNativeSchedule();
    log('Tüm zamanlayıcılar kapatıldı.');
  });
  $('resetAdv').addEventListener('click', () => {
    if (!window.confirm('Sıklık, günlük limit, saat ve zamanlayıcı ayarları varsayılana döndürülsün mü? (Kayıtlı profillerin, favori listen ve günlük sayacın korunur.)')) return;
    cfg.minSec = DEFAULTS.minSec;
    cfg.maxSec = DEFAULTS.maxSec;
    cfg.dailyLimit = DEFAULTS.dailyLimit;
    cfg.timeFrom = ''; cfg.timeTo = '';
    cfg.workSchedules = DEFAULTS.workSchedules.map((s) => ({ ...s }));
    cfg.workFrom = cfg.workSchedules[0].from; cfg.workTo = cfg.workSchedules[0].to;
    cfg.scopeSel = '';
    cfg.favMode = DEFAULTS.favMode;
    cfg.autoBook = DEFAULTS.autoBook;
    cfg.bookDelaySec = DEFAULTS.bookDelaySec;
    save(); render(); syncNativeSchedule();
    log(`Ayarlar varsayılana döndürüldü (${cfg.minSec}–${cfg.maxSec} sn, günlük limit ${cfg.dailyLimit}).`);
  });
  $('ntfy').addEventListener('input', () => { $('testNtfy').disabled = !parseNtfyTopic($('ntfy').value); });
  $('testNtfy').addEventListener('click', async () => {
    if (!readCfg() || !cfg.ntfyTopic) return;
    $('testNtfy').disabled = true;
    $('testNtfy').textContent = 'Gönderiliyor…';
    const ok = await sendNtfy('MHRS Takipçi Test', 'Telefon bildirimi çalışıyor.', { priority: 'default', tags: 'white_check_mark' });
    $('testNtfy').textContent = 'Test';
    $('testNtfy').disabled = !cfg.ntfyTopic;
    log(ok ? 'Telefona test bildirimi gönderildi.' : 'Test bildirimi gönderilemedi; internet bağlantını ve kanal adını kontrol et.');
  });

  const setDays = (n) => { cfg.relDays = n; $('from').value = todayISO(); $('to').value = todayISO(n); readCfg(); };
  $('d1').addEventListener('click', () => setDays(1));
  $('d3').addEventListener('click', () => setDays(3));
  $('d5').addEventListener('click', () => setDays(5));
  $('d7').addEventListener('click', () => setDays(7));
  $('pickScope').addEventListener('click', async () => { const r = await pick('Sonuç alanı'); if (r && r.sel) { cfg.scopeSel = r.sel; save(); render(); log('Sonuç alanı kaydedildi.'); } });
  $('clrScope').addEventListener('click', () => { cfg.scopeSel = ''; save(); render(); log('Sonuç alanı sıfırlandı (tüm sayfa).'); });
  $('pickBtn').addEventListener('click', async () => {
    const r = await pick('Ara butonu', true);
    if (r && r.sel) {
      const item = { sel: r.sel, label: r.label || '', cardText: r.cardText || '' };
      const dup = cfg.targets.some((t) => (item.cardText && t.cardText === item.cardText) || (!item.cardText && t.sel === item.sel));
      if (dup) {
        log('Bu favori zaten listede.');
      } else {
        cfg.targets.push(item);
        cfg.searchSel = cfg.targets[0].sel;
        cfg.searchLabel = cfg.targets[0].label;
        cfg.searchCardText = cfg.targets[0].cardText;
        save(); render();
        log(`Favori eklendi (${cfg.targets.length}.): ${targetDisplayName(item, cfg.targets.length - 1)}`);
      }
    }
  });
  $('clrBtn').addEventListener('click', () => { cfg.targets = []; targetIdx = 0; targetQueue = []; cfg.searchSel = ''; cfg.searchLabel = ''; cfg.searchCardText = ''; save(); render(); log('Tüm favori butonları temizlendi.'); });
  $('profSel').addEventListener('change', () => {
    const name = $('profSel').value;
    if (!name) { cfg.activeProfile = ''; save(); render(); return; }
    const p = cfg.profiles.find((x) => x.name === name);
    if (!p) return;
    if (cfg.running && p.autoBook && !cfg.autoBook && !window.confirm(`"${p.name}" profilinde Otomatik al AÇIK. Takip sürerken bu profile geçilsin mi?`)) {
      $('profSel').value = cfg.activeProfile || '';
      return;
    }
    cfg.activeProfile = name;
    cfg.targets = p.targets.map((t) => ({ ...t }));
    targetIdx = 0; targetQueue = [];
    cfg.searchSel = cfg.targets[0] ? cfg.targets[0].sel : '';
    cfg.searchLabel = cfg.targets[0] ? cfg.targets[0].label : '';
    cfg.searchCardText = cfg.targets[0] ? cfg.targets[0].cardText : '';
    const resolved = resolveProfileDates(p, cfg.from, cfg.to);
    cfg.from = resolved.from;
    cfg.to = resolved.to;
    cfg.relDays = resolved.relDays;
    cfg.timeFrom = p.timeFrom || '';
    cfg.timeTo = p.timeTo || '';
    cfg.excludeTerms = p.excludeTerms || '';
    cfg.scopeSel = p.scopeSel || '';
    cfg.autoBook = !!p.autoBook;
    cfg.bookDelaySec = p.bookDelaySec;
    save(); render();
    const tLabel = cfg.targets.length ? `${cfg.targets.length} favori` : 'Genel Arama';
    const dNote = resolved.relDays > 0 ? ` · +${resolved.relDays} gün` : resolved.expired ? ' — geçmiş tarih yerine mevcut aralık korundu' : '';
    log(`Profil yüklendi: ${p.name} (${tLabel}${dNote}).`);
  });
  $('saveProf').addEventListener('click', () => {
    if (!readCfg()) return;
    const defName = cfg.activeProfile || (cfg.targets[0] ? targetDisplayName(cfg.targets[0], 0).replace(/…$/, '') : 'Profil 1');
    const raw = window.prompt('Profil adı (ör. Diş, Dahiliye - Ayşe):', defName);
    if (!raw || !raw.trim()) return;
    const name = raw.trim().slice(0, 32);
    const snap = {
      name,
      from: cfg.from,
      to: cfg.to,
      relDays: cfg.relDays,
      timeFrom: cfg.timeFrom,
      timeTo: cfg.timeTo,
      excludeTerms: cfg.excludeTerms,
      scopeSel: cfg.scopeSel,
      autoBook: cfg.autoBook,
      bookDelaySec: cfg.bookDelaySec,
      targets: cfg.targets.map((t) => ({ ...t })),
    };
    const idx = cfg.profiles.findIndex((x) => x.name === name);
    if (idx >= 0) cfg.profiles[idx] = snap;
    else {
      if (cfg.profiles.length >= 12) cfg.profiles.shift();
      cfg.profiles.push(snap);
    }
    cfg.activeProfile = name;
    save(); render();
    log(`Profil kaydedildi: ${name} (${snap.targets.length ? snap.targets.length + ' favori' : 'Genel Arama'}).`);
  });
  $('delProf').addEventListener('click', () => {
    const name = cfg.activeProfile;
    if (!name) return;
    if (!window.confirm(`"${name}" profili silinsin mi?`)) return;
    cfg.profiles = cfg.profiles.filter((x) => x.name !== name);
    cfg.activeProfile = '';
    save(); render();
    log(`Profil silindi: ${name}.`);
  });
  $('clrSkip').addEventListener('click', () => {
    if (!window.confirm('Atlanan randevu listesi sıfırlansın mı? Bu randevular tekrar bulunursa yeniden bildirilir.')) return;
    cfg.skippedSlots = [];
    save(); render();
    log('Atlanan randevu listesi sıfırlandı.');
  });
  $('cancel').addEventListener('click', () => { cancelBook = true; });
  $('copyLogs').addEventListener('click', async () => {
    const report = buildDiagnosticReport();
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(report);
        ok = true;
      }
    } catch (e) { /* yedeğe düş */ }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = report;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch (e) { ok = false; }
    }
    const btn = $('copyLogs');
    btn.textContent = ok ? 'Kopyalandı ✓' : 'Kopyalanamadı';
    setTimeout(() => { btn.textContent = 'Kopyala'; }, 2000);
  });
  $('clrLogs').addEventListener('click', () => {
    logLines.length = 0;
    try { GM_setValue('logs', '[]'); } catch (e) { /* yoksay */ }
    renderLogs();
  });
  $('skipWait').addEventListener('click', () => {
    if (!cfg.running || busy) return;
    if (cooldownUntil > Date.now()) {
      log('Kısıtlama dinlenmesi sürerken elle atlama kapalı (hesabını korumak için).');
      return;
    }
    const dq = dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit);
    if (dq.reached) {
      log('Günlük kontrol limiti doldu.');
      return;
    }
    clearTimeout(timer);
    nextAt = Date.now();
    log('Bekleme elle atlandı; şimdi kontrol ediliyor…');
    cycle();
  });
  $('bookNowBtn').addEventListener('click', () => { if (awaitingMatchDecision) pendingMatchDecision = 'book'; });
  $('contSearchBtn').addEventListener('click', () => { if (awaitingMatchDecision) pendingMatchDecision = 'continue'; });
  $('tg').addEventListener('click', (e) => { e.stopPropagation(); setCollapsed(!$('bd').hidden); });
  $('hd').addEventListener('click', () => { if ($('bd').hidden) setCollapsed(false); });
  document.addEventListener('pointerdown', (e) => {
    if ($('bd').hidden || cancelActivePick) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (e.target === host || host.contains(e.target) || path.includes(host)) return;
    setCollapsed(true);
  }, true);
  setCollapsed(window.innerWidth <= 640 || isLoginScreen());

  function startTracking(fromScheduler = false, schedLabel = '') {
    cfg.running = true; sessionStartAt = Date.now(); save(); render();
    if (window.__mhrsBridge && window.__mhrsBridge.setTracking) {
      try { window.__mhrsBridge.setTracking(true); } catch (e) { /* yoksay */ }
    }
    if (fromScheduler) {
      log(`Zamanlayıcı: takip otomatik başladı (${schedLabel || (cfg.workFrom + '–' + cfg.workTo)}).`);
    } else {
      log(`Başladı. Aralık: ${cfg.from || 'bugün'} → ${cfg.to || 'sınırsız'}, ${cfg.minSec}-${cfg.maxSec} sn.`);
    }
    schedule(true);
  }

  function checkWorkSchedule() {
    const mw = multiWorkScheduleState(cfg.workSchedules);
    if (!mw.enabled) return;
    // 1) Başlangıçtan 30 dk önce hatırlatma bildirimi
    if (mw.preWarn && !cfg.running && cfg.lastWorkWarn !== mw.preWarn.st.cycleKey) {
      cfg.lastWorkWarn = mw.preWarn.st.cycleKey; save();
      const mins = Math.max(1, Math.round(mw.preWarn.st.msUntilStart / 60000));
      const msg = `Zamanlayıcı açık: ${mw.preWarn.from} saatinde takip başlayacak (~${mins} dk kaldı). Oturumunu kontrol edebilirsin.`;
      log(msg);
      notify('MHRS Zamanlayıcı', msg, { priority: 'default', tags: 'clock3' });
      return;
    }
    // 2) Herhangi bir zamanlayıcı aralığındaysak ve bu döngü henüz başlatılmadıysa otomatik başlat
    if (mw.inside && mw.active && cfg.lastWorkStart !== mw.active.st.cycleKey) {
      cfg.lastWorkStart = mw.active.st.cycleKey; save();
      if (!cfg.running) {
        refreshRelativeDates();
        if (!validateRange()) {
          const why = $('err').textContent || 'tarih/saat aralığı geçersiz';
          log(`Zamanlayıcı: takip başlatılamadı — ${why}`);
          notify('MHRS Zamanlayıcı', `Takip başlatılamadı: ${why}`, { priority: 'default', tags: 'warning' });
          return;
        }
        startTracking(true, mw.active.label);
        notify('MHRS Zamanlayıcı', `Takip otomatik başladı (${mw.active.label}).`, { priority: 'default', tags: 'arrow_forward' });
      } else {
        log(`Zamanlayıcı saati (${mw.active.from}) başladı; takip zaten çalışıyor.`);
      }
      return;
    }
    // 3) Hiçbir aktif pencere kalmadıysa ve bir pencere yeni bittiyse otomatik durdur
    if (!mw.inside && mw.justEnded && cfg.lastWorkStop !== mw.justEnded.st.lastEndedKey) {
      cfg.lastWorkStop = mw.justEnded.st.lastEndedKey; save();
      if (cfg.running) {
        stop('zamanlayıcı bitişi');
        const msg = `Çalışma saati (${mw.justEnded.to}) bitti, takip otomatik durduruldu.`;
        log('Zamanlayıcı: ' + msg);
        notify('MHRS Zamanlayıcı', msg, { priority: 'default', tags: 'stop_button' });
      }
    }
  }

  $('go').addEventListener('click', () => {
    const mw = multiWorkScheduleState(cfg.workSchedules);
    if (cfg.running) {
      if (mw.enabled && mw.inside && mw.active) cfg.lastWorkStart = mw.active.st.cycleKey;
      stop('elle durduruldu'); log('Durduruldu.'); return;
    }
    if (!readCfg()) return;
    refreshRelativeDates();
    if (!validateRange()) { log('Başlatılamadı: ' + $('err').textContent); return; }
    ensureAudio();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    if (cfg.autoBook && !window.confirm('Otomatik alma AÇIK. Uygun randevu bulunursa script randevuyu almayı deneyecek. Devam edilsin mi?')) return;
    if (mw.enabled && !mw.inside && mw.justEnded) cfg.lastWorkStop = mw.justEnded.st.lastEndedKey;
    startTracking(false);
  });

  window.addEventListener('offline', () => {
    if (cfg.running && !waitingOffline) {
      waitingOffline = true;
      setStatus('internet bekleniyor…');
      log('İnternet bağlantısı kesildi; bekleniyor.');
    }
  });
  const resumeIfOnline = () => {
    if (!cfg.running) return;
    if (waitingOffline) {
      waitingOffline = false;
      backoff = 1;
      log('İnternet bağlantısı geri geldi, takip devam ediyor.');
      schedule(true);
    } else if (!busy && nextAt > 0 && Date.now() >= nextAt) {
      cycle();
    }
  };
  window.addEventListener('online', resumeIfOnline);

  tickTimer = setInterval(() => {
    if (!cfg.running) return;
    if (waitingOffline) {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) resumeIfOnline();
      return;
    }
    const now = Date.now();
    if (busy) {
      $('skipWait').disabled = true;
      if (!awaitingMatchDecision && busySince > 0 && now - busySince > 90000) {
        busy = false;
        busySince = 0;
        log('Kontrol uzun süre yanıt vermedi; döngü yeniden başlatılıyor.');
        schedule(false);
      }
      return;
    }
    $('skipWait').disabled = cooldownUntil > now || dailyQuotaState(cfg.dailyCount, cfg.dailyDate, cfg.dailyLimit).reached;
    if (cooldownUntil > now) {
      setStatus(`⏸ ${Math.max(1, Math.ceil((cooldownUntil - now) / 60000))} dk`);
    } else {
      setStatus(`⏱ ${Math.max(0, Math.round((nextAt - now) / 1000))} sn`);
    }
    // Arka plan zamanlayıcısı gecikirse/düşerse 0 sn'de takılı kalmaması için kendi kendini tetikle.
    if (nextAt > 0 && now > nextAt + 15000) {
      cycle();
    }
  }, 1000);
  setInterval(checkWorkSchedule, 30 * 1000);

  window.__mhrsStop = () => { if (cfg.running) { stop('bildirimden durduruldu'); log('Bildirimden durduruldu.'); } };
  window.__mhrsBookNow = () => { if (awaitingMatchDecision) pendingMatchDecision = 'book'; };
  window.__mhrsContinueSearch = () => { if (awaitingMatchDecision) pendingMatchDecision = 'continue'; };
  window.__mhrsTick = () => { if (cfg.running && !busy) cycle(); };
  window.__mhrsOnline = () => { resumeIfOnline(); };
  window.__mhrsCheckSchedule = () => { checkWorkSchedule(); };
  window.__mhrsSetTheme = (dark) => { $('box').classList.toggle('dark', !!dark); };
  if (typeof window.__mhrsNativeDark === 'boolean') window.__mhrsSetTheme(window.__mhrsNativeDark);
  $('ver').textContent = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) ? 'v' + GM_info.script.version : '';
  window.addEventListener('hashchange', recordFavUrlIfHere);
  setInterval(recordFavUrlIfHere, 4000);
  recordFavUrlIfHere();
  renderLogs();
  render();
  refreshRelativeDates();
  syncNativeSchedule();
  checkWorkSchedule();
  if (!logLines.length) {
    log('Hazır. En sorunsuz yöntem: Favoriler ekranında "+ Favori / Ara butonu ekle" ile ilgili "Randevu Al" butonunu ekle, sonra Takibi Başlat.');
  }
  if (cfg.running && !validateRange()) {
    log('Sayfa yenilendi; takip durduruldu — ' + $('err').textContent);
    stop('tarih aralığı geçersiz');
  } else if (cfg.running) {
    sessionStartAt = Date.now();
    if (window.__mhrsBridge && window.__mhrsBridge.setTracking) {
      try { window.__mhrsBridge.setTracking(true); } catch (e) { /* yoksay */ }
    }
    if (cooldownUntil > Date.now()) {
      log(`Sayfa yenilendi; RNDS1000 dinlenmesi sürüyor (~${fmtHM(cooldownUntil)} civarı devam edilecek).`);
      schedule(false);
    } else {
      log('Sayfa yenilendi, takip devam ediyor.');
      schedule(true);
    }
  }
})();
