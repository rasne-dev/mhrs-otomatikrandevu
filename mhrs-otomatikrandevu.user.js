// ==UserScript==
// @name         MHRS Randevu Takipçisi
// @namespace    https://github.com/rasne-dev/mhrs-otomatikrandevu
// @version      0.1.0
// @description  MHRS'de seçtiğin doktor/klinik için belirlediğin tarih aralığında randevu açılınca bildirir; istenirse otomatik almayı dener.
// @author       rasne-dev
// @match        https://mhrs.gov.tr/*
// @match        https://*.mhrs.gov.tr/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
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
    const reTr = /(?<!\d)(\d{1,2})\s+(Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+(20\d{2})(?!\d)(?:[\sT,–-]{0,3}(?:[A-Za-zÇĞİÖŞÜçğıöşü]+\s+)?([01]?\d|2[0-3]):([0-5]\d))?/gi;
    let m;
    while ((m = reNum.exec(text))) push(validISO(+m[3], +m[2], +m[1]), m[4] ? `${pad(+m[4])}:${m[5]}` : '');
    while ((m = reTr.exec(text))) push(validISO(+m[3], TR_MONTHS[m[2].toLocaleLowerCase('tr')], +m[1]), m[4] ? `${pad(+m[4])}:${m[5]}` : '');
    return out.sort((a, b) => (a.iso + a.time).localeCompare(b.iso + b.time));
  }

  // from/to: 'YYYY-MM-DD' (dahil). Boş = sınırsız.
  function filterSlots(slots, from, to) {
    return slots.filter((s) => (!from || s.iso >= from) && (!to || s.iso <= to));
  }

  function randInt(min, max, rnd = Math.random) {
    return Math.floor(min + rnd() * (max - min + 1));
  }

  function todayISO(offsetDays = 0, now = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
    return validISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  const fmt = (s) => s.iso.split('-').reverse().join('.') + (s.time ? ' ' + s.time : '');

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { extractSlots, filterSlots, randInt, todayISO, validISO, fmt };
    return;
  }

  /* ================= Ayarlar & durum ================= */

  const DEFAULTS = { from: '', to: '', minSec: 45, maxSec: 120, autoBook: false, dryRun: true, scopeSel: '', searchSel: '', running: false };
  let cfg = (() => {
    try { return Object.assign({}, DEFAULTS, JSON.parse(GM_getValue('cfg', '{}'))); } catch (e) { return { ...DEFAULTS }; }
  })();
  const save = () => GM_setValue('cfg', JSON.stringify(cfg));

  let timer = null, tickTimer = null, nextAt = 0, backoff = 1, busy = false, cancelBook = false;
  const logLines = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isVisible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const labelOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
  const CLICKABLE = 'button,[role="button"],a,input[type="button"],input[type="submit"]';

  /* ================= Panel (Shadow DOM: sayfa metnini kirletmez) ================= */

  const host = document.createElement('div');
  host.id = 'mhrs-takipci-host';
  document.documentElement.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .box{position:fixed;right:12px;bottom:12px;width:290px;z-index:2147483647;font:12px/1.4 system-ui,sans-serif;background:#fff;color:#111;border:1px solid #999;border-radius:8px;box-shadow:0 4px 16px #0004}
      @media (prefers-color-scheme:dark){.box{background:#1d1f23;color:#eee;border-color:#555}input{background:#2a2d33;color:#eee}}
      .hd{display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid #8884}
      .hd b{flex:1}#st{font-size:11px;opacity:.8}
      #bd{padding:8px;display:grid;gap:6px}
      .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      label{display:flex;gap:4px;align-items:center}
      input[type=date],input[type=number]{font:inherit;padding:2px 4px}input[type=number]{width:56px}
      button{font:inherit;padding:3px 8px;cursor:pointer}
      #go{font-weight:600}
      pre{margin:0;max-height:120px;overflow:auto;white-space:pre-wrap;font:11px/1.35 ui-monospace,monospace;background:#8881;padding:4px;border-radius:4px}
      small{opacity:.75}
    </style>
    <div class="box">
      <div class="hd"><b>MHRS Takipçi</b><span id="st">durdu</span><button id="tg">–</button></div>
      <div id="bd">
        <div class="row"><label>Başlangıç <input type="date" id="from"></label><label>Bitiş <input type="date" id="to"></label></div>
        <div class="row"><button id="d7">Önümüzdeki 7 gün</button></div>
        <div class="row"><label>Kontrol aralığı (sn) <input type="number" id="minSec" min="30"> – <input type="number" id="maxSec" min="40"></label></div>
        <div class="row"><button id="pickScope">Sonuç alanı seç</button><small id="scopeInfo"></small></div>
        <div class="row"><button id="pickBtn">Ara butonu seç</button><small id="btnInfo"></small></div>
        <label><input type="checkbox" id="auto"> Otomatik al</label>
        <label><input type="checkbox" id="dry"> Deneme modu (tıklama yapma)</label>
        <div class="row"><button id="go">Başlat</button><button id="cancel" hidden>Otomatik almayı iptal et</button></div>
        <pre id="log"></pre>
      </div>
    </div>`;
  const $ = (id) => root.getElementById(id);

  function log(msg) {
    logLines.push(new Date().toLocaleTimeString('tr-TR') + ' ' + msg);
    if (logLines.length > 40) logLines.shift();
    $('log').textContent = logLines.slice(-8).join('\n');
    $('log').scrollTop = 1e9;
  }
  const setStatus = (t) => { $('st').textContent = t; };

  function render() {
    $('from').value = cfg.from; $('to').value = cfg.to;
    $('minSec').value = cfg.minSec; $('maxSec').value = cfg.maxSec;
    $('auto').checked = cfg.autoBook; $('dry').checked = cfg.dryRun;
    $('scopeInfo').textContent = cfg.scopeSel ? 'seçili' : 'tüm sayfa';
    $('btnInfo').textContent = cfg.searchSel ? 'seçili' : 'otomatik ("Randevu Ara")';
    $('go').textContent = cfg.running ? 'Durdur' : 'Başlat';
    $('dry').disabled = !cfg.autoBook;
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
  function notify(title, body) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, requireInteraction: true });
    } catch (e) { /* bildirim desteklenmiyor */ }
    const orig = document.title;
    document.title = '🔔 ' + title;
    window.addEventListener('focus', () => { document.title = orig; }, { once: true });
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

  function pick(what) {
    return new Promise((resolve) => {
      let last = null;
      const over = (e) => { if (e.target === host) return; if (last) last.style.outline = ''; last = e.target; last.style.outline = '2px dashed #08f'; };
      const block = (e) => { if (e.target !== host) { e.preventDefault(); e.stopPropagation(); } };
      const click = (e) => { if (e.target === host) return; block(e); cleanup(); resolve(last ? cssPath(last) : ''); };
      const key = (e) => { if (e.key === 'Escape') { cleanup(); resolve(''); } };
      const cleanup = () => {
        if (last) last.style.outline = '';
        document.removeEventListener('mouseover', over, true);
        document.removeEventListener('mousedown', block, true);
        document.removeEventListener('mouseup', block, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
      };
      document.addEventListener('mouseover', over, true);
      document.addEventListener('mousedown', block, true);
      document.addEventListener('mouseup', block, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
      log(`${what} için sayfada ilgili yere tıkla (Esc: iptal).`);
    });
  }

  function getScope() {
    if (cfg.scopeSel) {
      const el = document.querySelector(cfg.scopeSel);
      if (el) return el;
      log('Seçili sonuç alanı bulunamadı, tüm sayfa taranıyor.');
    }
    return document.body;
  }

  function findSearchButton() {
    if (cfg.searchSel) {
      const el = document.querySelector(cfg.searchSel);
      if (el) return el;
    }
    return [...document.querySelectorAll(CLICKABLE)].find((b) => isVisible(b) && /^(randevu\s*ara|ara)$/i.test(labelOf(b))) || null;
  }

  // DOM bir süre sakinleşene kadar bekler (sonuçlar yüklensin diye)
  function settle(quietMs = 1500, maxMs = 12000) {
    return new Promise((resolve) => {
      let t;
      const obs = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, quietMs); });
      const done = () => { obs.disconnect(); clearTimeout(t); clearTimeout(cap); resolve(); };
      const cap = setTimeout(done, maxMs);
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      t = setTimeout(done, quietMs);
    });
  }

  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const r = fn(); if (r) return r; await sleep(250); }
    return null;
  }

  // Captcha / hız sınırı / oturum düşmesi: aşmaya çalışmaz, durur ve haber verir.
  function detectBlock() {
    if (document.querySelector('iframe[src*="captcha" i], .g-recaptcha, [class*="captcha" i]')) return 'Güvenlik doğrulaması (captcha) göründü';
    if ([...document.querySelectorAll('input[type="password"]')].some(isVisible)) return 'Giriş ekranı göründü (oturum düşmüş olabilir)';
    const t = document.body.innerText || '';
    if (/robot\s*değil|güvenlik\s*doğrulama/i.test(t)) return 'Güvenlik doğrulaması istendi';
    if (/çok\s*fazla\s*(istek|deneme)|erişiminiz\s*(geçici\s*olarak\s*)?engellen/i.test(t)) return 'Hız sınırı / erişim engeli mesajı';
    if (/oturum(unuz)?\s*(süresi|sonlan|zaman\s*aşım)/i.test(t)) return 'Oturum süresi doldu';
    return '';
  }

  // Eşleşen tarihin tıklanabilir "Randevu Al/Seç" elemanını sezgisel olarak bulur (DOĞRULANMADI).
  function findSlotClickable(scope, slot) {
    let best = null;
    for (const el of scope.querySelectorAll('*')) {
      const txt = el.textContent || '';
      if (txt.length > 160) continue;
      const hit = extractSlots(txt).some((s) => s.iso === slot.iso && (!slot.time || s.time === slot.time));
      if (hit && (!best || best.contains(el))) best = el;
    }
    if (!best) return null;
    let node = best;
    for (let i = 0; node && i < 6; i++, node = node.parentElement) {
      if (i > 0 && extractSlots(node.textContent || '').length > 1) break; // başka slotlara karışma
      const b = [...node.querySelectorAll(CLICKABLE)].filter(isVisible).find((x) => /^(randevu\s*al|seç|randevuyu\s*seç|al)$/i.test(labelOf(x)));
      if (b) return b;
      if (node.matches && node.matches(CLICKABLE)) return node;
    }
    return best;
  }

  function findDialogConfirm() {
    for (const d of document.querySelectorAll('[role="dialog"],[aria-modal="true"],.modal,mat-dialog-container,.cdk-overlay-container')) {
      for (const b of d.querySelectorAll(CLICKABLE)) {
        if (isVisible(b) && /^(randevuyu\s*(onayla|al)|onayla|randevu\s*al|evet)$/i.test(labelOf(b))) return b;
      }
    }
    return null;
  }

  /* ================= Döngü ================= */

  function schedule(first) {
    clearTimeout(timer);
    if (!cfg.running) return;
    const delay = Math.min(first ? 4000 : randInt(cfg.minSec, cfg.maxSec) * 1000 * backoff, 15 * 60 * 1000);
    nextAt = Date.now() + delay;
    timer = setTimeout(cycle, delay);
  }

  function stop(reason) {
    cfg.running = false; save();
    clearTimeout(timer); backoff = 1;
    setStatus(reason ? 'durdu: ' + reason : 'durdu');
    render();
  }

  function halt(reason) {
    log('DURDU: ' + reason);
    notify('MHRS Takipçi durdu', reason); alarm(3);
    stop(reason);
  }

  async function tryBook(scope, slot) {
    const el = findSlotClickable(scope, slot);
    if (!el) { log('Slot elemanı bulunamadı; MHRS’de elle al.'); return; }
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    el.style.outline = '3px solid #e11';
    if (cfg.dryRun) { log('DENEME: tıklanacak eleman → ' + (labelOf(el) || el.tagName).slice(0, 40)); return; }
    cancelBook = false; $('cancel').hidden = false;
    for (let s = 8; s > 0; s--) {
      setStatus(`otomatik alma ${s} sn`);
      await sleep(1000);
      if (cancelBook) { log('Otomatik alma iptal edildi.'); $('cancel').hidden = true; return; }
    }
    $('cancel').hidden = true;
    el.click();
    const confirmBtn = await waitFor(findDialogConfirm, 6000);
    if (!confirmBtn) { log('Onay butonu bulunamadı; MHRS’de elle onayla.'); alarm(); return; }
    confirmBtn.click();
    log('Onay tıklandı. Sonucu MHRS’de "Randevularım"dan kontrol et.');
    alarm(3);
  }

  async function onMatch(scope, matches) {
    const list = matches.slice(0, 5).map(fmt).join(', ');
    log('UYGUN: ' + list);
    notify('MHRS: randevu açıldı!', list); alarm();
    cfg.running = false; save(); clearTimeout(timer);
    if (cfg.autoBook) await tryBook(scope, matches[0]);
    stop(cfg.autoBook ? 'otomatik alma denendi' : 'eşleşme bulundu');
  }

  async function cycle() {
    if (!cfg.running || busy) return;
    busy = true;
    try {
      let b = detectBlock();
      if (b) return halt(b);
      const btn = findSearchButton();
      if (!btn) {
        backoff = Math.min(backoff * 2, 8);
        log('Ara butonu bulunamadı. Arama formunun açık olduğu sayfada ol ya da "Ara butonu seç" kullan.');
        return schedule();
      }
      btn.click();
      await settle();
      b = detectBlock();
      if (b) return halt(b);
      const scope = getScope();
      const slots = extractSlots(scope.innerText || '');
      const matches = filterSlots(slots, cfg.from || todayISO(), cfg.to);
      backoff = 1;
      if (!matches.length) {
        log(slots.length ? `Aralıkta yok (en yakın görülen: ${fmt(slots[0])}).` : 'Sayfada hiç tarih görünmedi (randevu yok ya da alan yanlış).');
        return schedule();
      }
      await onMatch(scope, matches);
    } catch (e) {
      log('Hata: ' + e.message);
      backoff = Math.min(backoff * 2, 8);
      schedule();
    } finally {
      busy = false;
    }
  }

  /* ================= Olaylar ================= */

  const readCfg = () => {
    cfg.from = $('from').value; cfg.to = $('to').value;
    cfg.minSec = Math.max(30, +$('minSec').value || DEFAULTS.minSec);
    cfg.maxSec = Math.max(cfg.minSec + 10, +$('maxSec').value || DEFAULTS.maxSec);
    cfg.autoBook = $('auto').checked; cfg.dryRun = $('dry').checked;
    save(); render();
  };
  ['from', 'to', 'minSec', 'maxSec', 'auto', 'dry'].forEach((id) => $(id).addEventListener('change', readCfg));

  $('d7').addEventListener('click', () => { $('from').value = todayISO(); $('to').value = todayISO(7); readCfg(); });
  $('pickScope').addEventListener('click', async () => { const s = await pick('Sonuç alanı'); if (s) { cfg.scopeSel = s; save(); render(); log('Sonuç alanı kaydedildi.'); } });
  $('pickBtn').addEventListener('click', async () => { const s = await pick('Ara butonu'); if (s) { cfg.searchSel = s; save(); render(); log('Ara butonu kaydedildi.'); } });
  $('cancel').addEventListener('click', () => { cancelBook = true; });
  $('tg').addEventListener('click', () => { const bd = $('bd'); bd.hidden = !bd.hidden; $('tg').textContent = bd.hidden ? '+' : '–'; });
  $('tg').textContent = '–';

  $('go').addEventListener('click', () => {
    if (cfg.running) { stop('elle durduruldu'); log('Durduruldu.'); return; }
    readCfg();
    if (cfg.to && cfg.from && cfg.to < cfg.from) { log('Bitiş tarihi başlangıçtan önce olamaz.'); return; }
    ensureAudio();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    if (cfg.autoBook && !cfg.dryRun && !window.confirm('Otomatik alma AÇIK ve deneme modu KAPALI. Uygun slot bulunursa script randevuyu almayı deneyecek. Devam edilsin mi?')) return;
    cfg.running = true; save(); render();
    log(`Başladı. Aralık: ${cfg.from || 'bugün'} → ${cfg.to || 'sınırsız'}, ${cfg.minSec}-${cfg.maxSec} sn.`);
    schedule(true);
  });

  tickTimer = setInterval(() => {
    if (cfg.running && !busy) setStatus(`çalışıyor · sonraki ${Math.max(0, Math.round((nextAt - Date.now()) / 1000))} sn`);
  }, 1000);

  render();
  log('Hazır. Doktor/klinik aramasını kendin yap, sonra Başlat.');
  if (cfg.running) { log('Sayfa yenilendi, takip devam ediyor.'); schedule(true); }
})();
