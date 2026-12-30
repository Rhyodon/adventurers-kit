// ==UserScript==
// @name         Adventurer's Kit for D&D Beyond
// @namespace    adventurers-kit
// @version      2.11.0
// @description  Table helpers for D&D Beyond character sheets (2024 rules): Wild Shape panel with merged stat block, HP and spells, companion menu, and a Rage menu for barbarians.
// @match        https://www.dndbeyond.com/characters/*
// @match        https://www.dndbeyond.com/profile/*/characters/*
// @grant        none
// @inject-into  content
// @run-at       document-idle
// @connect      character-service.dndbeyond.com
// @connect      auth-service.dndbeyond.com
// @noframes
// @homepageURL  https://github.com/Rhyodon/adventurers-kit
// @supportURL   https://github.com/Rhyodon/adventurers-kit/issues
// @updateURL    https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.meta.js
// @downloadURL  https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.user.js
// ==/UserScript==

/*
Adventurer's Kit for D&D Beyond (formerly "D&D Beyond Wild Shape Helper (mobile)").
Unofficial fan project, not affiliated with Wizards of the Coast or D&D Beyond.
Reads your character from D&D Beyond with your own login. Nothing is sent anywhere else. By default nothing is written back;
with the opt-in "Sync with D&D Beyond" switch, uses, HP, spell slots, the active form, companion HP and Rage uses are saved
to your character through D&D Beyond's unofficial character service.
Rules: Wild Shape and Circle of the Moon as in the 2024 Player's Handbook. Optional house rule for the attack bonus
(your Proficiency Bonus + the beast's higher of STR/DEX modifier, or the beast's own bonus if higher), switchable in the panel.
*/

(function () {
  'use strict';
  const GM_VERSION = '2.11.0';
  if (window.__ddbDeLoaded) return;
  window.__ddbDeLoaded = true;

  // Wörterbuch als JSON-Text: Schlüssel sind schon beim Bauen normalisiert (wie norm() in 02-woerterbuch),
  // JSON.parse liest das deutlich schneller ein als ein großes Objekt im Code.
  const DICT_JSON = '{}';

  // Glossar aus dem Modul ddb_de (-). Hat Vorrang vor dem Wörterbuch.
  const GLOSSAR = {};

  // Kürzel, die ddb_de nicht kennt. Hier lassen sich auch eigene Begriffe ergänzen (Englisch klein schreiben).
  const OVERRIDES = {
    'ac': 'RK', 'hp': 'TP', 'dc': 'SG', 'pb': 'ÜB', 'cr': 'HG', 'xp': 'EP',
    'ft': 'Fuß', 'lb': 'Pfund', 'lbs': 'Pfund'
  };

  // Vom Spieler eingegebene Texte und Eingabefelder bleiben unangetastet.
  const SKIP = 'script,style,noscript,textarea,input,iframe,[contenteditable="true"],[contenteditable=""],' +
    '.notranslate,[translate="no"],[class*="character-name"],[class*="character-tidbits__heading"],' +
    '[class*="character-header-info__content"] h1,[class*="notes__note"],#ddb-de-host';

  // ---------- Einstellungen ----------
  // In der englischen Fassung (nur Wild Shape, ohne Übersetzung) ist WILD_ONLY true.
  const WILD_ONLY = true;
  const KEY = WILD_ONLY ? 'ddbWildSettings' : 'ddbDeSettings';
  const cfg = WILD_ONLY ? { de: false, si: false, house: true, sync: false, theme: 'auto', y: 45 } : { de: true, si: true, clean: true, short: false, gaps: false, house: true, sync: false, theme: 'auto', y: 45 };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* Standardwerte */ }
  if (WILD_ONLY) cfg.de = false;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* egal */ } };

  // ---------- Wörterbuch ----------
  const norm = s => s.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
  const dict = new Map(Object.entries(JSON.parse(DICT_JSON)));
  const own = new Map();    // eigene Begriffe ohne Zauber
  const spells = new Map();
  const species = new Map();
  for (const cat of Object.keys(GLOSSAR)) {
    for (const k of Object.keys(GLOSSAR[cat])) {
      const n = norm(k);
      (cat === 'Zauber' ? spells : own).set(n, GLOSSAR[cat][k]);
      if (cat === 'Spezies') species.set(n, GLOSSAR[cat][k]);
    }
  }
  for (const k of Object.keys(OVERRIDES)) own.set(norm(k), OVERRIDES[k]);
  let context = ''; // 'spell' oder 'species', je nach Stelle auf dem Bogen

  function find(text) {
    const n = norm(text);
    const upper = /^\s*[A-Z]/.test(text);
    if (context === 'spell') {
      if (spells.has(n)) return [spells.get(n), true];
      const bare = n.replace(/^[a-z]+'s /, ''); // "Tasha's Hideous Laughter" -> "Hideous Laughter"
      if (bare !== n && spells.has(bare)) return [spells.get(bare), true];
    }
    if (context === 'species' && species.has(n)) return [species.get(n), true];
    if (own.has(n)) return [own.get(n), true];
    // Kleingeschriebene Einzelwörter ("fly", "jump") sind im Fließtext meist keine Zaubernamen.
    if (spells.has(n) && (upper || !dict.has(n))) return [spells.get(n), true];
    return dict.has(n) ? [dict.get(n), false] : null;
  }

  function lookup(text) {
    const hit = find(text);
    if (!hit) return null;
    let v = hit[0];
    if (!hit[1] && v.length > 3 && /[^.]\.$/.test(v) && !/\.\s*$/.test(text)) v = v.slice(0, -1);
    const t = text.trim();
    if (t.length > 3 && hit[1] && /[A-Z]/.test(t) && t === t.toUpperCase()) return v.toUpperCase();
    if (/^[A-Z]/.test(t)) v = v.charAt(0).toUpperCase() + v.slice(1);
    return v;
  }

  // ---------- Maßeinheiten (Umrechnung wie in den deutschen Regelwerken: 5 Fuß = 1,5 m) ----------
  const UNITS = [
    // [Muster, Faktor, metrisch lang (Englisch, Mehrzahl), Kurzform oder null]
    [/^(?:feet|foot)$/i, 0.3, 'meters', null],
    [/^ft\.?$/i, 0.3, null, 'm'],
    [/^miles?$/i, 1.5, 'kilometers', null],
    [/^mi\.$/i, 1.5, null, 'km'],
    [/^inch(?:es)?$/i, 2.5, 'centimeters', null],
    [/^in\.$/i, 2.5, null, 'cm'],
    [/^pounds?$/i, 0.5, 'kilograms', null],
    [/^lbs?\.?$/i, 0.5, null, 'kg'],
    [/^ounces?$/i, 30, 'grams', null],
    [/^gallons?$/i, 4, 'liters', null],
    [/^pints?$/i, 0.5, 'liters', null]
  ];
  const METRIC_DE = { meters: 'Meter', kilometers: 'Kilometer', centimeters: 'Zentimeter', kilograms: 'Kilogramm', grams: 'Gramm', liters: 'Liter' };
  // Falls es für "meters away ..." keinen Eintrag gibt: Eintrag mit "feet away ..." nehmen und die Einheit tauschen.
  const IMPERIAL = {
    meters: [['feet', 'foot'], /^Fuß/i], kilometers: [['miles', 'mile'], /^Meilen?/i],
    centimeters: [['inches', 'inch'], /^Zoll/i], kilograms: [['pounds', 'pound'], /^Pfund/i]
  };
  const NUM = '\\d+(?:,\\d{3})*(?:\\.\\d+)?';
  const UNIT = '(?:feet|foot|ft\\.?|miles?|mi\\.|inch(?:es)?|in\\.|pounds?|lbs?\\.?|ounces?|gallons?|pints?)';
  const RE_MEASURE = new RegExp('(?:(' + NUM + ')(\\s*(?:/|to|by|or|and|\\u2013|\\u00d7)\\s*))?(' + NUM + ')(\\s*-\\s*|\\s*)(' + UNIT + ')(?![A-Za-z])', 'gi');

  const unitOf = u => UNITS.find(x => x[0].test(u));
  const toNum = s => parseFloat(s.replace(/,/g, ''));
  function fmt(n) {
    n = Math.round(n * 100) / 100;
    return cfg.de ? n.toLocaleString('de-DE') : String(n);
  }

  function metric(text) {
    return text.replace(RE_MEASURE, (all, a, sep, b, gap, u) => {
      const unit = unitOf(u);
      if (!unit) return all;
      let first = '';
      let value = toNum(b);
      if (a !== undefined) {
        if (/\//.test(sep) && /^(?:2|3|4|8)$/.test(b) && toNum(a) < toNum(b)) value = toNum(a) / toNum(b); // 1/2 mile
        else first = fmt(toNum(a) * unit[1]) + sep;
      }
      return first + fmt(value * unit[1]) + (gap || ' ') + (unit[3] || (!cfg.de && /-/.test(gap) ? unit[2].slice(0, -1) : unit[2]));
    });
  }

  // ---------- Übersetzung ----------
  const RE_PHRASE = /[A-Za-zÀ-ž]+(?:[ '\u2019-][A-Za-zÀ-ž]+)*/g;

  const DBG = window.__ddbDeDebug || null; // nur für Tests
  function phrase(p) {
    if (p.length === 1) return p;
    const hit = lookup(p);
    if (hit !== null) { if (DBG) DBG.hit.push(p); return hit; }
    const m = /^([a-z]+)([ -].*)?$/.exec(p);
    if (m && METRIC_DE[m[1]]) {
      const rest = m[2] || '';
      const imp = IMPERIAL[m[1]];
      if (imp) {
        for (const w of imp[0]) {
          const v = lookup(w + rest);
          if (v !== null && imp[1].test(v)) return v.replace(imp[1], METRIC_DE[m[1]]);
        }
      }
      return METRIC_DE[m[1]] + (rest ? rest[0] + phrase(rest.slice(1)) : '');
    }
    if (DBG) DBG.miss.push(p);
    if (GAP.cur) GAP.cur.push(p);
    return p;
  }

  // Bereits deutsche Einschübe vor der Satzteil-Übersetzung schützen, damit sie nicht mit englischen Wörtern verschmelzen.
  let kept = [];
  const keep = v => '\uE000' + String.fromCharCode(0xE100 + kept.push(v) - 1) + '\uE001';
  const unkeep = t => t.replace(/\uE000([\uE100-\uEFFF])\uE001/g, (_, c) => kept[c.charCodeAt(0) - 0xE100]);
  const ORD = '(\\d+)(?:st|nd|rd|th)';

  // D&D-Beyond-Kürzel wie in ddb_de: 10m = 10 Minuten (nicht Meter), 8h, 1Rnd, 3rd Level, Ordnungszahlen
  const RE_SLOT_OF = new RegExp('\\bspell slots? of ' + ORD + ' level\\b', 'gi');
  const RE_LEVEL_SLOT = new RegExp('\\b' + ORD + '[ -]level spell slots?\\b', 'gi');
  const RE_LEVEL_SPELL = new RegExp('\\b' + ORD + '[ -]level spells?\\b', 'gi');
  const RE_LEVEL_LABEL = new RegExp('\\b' + ORD + '[ -](LEVEL|Level)\\b', 'g');
  const RE_LEVEL = new RegExp('\\b' + ORD + '[ -]level\\b', 'g');
  const RE_ORD = new RegExp('\\b' + ORD + '\\b', 'g');
  function abbreviations(t) {
    return t.replace(/\b(\d+)m\b/g, (_, n) => keep(n + ' Min.')).replace(/\b(\d+)h\b/g, (_, n) => keep(n + ' Std.'))
      .replace(/\b(\d+)Rnd\b/gi, (_, n) => keep(n + ' Rd.'))
      .replace(RE_SLOT_OF, (_, n) => keep('Zauberplatz des ' + n + '. Grades'))
      .replace(RE_LEVEL_SLOT, (_, n) => keep('Zauberplatz des ' + n + '. Grades'))
      .replace(RE_LEVEL_SPELL, (_, n) => keep('Zauber des ' + n + '. Grades'))
      .replace(RE_LEVEL_LABEL, (_, n, l) => keep((l === 'LEVEL' ? 'GRAD ' : 'Grad ') + n))
      .replace(RE_LEVEL, (_, n) => keep(n + '. Stufe'))
      .replace(RE_ORD, (_, n) => keep(n + '.'));
  }

  // Kurze Füllwörter, die zwischen Zahlen und Einheiten übrig bleiben ("20/60 ft. and a 15-foot cone")
  const FILLER = { 'and a': 'und ein', 'and an': 'und ein', 'or a': 'oder ein', 'or an': 'oder ein', 'and': 'und', 'or': 'oder',
    'to': 'bis', 'by': 'mal', 'a': 'ein', 'an': 'ein', 'and up to': 'und bis zu', 'or more': 'oder mehr', 'or less': 'oder weniger',
    'per': 'pro', 'each': 'je', 'away': 'entfernt', 'apart': 'voneinander entfernt', 'wide': 'breit', 'long': 'lang', 'high': 'hoch',
    'tall': 'hoch', 'deep': 'tief', 'thick': 'dick', 'in diameter': 'Durchmesser', 'in radius': 'Radius' };
  function filler(t) {
    // nur zwischen Zahlen/Einheiten, also direkt nach einer Ziffer oder einem Maß und vor einer Ziffer oder am Ende
    return t.replace(/(\d(?:\s*(?:m|km|cm|kg|Meter|Kilometer|Zentimeter|Kilogramm|Liter))?\.?\s+)([a-z]+(?: [a-z]+){0,2})(?=\s+\d|\s*[,.;)]|\s*$)/g,
      (all, pre, w) => (FILLER[w] ? pre + keep(FILLER[w]) : all));
  }

  function convert(text) {
    let t = text;
    kept = [];
    if (cfg.de) {
      let whole = lookup(t);
      // ganze Sätze aus dem Wörterbuch nennen Fuß: bei metrischer Anzeige in Meter umrechnen
      if (whole !== null && cfg.si) whole = whole.replace(/(\d+)(\s|-)Fuß/g, (_, n, g) => fmt(+n * 0.3) + g + 'Meter');
      if (whole !== null && GAP.cur) GAP.cur.whole = true;
      if (whole !== null) return /^\s*/.exec(t)[0] + whole + /\s*$/.exec(t)[0];
    }
    if (cfg.de) t = abbreviations(t).replace(/\breach(?=\s+\d)/g, () => keep('Reichweite'));
    if (cfg.si) t = metric(t);
    if (cfg.de) {
      t = filler(t);
      t = t.replace(RE_PHRASE, phrase);
      t = t.replace(/(^|[^A-Za-zÀ-ž0-9])(\d*)d(\d+)(?![A-Za-z0-9])/g, '$1$2W$3');
      t = t.replace(/\b[VSM](?:\s*[,/]\s*[VSM])+\b/g, m => m.replace('S', 'G')); // Komponenten V/S/M -> V/G/M
    }
    return unkeep(t).replace(/(\d)\.\.(?!\.)/g, '$1.');
  }

  // ---------- Textknoten ----------
  const seen = new WeakMap(); // Knoten -> Originaltext
  const origOf = n => (seen.has(n) ? seen.get(n) : n.nodeValue);
  const RE_LABEL = /^\s*(ft\.?|lbs?\.?|mi\.)\s*$/i;
  const RE_NUMBER = /^\s*\d+(?:,\d{3})*(?:\.\d+)?\s*$/;

  function neighbour(node, dir) {
    const parent = node.parentElement;
    const root = parent && (parent.parentElement || parent);
    if (!root) return null;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    w.currentNode = node;
    let n;
    while ((n = dir > 0 ? w.nextNode() : w.previousNode())) if (n.nodeValue.trim()) return n;
    return null;
  }

  function wanted(node, orig) {
    if (RE_NUMBER.test(orig)) { // Zahl und Einheit stehen oft in getrennten Elementen
      if (!cfg.si) return orig;
      const next = neighbour(node, 1);
      const label = next && RE_LABEL.exec(origOf(next));
      if (label) return fmt(toNum(orig.trim()) * unitOf(label[1])[1]);
      if (node.parentElement.closest('[class*="range-value-close"]')) return fmt(toNum(orig.trim()) * 0.3);
      return orig;
    }
    const label = RE_LABEL.exec(orig);
    if (label) {
      const prev = neighbour(node, -1);
      if (cfg.si && prev && /^\s*(?:\d[\d,.]*|--)\s*$/.test(origOf(prev))) return orig.replace(label[1], unitOf(label[1])[3]);
      return convert(cfg.de ? orig.replace('.', '') : orig);
    }
    if (cfg.si && /^\s*\(\d+\)\s*$/.test(orig) && node.parentElement.closest('[class*="range-value-long"]')) {
      return orig.replace(/\d+/, d => fmt(d * 0.3));
    }
    if (cfg.si && node.parentElement.closest('[class*="note-components__component"]')) {
      orig = orig.replace(/\((\d+)\/(\d+)\)/g, (_, a, b) => '(' + fmt(a * 0.3) + '/' + fmt(b * 0.3) + ')');
    }
    return convert(orig);
  }

  function handle(node) {
    const parent = node.parentElement;
    if (!parent || !node.nodeValue.trim() || parent.closest(SKIP)) return;
    const orig = origOf(node);
    if (!/[A-Za-z\d]/.test(orig)) return;
    context = parent.closest('[class*="spell-name"]') ? 'spell'
      : parent.closest('[class*="character-summary"],[class*="__race"],[class*="__species"]') ? 'species' : '';
    gapStart();
    const out = wanted(node, orig);
    gapEnd(orig, parent);
    context = '';
    seen.set(node, orig);
    let shown = out;
    if (cfg.de && cfg.short) shown = SHORT[out.trim()] ? out.replace(out.trim(), SHORT[out.trim()]) : out;
    if (shown !== node.nodeValue) node.nodeValue = shown;
    if (cfg.de && /^\s*[A-Za-zÀ-ž\u00AD]{9,}\s*$/.test(shown) && shown.trim() !== orig.trim()) fitLater(node);
  }

  // ---------- Zu lange Wörter in engen Feldern ("Geschicklichkeit" im Attributkasten) ----------
  // Optional: Attributnamen als Kürzel wie im deutschen Charakterbogen
  const SHORT = { 'Stärke': 'STÄ', 'Geschicklichkeit': 'GES', 'Konstitution': 'KON', 'Intelligenz': 'INT', 'Weisheit': 'WEI', 'Charisma': 'CHA',
    'STÄRKE': 'STÄ', 'GESCHICKLICHKEIT': 'GES', 'KONSTITUTION': 'KON', 'INTELLIGENZ': 'INT', 'WEISHEIT': 'WEI', 'CHARISMA': 'CHA' };
  // Trennstellen, falls Verkleinern allein nicht reicht
  const HYPHEN = { 'geschicklichkeit': 'Geschick-lichkeit', 'konstitution': 'Konsti-tution', 'intelligenz': 'Intelli-genz',
    'fingerfertigkeit': 'Finger-fertigkeit', 'heimlichkeit': 'Heimlich-keit', 'nachforschungen': 'Nach-forschungen',
    'überlebenskunst': 'Überlebens-kunst', 'einschüchtern': 'Ein-schüchtern', 'wahrnehmung': 'Wahr-nehmung', 'motiv erkennen': 'Motiv erkennen',
    'tierumgang': 'Tier-umgang', 'religion': 'Reli-gion', 'akrobatik': 'Akro-batik', 'athletik': 'Ath-letik', 'täuschung': 'Täu-schung',
    'überzeugen': 'Über-zeugen', 'auftreten': 'Auf-treten', 'naturkunde': 'Natur-kunde', 'geschichte': 'Ge-schichte' };
  const fitted = new Set();
  const pending = new Set();
  let fitQueued = false;
  function fitLater(node) {
    pending.add(node);
    if (!fitQueued) { fitQueued = true; requestAnimationFrame(fitAll); }
  }
  function textWidth(node) {
    const rg = document.createRange();
    rg.selectNodeContents(node);
    return rg.getBoundingClientRect().width;
  }
  // Verfügbare Breite: das engste umgebende Element. Viele Felder auf D&D Beyond schrumpfen auf ihren Text
  // (Flexbox), die echte Grenze ist dann erst ein paar Ebenen höher, etwa der Rahmen des Attributkastens.
  const inAbility = el => !!el.closest('[class*="ability-summary"],[class*="AbilitySummary"],[class*="ability_"],[class*="abilityScore"]');
  function room(el) {
    let best = Infinity;
    let box = el;
    for (let i = 0; box && i < 6; i++, box = box.parentElement) {
      const cs = getComputedStyle(box);
      if (cs.display === 'inline' || cs.display === 'contents') continue;
      const w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (w > 0 && w < best) best = w;
    }
    // Im Attributkasten sitzt das Wort in einem verzierten Rahmen: etwas Luft lassen.
    if (inAbility(el)) best *= 0.88;
    return best;
  }
  function fit(node) {
    const el = node.parentElement;
    if (!el || !node.isConnected) return;
    if (!el.dataset.ddbDeFs) el.dataset.ddbDeFs = getComputedStyle(el).fontSize;
    const base = parseFloat(el.dataset.ddbDeFs);
    el.style.fontSize = '';
    node.nodeValue = node.nodeValue.replace(/\u00AD/g, '');
    const max = room(el);
    if (!(max > 0) || textWidth(node) <= max + 0.5) return;
    fitted.add(el);
    const ability = inAbility(el);
    for (let k = 0.95; k >= (ability ? 0.6 : 0.7) - 0.001; k -= 0.05) {
      el.style.fontSize = (base * k).toFixed(1) + 'px';
      if (textWidth(node) <= max + 0.5) return;
    }
    // Reicht das nicht, darf das Wort an einer sinnvollen Stelle umbrechen.
    // Im Attributkasten bleibt das Wort einzeilig, ein Umbruch würde den Kasten verschieben.
    const word = node.nodeValue.trim();
    const h = !ability && HYPHEN[word.toLowerCase()];
    if (h) {
      const cut = h.indexOf('-');
      node.nodeValue = node.nodeValue.replace(word, word.slice(0, cut) + '\u00AD' + word.slice(cut));
      el.style.whiteSpace = 'normal';
      el.style.hyphens = 'manual';
    }
  }
  function fitAll() {
    fitQueued = false;
    const list = [...pending];
    pending.clear();
    collect(observer.takeRecords()); // Änderungen der Seite nicht verlieren
    list.forEach(fit);
    observer.takeRecords(); // eigene Änderungen verwerfen
    schedule();
  }
  function unfitAll() {
    for (const el of fitted) { el.style.fontSize = ''; el.style.whiteSpace = ''; el.style.hyphens = ''; }
    fitted.clear();
  }
  let resizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { unfitAll(); rescan(); }, 200);
  });

  const placeholders = new WeakMap();
  function scan(root) {
    if (root.nodeType === 3) {
      handle(root);
      // Ändert sich nur eine Hälfte von "30" + "ft.", muss die andere mitgeprüft werden.
      for (const d of [-1, 1]) { const n = neighbour(root, d); if (n) handle(n); }
      return;
    }
    if (root.nodeType !== 1) return;
    const list = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) list.push(w.currentNode);
    list.forEach(handle);
    const inputs = [...root.querySelectorAll('input[placeholder],textarea[placeholder]')];
    if (root.matches('input[placeholder],textarea[placeholder]')) inputs.push(root);
    for (const i of inputs) {
      if (!placeholders.has(i)) placeholders.set(i, i.placeholder);
      const o = placeholders.get(i);
      i.placeholder = cfg.de ? (lookup(o) || o) : o;
    }
  }

  // ---------- Beobachten: übersetzt alles, was die Seite nachlädt oder ändert ----------
  const dirty = new Set();
  let queued = false;
  const observer = new MutationObserver(records => { collect(records); schedule(); });

  function collect(records) {
    for (const r of records) {
      if (r.type === 'characterData') { seen.delete(r.target); dirty.add(r.target); }
      else r.addedNodes.forEach(n => dirty.add(n));
    }
  }
  function schedule() {
    if (queued || !dirty.size) return;
    queued = true;
    setTimeout(flush, 30);
  }
  function flush() {
    queued = false;
    collect(observer.takeRecords());
    const work = [...dirty];
    dirty.clear();
    for (const n of work) if (n.isConnected) scan(n);
    observer.takeRecords(); // eigene Änderungen verwerfen
  }
  function rescan() {
    unfitAll();
    collect(observer.takeRecords());
    dirty.clear();
    scan(document.body);
    document.documentElement.toggleAttribute('data-ddb-de-clean', cfg.clean);
    observer.takeRecords();
  }

  // ---------- Overlay ----------
  function buildOverlay() {
    const host = document.createElement('div');
    host.id = 'ddb-de-host';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{all:initial}
      *{box-sizing:border-box;font-family:system-ui,sans-serif}
      #tab{position:fixed;left:0;z-index:2147483646;width:36px;height:44px;padding:0;border:1px solid #777;border-left:0;
        border-radius:0 10px 10px 0;background:#1d2226;color:#fff;font-size:13px;font-weight:700;opacity:.8;touch-action:none;cursor:pointer}
      #tab[aria-expanded=true]{opacity:1}
      #box{position:fixed;left:44px;z-index:2147483646;width:min(270px,calc(100vw - 56px));padding:6px 14px;border:1px solid #777;border-radius:12px;
        background:#1d2226;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.45)}
      #box[hidden]{display:none}
      label{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;font-size:15px}
      input{width:22px;height:22px;margin:0;accent-color:#e0463c}
      button:focus-visible,input:focus-visible{outline:2px solid #fff;outline-offset:2px}
      #gaps{border-top:1px solid #444;padding:6px 0 4px;font-size:13px;color:#ccc}
      #gaps[hidden]{display:none}
      #gaps .row{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
      #gaps button{flex:1;min-height:36px;padding:4px 8px;border:1px solid #777;border-radius:8px;background:#2b3237;color:#fff;font-size:13px;cursor:pointer}
    </style>
    <button id="tab" type="button" aria-expanded="false" aria-label="Deutsch-Overlay"></button>
    <div id="box" hidden>
      <label>Deutsch<input type="checkbox" data-k="de"></label>
      <label>Meter und Kilogramm<input type="checkbox" data-k="si"></label>
      <label>Attribute als Kürzel (GES)<input type="checkbox" data-k="short"></label>
      <label>Fußzeile ausblenden<input type="checkbox" data-k="clean"></label>
      <label>Übersetzungslücken sammeln<input type="checkbox" data-k="gaps"></label>
      <div id="gaps" hidden><span id="gapn"></span>
        <div class="row"><button type="button" id="gapdl">Herunterladen</button><button type="button" id="gapcp">Kopieren</button><button type="button" id="gapclr">Leeren</button></div></div>
    </div>`;
    const tab = root.getElementById('tab');
    const box = root.getElementById('box');
    const place = () => {
      tab.style.top = cfg.y + '%';
      box.style.top = Math.min(cfg.y, 60) + '%';
      tab.textContent = cfg.de ? 'DE' : 'EN';
      if (WILD.place) WILD.place();
    };
    root.querySelectorAll('input').forEach(i => {
      i.checked = cfg[i.dataset.k];
      i.addEventListener('change', () => { cfg[i.dataset.k] = i.checked; save(); place(); if (i.dataset.k === 'gaps') { GAP.now.clear(); gapUi(); } rescan(); if (WILD.open) wildRender(); });
    });
    // Übersetzungslücken: Zähler und Ausgabe; die Daten bleiben im Browser, bis man sie herunterlädt oder kopiert
    const gapUi = () => {
      const n = gapCount();
      root.getElementById('gaps').hidden = !cfg.gaps && !n;
      root.getElementById('gapn').textContent = n === 1 ? '1 Text mit Lücken gesammelt' : n + ' Texte mit Lücken gesammelt';
      const clr = root.getElementById('gapclr'); clr.textContent = 'Leeren'; clr.dataset.sure = '';
    };
    GAP.onChange = gapUi;
    root.getElementById('gapdl').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([gapExport()], { type: 'application/json' }));
      a.download = 'uebersetzungsluecken-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    root.getElementById('gapcp').addEventListener('click', e => {
      const b = e.currentTarget;
      Promise.resolve(navigator.clipboard && navigator.clipboard.writeText(gapExport()))
        .then(() => { b.textContent = 'Kopiert ✓'; }, () => { b.textContent = 'Geht nicht'; })
        .finally(() => setTimeout(() => { b.textContent = 'Kopieren'; }, 2000));
    });
    root.getElementById('gapclr').addEventListener('click', e => {
      const b = e.currentTarget;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich leeren?'; return; } // zweimal tippen statt Dialog
      gapClear();
    });
    gapUi();
    const open = v => { box.hidden = !v; tab.setAttribute('aria-expanded', String(v)); };
    let start = null, moved = false;
    tab.addEventListener('pointerdown', e => { start = e.clientY; moved = false; tab.setPointerCapture(e.pointerId); });
    tab.addEventListener('pointermove', e => {
      if (start === null || (!moved && Math.abs(e.clientY - start) < 8)) return;
      moved = true;
      cfg.y = Math.max(2, Math.min(90, (e.clientY - 22) / innerHeight * 100));
      place();
    });
    const end = () => { if (moved) save(); start = null; };
    tab.addEventListener('pointerup', end);
    tab.addEventListener('pointercancel', end);
    tab.addEventListener('click', () => { if (!moved) open(box.hidden); moved = false; });
    document.addEventListener('pointerdown', e => { if (!e.composedPath().includes(host)) open(false); }, true);
    place();
    document.documentElement.appendChild(host);

    const css = document.createElement('style');
    css.textContent = 'html[data-ddb-de-clean] footer{display:none!important}';
    document.head.appendChild(css);
  }

  // ---------- Übersetzungslücken sammeln (Schalter im DE-Menü; bleibt im Browser, bis man es herunterlädt) ----------
  // Erfasst Texte, in denen Wörter ohne Übersetzung übrig bleiben, und längere Sätze, die nur Stück für Stück
  // übersetzt wurden (kein ganzer Satz im Wörterbuch). Gleiche Zerlegung wie die Übersetzung selbst.
  const GAPKEY = 'ddbDeLuecken';
  const GAPMAX = 3000; // Einträge höchstens, damit der Speicher nicht vollläuft
  const GAP = { cur: null, data: null, timer: 0, now: new Set(), onChange: null };
  function gapData() {
    if (!GAP.data) { try { GAP.data = JSON.parse(localStorage.getItem(GAPKEY) || '{}'); } catch (e) { GAP.data = {}; } }
    return GAP.data;
  }
  function gapCount() { return Object.keys(gapData()).length; }
  function gapSave() {
    clearTimeout(GAP.timer);
    GAP.timer = setTimeout(() => {
      try { localStorage.setItem(GAPKEY, JSON.stringify(GAP.data)); } catch (e) { /* Speicher voll: dann eben nicht */ }
      if (GAP.onChange) GAP.onChange();
    }, 800);
  }
  function gapClear() { GAP.data = {}; GAP.now.clear(); try { localStorage.removeItem(GAPKEY); } catch (e) { /* egal */ } if (GAP.onChange) GAP.onChange(); }
  const gapStart = () => { GAP.cur = cfg.gaps && cfg.de ? [] : null; };
  function gapWhere(el) {
    const c = el && el.closest('[class*="ct-"],[class*="ddbc-"]');
    const m = c && /\b((?:ct|ddbc)-[a-z0-9-]+?)(?:__|--|\s|$)/.exec(c.className && c.className.baseVal !== undefined ? c.className.baseVal : c.className);
    return m ? m[1] : '';
  }
  function gapEnd(orig, el) {
    const cur = GAP.cur;
    GAP.cur = null;
    if (!cur) return;
    const text = orig.replace(/\s+/g, ' ').trim();
    const piece = !cur.whole && (text.match(/[A-Za-z]+/g) || []).length >= 6;
    if (!cur.length && !piece) return;
    const d = gapData();
    let e = d[text];
    if (!e) {
      if (Object.keys(d).length >= GAPMAX) return;
      e = d[text] = { n: 0, miss: [], where: gapWhere(el) };
    }
    if (!GAP.now.has(text)) { GAP.now.add(text); e.n++; } // je Seitenaufruf einmal zählen
    for (const p of cur) if (!e.miss.includes(p)) e.miss.push(p);
    if (piece) e.piece = 1;
    gapSave();
  }
  function gapExport() {
    const d = gapData();
    const list = Object.keys(d).map(t => ({ text: t, fehlt: d[t].miss, stueckweise: !!d[t].piece, anzahl: d[t].n, wo: d[t].where }))
      .sort((a, b) => b.anzahl - a.anzahl || a.text.localeCompare(b.text));
    return JSON.stringify({ kit: 'adventurers-kit-de', version: GM_VERSION, stand: new Date().toISOString(), eintraege: list }, null, 1);
  }
  // ---------- Tiergestalt: Berechnung (Regeln 2024, Spielerhandbuch S. 70f. und Zirkel des Mondes) ----------
  const W = {
    ABIL: ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'],
    ABIL_DE: ['STÄ', 'GES', 'KON', 'INT', 'WEI', 'CHA'],
    ABIL_EN: ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'],
    SKILLS_EN: { 2: 'Athletics', 3: 'Acrobatics', 4: 'Sleight of Hand', 5: 'Stealth', 6: 'Arcana', 7: 'History', 8: 'Investigation', 9: 'Nature',
      10: 'Religion', 11: 'Animal Handling', 12: 'Insight', 13: 'Medicine', 14: 'Perception', 15: 'Survival', 16: 'Deception', 17: 'Intimidation',
      18: 'Performance', 19: 'Persuasion' },
    MOVE_EN: { 1: 'Walk', 2: 'Burrow', 3: 'Climb', 4: 'Fly', 5: 'Swim' },
    SENSE_EN: { 1: 'Blindsight', 2: 'Darkvision', 3: 'Tremorsense', 4: 'Truesight' },
    SIZE_EN: { 2: 'Tiny', 3: 'Small', 4: 'Medium', 5: 'Large', 6: 'Huge', 7: 'Gargantuan' },
    SKILLS: { 2: ['Athletik', 0, 'athletics'], 3: ['Akrobatik', 1, 'acrobatics'], 4: ['Fingerfertigkeit', 1, 'sleight-of-hand'], 5: ['Heimlichkeit', 1, 'stealth'],
      6: ['Arkane Kunde', 3, 'arcana'], 7: ['Geschichte', 3, 'history'], 8: ['Nachforschungen', 3, 'investigation'], 9: ['Naturkunde', 3, 'nature'],
      10: ['Religion', 3, 'religion'], 11: ['Mit Tieren umgehen', 4, 'animal-handling'], 12: ['Motiv erkennen', 4, 'insight'], 13: ['Heilkunde', 4, 'medicine'],
      14: ['Wahrnehmung', 4, 'perception'], 15: ['Überlebenskunst', 4, 'survival'], 16: ['Täuschen', 5, 'deception'], 17: ['Einschüchtern', 5, 'intimidation'],
      18: ['Auftreten', 5, 'performance'], 19: ['Überzeugen', 5, 'persuasion'] },
    MOVE: { 1: 'Gehen', 2: 'Graben', 3: 'Klettern', 4: 'Fliegen', 5: 'Schwimmen' },
    SENSE: { 1: 'Blindsicht', 2: 'Dunkelsicht', 3: 'Erschütterungssinn', 4: 'Wahrsicht' },
    SIZE: { 2: 'Winzig', 3: 'Klein', 4: 'Mittelgroß', 5: 'Groß', 6: 'Riesig', 7: 'Gigantisch' },
    CR: { 1: '0', 2: '1/8', 3: '1/4', 4: '1/2' }, // ab Id 5: HG = Id - 4
    crValue: id => (id <= 4 ? [0, 0, 0.125, 0.25, 0.5][id] : id - 4),
    crText: id => (W.CR[id] || String(id - 4)),
    mod: v => Math.floor((v - 10) / 2),
    sign: n => (n >= 0 ? '+' : '−') + Math.abs(n)
  };
  // Sprache des Panels: folgt dem Schalter "Deutsch" (in der englischen Fassung immer Englisch)
  const u = (de, en) => (cfg.de ? de : en);
  W.abil = () => u(W.ABIL_DE, W.ABIL_EN);
  W.move = id => u(W.MOVE[id], W.MOVE_EN[id]);
  W.sense = id => u(W.SENSE[id], W.SENSE_EN[id]);
  W.size = id => u(W.SIZE[id], W.SIZE_EN[id]);
  W.skill = id => u(W.SKILLS[id][0], W.SKILLS_EN[id]);

  // Alle Modifikatoren des Charakters, die gerade gelten (Gegenstände nur, wenn ausgerüstet und ggf. eingestimmt)
  W.modifiers = function (d) {
    const equipped = new Set((d.inventory || []).filter(i => i.equipped && (!i.definition.canAttune || i.isAttuned)).map(i => i.definition.id));
    const out = [];
    for (const [src, list] of Object.entries(d.modifiers || {})) {
      for (const m of list || []) {
        if (src === 'item' && !equipped.has(m.componentId)) continue;
        out.push(m);
      }
    }
    return out;
  };

  W.scores = function (d, mods) {
    return W.ABIL.map((a, i) => {
      const id = i + 1;
      const over = (d.overrideStats || []).find(s => s.id === id);
      if (over && over.value) return over.value;
      const base = ((d.stats || []).find(s => s.id === id) || {}).value || 10;
      const bonus = ((d.bonusStats || []).find(s => s.id === id) || {}).value || 0;
      let v = base + bonus;
      for (const m of mods) if (m.type === 'bonus' && m.subType === a + '-score') v += m.value || 0;
      for (const m of mods) if (m.type === 'set' && m.subType === a + '-score') v = Math.max(v, m.value || 0);
      return v;
    });
  };

  W.druid = function (d) {
    const mods = W.modifiers(d);
    const scores = W.scores(d, mods);
    const total = (d.classes || []).reduce((s, c) => s + c.level, 0);
    const pb = 2 + Math.floor((total - 1) / 4);
    const cls = (d.classes || []).find(c => /druid/i.test(c.definition.name));
    const level = cls ? cls.level : 0;
    const sub = cls && cls.subclassDefinition ? cls.subclassDefinition.name : '';
    const is2024 = !!cls && (cls.definition.sources || []).some(s => s.sourceId >= 142); // 2024er Regelwerke
    const has = (type, sub2) => mods.some(m => m.type === type && m.subType === sub2);
    const saveProf = W.ABIL.map(a => has('proficiency', a + '-saving-throws'));
    const skillMult = {};
    for (const id of Object.keys(W.SKILLS)) {
      const key = W.SKILLS[id][2];
      skillMult[id] = has('expertise', key) ? 2 : has('proficiency', key) ? 1 : has('half-proficiency', key) ? 0.5 : 0;
    }
    const conMod = W.mod(scores[2]);
    let maxHp = d.overrideHitPoints || ((d.baseHitPoints || 0) + (d.bonusHitPoints || 0) + conMod * total +
      mods.filter(m => m.type === 'bonus' && m.subType === 'hit-points-per-level').reduce((s, m) => s + (m.value || 0), 0) * total);
    const hp = Math.max(0, maxHp - (d.removedHitPoints || 0));
    const action = Object.values(d.actions || {}).flat().find(a => a && /^wild shape$/i.test(a.name));
    const uses = action && action.limitedUse ? { max: action.limitedUse.maxUses, used: action.limitedUse.numberUsed } : null;
    const moon = /moon/i.test(sub);
    // Grenzen für bekannte Gestalten
    let maxCr = level >= 8 ? 1 : level >= 4 ? 0.5 : 0.25;
    let fly = level >= 8;
    let known = level >= 8 ? 8 : level >= 4 ? 6 : 4;
    if (!is2024) { maxCr = level >= 8 ? 1 : level >= 4 ? 0.5 : 0.25; fly = level >= 8; known = null; }
    if (moon) maxCr = is2024 ? Math.max(maxCr, Math.floor(level / 3)) : Math.max(level >= 6 ? Math.floor(level / 3) : 1, maxCr);
    return { name: d.name, level, sub, moon, is2024, pb, scores, saveProf, skillMult, maxHp, hp, tempHp: d.temporaryHitPoints || 0,
      uses, maxCr, fly, known, hours: Math.floor(level / 2) };
  };

  // Zauberplätze nach Zauberwirkerstufe (Mehrfachklassen: Voll-, Halb- und Drittelzauberwirker)
  W.SLOTS = [[], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
    [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
    [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]];
  W.slotsMax = function (d) {
    let lvl = 0;
    for (const c of d.classes || []) {
      const n = c.definition.name.toLowerCase(), sub = ((c.subclassDefinition || {}).name || '').toLowerCase();
      if (/bard|cleric|druid|sorcerer|wizard/.test(n)) lvl += c.level;
      else if (/paladin|ranger|artificer/.test(n)) lvl += Math.ceil(c.level / 2);
      else if (/eldritch knight|arcane trickster/.test(sub)) lvl += Math.floor(c.level / 3);
    }
    return W.SLOTS[Math.min(20, lvl)] || [];
  };
  // Zirkelzauber des Mondes (Regeln 2024) – Ersatz, falls D&D Beyond die Liste nicht liefert
  W.MOON = [[3, 'Cure Wounds', 1], [3, 'Moonbeam', 2], [3, 'Starry Wisp', 0], [5, 'Conjure Animals', 3], [7, 'Fount of Moonlight', 4], [9, 'Mass Cure Wounds', 5]];

  // Bild des Tieres aus D&D Beyond (avatarUrl), sonst ein passendes Symbol
  W.EMOJI = [[/cat|lynx/, '🐈'], [/panther|leopard|jaguar/, '🐆'], [/tiger/, '🐅'], [/lion/, '🦁'], [/deer|elk|stag/, '🦌'], [/bear/, '🐻'],
    [/wolf|jackal/, '🐺'], [/dog|mastiff|hound/, '🐕'], [/fox/, '🦊'], [/boar|pig/, '🐗'], [/horse|pony|mule/, '🐎'], [/camel/, '🐫'],
    [/goat/, '🐐'], [/ape|baboon/, '🦍'], [/elephant/, '🐘'], [/mammoth/, '🦣'], [/rhino/, '🦏'], [/badger/, '🦡'], [/rat|mouse/, '🐀'],
    [/bat/, '🦇'], [/owl/, '🦉'], [/eagle|hawk|vulture|falcon/, '🦅'], [/raven|crow/, '🐦‍⬛'], [/bird|parrot|blood hawk/, '🐦'],
    [/spider/, '🕷️'], [/scorpion/, '🦂'], [/beetle|insect/, '🪲'], [/bee|wasp/, '🐝'], [/crab/, '🦀'], [/octopus|squid/, '🐙'],
    [/shark/, '🦈'], [/whale|orca/, '🐋'], [/dolphin/, '🐬'], [/fish|piranha|eel/, '🐟'], [/frog|toad/, '🐸'], [/crocodile|alligator/, '🐊'],
    [/snake|serpent|python|viper|constrictor/, '🐍'], [/lizard/, '🦎'], [/turtle|tortoise/, '🐢'], [/dinosaur|allosaurus|tyrannosaurus|triceratops|raptor/, '🦖']];
  W.emoji = name => ((W.EMOJI.find(e => e[0].test(String(name).toLowerCase())) || [])[1] || '🐾');
  W.pic = (b, cls) => {
    const em = W.emoji(b.name);
    const url = b.avatarUrl ? b.avatarUrl.replace(/width=\d+/, 'width=96').replace(/height=\d+/, 'height=96') : '';
    return url && /^https:\/\/[a-z0-9.-]*dndbeyond\.com\//i.test(url)
      ? `<img class="pic ${cls || ''}" src="${url.replace(/"/g, '&quot;')}" alt="" loading="lazy" data-emo="${em}">`
      : `<span class="pic emo ${cls || ''}" aria-hidden="true">${em}</span>`;
  };

  // Barbar (Kampfrausch)
  W.barb = function (d) {
    const cls = (d.classes || []).find(c => /barbarian/i.test(c.definition.name));
    if (!cls) return null;
    const mods = W.modifiers(d);
    const scores = W.scores(d, mods);
    const total = (d.classes || []).reduce((a, c) => a + c.level, 0);
    const pb = 2 + Math.floor((total - 1) / 4);
    const level = cls.level;
    const sub = cls.subclassDefinition ? cls.subclassDefinition.name : '';
    const has = (type, st) => mods.some(m => m.type === type && m.subType === st);
    const skillMult = {};
    for (const id of Object.keys(W.SKILLS)) { const k = W.SKILLS[id][2]; skillMult[id] = has('expertise', k) ? 2 : has('proficiency', k) ? 1 : has('half-proficiency', k) ? 0.5 : 0; }
    const action = Object.values(d.actions || {}).flat().find(a => a && /^rage\b/i.test(a.name) && a.limitedUse);
    const uses = action ? { id: String(action.id), entityTypeId: String(action.entityTypeId), max: action.limitedUse.maxUses, used: action.limitedUse.numberUsed || 0 } : null;
    const heavy = (d.inventory || []).some(i => i.equipped && i.definition && i.definition.armorTypeId === 3);
    const caster = (d.classes || []).some(c => /bard|cleric|druid|sorcerer|wizard|warlock|paladin|ranger|artificer/i.test(c.definition.name));
    const otherRes = [...new Set(mods.filter(m => m.type === 'resistance' && !/^(bludgeoning|piercing|slashing)$/.test(m.subType)).map(m => m.subType))];
    const saveProf = W.ABIL.map(a => has('proficiency', a + '-saving-throws'));
    // RK: Rüstung aus dem Inventar oder Ungerüstete Verteidigung (10 + GES + KON), dazu Schild und magische Boni
    let ac = null;
    const inv = (d.inventory || []).filter(i => i.equipped && i.definition);
    const body = inv.find(i => [1, 2, 3].includes(i.definition.armorTypeId));
    const shield = inv.find(i => i.definition.armorTypeId === 4);
    const dexM = W.mod(scores[1]), conM = W.mod(scores[2]);
    if (!body) ac = 10 + dexM + conM;
    else if (body.definition.armorClass) ac = body.definition.armorClass + (body.definition.armorTypeId === 1 ? dexM : body.definition.armorTypeId === 2 ? Math.min(2, dexM) : 0);
    if (ac !== null) {
      if (shield) ac += shield.definition.armorClass || 2;
      for (const i of inv) for (const m of i.definition.grantedModifiers || []) if (m.type === 'bonus' && m.subType === 'armor-class') ac += m.value || 0;
    }
    return { ac, name: d.name, level, sub, berserker: /berserker/i.test(sub), is2024: (cls.definition.sources || []).some(x => x.sourceId >= 142),
      pb, scores, mods: scores.map(W.mod), skillMult, uses, heavy, caster, otherRes, saveProf,
      rageDmg: level >= 16 ? 4 : level >= 9 ? 3 : 2 };
  };
  W.dice = s => String(s || '').replace(/(\d*)d(\d+)/g, (_, a, b) => a + u('W', 'd') + b);
  W.DMG = { bludgeoning: ['Wucht', 'Bludgeoning'], piercing: ['Stich', 'Piercing'], slashing: ['Hieb', 'Slashing'], radiant: ['gleißend', 'radiant'], necrotic: ['nekrotisch', 'necrotic'],
    force: ['Energie', 'force'], fire: ['Feuer', 'fire'], cold: ['Kälte', 'cold'], lightning: ['Blitz', 'lightning'], thunder: ['Schall', 'thunder'], acid: ['Säure', 'acid'], poison: ['Gift', 'poison'], psychic: ['psychisch', 'psychic'] };
  W.dmgType = t => { const k = String(t || '').toLowerCase(); return W.DMG[k] ? u(W.DMG[k][0], W.DMG[k][1]) : (t ? tr(t) : ''); };
  W.barbAttacks = function (d, B) {
    const out = [];
    const owned = W.masteries(d);
    for (const it of (d.inventory || []).filter(i => i.equipped && i.definition && i.definition.filterType === 'Weapon' && i.definition.damage)) {
      const w = it.definition;
      const props = (w.properties || []).map(p => p.name);
      const thrown = props.includes('Thrown'), finesse = props.includes('Finesse'), ranged = w.attackType === 2;
      let ab = 0;
      if (ranged && !thrown) ab = 1; else if (finesse && B.mods[1] > B.mods[0]) ab = 1;
      const magic = (w.grantedModifiers || []).filter(m => m.type === 'bonus' && m.subType === 'magic').reduce((a, m) => a + (m.value || 0), 0);
      const atkBonus = (W.modifiers(d) || []).filter(m => m.type === 'bonus' && (m.subType === 'weapon-attacks' || m.subType === (ranged ? 'ranged-weapon-attacks' : 'melee-weapon-attacks'))).reduce((a, m) => a + (m.value || 0), 0);
      const extra = (w.grantedModifiers || []).filter(m => m.type === 'damage' && m.dice && m.dice.diceString)
        .map(m => ({ dice: W.dice(m.dice.diceString), type: tr(m.subType || ''), note: m.restriction || '' }));
      out.push({ finesse, ranged, thrown, dmgKey: String(w.damageType || '').toLowerCase(), type: W.dmgType(w.damageType), name: w.name, hit: B.pb + B.mods[ab] + magic + atkBonus, dice: W.dice(w.damage.diceString || (w.damage.diceCount ? w.damage.diceCount + 'd' + w.damage.diceValue : '')), mod: B.mods[ab] + magic, str: ab === 0, extra,
        reach: ranged ? (w.range + '/' + w.longRange) : null, ab, abMod: B.mods[ab], magic, mastery: W.weaponMastery(w, owned), light: props.includes('Light') });
    }
    out.push({ type: W.dmgType('Bludgeoning'), name: u('Waffenloser Schlag', 'Unarmed Strike'), hit: B.pb + B.mods[0], dice: '', mod: 1 + B.mods[0], str: true, extra: [] });
    return out;
  };

  // Grundwerte für alle Klassen
  W.basics = function (d) {
    const mods = W.modifiers(d);
    const scores = W.scores(d, mods);
    const total = (d.classes || []).reduce((a, c) => a + c.level, 0);
    return { pb: 2 + Math.floor((total - 1) / 4), scores, mods: scores.map(W.mod), all: mods };
  };
  // Waffenmeisterungen (Regeln 2024)
  W.MASTERY = { cleave: ['Spalten', 'Cleave'], graze: ['Streifen', 'Graze'], nick: ['Einkerben', 'Nick'], push: ['Stoßen', 'Push'],
    sap: ['Auslaugen', 'Sap'], slow: ['Verlangsamen', 'Slow'], topple: ['Umstoßen', 'Topple'], vex: ['Plagen', 'Vex'] };
  W.mastName = k => u(W.MASTERY[k][0], W.MASTERY[k][1]);
  W.masteries = d => (W.modifiers(d) || []).filter(m => m.type === 'weapon-mastery' && m.subType).map(m => m.subType);
  W.slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  // Meisterung einer Waffe und ob der Charakter sie beherrscht
  W.weaponMastery = function (w, owned) {
    const slug = W.slug(String(w.type || w.name).replace(/\s*\(.*?\)\s*/g, ' '));
    const prop = (w.properties || []).map(p => String(p.name).toLowerCase()).find(n => W.MASTERY[n]);
    const mine = owned.find(m => Object.keys(W.MASTERY).some(k => m === k + '-' + slug || m.startsWith(k + '-' + slug + '-')));
    const key = mine ? mine.split('-')[0] : prop;
    return key && W.MASTERY[key] ? { key, has: !!mine } : null;
  };

  // Höchstzahl einer begrenzten Anwendung wie D&D Beyond (deriveMaxUses): Grundwert, Attributsmodifikator, Übungsbonus
  W.maxUses = function (lu, mods, pb) {
    const ADD = 1, MUL = 2;
    let i = lu.maxUses || 0, a = 1, c = 0;
    const hasStat = lu.statModifierUsesId !== undefined;
    if (lu.statModifierUsesId) {
      c = mods[lu.statModifierUsesId - 1] || 0;
      if (lu.operator === MUL) { c *= i; a = i; i = 0; }
      if (lu.useProficiencyBonus) {
        if (lu.proficiencyBonusOperator === MUL) { if (lu.operator === ADD) c += i; c *= pb; a = i; i = 0; } else c += pb;
      }
    } else if (hasStat && lu.useProficiencyBonus) {
      if (lu.proficiencyBonusOperator === MUL) { c = i * pb; a = i; i = 0; } else c += pb;
    } else if (lu.useProficiencyBonus) c += pb;
    return Math.max(a, i + c);
  };
  W.resources = function (d) {
    const B = W.basics(d);
    const out = [];
    const seen = new Set();
    for (const [grp, list] of Object.entries(d.actions || {})) for (const a of list || []) {
      if (!a || !a.limitedUse || seen.has(a.id)) continue;
      const max = W.maxUses(a.limitedUse, B.mods, B.pb);
      if (!max) continue;
      seen.add(a.id);
      out.push({ id: String(a.id), entityTypeId: String(a.entityTypeId), name: a.name, grp, max, used: Math.min(max, a.limitedUse.numberUsed || 0),
        reset: a.limitedUse.resetType, oneOnShort: /^(rage\b|wild shape$|channel divinity$)/i.test(a.name) }); // Regeln 2024: nach kurzer Rast 1 zurück
    }
    return out;
  };

  W.PACT = [[0, 0], [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5], [2, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [4, 5], [4, 5], [4, 5], [4, 5]];
  W.pact = function (d) {
    const c = (d.classes || []).find(x => /warlock/i.test(x.definition.name));
    if (!c) return null;
    const [n, lvl] = W.PACT[Math.min(20, c.level)];
    return n ? { n, lvl, used: (((d.pactMagic || [])[lvl - 1]) || {}).used || 0 } : null;
  };

  W.forms = function (d) {
    return (d.creatures || []).filter(c => c.groupId === 13 || c.groupId === 1).map(c => c.definition);
  };
  W.companions = function (d) {
    return (d.creatures || []).filter(c => c.groupId !== 13 && c.groupId !== 1);
  };

  // Zusammengeführter Wertekasten: Tier + Druide
  W.merge = function (dr, b) {
    const bs = W.ABIL.map((a, i) => ((b.stats || []).find(s => s.statId === i + 1) || {}).value || 10);
    const scores = [bs[0], bs[1], bs[2], dr.scores[3], dr.scores[4], dr.scores[5]];
    const mods = scores.map(W.mod);
    const wis = mods[4];
    const bPb = b.challengeRatingId >= 9 ? 2 + Math.floor((W.crValue(b.challengeRatingId) - 1) / 4) : 2;
    const saves = W.ABIL.map((a, i) => {
      let mine = mods[i] + (dr.saveProf[i] ? dr.pb : 0);
      if (dr.is2024 && dr.moon && dr.level >= 6 && i === 2) mine += wis; // Erhöhte Zähigkeit
      const st = (b.savingThrows || []).find(s => s.statId === i + 1);
      const beast = st ? W.mod(bs[i]) + bPb + (st.bonusModifier || 0) : mods[i];
      return Math.max(mine, beast);
    });
    const skills = Object.keys(W.SKILLS).map(id => {
      const [name, ab] = W.SKILLS[id];
      const mine = mods[ab] + Math.floor(dr.skillMult[id] * dr.pb);
      const bsk = (b.skills || []).find(s => s.skillId === +id);
      const beast = bsk ? (bsk.value || 0) + (bsk.additionalBonus || 0) : -99;
      return { id: +id, name: W.skill(id), val: Math.max(mine, beast), prof: dr.skillMult[id] > 0 || !!bsk, beast: beast > mine };
    });
    let ac = b.armorClass;
    let acNote = '';
    if (dr.is2024 && dr.moon && dr.level >= 3 && 13 + wis > ac) { ac = 13 + wis; acNote = u('13 + WEI (Zirkel des Mondes)', '13 + WIS (Circle of the Moon)'); }
    const tmp = dr.is2024 ? (dr.moon && dr.level >= 3 ? 3 * dr.level : dr.level) : 0;
    const perc = skills.find(s => s.id === 14).val;
    const allowed = [];
    if (W.crValue(b.challengeRatingId) > dr.maxCr) allowed.push(u('HG über ', 'CR above ') + (dr.maxCr < 1 ? ['1/4', '1/2'][dr.maxCr === 0.5 ? 1 : 0] : dr.maxCr));
    if (!dr.fly && (b.movements || []).some(m => m.movementId === 4 && m.speed > 0)) allowed.push(u('Fliegen erst ab Stufe 8', 'Fly speed only from level 8'));
    // Hausregel: Angriffsbonus = dein Übungsbonus + STÄ- oder GES-Mod des Tieres (der höhere);
    // ist der Angriffsbonus des Tieres höher, gilt dieser.
    const best = mods[0] >= mods[1] ? 0 : 1;
    const attack = { value: dr.pb + mods[best], text: u('ÜB ', 'PB ') + dr.pb + ' + ' + W.abil()[best] + ' ' + W.sign(mods[best]) };
    return { scores, mods, saves, skills, ac, acNote, tmp, attack, passive: 10 + perc, problems: allowed,
      hp2014: dr.is2024 ? null : b.averageHitPoints };
  };

  // ---------- Schutz: Prüfung der Daten von D&D Beyond ----------
  // Die Schnittstelle ist inoffiziell. Fehlen Felder, auf die das Kit baut, sind angezeigte Werte womöglich falsch.
  // fatal: Grundwerte fehlen -> Speichern wird gesperrt; warn: einzelne Bereiche betroffen.
  W.check = function (d) {
    const fatal = [], warn = [];
    const num = v => typeof v === 'number' && isFinite(v);
    const numN = v => v === null || v === undefined || num(v);
    if (!d || typeof d !== 'object') return { fatal: ['data'], warn };
    if (!Array.isArray(d.classes) || !d.classes.length || !d.classes.every(c => c && num(c.level) && c.definition && typeof c.definition.name === 'string')) fatal.push('classes');
    if (!Array.isArray(d.stats) || d.stats.length < 6 || !d.stats.every(x => x && num(x.id) && numN(x.value))) fatal.push('stats');
    if (!num(d.baseHitPoints) || !numN(d.removedHitPoints) || !numN(d.temporaryHitPoints)) fatal.push('hitPoints');
    if (!d.actions || typeof d.actions !== 'object') fatal.push('actions');
    if (!d.modifiers || typeof d.modifiers !== 'object') fatal.push('modifiers');
    if (!fatal.includes('actions')) {
      const lu = Object.values(d.actions).flat().filter(a => a && a.limitedUse);
      if (lu.some(a => !numN(a.limitedUse.maxUses) || !numN(a.limitedUse.numberUsed) || a.id === undefined || a.entityTypeId === undefined)) warn.push('limitedUse');
    }
    if (d.spellSlots !== undefined && (!Array.isArray(d.spellSlots) || !d.spellSlots.every(x => x && num(x.level) && numN(x.used)))) warn.push('spellSlots');
    if (d.creatures !== undefined && (!Array.isArray(d.creatures) || !d.creatures.every(c => c && c.id !== undefined && c.definition))) warn.push('creatures');
    if (d.inventory !== undefined && (!Array.isArray(d.inventory) || !d.inventory.every(i => i && i.definition))) warn.push('inventory');
    return { fatal, warn };
  };
  W.CHECKNAME = {
    data: ['Charakterdaten', 'character data'], classes: ['Klassen und Stufen', 'classes and levels'], stats: ['Attributswerte', 'ability scores'],
    hitPoints: ['Trefferpunkte', 'hit points'], actions: ['Aktionen', 'actions'], modifiers: ['Merkmale und Boni', 'features and bonuses'],
    limitedUse: ['begrenzte Anwendungen', 'limited uses'], spellSlots: ['Zauberplätze', 'spell slots'], creatures: ['Begleiter und Tiergestalten', 'companions and wild shapes'],
    inventory: ['Ausrüstung und Waffen', 'equipment and weapons']
  };

  // ---------- Kleriker (Regeln 2024) und Zauberwerte für alle ----------
  // Göttliche Macht: Wirkungen mit fertigen Werten; Zauber nach Heilung, Schaden, Unterstützung und Weiteres
  W.cleric = function (d) {
    const c = (d.classes || []).find(x => /cleric/i.test(x.definition.name));
    if (!c) return null;
    const B = W.basics(d);
    const lvl = c.level, wis = B.mods[4];
    const sub = (c.subclassDefinition || {}).name || '';
    const is2024 = (c.definition.sources || []).some(x => x.sourceId >= 142);
    const cd = W.resources(d).find(r => /^channel divinity$/i.test(r.name)) || null;
    // Wirkungen, die D&D Beyond als Aktionen führt („Channel Divinity: …“)
    const opts = [];
    for (const list of Object.values(d.actions || {})) for (const a of list || []) {
      const m = a && /^channel divinity:\s*(.+)$/i.exec(a.name || '');
      if (m && !opts.includes(m[1].trim())) opts.push(m[1].trim());
    }
    const optNames = Object.values(d.options || {}).flat().filter(Boolean).map(o => ((o.definition || {}).name || '').toLowerCase());
    return {
      level: lvl, sub, is2024, wis, pb: B.pb, dc: 8 + B.pb + wis, atk: B.pb + wis, cd, opts,
      life: /life/i.test(sub) && lvl >= 3,
      spark: lvl >= 18 ? 4 : lvl >= 13 ? 3 : lvl >= 7 ? 2 : 1, // Göttlicher Funke: W8
      sear: lvl >= 5 ? Math.max(1, wis) : 0, // Untote versengen: so viele W8 wie der Weisheitsmodifikator
      strike: lvl >= 7 && optNames.some(n => /divine strike/.test(n)) ? (lvl >= 14 ? 2 : 1) : 0, // Göttlicher Schlag: W8
      potent: lvl >= 7 && optNames.some(n => /potent spellcasting/.test(n)), // Machtvolles Zaubern: Weisheit auf Schaden von Zaubertricks
      intervention: lvl >= 10
    };
  };

  // Zauber eines Charakters: vorbereitete und immer vorbereitete Klassenzauber, Zaubertricks, Zauber aus Talenten, Volk, Gegenständen
  W.spellList = function (d, extra, withUnprepared) {
    const out = [], seen = new Set();
    const add = (s, src) => {
      if (!s || !s.definition) return;
      const k = s.definition.id || s.definition.name;
      if (seen.has(k)) { const o = out.find(x => (x.definition.id || x.definition.name) === k); if (o && s.limitedUse && !o.limitedUse) o.limitedUse = s.limitedUse; return; }
      seen.add(k); out.push(Object.assign({ src }, s));
    };
    for (const c of d.classSpells || []) for (const s of c.spells || []) if (s.prepared || s.alwaysPrepared || !s.definition.level) add(s, 'class');
    for (const s of extra || []) add(Object.assign({ alwaysPrepared: true, usesSpellSlot: true }, s), 'domain');
    for (const [grp, list] of Object.entries(d.spells || {})) for (const s of list || []) add(s, grp);
    // Bekannte, aber nicht vorbereitete Zauber am Ende, gekennzeichnet
    if (withUnprepared) for (const c of d.classSpells || []) for (const s of c.spells || []) if (s.definition && s.definition.level && !s.prepared && !s.alwaysPrepared) add(Object.assign({ unprep: true }, s), 'class');
    return out.sort((a, b) => (a.unprep ? 1 : 0) - (b.unprep ? 1 : 0) || a.definition.level - b.definition.level || a.definition.name.localeCompare(b.definition.name));
  };
  // Freie Zauber (z. B. aus Talenten): begrenzte Anwendungen ohne Zauberplatz
  W.freeSpells = function (d) {
    const B = W.basics(d);
    const out = [];
    for (const [grp, list] of Object.entries(d.spells || {})) for (const s of list || []) {
      if (!s || !s.limitedUse || !s.definition) continue;
      const max = W.maxUses(s.limitedUse, B.mods, B.pb);
      if (max) out.push({ id: 'f' + (s.definition.id || s.definition.name), name: s.definition.name, grp, max, used: Math.min(max, s.limitedUse.numberUsed || 0), reset: s.limitedUse.resetType });
    }
    return out;
  };

  // Kategorie eines Zaubers
  W.spellCat = function (def) {
    const tags = def.tags || [], mods = def.modifiers || [];
    if (tags.includes('Healing')) return 'heal';
    if (tags.includes('Damage') || mods.some(m => m.type === 'damage')) return 'dmg';
    if (tags.some(t => /buff|warding|debuff|control/i.test(t))) return 'buff';
    return 'misc';
  };

  // Werte eines Zaubers beim Wirken mit Grad L: Würfel, feste Werte, Attributsmodifikator, Jünger des Lebens
  // ctx: { mod: Zauberattribut-Modifikator, level: Charakterstufe, life: Domäne des Lebens, potent: Machtvolles Zaubern, slot: mit Zauberplatz }
  W.spellCalc = function (def, L, ctx) {
    const res = [];
    for (const m of def.modifiers || []) {
      const heal = m.type === 'bonus' && m.subType === 'hit-points';
      if (!heal && m.type !== 'damage') continue;
      const die = m.die || {};
      let n = die.diceCount || 0, v = die.diceValue || 0, fixed = die.fixedValue || 0;
      const extra = [];
      const higher = ((m.atHigherLevels || {}).higherLevelDefinitions) || [];
      if (!def.level || def.scaleType === 'characterlevel') {
        const h = higher.filter(x => x.dice && x.level <= ctx.level).sort((a, b) => b.level - a.level)[0];
        if (h) { n = h.dice.diceCount || n; v = h.dice.diceValue || v; }
      } else if (L > def.level) {
        for (const h of higher) {
          const steps = Math.floor((L - def.level) / (h.level || 1));
          if (!steps) continue;
          if (h.dice && h.dice.diceCount) { if (h.dice.diceValue === v || !v) { n += h.dice.diceCount * steps; v = v || h.dice.diceValue; } else extra.push((h.dice.diceCount * steps) + 'd' + h.dice.diceValue); }
          if (h.value) fixed += h.value * steps;
        }
      }
      const parts = [];
      if (fixed) parts.push([fixed, '']);
      if (m.usePrimaryStat && ctx.mod) parts.push([ctx.mod, 'mod']);
      // Jünger des Lebens: nur Heilung mit Würfeln, beim Wirken (bei Zaubern mit Dauer nur im ersten Zug, siehe Hinweis im Menü)
      if (heal && ctx.life && ctx.slot && def.level && n && (def.duration || {}).durationType === 'Instantaneous') parts.push([2 + L, 'life']);
      if (!heal && ctx.potent && !def.level) parts.push([ctx.mod, 'potent']);
      const dice = [n && v ? n + 'd' + v : ''].concat(extra).filter(Boolean);
      const flat = parts.reduce((a, p) => a + p[0], 0);
      const avg = dice.reduce((a, s) => { const [c, f] = s.split('d').map(Number); return a + c * (f + 1) / 2; }, 0) + flat;
      res.push({ heal, type: m.subType, dice, flat, parts, avg });
    }
    return res;
  };
  // ---------- Paladin (Regeln 2024) ----------
  W.SMITE = { id: 2618833, name: 'Divine Smite', level: 1, concentration: false, scaleType: 'spellscale', tags: [], activation: { activationType: 3, activationTime: 1 },
    range: { origin: 'Self' }, duration: { durationInterval: 0, durationType: 'Instantaneous' },
    modifiers: [{ type: 'damage', subType: 'radiant', die: { diceCount: 2, diceValue: 8 }, atHigherLevels: { higherLevelDefinitions: [{ level: 1, dice: { diceCount: 1, diceValue: 8 } }] } }] };
  W.paladin = function (d) {
    const c = (d.classes || []).find(x => /paladin/i.test(x.definition.name));
    if (!c) return null;
    const B = W.basics(d);
    const lvl = c.level, cha = B.mods[5];
    const sub = (c.subclassDefinition || {}).name || '';
    const res = W.resources(d);
    const loh = res.find(r => /^lay on hands/i.test(r.name)) || null;
    // Göttliche Macht des Paladins (bei Kleriker/Paladin teilen sich beide den Eintrag nicht sicher: nur ab Paladin 3)
    const cd = lvl >= 3 ? res.find(r => /^channel divinity$/i.test(r.name)) || null : null;
    // Göttlicher Schlag: bekannt/vorbereitet aus den Klassenzaubern, ab Stufe 2 immer vorbereitet (Paladins Schlag)
    let smite = null;
    for (const cs of d.classSpells || []) for (const s of cs.spells || []) if (s.definition && /^divine smite$/i.test(s.definition.name)) smite = s;
    const prepared = lvl >= 2 || !!(smite && (smite.prepared || smite.alwaysPrepared));
    const opts = [];
    for (const list of Object.values(d.actions || {})) for (const a of list || []) {
      const m = a && /^channel divinity:\s*(.+)$/i.exec(a.name || '');
      if (m && !opts.includes(m[1].trim())) opts.push(m[1].trim());
    }
    if (lvl >= 3 && !opts.some(o => /divine sense/i.test(o))) opts.unshift('Divine Sense');
    if (lvl >= 9 && !opts.some(o => /abjure foes/i.test(o))) opts.push('Abjure Foes');
    const barb = (d.classes || []).some(x => /barbarian/i.test(x.definition.name));
    return {
      level: lvl, sub, cha, pb: B.pb, dc: 8 + B.pb + cha, atk: B.pb + cha, loh, cd, opts, barb,
      smiteDef: smite ? smite.definition : (lvl >= 2 ? W.SMITE : null), smiteKnown: !!smite || lvl >= 2, smitePrepared: prepared,
      freeSmite: lvl >= 2, // einmal pro langer Rast ohne Zauberplatz
      radiant: lvl >= 11, // Gleißende Schläge: +1W8 gleißend bei Nahkampfwaffen-Treffern
      aura: lvl >= 6 ? { bonus: Math.max(1, cha), radius: lvl >= 18 ? 30 : 10 } : null,
      courage: lvl >= 10,
      devotion: /devotion/i.test(sub)
    };
  };
  // ---------- Schurke (Regeln 2024) ----------
  W.rogue = function (d) {
    const c = (d.classes || []).find(x => /rogue/i.test(x.definition.name));
    if (!c) return null;
    const B = W.basics(d);
    const lvl = c.level, dex = B.mods[1];
    const sub = (c.subclassDefinition || {}).name || '';
    const dc = 8 + dex + B.pb; // Raffinierter Schlag: SG 8 + Geschicklichkeit + Übungsbonus
    const strikes = [];
    if (lvl >= 5) strikes.push(
      ['poison', 1, ['Gift', 'Poison'], ['KON', 'CON'], ['Bei Misserfolg 1 Minute vergiftet (Wiederholung am Ende jedes Zuges). Braucht ein Giftmischerwerkzeug.', 'On a failed save Poisoned for 1 minute (repeats the save at the end of each turn). Needs a Poisoner’s Kit.']],
      ['trip', 1, ['Umwerfen', 'Trip'], ['GES', 'DEX'], ['Höchstens groß: bei Misserfolg liegt das Ziel am Boden.', 'Large or smaller: Prone on a failed save.']],
      ['withdraw', 1, ['Rückzug', 'Withdraw'], null, ['Direkt nach dem Angriff bis zur halben Geschwindigkeit bewegen, ohne Gelegenheitsangriffe.', 'Right after the attack move up to half your Speed without provoking Opportunity Attacks.']]);
    if (lvl >= 9 && /thief/i.test(sub)) strikes.push(['stealth', 1, ['Verstohlener Angriff', 'Stealth Attack'], null, ['Bist du durch Verstecken unsichtbar, beendet dieser Angriff das nicht, wenn du den Zug hinter mindestens Dreiviertel-Deckung beendest.', 'If you are Invisible from Hide, this attack doesn’t end it if you end the turn behind Three-Quarters Cover or better.']]);
    if (lvl >= 14) strikes.push(
      ['daze', 2, ['Benommen', 'Daze'], ['KON', 'CON'], ['Bei Misserfolg im nächsten Zug nur Bewegung, Aktion oder Bonusaktion.', 'On a failed save, on its next turn only one of move, action or Bonus Action.']],
      ['knockout', 6, ['Bewusstlos schlagen', 'Knock Out'], ['KON', 'CON'], ['Bei Misserfolg 1 Minute bewusstlos (endet bei Schaden; Wiederholung am Ende jedes Zuges).', 'On a failed save Unconscious for 1 minute (ends on damage; repeats the save at the end of each turn).']],
      ['obscure', 3, ['Verhüllen', 'Obscure'], ['GES', 'DEX'], ['Bei Misserfolg bis zum Ende seines nächsten Zuges blind.', 'On a failed save Blinded until the end of its next turn.']]);
    return {
      level: lvl, sub, dex, pb: B.pb, dc, dice: Math.ceil(lvl / 2), strikes,
      aim: lvl >= 3, maxStrikes: lvl >= 11 ? 2 : lvl >= 5 ? 1 : 0,
      assassin: /assassin/i.test(sub) && lvl >= 3,
      attacks: W.barbAttacks(d, B).filter(a => a.dice)
    };
  };
  // Hinterhältiger Angriff möglich? Vorteil (auch Ruhiges Zielen) ohne Nachteil, oder Verbündeter am Ziel ohne Nachteil
  W.sneakOk = s => !s.used && !s.dis && (s.adv || s.aim || s.ally);
  // ---------- Merkmale aus Volk und Talenten (Regeln 2024) ----------
  // Platzhalter in den Kurztexten von D&D Beyond ausfüllen: {{proficiency}}, {{modifier:str#signed}}, {{2*characterlevel}} …
  W.tpl = function (text, c) {
    return String(text || '').replace(/\{\{\s*([^}#]+?)\s*(?:#(signed|unsigned))?\s*\}\}/g, (all, expr, fmt) => {
      let v = null;
      const e = expr.trim().toLowerCase();
      let m;
      if (e === 'proficiency') v = c.pb;
      else if ((m = /^modifier:(str|dex|con|int|wis|cha)$/.exec(e))) v = c.mods[['str', 'dex', 'con', 'int', 'wis', 'cha'].indexOf(m[1])];
      else if ((m = /^(?:(\d+)\*)?characterlevel$/.exec(e))) v = (+m[1] || 1) * c.level;
      if (v === null) return expr;
      return fmt === 'signed' ? W.sign(v) : String(v);
    });
  };
  // Nur Daten, keine Regeln: Talente ohne Spielwert am Tisch
  W.TRAIT_SKIP = /ability score improvement|^\d*:?\s*weapon mastery$|^fighting style$|^creature type$|^size$|^speed$|^languages$/i;
  // Bekannte Merkmale: fertige Werte; kurze eigene Beschreibung (DE/EN); Knöpfe
  W.TRAIT = {
    'adrenaline rush': c => ({ val: [`+${c.pb} temp. TP`, `+${c.pb} temp HP`], txt: [`Bonusaktion: Spurt, dazu ${c.pb} temporäre TP (temporäre TP addieren sich nicht, der höhere Wert zählt). ${c.pb}-mal, kurze oder lange Rast.`, `Bonus Action: Dash and gain ${c.pb} Temporary HP (Temporary HP don’t stack, the higher value counts). ${c.pb} times, Short or Long Rest.`], act: [['adrenaline', ['Spurt + temp. TP', 'Dash + temp HP']]] }),
    'relentless endurance': () => ({ val: ['1 TP', '1 HP'], txt: ['Einmal pro langer Rast: Fällst du auf 0 TP, ohne sofort zu sterben, fällst du stattdessen auf 1 TP.', 'Once per Long Rest: when reduced to 0 HP but not killed outright, drop to 1 HP instead.'], act: [['relentless', ['Auf 1 TP setzen', 'Set to 1 HP']]] }),
    'lucky': c => ({ res: 'luck points', val: [`${c.pb} Glückspunkte`, `${c.pb} Luck Points`], txt: ['Je 1 Punkt: Vorteil auf einen eigenen W20-Test, oder Nachteil auf einen Angriffswurf gegen dich. Nach einer langen Rast alle zurück.', '1 point each: Advantage on your own D20 Test, or Disadvantage on an attack roll against you. All back after a Long Rest.'],
      act: [['luck-adv', ['Vorteil für mich', 'Advantage for me']], ['luck-dis', ['Nachteil für Angreifer', 'Disadvantage for attacker']]] }),
    'healing hands': c => ({ val: [`${c.pb}W4 TP`, `${c.pb}d4 HP`], txt: [`Einmal pro langer Rast als Magieaktion: eine berührte Kreatur heilt ${c.pb}W4 TP.`, `Once per Long Rest as a Magic action: a creature you touch regains ${c.pb}d4 HP.`], act: [['use', ['Heilen', 'Heal']]] }),
    'celestial revelation': c => ({ val: [`+${c.pb} Schaden`, `+${c.pb} damage`], txt: [`Einmal pro langer Rast, 1 Minute: einmal pro Zug +${c.pb} Schaden (Himmlische Schwingen und Inneres Strahlen gleißend, Nekrotisches Leichentuch nekrotisch). Schwingen: Fliegen mit deiner Geschwindigkeit. Strahlen: helles Licht ${ft(10)}, am Zugende ${c.pb} gleißender Schaden an Kreaturen in ${ft(10)}. Leichentuch: Kreaturen in ${ft(10)} CHA-Rettungswurf SG ${8 + c.mods[5] + c.pb} oder verängstigt.`,
      `Once per Long Rest, 1 minute: once per turn +${c.pb} damage (Heavenly Wings and Inner Radiance radiant, Necrotic Shroud necrotic). Wings: fly at your Speed. Radiance: bright light ${ft(10)}, ${c.pb} radiant damage to creatures within ${ft(10)} at the end of your turn. Shroud: creatures within ${ft(10)} CHA save DC ${8 + c.mods[5] + c.pb} or Frightened.`], act: [['use', ['Verwandeln', 'Transform']]] }),
    'stonecunning': c => ({ val: [`${ft(60)} Erschütterungssinn`, `${ft(60)} Tremorsense`], txt: [`Bonusaktion: 10 Minuten Erschütterungssinn ${ft(60)}, solange du Stein berührst. ${c.pb}-mal pro langer Rast.`, `Bonus Action: Tremorsense ${ft(60)} for 10 minutes while touching stone. ${c.pb} times per Long Rest.`], act: [['use', ['Einsetzen', 'Use']]] }),
    'breath weapon': c => { const n = c.level >= 17 ? 4 : c.level >= 11 ? 3 : c.level >= 5 ? 2 : 1; return { val: [`${n}W10`, `${n}d10`], txt: [`Ersetzt einen Angriff: Kegel ${ft(15)} oder Linie ${ft(30)}, GES-Rettungswurf SG ${8 + c.mods[2] + c.pb}, halb bei Erfolg. ${c.pb}-mal pro langer Rast.`, `Replaces an attack: ${ft(15)} cone or ${ft(30)} line, DEX save DC ${8 + c.mods[2] + c.pb}, half on success. ${c.pb} times per Long Rest.`], act: [['use', ['Einsetzen', 'Use']]] }; },
    "stone's endurance": c => ({ val: [`−1W12${W.sign(c.mods[2])}`, `−1d12${W.sign(c.mods[2])}`], txt: [`Reaktion, wenn du Schaden nimmst: um 1W12 + Konstitution verringern. ${c.pb}-mal pro langer Rast.`, `Reaction when you take damage: reduce it by 1d12 + Constitution. ${c.pb} times per Long Rest.`], act: [['use', ['Einsetzen', 'Use']]] }),
    'alert': c => ({ val: [`+${c.pb} Initiative`, `+${c.pb} Initiative`], txt: ['Übungsbonus auf Initiative; nach dem Würfeln darfst du die Initiative mit einem willigen Verbündeten tauschen.', 'Proficiency Bonus to Initiative; after rolling you can swap Initiative with a willing ally.'] }),
    'great weapon master': c => ({ val: [`+${c.pb} Schaden`, `+${c.pb} damage`], txt: ['Treffer mit einer schweren Waffe im Rahmen der Angriffsaktion: zusätzlicher Schaden in Höhe des Übungsbonus. Nach einem kritischen Treffer oder wenn du eine Kreatur auf 0 TP bringst: ein Angriff als Bonusaktion.', 'Hit with a Heavy weapon as part of the Attack action: extra damage equal to your Proficiency Bonus. After a Critical Hit or reducing a creature to 0 HP: one attack as a Bonus Action.'] }),
    'tough': c => ({ val: [`+${2 * c.level} TP max.`, `+${2 * c.level} max HP`], txt: ['Ist im Maximum von D&D Beyond schon eingerechnet.', 'Already included in the D&D Beyond maximum.'] }),
    'dwarven toughness': c => ({ val: [`+${c.level} TP max.`, `+${c.level} max HP`], txt: ['Ist im Maximum von D&D Beyond schon eingerechnet.', 'Already included in the D&D Beyond maximum.'] }),
    'sharpshooter': () => ({ txt: ['Fernkampf mit Waffen: ignoriert halbe und Dreiviertel-Deckung, kein Nachteil auf große Entfernung oder mit Gegnern in Reichweite.', 'Ranged weapon attacks: ignore Half and Three-Quarters Cover, no Disadvantage at long range or with enemies nearby.'] }),
    'archery': () => ({ val: ['+2 Fernkampf', '+2 ranged'], txt: ['Ist im Angriffsbonus schon eingerechnet.', 'Already included in the attack bonus.'] }),
    'tavern brawler': c => ({ val: [`1W4${W.sign(c.mods[0])}`, `1d4${W.sign(c.mods[0])}`], txt: [`Waffenloser Schlag: 1W4${W.sign(c.mods[0])} Schaden, Einsen beim Schaden neu würfeln; einmal pro Zug ${ft(5)} wegstoßen.`, `Unarmed Strike: 1d4${W.sign(c.mods[0])} damage, reroll 1s on damage; once per turn push ${ft(5)}.`] }),
    'grappler': () => ({ txt: ['Treffer mit waffenlosem Schlag: zusätzlich packen oder stoßen; Vorteil auf Angriffe gegen Kreaturen, die du gepackt hast.', 'Unarmed Strike hit: also Grapple or Shove; Advantage on attacks against creatures you have Grappled.'] }),
    'savage attacker': () => ({ txt: ['Einmal pro Zug: Schadenswürfel einer Waffe zweimal würfeln und den besseren Wurf nehmen.', 'Once per turn: roll a weapon’s damage dice twice and use either roll.'] }),
    'healer': c => ({ val: [`TW + ${c.pb}`, `HD + ${c.pb}`], txt: [`Nutzaktion mit Heilerset: Die Kreatur gibt einen Trefferwürfel aus und heilt ihn + ${c.pb}. Bei Heilwürfen Einsen neu würfeln.`, `Utilize action with a Healer’s Kit: the creature spends a Hit Point Die and regains it + ${c.pb}. Reroll 1s on healing dice.`] }),
    'musician': c => ({ val: [`${c.pb} ${u('Verbündete', 'allies')}`, `${c.pb} allies`], txt: [`Nach einer kurzen oder langen Rast: bis zu ${c.pb} Verbündete erhalten Heldenhafte Inspiration.`, `After a Short or Long Rest: up to ${c.pb} allies gain Heroic Inspiration.`] })
  };
  W.SPECIES = { orc: 'Ork', dwarf: 'Zwerg', human: 'Mensch', elf: 'Elf', gnome: 'Gnom', halfling: 'Halbling', dragonborn: 'Drachenblütiger', goliath: 'Goliath', aasimar: 'Aasimar', tiefling: 'Tiefling' };
  W.species = n => { const k = String(n || '').toLowerCase(); return W.SPECIES[k] ? u(W.SPECIES[k], n) : tr(n); };
  W.traitKey = n => String(n || '').toLowerCase().replace(/[’`]/g, "'").replace(/\s*\(.*?\)\s*/g, '').trim();
  W.traits = function (d) {
    const B = W.basics(d);
    const c = { pb: B.pb, mods: B.mods, level: (d.classes || []).reduce((a, x) => a + x.level, 0) };
    const res = W.resources(d);
    const raceRes = Object.entries(d.actions || {}).filter(([k]) => k === 'race' || k === 'feat').flatMap(([, v]) => v || []).filter(a => a && a.limitedUse).map(a => a.name.toLowerCase());
    const used = new Set();
    const out = [];
    const add = (kind, def) => {
      const name = def.name, key = W.traitKey(name);
      if (!name || W.TRAIT_SKIP.test(name) || out.some(o => o.key === key)) return;
      const f = W.TRAIT[key] ? W.TRAIT[key](c) : null;
      const rn = (f && f.res) || key;
      const r = res.find(x => W.traitKey(x.name) === rn && raceRes.includes(x.name.toLowerCase())) || null;
      if (r) used.add(r.id);
      out.push({ kind, name, key, res: r, known: !!f, val: f && f.val, txt: f && f.txt, act: (f && f.act) || [], snippet: W.tpl(def.snippet || '', c) });
    };
    for (const t of ((d.race || {}).racialTraits || [])) if (t && t.definition) add('race', t.definition);
    for (const t of d.feats || []) if (t && t.definition) add('feat', t.definition);
    // Begrenzte Merkmale aus Volk/Talenten ohne passenden Eintrag (z. B. Homebrew)
    for (const r of res) if (!used.has(r.id) && raceRes.includes(r.name.toLowerCase())) {
      const key = W.traitKey(r.name);
      const f = W.TRAIT[key] ? W.TRAIT[key](c) : null;
      out.push({ kind: 'feat', name: r.name, key, res: r, known: !!f, val: f && f.val, txt: f && f.txt, act: (f && f.act) || [], snippet: '' });
    }
    return { race: (d.race || {}).fullName || '', list: out, pb: B.pb };
  };
  // ---------- Tiergestalt: Panel ----------
  const WILD = { data: null, loaded: 0, host: null, root: null, open: false, timer: 0, view: null, lock: null, check: null };
  const charId = () => (/\/characters\/(\d+)/.exec(location.pathname) || [])[1];
  const wkey = () => 'ddbDeWild:' + charId();
  function wstate() { try { return JSON.parse(localStorage.getItem(wkey()) || '{}'); } catch (e) { return {}; } }
  function wsave(s) { try { localStorage.setItem(wkey(), JSON.stringify(s)); } catch (e) { /* egal */ } }

  const LOCKKEY = 'ddbDeWildLock';
  const LOCKMS = 24 * 3600 * 1000; // Sperre gilt für alle Tabs, höchstens 24 Stunden
  function lockGet() {
    try { const l = JSON.parse(localStorage.getItem(LOCKKEY) || 'null'); return l && Date.now() - l.at < LOCKMS ? l : null; } catch (e) { return null; }
  }
  function lockSet(why) {
    WILD.lock = { why, at: Date.now() };
    WILD.keepLocal = true;
    try { localStorage.setItem(LOCKKEY, JSON.stringify(WILD.lock)); } catch (e) { /* egal */ }
  }
  function lockClear() { WILD.lock = null; try { localStorage.removeItem(LOCKKEY); } catch (e) { /* egal */ } }
  // Fehler, nach denen sich die Schnittstelle offenbar geändert hat (nicht: Anmeldung, Serverausfall, Netz)
  class ApiChanged extends Error {}

  async function ddbToken() {
    try {
      const r = await fetch('https://auth-service.dndbeyond.com/v1/cobalt-token', { method: 'POST', credentials: 'include' });
      if (r.ok) return (await r.json()).token;
    } catch (e) { /* nicht angemeldet: öffentliche Charaktere gehen trotzdem */ }
    return null;
  }

  async function wildLoad(force) {
    const id = charId();
    if (!id) return null;
    if (!force && WILD.data && Date.now() - WILD.loaded < 60000) return WILD.data;
    const token = await ddbToken();
    const r = await fetch('https://character-service.dndbeyond.com/character/v5/character/' + id, token ? { headers: { Authorization: 'Bearer ' + token } } : {});
    if (!r.ok) throw new Error(u('D&D Beyond antwortet mit ', 'D&D Beyond answered ') + r.status);
    let j = null;
    try { j = await r.json(); } catch (e) { /* keine JSON-Antwort */ }
    WILD.data = j && j.data;
    WILD.loaded = Date.now();
    WILD.check = W.check(WILD.data);
    if (WILD.check.fatal.length) {
      if (!WILD.lock) lockSet(u('Die Charakterdaten von D&amp;D Beyond sehen anders aus als erwartet', 'The character data from D&amp;D Beyond looks different than expected') + ' (' + WILD.check.fatal.map(k => u(...W.CHECKNAME[k])).join(', ') + ')');
      if (WILD.check.fatal.includes('data')) throw new Error(u('keine Charakterdaten in der Antwort', 'no character data in the answer'));
    }
    await moonSpellsLoad(WILD.data, token);
    await domainSpellsLoad(WILD.data, token);
    return WILD.data;
  }

  // Immer vorbereitete Zauber der Kleriker-Domäne (stehen nicht in den Charakterdaten)
  async function domainSpellsLoad(d, token) {
    const cls = (d.classes || []).find(c => /cleric/i.test(c.definition.name) && c.subclassDefinition) || (d.classes || []).find(c => /paladin/i.test(c.definition.name) && c.subclassDefinition);
    const sub = cls && cls.subclassDefinition;
    if (!sub || !sub.id) { WILD.dom = null; return; }
    const key = sub.id + ':' + cls.level;
    if (WILD.domKey === key && WILD.dom) return;
    WILD.domKey = key; WILD.dom = [];
    try {
      const r = await fetch('https://character-service.dndbeyond.com/character/v5/game-data/always-prepared-spells?classId=' + sub.id + '&classLevel=' + cls.level,
        token ? { headers: { Authorization: 'Bearer ' + token } } : {});
      const j = r.ok ? await r.json() : null;
      if (j && Array.isArray(j.data)) WILD.dom = j.data.filter(s => s && s.definition);
    } catch (e) { /* dann ohne Domänenzauber */ }
  }

  // Zauber, die ein Druide des Mondzirkels (2024) in Tiergestalt wirken darf
  async function moonSpellsLoad(d, token) {
    const cls = (d.classes || []).find(c => /druid/i.test(c.definition.name));
    const sub = cls && cls.subclassDefinition;
    if (!sub || !/moon/i.test(sub.name || '') || !(cls.definition.sources || []).some(x => x.sourceId >= 142)) { WILD.spells = null; return; }
    const key = sub.id + ':' + cls.level;
    if (WILD.spellsKey === key && WILD.spells) return;
    WILD.spellsKey = key;
    WILD.spells = W.MOON.filter(m => cls.level >= m[0]).sort((a, b) => a[2] - b[2]).map(m => ({ fallback: true, definition: { name: m[1], level: m[2] } }));
    try {
      const r = await fetch('https://character-service.dndbeyond.com/character/v5/game-data/always-prepared-spells?classId=' + sub.id + '&classLevel=' + cls.level,
        token ? { headers: { Authorization: 'Bearer ' + token } } : {});
      const j = r.ok ? await r.json() : null;
      if (j && Array.isArray(j.data) && j.data.length && j.data[0].definition) WILD.spells = j.data.slice().sort((a, b) => a.definition.level - b.definition.level || a.definition.name.localeCompare(b.definition.name));
    } catch (e) { /* dann eben nur die Namen */ }
  }

  // ---------- Tiergestalt: zurück zu D&D Beyond schreiben (inoffizielle Schnittstelle, nur mit Schalter) ----------
  async function ddbPut(path, body) {
    const token = await ddbToken();
    if (!token) throw new Error(u('nicht angemeldet', 'not signed in'));
    const r = await fetch('https://character-service.dndbeyond.com/character/v5/' + path, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ characterId: +charId() }, body))
    });
    let j = null;
    try { j = await r.json(); } catch (e) { /* keine JSON-Antwort */ }
    if ([400, 404, 405, 410, 415, 422].includes(r.status)) throw new ApiChanged(path + ': HTTP ' + r.status + (j && j.message ? ' – ' + j.message : ''));
    if (r.status === 401 || r.status === 403) throw new Error(u('Anmeldung bei D&amp;D Beyond abgelaufen, bitte Seite neu laden', 'D&amp;D Beyond sign-in expired, please reload the page'));
    if (!r.ok || (j && j.success === false)) throw new Error((j && j.message) || ('HTTP ' + r.status));
    return j;
  }
  const wsAction = d => Object.values(d.actions || {}).flat().find(a => a && /^wild shape$/i.test(a.name) && a.limitedUse);
  const wsCreature = (d, defId) => (d.creatures || []).find(c => (c.groupId === 13 || c.groupId === 1) && c.definition && c.definition.id === defId);

  // ch: { used, temp, damage, active, inactive } – nur gesetzte Felder werden geschrieben.
  // Liest vorher frisch, damit nichts überschrieben wird, was inzwischen auf D&D Beyond geändert wurde.
  async function wildSync(ch) {
    if (!cfg.sync) return;
    if (!WILD.lock) WILD.lock = lockGet();
    if (WILD.lock) {
      WILD.keepLocal = true;
      toast({ cls: 'warn', text: u('Speichern auf D&amp;D Beyond ist gesperrt. Die Änderung bleibt im Panel.', 'Saving to D&amp;D Beyond is locked. The change stays in the panel.') });
      wildRender(); return;
    }
    WILD.busy = true;
    const expect = []; // [Bezeichnung, d => Wert, Sollwert]
    const n0 = v => v || 0;
    const actBy = (d, id) => Object.values(d.actions || {}).flat().find(a => a && String(a.id) === String(id) && a.limitedUse);
    const lim = (label, id, v) => expect.push([label, d => { const a = actBy(d, id); return a ? n0(a.limitedUse.numberUsed) : undefined; }, v]);
    WILD.msg = { cls: 'muted', text: u('Speichere auf D&amp;D Beyond …', 'Saving to D&amp;D Beyond …') };
    toast(WILD.msg);
    wildRender();
    const done = [];
    try {
      const d = await wildLoad(true);
      if (ch.used !== undefined || ch.usedAdd) {
        const a = wsAction(d);
        if (!a) throw new Error(u('Aktion „Wild Shape“ nicht gefunden', 'Wild Shape action not found'));
        const v = Math.max(0, Math.min(a.limitedUse.maxUses, ch.usedAdd ? (a.limitedUse.numberUsed || 0) + ch.usedAdd : ch.used));
        const st = wstate(); st.used = v; wsave(st);
        await ddbPut('action/limited-use', { id: String(a.id), entityTypeId: String(a.entityTypeId), uses: v });
        lim('Wild Shape', a.id, v);
        done.push(u('Anwendungen ', 'uses ') + v + '/' + a.limitedUse.maxUses);
      }
      if (ch.temp !== undefined || ch.tempMin || ch.damage || ch.heal || ch.fullHp) {
        const removed0 = d.removedHitPoints || 0;
        const maxHp = W.druid(d).maxHp;
        let temp = ch.temp !== undefined ? Math.max(0, ch.temp) : (d.temporaryHitPoints || 0);
        if (ch.tempMin) { temp = Math.max(d.temporaryHitPoints || 0, ch.tempMin); const st = wstate(); st.temp = temp; wsave(st); }
        const removed = ch.fullHp ? 0 : Math.max(0, Math.min(maxHp, removed0 + (ch.damage || 0) - (ch.heal || 0))); // Heilung wirkt nie auf temporäre TP
        await ddbPut('life/hp/damage-taken', { removedHitPoints: removed, temporaryHitPoints: temp });
        expect.push([u('TP', 'HP'), d => n0(d.removedHitPoints), removed], [u('temp. TP', 'temp HP'), d => n0(d.temporaryHitPoints), temp]);
        if (!ch.heal || ch.temp !== undefined) done.push(u('temp. TP ', 'temp HP ') + temp);
        if (ch.damage || ch.heal || ch.fullHp) done.push(u('TP ', 'HP ') + Math.max(0, maxHp - removed) + '/' + maxHp);
      }
      for (const l of ch.limited || []) {
        await ddbPut('action/limited-use', { id: String(l.id), entityTypeId: String(l.entityTypeId), uses: l.used });
        lim(l.name, l.id, l.used);
        done.push(tr(l.name) + ' ' + (l.max - l.used) + '/' + l.max);
      }
      if (ch.rage) {
        const a = Object.values(d.actions || {}).flat().find(x => x && /^rage\b/i.test(x.name) && x.limitedUse);
        if (!a) throw new Error(u('Aktion „Rage“ nicht gefunden', 'Rage action not found'));
        await ddbPut('action/limited-use', { id: String(a.id), entityTypeId: String(a.entityTypeId), uses: ch.rage.used });
        lim('Rage', a.id, ch.rage.used);
        done.push(u('Kampfrausch ', 'Rage ') + ch.rage.used + '/' + a.limitedUse.maxUses);
      }
      if (ch.creatureHp) {
        await ddbPut('creature/hp', { id: ch.creatureHp.id, removedHitPoints: ch.creatureHp.removed, temporaryHitPoints: ch.creatureHp.temp });
        const cid = ch.creatureHp.id;
        expect.push([u('Begleiter-TP', 'companion HP'), d => { const c = (d.creatures || []).find(x => x.id === cid); return c ? n0(c.removedHitPoints) : undefined; }, n0(ch.creatureHp.removed)]);
        done.push(u('Begleiter-TP', 'companion HP'));
      }
      for (const sl of ch.slots || []) {
        const used = Math.max(0, sl.add !== undefined ? (((d.spellSlots || [])[sl.level - 1] || {}).used || 0) + sl.add : sl.used);
        await ddbPut('spell/slots', { ['level' + sl.level]: used });
        const lv = sl.level;
        expect.push([u('Zauberplätze ' + lv + '. Grad', 'spell slots level ' + lv), d => { const x = (d.spellSlots || [])[lv - 1]; return x ? n0(x.used) : undefined; }, used]);
        done.push(u('Zauberplätze ', 'spell slots ') + u(sl.level + '. Grad', 'level ' + sl.level) + ': ' + used + ' ' + u('verbraucht', 'used'));
      }
      if (ch.tempIfAtMost) {
        const cur = d.temporaryHitPoints || 0;
        if (cur > 0 && cur <= ch.tempIfAtMost) {
          await ddbPut('life/hp/damage-taken', { removedHitPoints: d.removedHitPoints || 0, temporaryHitPoints: 0 });
          expect.push([u('temp. TP', 'temp HP'), x => n0(x.temporaryHitPoints), 0]);
          done.push(u('temp. TP ', 'temp HP ') + cur + ' → 0');
        } else if (cur > ch.tempIfAtMost) done.push(u('temp. TP ' + cur + ' bleiben (andere Quelle)', 'temp HP ' + cur + ' kept (other source)'));
      }
      for (const c of (d.creatures || []).filter(c => c.groupId === 13 || c.groupId === 1)) {
        const want = ch.active !== undefined ? c.definition.id === ch.active : (ch.inactive ? false : null);
        if (want === null || !!c.isActive === want) continue;
        await ddbPut('creature/status', { id: c.id, isActive: want });
        const cid = c.id;
        expect.push([u('aktive Gestalt', 'active form'), d => { const x = (d.creatures || []).find(y => y.id === cid); return x ? !!x.isActive : undefined; }, want]);
        if (want) done.push(u('Gestalt aktiv', 'form active'));
      }
      if (ch.inactive && !done.length) done.push(u('Gestalt beendet', 'form ended'));
      const after = await wildLoad(true);
      // Nachprüfen: Hat D&D Beyond die Werte wirklich übernommen?
      const wrong = expect.filter(([, get, want]) => get(after) !== want).map(([label]) => tr(label));
      if (wrong.length) throw new ApiChanged(u('D&amp;D Beyond hat die Änderung nicht übernommen', 'D&amp;D Beyond did not apply the change') + ': ' + wrong.join(', '));
      WILD.keepLocal = false;
      WILD.msg = { cls: 'ok', text: (ch.note ? ch.note + ' · ' : '') + u('Auf D&amp;D Beyond gespeichert', 'Saved to D&amp;D Beyond') + (done.length ? ': ' + done.join(', ') : '') + ' ✓' };
      toast(WILD.msg);
    } catch (err) {
      WILD.keepLocal = true;
      if (err instanceof ApiChanged) lockSet(esc(err.message));
      WILD.msg = { cls: 'warn', text: u('Speichern auf D&amp;D Beyond fehlgeschlagen', 'Saving to D&amp;D Beyond failed') + ' (' + esc(err.message || err) + ')' +
        (done.length ? '. ' + u('Schon gespeichert', 'Already saved') + ': ' + done.join(', ') : '') + '. ' + u('Die Werte im Panel bleiben erhalten.', 'The values in the panel are kept.') };
      toast(WILD.msg);
    }
    WILD.busy = false;
    wildRender();
  }

  // ---------- Hinweis auf neue Versionen (nur öffentliche Fassung) ----------
  // Userscripts auf iPhone/iPad prüft derzeit nicht von selbst auf Updates. Das Kit fragt deshalb höchstens alle
  // 12 Stunden die kleine .meta.js im öffentlichen Repo ab und zeigt im Panel einen Hinweis, wenn es eine neuere Version gibt.
  // Die private Fassung hat keine Adresse und fragt nie nach.
  const UPD = { meta: "https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.meta.js", download: "https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.user.js", key: 'ddbKitUpdate', every: 12 * 3600 * 1000, ver: null };
  const verNum = v => String(v || '0').split('.').map(n => parseInt(n, 10) || 0);
  function verNewer(a, b) {
    const x = verNum(a), y = verNum(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  }
  function updState() { try { return JSON.parse(localStorage.getItem(UPD.key) || '{}'); } catch (e) { return {}; } }
  function updSave(s) { try { localStorage.setItem(UPD.key, JSON.stringify(s)); } catch (e) { /* egal */ } }
  async function updCheck() {
    if (!UPD.meta) return;
    let s = updState();
    if (!s.at || Date.now() - s.at > UPD.every) {
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 8000);
        const r = await fetch(UPD.meta, { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
        clearTimeout(timer);
        const m = r.ok && /@version\s+([\d.]+)/.exec(await r.text());
        s = Object.assign(updState(), { at: Date.now() }, m ? { latest: m[1] } : {});
        updSave(s);
      } catch (e) { return; } // offline oder blockiert: beim nächsten Mal wieder
    }
    UPD.ver = s.latest && verNewer(s.latest, GM_VERSION) && s.hide !== s.latest ? s.latest : null;
    if (WILD.root) wildLabels();
  }
  function updHtml() {
    if (!UPD.ver) return '';
    return `<div class="guard upd"><b>⬆ ${u('Neue Version ' + UPD.ver + ' verfügbar', 'New version ' + UPD.ver + ' available')}</b> <small>(${u('installiert', 'installed')}: ${GM_VERSION})</small>` +
      `<p>${u('Tampermonkey holt sie meist von selbst (sonst Dashboard → „Nach Updates suchen“). Userscripts auf iPhone/iPad: in Safari das Userscripts-Symbol antippen und dort nach Updates suchen, oder mit dem Knopf neu installieren.', 'Tampermonkey usually fetches it by itself (otherwise Dashboard → “Check for userscript updates”). Userscripts on iPhone/iPad: tap the Userscripts icon in Safari and check for updates there, or reinstall with the button.')}</p>` +
      `<a class="btn" href="${esc(UPD.download)}" target="_blank" rel="noopener">${u('Jetzt installieren', 'Install now')}</a> <button type="button" data-updhide>${u('Ausblenden', 'Dismiss')}</button></div>`;
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tr = s => (cfg.de ? (lookup(s) || convert(s)) : s);
  const ft = n => (cfg.si ? fmt(n * 0.3) + ' m' : n + ' ft.');

  // HTML aus D&D Beyond (Wertekasten-Texte) bereinigen und übersetzen
  function houseAttack(html, atk) {
    const fix = (pre, num) => {
      const beast = parseInt(num.replace('−', '-'), 10);
      if (atk.value <= beast) return pre + num + '<small class="hr"> (' + u('Tier', 'beast') + ')</small>';
      return pre + '<b class="hr" title="' + atk.text + '">+' + atk.value + '</b><small class="hr"> (' + u('Tier ', 'beast ') + W.sign(beast) + ')</small>';
    };
    return html
      .replace(/(Attack Roll:(?:\s|&nbsp;|<\/?[a-z]+[^>]*>)*)([+−-]\d+)/gi, (_, pre, num) => fix(pre, num))
      .replace(/(^|[^\w])([+−-]\d+)(\s+to hit)/gi, (_, pre, num, post) => fix(pre, num) + post);
  }

  function richText(html, atk) {
    if (atk) html = houseAttack(html || '', atk);
    const doc = new DOMParser().parseFromString('<div>' + (html || '') + '</div>', 'text/html');
    const box = doc.body.firstChild;
    box.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach(e => e.remove());
    // Platzhalter aus selbst erstellten Kreaturen ("Enter the description ...") weglassen, Links als reinen Text zeigen
    box.querySelectorAll('p,li').forEach(e => { if (/Enter the description/i.test(e.textContent)) e.remove(); });
    box.querySelectorAll('a').forEach(a => a.replaceWith(...a.childNodes));
    box.querySelectorAll('*').forEach(e => {
      for (const a of [...e.attributes]) if (/^on/i.test(a.name) || (a.name === 'href' && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
    });
    const w = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const list = [];
    while (w.nextNode()) list.push(w.currentNode);
    for (const n of list) if (/[A-Za-z]/.test(n.nodeValue)) n.nodeValue = convert(n.nodeValue);
    return box.innerHTML;
  }

  // Bausteine des Wertekastens; die Vorschau setzt sie untereinander, die Kampfansicht verteilt sie auf Reiter
  function sheetParts(dr, b, active) {
    const m = W.merge(dr, b);
    const name = tr(b.name);
    const moves = (b.movements || []).filter(x => x.speed).map(x => (x.movementId === 1 ? '' : W.move(x.movementId) + ' ') + ft(x.speed)).join(', ');
    const senses = (b.senses || []).map(x => W.sense(x.senseId) + ' ' + (cfg.si ? metric(/\d/.test(x.notes) ? x.notes.replace(/^(\d+)$/, '$1 ft.') : x.notes) : x.notes)).join(', ');
    const abil = W.abil().map((a, i) => `<div class="ab${i < 3 ? ' beast' : ''}"><b>${a}</b><span>${m.scores[i]}</span><i>${W.sign(m.mods[i])}</i><small>${u('RW', 'Save')} ${W.sign(m.saves[i])}</small></div>`).join('');
    const skills = m.skills.filter(s => s.prof).map(s => `${s.name} ${W.sign(s.val)}${s.beast ? '<sup title="' + u('Wert des Tieres', 'beast value') + '">' + u('T', 'B') + '</sup>' : ''}`).join(', ');
    const saves = W.abil().map((a, i) => `<span><b>${a}</b> ${W.sign(m.saves[i])}</span>`).join('');
    const notes = [];
    if (dr.is2024) notes.push(u('<b>Kein Zauberwirken</b>', '<b>No spellcasting</b>') + (dr.moon && dr.level >= 3 ? (active ? u(' (außer Zirkelzauber des Mondes, siehe „Zauber“)', ' (except Circle of the Moon spells, see Spells)') : u(' (außer Zirkelzauber des Mondes)', ' (except Circle of the Moon spells)')) : '') + u('. Konzentration bleibt bestehen.', '. Concentration is not broken.'));
    if (cfg.house) notes.push(`<b>${u('Hausregel Angriffsbonus', 'House rule attack bonus')}:</b> ${W.sign(m.attack.value)} (${m.attack.text}). ${u('Ist der Angriffsbonus des Tieres höher, gilt dieser.', 'If the beast\'s attack bonus is higher, it is used instead.')}`);
    if (dr.is2024 && dr.moon && dr.level >= 6) notes.push(u('<b>Strahlen des Mondes:</b> Jeder Angriff kann gleißenden Schaden statt seiner normalen Schadensart bewirken.', '<b>Lunar Radiance:</b> Each attack in Wild Shape can deal Radiant damage instead of its normal damage type.'));
    if (dr.is2024 && dr.moon && dr.level >= 14) notes.push(u('<b>Verbessertes Strahlen des Mondes:</b> Einmal pro Zug +2W10 gleißender Schaden bei einem Treffer.', '<b>Improved Lunar Radiance:</b> Once per turn, +2d10 Radiant damage on a hit.'));
    const atk = cfg.house ? m.attack : null;
    const block = (t, h) => (h && h.replace(/<[^>]+>/g, '').trim() ? `<h4>${t}</h4><div class="rt">${richText(h, atk)}</div>` : '');
    return {
      m, name,
      sub: `<div class="sub">${W.size(b.sizeId) || ''} · ${u('HG', 'CR')} ${W.crText(b.challengeRatingId)}${m.problems.length ? ' · <em class="warn">' + m.problems.join(', ') + '</em>' : ''}</div>`,
      kv: `<div class="kv">
        <div><b>${u('RK', 'AC')}</b><span>${m.ac}</span>${m.acNote ? '<small>' + m.acNote + '</small>' : '<small>' + u('Tier', 'beast') + '</small>'}</div>
        ${active ? `<div><b>${u('Geschw.', 'Speed')}</b><span class="sm">${esc(moves)}</span><small>&nbsp;</small></div>` : `<div><b>${dr.is2024 ? u('Temp. TP', 'Temp HP') : u('TP', 'HP')}</b><span>${dr.is2024 ? m.tmp : m.hp2014}</span><small>${dr.is2024 ? u('beim Verwandeln', 'on transforming') : u('Tiergestalt', 'beast form')}</small></div>`}
        <div><b>${u('Pass. Wahrn.', 'Passive Perc.')}</b><span>${m.passive}</span><small>&nbsp;</small></div>
      </div>`,
      speed: `<p><b>${u('Bewegungsrate', 'Speed')}</b> ${esc(moves)}</p>`,
      saves: `<div class="saves"><small>${u('Rettungswürfe', 'Saving throws')}</small>${saves}</div>`,
      abil: `<div class="abil">${abil}</div>
      <p class="hint">${u('STÄ, GES und KON vom Tier, INT, WEI und CHA von dir. Rettungswürfe und Fertigkeiten jeweils mit dem besseren Wert.', 'STR, DEX and CON from the beast, INT, WIS and CHA from you. Saving throws and skills use whichever bonus is higher.')}</p>`,
      skills: skills ? `<p><b>${u('Fertigkeiten', 'Skills')}</b> ${skills}</p>` : '',
      senses: senses ? `<p><b>${u('Sinne', 'Senses')}</b> ${esc(senses)}</p>` : '',
      traits: block(u('Merkmale', 'Traits'), b.specialTraitsDescription),
      actions: block(u('Aktionen', 'Actions'), b.actionsDescription) + block(u('Bonusaktionen', 'Bonus Actions'), b.bonusActionsDescription) + block(u('Reaktionen', 'Reactions'), b.reactionsDescription),
      notes: notes.length ? '<h4>' + u('In Tiergestalt', 'While in Wild Shape') + '</h4><ul>' + notes.map(n => '<li>' + n + '</li>').join('') + '</ul>' : '',
      go: active ? '' : `<button class="go" data-go="${b.id}">${u('In ' + esc(name) + ' verwandeln', 'Wild Shape into ' + esc(name))}</button>`
    };
  }

  function wildSheet(dr, b, active) {
    const P = sheetParts(dr, b, active);
    return `<div class="sheet">${P.sub}${P.kv}${P.speed}${P.abil}${P.skills}${P.senses}${P.traits}${P.actions}${P.notes}${P.go}</div>`;
  }

  function slotUsed(d, st, l) {
    if (cfg.sync && !WILD.busy && !WILD.keepLocal) return ((d.spellSlots || [])[l - 1] || {}).used || 0;
    const loc = st.slots || {};
    return loc[l] !== undefined ? loc[l] : (((d.spellSlots || [])[l - 1] || {}).used || 0);
  }
  const ACT = { 1: ['1 Aktion', '1 Action'], 3: ['1 Bonusaktion', '1 Bonus Action'], 4: ['1 Reaktion', '1 Reaction'], 6: ['Minute', 'minute'], 7: ['Stunde', 'hour'] };
  function spellMeta(def) {
    const a = def.activation || {}, r = def.range || {}, du = def.duration || {};
    const act = ACT[a.activationType] ? (a.activationType >= 6 ? a.activationTime + ' ' + u(ACT[a.activationType][0] + (a.activationTime > 1 ? 'n' : ''), ACT[a.activationType][1] + (a.activationTime > 1 ? 's' : '')) : u(ACT[a.activationType][0], ACT[a.activationType][1])) : '';
    let rng = r.origin === 'Touch' ? u('Berührung', 'Touch') : r.origin === 'Self' ? u('Selbst', 'Self') : r.rangeValue ? ft(r.rangeValue) : (r.origin || '');
    if (r.aoeType && r.aoeValue) rng += ' (' + tr(r.aoeType) + (/sphere|cylinder|emanation/i.test(r.aoeType) ? u(', Radius ', ', radius ') : ' ') + ft(r.aoeValue) + ')';
    const unit = { Minute: ['Min.', 'minute'], Hour: ['Std.', 'hour'], Round: ['Runde', 'round'], Day: ['Tag', 'day'] }[du.durationUnit];
    let dur = du.durationType === 'Instantaneous' ? u('Unmittelbar', 'Instantaneous') : unit ? du.durationInterval + ' ' + u(unit[0], unit[1] + (du.durationInterval > 1 ? 's' : '')) : tr(du.durationType || '');
    if (def.concentration) dur = u('Konzentration, bis zu ', 'Concentration, up to ') + dur;
    const comp = (def.components || []).map(c => u(['', 'V', 'G', 'M'][c], ['', 'V', 'S', 'M'][c])).join(', ') + (def.componentsDescription ? ' (' + esc(tr(def.componentsDescription)) + ')' : '');
    return [act, rng, dur, comp].filter(Boolean);
  }

  function wildSpells(d, dr, st) {
    const list = WILD.spells;
    if (!list || !list.length || !dr.is2024 || !dr.moon || dr.level < 3) return '';
    const wis = W.mod(dr.scores[4]);
    const dc = 8 + dr.pb + wis, atk = dr.pb + wis;
    const max = W.slotsMax(d);
    const slotRow = max.map((n, i) => {
      const l = i + 1, used = Math.min(n, slotUsed(d, st, l));
      const pips = Array.from({ length: n }, (_, k) => {
        const on = k < n - used;
        return `<button class="pip slotpip${on ? ' on' : ''}" ${on ? `data-cast="${l}"` : `data-slotback="${l}"`} aria-label="${on ? u('Zauberplatz verbrauchen', 'Spend slot') : u('Zauberplatz zurück', 'Regain slot')}"><i></i></button>`;
      }).join('');
      return `<div class="slot"><small>${u(l + '. Grad', 'Level ' + l)}</small><span>${pips}</span></div>`;
    }).join('');
    let h = `<h3>${u('Zauber in Tiergestalt', 'Spells in Wild Shape')} <small>${u('SG', 'DC')} ${dc} · ${u('Angriff', 'Attack')} ${W.sign(atk)}</small></h3>
      <p class="hint">${u('Zirkelzauber des Mondes darfst du auch in Tiergestalt wirken. Konzentration endet nicht durch die Verwandlung. Punkte antippen: Zauberplatz verbrauchen oder zurückgeben.', 'You can cast your Circle of the Moon spells while in Wild Shape. Transforming does not break Concentration. Tap a dot to spend or regain a spell slot.')}</p>
      ${max.length ? `<div class="slots">${slotRow}</div>` : ''}`;
    for (const sp of list) {
      const def = sp.definition, id = 's' + (def.id || def.name);
      const open = WILD.spView === id;
      const lv = def.level ? u(def.level + '. Grad', 'Level ' + def.level) : u('Zaubertrick', 'Cantrip');
      const hit = def.requiresSavingThrow && def.saveDcAbilityId ? u('SG ', 'DC ') + dc + ' ' + W.abil()[def.saveDcAbilityId - 1] : def.requiresAttackRoll ? u('Angriff ', 'Attack ') + W.sign(atk) : '';
      let cast = '';
      if (open && def.level && !sp.fallback) {
        const btns = max.map((n, i) => i + 1).filter(l => l >= def.level).map(l => {
          const left = max[l - 1] - Math.min(max[l - 1], slotUsed(d, st, l));
          return `<button data-cast="${l}" data-spid="${esc(id)}" ${left ? '' : 'disabled'}>${u('Wirken mit ' + l + '. Grad', 'Cast at level ' + l)} <small>(${left})</small></button>`;
        }).join('');
        cast = btns ? `<div class="row small">${btns}</div>` : `<p class="warn">${u('Kein passender Zauberplatz.', 'No suitable spell slot.')}</p>`;
      }
      h += `<div class="card spell"><button class="cardhead" data-sp="${esc(id)}" aria-expanded="${open}"><b>${esc(tr(def.name))}</b><span>${lv}${hit ? ' · ' + hit : ''}${def.concentration ? u(' · K', ' · C') : ''}</span></button>
        ${open ? `<div class="sheet">${sp.fallback ? `<p class="muted">${u('Details konnten nicht von D&amp;D Beyond geladen werden.', 'Details could not be loaded from D&amp;D Beyond.')}</p>` : `<p class="meta">${spellMeta(def).join(' · ')}</p><div class="rt">${richText(def.description || '')}</div>`}${cast}</div>` : ''}</div>`;
    }
    return h;
  }

  // Konzentration: aktiver Zauber, nach Schaden der Konzentrationswurf (SG 10 oder halber Schaden, höchstens 30)
  function concBox(st, dr, P) {
    const con = P ? P.m.saves[2] : W.mod(dr.scores[2]) + (dr.saveProf[2] ? dr.pb : 0);
    const chk = st.concCheck;
    return `<div class="conc${chk ? ' check' : ''}"><div class="concrow"><span>◎ ${u('Konzentration', 'Concentration')}: <b>${esc(tr(st.conc))}</b></span><button class="mini" data-concend>${u('Beenden', 'End')}</button></div>
      ${chk ? `<div class="concchk"><span>${u('Konzentrationswurf', 'Concentration save')}: <b>${u('KON', 'CON')} ${W.sign(con)}</b> ${u('gegen SG', 'vs DC')} <b>${chk}</b></span>
        <div class="row"><button data-conc="ok">${u('Gehalten', 'Kept')}</button><button data-conc="lost">${u('Verloren', 'Lost')}</button></div></div>` : ''}</div>`;
  }

  function remaining(st, dr) {
    if (!st.start) return '';
    const left = st.start + dr.hours * 3600000 - Date.now();
    if (left <= 0) return u('Zeit abgelaufen', 'time is up');
    const all = Math.ceil(left / 60000), h = Math.floor(all / 60), min = all % 60;
    return u('noch ', '') + [h ? h + u(' Std.', ' h') : '', min ? min + u(' Min.', ' min') : ''].filter(Boolean).join(' ') + u('', ' left');
  }

  // Menüs, die es für diesen Charakter gibt
  function wildModes(d) {
    if (!d) return [];
    const comp = W.companions(d);
    const m = [];
    if (W.forms(d).length || W.druid(d).level) m.push(['wild', '🐾', u('Gestalt', 'Shape')]);
    if (comp.length) m.push(['comp', W.emoji(comp[0].definition.name) === '🐾' ? '🐶' : W.emoji(comp[0].definition.name), u('Begleiter', 'Companion')]);
    if (W.barb(d)) m.push(['rage', '🔥', u('Rausch', 'Rage')]);
    if (W.cleric(d)) m.push(['cler', '⛪', u('Kleriker', 'Cleric')]);
    if (W.paladin(d)) m.push(['pal', '⚜️', u('Paladin', 'Paladin')]);
    if (W.rogue(d)) m.push(['rog', '🗡️', u('Schurke', 'Rogue')]);
    if (W.masteries(d).length) m.push(['atk', '⚔️', u('Angriffe', 'Attacks')]);
    if (W.resources(d).length || W.slotsMax(d).length || W.pact(d) || W.freeSpells(d).length) m.push(['res', '🎒', u('Ressourcen', 'Resources')]);
    if (W.traits(d).list.some(t => t.known || t.res)) m.push(['feat', '🍀', u('Merkmale', 'Traits')]);
    return m;
  }

  function wildLabels() {
    const root = WILD.root;
    const t = u('Tiergestalt', 'Wild Shape');
    const tc = u('Begleiter', 'Companions');
    const tr2 = u('Kampfrausch', 'Rage');
    const ta = u('Angriffe', 'Attacks');
    const tres = u('Ressourcen', 'Resources');
    root.getElementById('ttl').textContent = WILD.mode === 'comp' ? tc : WILD.mode === 'rage' ? tr2 : WILD.mode === 'atk' ? ta : WILD.mode === 'res' ? tres : WILD.mode === 'cler' ? u('Kleriker', 'Cleric') : WILD.mode === 'pal' ? u('Paladin', 'Paladin') : WILD.mode === 'rog' ? u('Schurke', 'Rogue') : WILD.mode === 'feat' ? u('Merkmale', 'Traits') : t;
    const at = root.getElementById('atab');
    at.setAttribute('aria-label', ta + ' / ' + u('Waffenmeisterung', 'Weapon Mastery')); at.title = at.getAttribute('aria-label');
    const rt = root.getElementById('rtab');
    rt.setAttribute('aria-label', tr2); rt.title = tr2;
    const ct = root.getElementById('ctab');
    ct.setAttribute('aria-label', tc); ct.title = tc;
    if (WILD.data) {
      const comp = W.companions(WILD.data);
      ct.hidden = !comp.length;
      if (comp.length) ct.textContent = W.emoji(comp[0].definition.name) === '🐾' ? '🐶' : W.emoji(comp[0].definition.name);
      // nur noch ein Knopf am Rand; die Menüs wählt man oben im Panel
      const modes = wildModes(WILD.data);
      ct.hidden = true; rt.hidden = true; at.hidden = true;
      const wt = root.getElementById('wtab');
      wt.hidden = !modes.length;
      if (!WILD.mode || !modes.some(m => m[0] === WILD.mode)) WILD.mode = (modes[0] || ['wild'])[0];
      const cur = modes.find(m => m[0] === WILD.mode);
      if (cur) wt.textContent = cur[1];
      const rs = wstate().rage || {};
      wt.classList.toggle('warn', !!(rs.on && rs.reck));
      wt.classList.toggle('lit', !!rs.on);
      wt.classList.toggle('upd', !!UPD.ver);
      const mb = root.getElementById('modes');
      mb.hidden = modes.length < 2;
      mb.innerHTML = modes.map(([k, ic, l]) => `<button role="tab" data-mode="${k}" class="md-${k}" aria-selected="${WILD.mode === k}"><i>${ic}</i><span>${l}</span></button>`).join('');
      if (WILD.place) WILD.place();
    }
    root.getElementById('wtab').setAttribute('aria-label', t);
    root.getElementById('panel').setAttribute('aria-label', t);
    root.getElementById('close').setAttribute('aria-label', u('Schließen', 'Close'));
    root.getElementById('askno').textContent = u('Abbrechen', 'Cancel');
    root.getElementById('gear').setAttribute('aria-label', u('Einstellungen', 'Settings'));
    const rb = root.getElementById('restbtn');
    rb.setAttribute('aria-label', u('Rasten', 'Rest')); rb.title = u('Kurze oder lange Rast', 'Short or long rest');
    rb.hidden = WILD.mode === 'comp' || WILD.mode === 'atk';
    root.getElementById('panel').classList.toggle('resmode', WILD.mode === 'res'); rb.setAttribute('aria-expanded', String(!!WILD.restOpen));
    const dot = root.getElementById('syncdot');
    dot.hidden = !cfg.sync && !WILD.lock;
    dot.textContent = WILD.lock ? '🔒' : '⇅'; dot.classList.toggle('locked', !!WILD.lock);
    dot.title = WILD.lock ? u('Speichern auf D&D Beyond ist gesperrt', 'Saving to D&D Beyond is locked') : u('Synchronisierung mit D&D Beyond ist an', 'Sync with D&D Beyond is on');
    const g = root.getElementById('guard');
    const C = WILD.check || { fatal: [], warn: [] };
    let gh = '';
    gh += updHtml();
    if (WILD.lock) gh += `<div class="guard lock"><b>🔒 ${u('Speichern auf D&amp;D Beyond gesperrt', 'Saving to D&amp;D Beyond locked')}</b><p>${WILD.lock.why}.</p><p>${u('D&amp;D Beyond hat vermutlich etwas an seiner Schnittstelle geändert. Damit keine falschen Werte in den Charakter geschrieben werden, speichert das Kit nur noch im Panel, bis du es wieder freigibst (spätestens nach 24 Stunden). Bitte prüfe die Werte auf dem Bogen und melde das Problem.', 'D&amp;D Beyond has probably changed something in its interface. So that no wrong values are written to the character, the kit only saves in the panel until you unlock it (after 24 hours at the latest). Please check the values on the sheet and report the problem.')}</p><button type="button" data-unlock>${u('Trotzdem wieder freigeben', 'Unlock anyway')}</button></div>`;
    if (C.warn.length && !C.fatal.length) gh += `<div class="guard"><b>⚠ ${u('Daten teilweise unerwartet', 'Some data unexpected')}</b><p>${u('Diese Bereiche sehen anders aus als erwartet, die Werte dort können falsch sein', 'These areas look different than expected, values there may be wrong')}: ${C.warn.map(k => u(...W.CHECKNAME[k])).join(', ')}.</p></div>`;
    g.innerHTML = gh; g.hidden = !gh;
    // Darstellung: hell, dunkel oder automatisch (dunkler Modus von D&D Beyond oder des Geräts)
    const dark = cfg.theme === 'dark' || (cfg.theme !== 'light' && ((window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ||
      !!document.querySelector('[class*="--dark-mode"],[class*="dark-mode--"]')));
    WILD.host.classList.toggle('dark', dark);
  }

  // TP eines Begleiters: mit Synchronisierung von D&D Beyond, sonst im Panel gemerkt
  function compHp(c, st) {
    const max = c.definition.averageHitPoints || 0;
    const loc = (st.comp || {})[c.id];
    const useLoc = loc && !(cfg.sync && !WILD.busy && !WILD.keepLocal);
    const removed = useLoc ? loc.removed : (c.removedHitPoints || 0);
    const temp = useLoc ? loc.temp : (c.temporaryHitPoints || 0);
    return { max, removed, temp, hp: Math.max(0, max - removed) };
  }

  function compRender(d, st) {
    const comp = W.companions(d);
    if (!comp.length) return '<p class="muted">' + u('Keine Begleiter.', 'No companions.') + '</p>';
    let h = '';
    for (const c of comp) {
      const b = c.definition;
      const H = compHp(c, st);
      const open = comp.length === 1 || WILD.cview === c.id;
      const scale = Math.max(H.max, H.hp + H.temp) || 1;
      const low = H.hp <= H.max / 4 ? ' low' : H.hp <= H.max / 2 ? ' mid' : '';
      const moves = (b.movements || []).filter(x => x.speed).map(x => (x.movementId === 1 ? '' : W.move(x.movementId) + ' ') + ft(x.speed)).join(', ');
      const senses = (b.senses || []).map(x => W.sense(x.senseId) + ' ' + (cfg.si ? metric(/\d/.test(x.notes) ? x.notes.replace(/^(\d+)$/, '$1 ft.') : x.notes) : x.notes)).join(', ');
      const sc = W.ABIL.map((a, i) => ((b.stats || []).find(x => x.statId === i + 1) || {}).value || 10);
      const abil = W.abil().map((a, i) => `<div class="ab"><b>${a}</b><span>${sc[i]}</span><i>${W.sign(W.mod(sc[i]))}</i></div>`).join('');
      const block = (t, x) => (x && x.replace(/<[^>]+>/g, '').replace(/Enter the description[^<]*/gi, '').trim() ? `<h4>${t}</h4><div class="rt">${richText(x)}</div>` : '');
      const name = esc(tr(c.name || b.name));
      h += `<div class="comp card">
        <button class="cardhead pichead" data-cv="${c.id}" aria-expanded="${open}">${W.pic(b, 'big')}<span class="ct"><b>${name}</b><span>${[W.size(b.sizeId), b.challengeRatingId ? u('HG ', 'CR ') + W.crText(b.challengeRatingId) : ''].filter(Boolean).join(' · ')}</span></span></button>
        <div class="sheet">
          <div class="hpbar" role="img" aria-label="${H.hp} / ${H.max} ${u('TP', 'HP')}"><i class="hp${low}" style="width:${(H.hp / scale * 100).toFixed(1)}%"></i><i class="tp" style="width:${(H.temp / scale * 100).toFixed(1)}%"></i></div>
          <div class="hpnums"><span><b>${H.hp}</b> / ${H.max} ${u('TP', 'HP')}${H.hp === 0 ? ' · <em class="warn" style="display:inline">' + u('kampfunfähig', 'down') + '</em>' : ''}</span>
            <span class="tpctl"><button class="mini" data-ct="-1" data-cid="${c.id}">−</button><b>${H.temp}</b> ${u('temp. TP', 'temp HP')}<button class="mini" data-ct="1" data-cid="${c.id}">+</button></span></div>
          <div class="row dmgrow"><input id="cdmg-${c.id}" type="number" inputmode="numeric" min="0" placeholder="0"><button data-cdmg="${c.id}">${u('Schaden', 'Damage')}</button><button class="heal" data-cheal="${c.id}">${u('Heilung', 'Healing')}</button></div>
          <div class="row quick">${[1, 5, 10].map(n => `<button data-cq="${n}" data-cid="${c.id}">+${n}</button>`).join('')}<button data-cq="0" data-cid="${c.id}">C</button></div>
          ${H.removed || H.temp ? `<button class="mini full" data-cfull="${c.id}">${u('Volle TP', 'Full HP')}</button>` : ''}
          <div class="kv"><div><b>${u('RK', 'AC')}</b><span>${b.armorClass}</span><small>&nbsp;</small></div>
            <div><b>${u('Geschw.', 'Speed')}</b><span class="sm">${esc(moves)}</span><small>&nbsp;</small></div>
            <div><b>${u('Pass. Wahrn.', 'Passive Perc.')}</b><span>${b.passivePerception || 10 + W.mod(sc[4])}</span><small>&nbsp;</small></div></div>
          ${open ? `<div class="abil">${abil}</div>
            ${senses ? `<p><b>${u('Sinne', 'Senses')}</b> ${esc(senses)}</p>` : ''}
            ${block(u('Merkmale', 'Traits'), b.specialTraitsDescription)}${block(u('Aktionen', 'Actions'), b.actionsDescription)}${block(u('Bonusaktionen', 'Bonus Actions'), b.bonusActionsDescription)}${block(u('Reaktionen', 'Reactions'), b.reactionsDescription)}` : ''}
        </div></div>`;
    }
    return h;
  }

  // Rast-Auswahl unter dem ⛺ in der Titelleiste
  function restHtml() {
    if (!WILD.restOpen || WILD.mode === 'comp') return '';
    return `<div class="restpop" role="menu"><button role="menuitem" data-rest="short"><i>🪵</i><span>${u('Kurze Rast', 'Short Rest')}<small>${u('1 Stunde', '1 hour')}</small></span></button>
      <button role="menuitem" data-rest="long"><i>🌙</i><span>${u('Lange Rast', 'Long Rest')}<small>${u('8 Stunden', '8 hours')}</small></span></button></div>`;
  }

  function settingsHtml() {
    return WILD.settings ? `<div class="settings"><h3>${u('Einstellungen', 'Settings')}</h3>
        ${WILD.mode === 'rage' ? '' : `<label class="sw"><input type="checkbox" data-house ${cfg.house ? 'checked' : ''}> ${u('Hausregel: Angriffsbonus mit deinem Übungsbonus', 'House rule: attack bonus uses your Proficiency Bonus')}</label>`}
        <label class="sw"><input type="checkbox" data-sync ${cfg.sync ? 'checked' : ''}> ${u('Mit D&amp;D Beyond synchronisieren (Anwendungen, TP, Zauberplätze, aktive Gestalt, Begleiter, Kampfrausch)', 'Sync with D&amp;D Beyond (uses, HP, spell slots, active form, companions, Rage)')}</label>
        ${WILD_ONLY ? `<label class="sw"><input type="checkbox" data-si ${cfg.si ? 'checked' : ''}> Metric units (m, kg)</label>` : ''}
        <div class="seg" role="radiogroup" aria-label="${u('Darstellung', 'Theme')}"><small>${u('Darstellung', 'Theme')}</small>${[['auto', u('Automatisch', 'Auto')], ['light', u('Hell', 'Light')], ['dark', u('Dunkel', 'Dark')]].map(([k, l]) => `<button role="radio" data-theme="${k}" aria-checked="${(cfg.theme || 'auto') === k}">${l}</button>`).join('')}</div>
        <button class="done" data-settings>${u('Fertig', 'Done')}</button></div>` : '';
  }

  // Effekt einer Meisterung mit ausgerechneten Werten
  function masteryText(a, B, rage) {
    const k = a.mastery.key;
    const t = a.type ? ' ' + esc(a.type) : '';
    const c = (a.magic || 0) + Math.min(0, a.abMod) + (rage || 0); // Attributsmodifikator nur, wenn negativ
    const dmgNoMod = a.dice + (c ? (c > 0 ? '+' : '−') + Math.abs(c) : '');
    return {
      topple: u('Treffer: KON-Rettungswurf ', 'Hit: CON save ') + `<b>${u('SG', 'DC')} ${8 + a.abMod + B.pb}</b>` + u(', sonst liegt das Ziel.', ', or the target falls Prone.'),
      cleave: u('Treffer: weiterer Nahkampfangriff gegen eine 2. Kreatur im Abstand bis ', 'Hit: another melee attack against a 2nd creature within ') + ft(5) + u(' zur ersten; Schaden ', ' of the first; damage ') + `<b>${dmgNoMod || a.dice}${t}</b>` + u(' (ohne Attributsmodifikator). 1× pro Zug.', ' (no ability modifier). Once per turn.'),
      nick: u('Zusatzangriff der Eigenschaft Leicht als Teil der Angriffsaktion statt als Bonusaktion. 1× pro Zug.', 'Make the Light extra attack as part of the Attack action instead of a Bonus Action. Once per turn.'),
      vex: u('Treffer mit Schaden: Vorteil beim nächsten Angriff gegen dieses Ziel bis zum Ende deines nächsten Zuges.', 'Hit and damage: Advantage on your next attack against that target before the end of your next turn.'),
      sap: u('Treffer: Das Ziel ist bei seinem nächsten Angriffswurf vor deinem nächsten Zug im Nachteil.', 'Hit: the target has Disadvantage on its next attack roll before your next turn.'),
      graze: u('Verfehlt: trotzdem ', 'Miss: still deal ') + `<b>${Math.max(0, a.abMod)}${t}</b>` + u(' Schaden.', ' damage.'),
      push: u('Treffer: Ziel bis ', 'Hit: push the target up to ') + ft(10) + u(' wegstoßen (höchstens Groß).', ' away (Large or smaller).'),
      slow: u('Treffer mit Schaden: Bewegungsrate des Ziels −', 'Hit and damage: target\'s Speed −') + ft(10) + u(' bis zu deinem nächsten Zug.', ' until your next turn.')
    }[k];
  }

  function atkRender(d, st) {
    const B = W.basics(d);
    const owned = W.masteries(d);
    const BB = W.barb(d);
    const rageOn = !!(BB && (st.rage || {}).on);
    const M = st.mast || {};
    const atks = W.barbAttacks(d, B);
    const names = [...new Set(owned.map(m => m.split('-')[0]).filter(k => W.MASTERY[k]))];
    const cls = (d.classes || []).map(c => tr(c.definition.name) + ' ' + c.level).join(' / ');
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(cls)}</small></div></div>
      ${settingsHtml()}
      <div class="mastbar"><span>${u('Zug', 'Turn')} ${M.turn || 1}</span><button data-m="next">${u('Nächster Zug', 'Next turn')} ↻</button></div>`;
    // aktive Erinnerungen
    const rem = [];
    if (M.vex) rem.push(`<span class="mrem vex">${W.mastName('vex')}: ${u('Vorteil gegen das Ziel', 'Advantage vs. target')} ${M.vex === 2 ? u('(bis Ende nächster Zug)', '(until end of next turn)') : u('(noch in diesem Zug)', '(this turn only)')} <button class="mini" data-m="vexoff">✕</button></span>`);
    if (M.sap) rem.push(`<span class="mrem sap">${W.mastName('sap')}: ${u('Ziel im Nachteil bis zu deinem nächsten Zug', 'target has Disadvantage until your next turn')} <button class="mini" data-m="sapoff">✕</button></span>`);
    if (M.cleave) rem.push(`<span class="mrem used">${W.mastName('cleave')} ${u('in diesem Zug verwendet', 'used this turn')}</span>`);
    if (M.nick) rem.push(`<span class="mrem used">${W.mastName('nick')} ${u('in diesem Zug verwendet', 'used this turn')}</span>`);
    if (rem.length) h += `<div class="mrems">${rem.join('')}</div>`;
    if (rageOn) h += `<p class="hint">🔥 ${u('Kampfrausch aktiv: Stärke-Angriffe mit +', 'Raging: Strength attacks include +')}${BB.rageDmg} ${u('Schaden (orange).', 'damage (orange).')}</p>`;
    h += '<div class="atks">';
    for (const a of atks) {
      const rage = rageOn && a.str ? BB.rageDmg : 0;
      const m = a.mod + rage;
      const dmg = a.dice ? a.dice + (m ? (m > 0 ? '+' : '−') + Math.abs(m) : '') : String(Math.max(1, m));
      let mast = '';
      if (a.mastery && a.mastery.has) {
        const k = a.mastery.key;
        const once = k === 'cleave' || k === 'nick';
        const used = once && M[k];
        const act = k === 'vex' || k === 'sap' || once;
        mast = `<div class="mast m-${k}${used ? ' used' : ''}"><div class="mhead"><b>⚔ ${W.mastName(k)}</b>${act ? `<button class="mini" data-m="${k}" ${used ? 'disabled' : ''}>${used ? u('verwendet', 'used') : k === 'vex' || k === 'sap' ? u('Getroffen', 'Hit') : u('Verwenden', 'Use')}</button>` : ''}</div><span>${masteryText(a, B, rage)}</span></div>`;
      } else if (a.mastery) {
        mast = `<div class="mast none"><span>${u('Meisterung', 'Mastery')} ${W.mastName(a.mastery.key)}: ${u('nicht gewählt', 'not chosen')}</span></div>`;
      }
      h += `<div class="atk"><b>${esc(tr(a.name))}</b><span class="hit">${W.sign(a.hit)}</span><span class="dmg${rage ? ' raged' : ''}">${dmg}${a.type ? ` <span class="dt">${esc(a.type)}</span>` : ''}</span>
        ${a.extra.length ? `<span class="ex">${a.extra.map(x => `<small title="${esc(x.note)}">+${x.dice} ${esc(x.type)}${x.note ? '*' : ''}</small>`).join(' ')}</span>` : ''}${mast}</div>`;
    }
    h += '</div>';
    h += `<p class="hint">${names.length ? u('Deine Meisterungen: ', 'Your masteries: ') + names.map(W.mastName).join(', ') + '. ' : ''}${u('Nach einer langen Rast darfst du die Waffenarten für deine Meisterungen neu wählen (auf D&amp;D Beyond).', 'After a Long Rest you can change the weapon kinds for your masteries (on D&amp;D Beyond).')}</p>`;
    return h;
  }

  function resUsed(r, st) {
    const loc = (st.res || {})[r.id];
    return (cfg.sync && !WILD.busy && !WILD.keepLocal) || loc === undefined ? r.used : loc;
  }
  function resRender(d, st) {
    const list = W.resources(d);
    const slots = W.slotsMax(d);
    const cls = (d.classes || []).map(c => tr(c.definition.name) + ' ' + c.level).join(' / ');
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(cls)}</small></div></div>${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}`;
    const groups = [[1, u('Kurze Rast', 'Short Rest'), '🪵'], [2, u('Lange Rast', 'Long Rest'), '🌙'], [0, u('Sonstige', 'Other'), '•']];
    for (const [rt, title, icon] of groups) {
      const items = list.filter(r => (rt === 0 ? ![1, 2].includes(r.reset) : r.reset === rt));
      if (!items.length) continue;
      h += `<h3>${icon} ${title}</h3><div class="reslist">`;
      for (const r of items) {
        const used = resUsed(r, st), left = r.max - used;
        let ctl;
        if (r.max <= 10) {
          ctl = `<span class="respips">${Array.from({ length: r.max }, (_, i) => {
            const on = i < left;
            return `<button class="pip respip${on ? ' on' : ''}" data-res="${r.id}" data-rd="${on ? 1 : -1}" aria-label="${on ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`;
          }).join('')}</span>`;
        } else {
          ctl = `<span class="rescnt"><button class="mini" data-res="${r.id}" data-rd="1" aria-label="−1">−</button><b>${left}</b><small>/ ${r.max}</small><button class="mini" data-res="${r.id}" data-rd="-1" aria-label="+1">+</button></span>`;
        }
        h += `<div class="res${left ? '' : ' empty'}"><span class="rn">${esc(tr(r.name))}${r.oneOnShort ? `<small>${u('Kurze Rast: +1', 'Short Rest: +1')}</small>` : ''}</span>${ctl}</div>`;
      }
      h += '</div>';
    }
    if (slots.length) {
      h += `<h3>✨ ${u('Zauberplätze', 'Spell Slots')}</h3><div class="slots">` + slots.map((n, i) => {
        const l = i + 1, used = Math.min(n, slotUsed(d, st, l));
        return `<div class="slot"><small>${u(l + '. Grad', 'Level ' + l)}</small><span>${Array.from({ length: n }, (_, k) => {
          const on = k < n - used;
          return `<button class="pip slotpip${on ? ' on' : ''}" ${on ? `data-cast="${l}"` : `data-slotback="${l}"`} aria-label="${on ? u('Zauberplatz verbrauchen', 'Spend slot') : u('Zauberplatz zurück', 'Regain slot')}"><i></i></button>`;
        }).join('')}</span></div>`;
      }).join('') + '</div>';
    }
    const P = W.pact(d);
    if (P) {
      const used = Math.min(P.n, st.pactUsed !== undefined ? st.pactUsed : P.used);
      h += `<h3>🔮 ${u('Paktmagie', 'Pact Magic')} <small>${u(P.lvl + '. Grad', 'level ' + P.lvl)} · ${u('Kurze Rast', 'Short Rest')}</small></h3><div class="slots"><div class="slot"><span>${Array.from({ length: P.n }, (_, k) => {
        const on = k < P.n - used;
        return `<button class="pip slotpip pactpip${on ? ' on' : ''}" data-pact="${on ? 1 : -1}" aria-label="${on ? u('Platz verbrauchen', 'Spend slot') : u('Platz zurück', 'Regain slot')}"><i></i></button>`;
      }).join('')}</span></div></div><p class="hint">${u('Paktmagie wird nur im Panel gezählt, noch nicht mit D&amp;D Beyond synchronisiert.', 'Pact Magic is tracked in the panel only, not yet synced with D&amp;D Beyond.')}</p>`;
    }
    const F = W.freeSpells(d);
    if (F.length) {
      h += `<h3>📜 ${u('Freie Zauber', 'Free Spells')} <small>${u('aus Talenten, Volk, Gegenständen', 'from feats, species, items')}</small></h3><div class="reslist">` + F.map(f => {
        const left = f.max - freeUsed(f, st);
        return `<div class="res${left ? '' : ' empty'}"><span class="rn">${esc(tr(f.name))}<small>${f.reset === 1 ? u('Kurze Rast', 'Short Rest') : f.reset === 2 ? u('Lange Rast', 'Long Rest') : ''}</small></span><span class="respips">${Array.from({ length: f.max }, (_, i) =>
          `<button class="pip respip${i < left ? ' on' : ''}" data-fsp="${esc(f.id)}" data-rd="${i < left ? 1 : -1}" aria-label="${i < left ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`).join('')}</span></div>`;
      }).join('') + `</div><p class="hint">${u('Freie Zauber werden nur im Panel gezählt, noch nicht mit D&amp;D Beyond synchronisiert.', 'Free spells are tracked in the panel only, not yet synced with D&amp;D Beyond.')}</p>`;
    }
    if (!list.length && !slots.length && !P && !F.length) h += '<p class="muted">' + u('Keine begrenzten Anwendungen gefunden.', 'No limited uses found.') + '</p>';
    h += `<p class="hint">${u('Punkte antippen: verbrauchen oder zurückgeben. Rasten über ⛺ oben.', 'Tap dots to spend or regain. Rests via ⛺ above.')}</p>
      <div class="row small restrow"><button data-u="sync">${u('Von D&amp;D Beyond laden', 'Reload from D&amp;D Beyond')}</button></div>`;
    return h;
  }

  function rageRender(d, st) {
    const B = W.barb(d);
    if (!B) return '<p class="muted">' + u('Kein Barbar.', 'Not a barbarian.') + '</p>';
    const R = st.rage || {};
    const max = B.uses ? B.uses.max : 0;
    const used = B.uses ? ((cfg.sync && !WILD.busy && !WILD.keepLocal) || st.rused === undefined ? B.uses.used : st.rused) : 0;
    const pips = Array.from({ length: max }, (_, i) => {
      const on = i < max - used;
      return `<button class="pip rpip${on ? ' on' : ''}" data-rpip="${on ? 'use' : 'back'}" aria-label="${on ? u('Anwendung verbrauchen', 'Spend a use') : u('Anwendung zurück', 'Regain a use')}"><i></i></button>`;
    }).join('');
    const on = !!R.on;
    const frenzy = B.berserker && B.level >= 3;
    const sv = B.mods[0] + (B.saveProf[0] ? B.pb : 0);
    const W6 = B.rageDmg + u('W6', 'd6');
    const sub = B.sub ? tr(B.sub) : '';
    let h = (on && R.reck ? `<div class="reckbar">⚠ ${u('Rücksichtslos: Gegner im Vorteil bis zu deinem nächsten Zug', 'Reckless: enemies have Advantage until your next turn')}</div>` : '') +
      `<div class="head"><div><b>${esc(d.name)}</b><small>${u('Barbar', 'Barbarian')} ${B.level}${sub ? ' · ' + esc(sub) : ''}</small></div>
      <div class="uses"><span>${pips}</span></div></div>
      ${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}
      ${B.heavy ? `<p class="warn">${u('Du trägst schwere Rüstung: Kampfrausch ist nicht möglich.', 'You are wearing heavy armor: you cannot Rage.')}</p>` : ''}`;
    // Status
    if (!on) {
      h += `<button class="ragego" data-r="start" ${B.heavy ? 'disabled' : ''}>🔥 ${u('Kampfrausch starten', 'Enter Rage')} <small>${u('Bonusaktion', 'Bonus Action')}</small></button>`;
    } else {
      const round = R.round || 1;
      h += `<div class="ragebox"><div class="rtop"><b>🔥 ${u('Runde ', 'Round ')}${round}</b><small>${u('verlängern: Angriff · Rettungswurf erzwingen · Bonusaktion', 'extend: attack · force a save · Bonus Action')}</small></div>
        <div class="dur"><i style="width:${(Math.max(0, 100 - round)).toFixed(1)}%"></i></div>
        <div class="row"><button class="ragenext" data-r="next">✓ ${u('Verlängert · nächster Zug', 'Extended · next turn')}</button><button data-r="end">${u('Beenden', 'End')}</button></div>
        ${B.level >= 2 ? `<button class="reck${R.reck ? ' on' : ''}" data-r="reck" aria-pressed="${!!R.reck}">${R.reck
          ? `⚔ ${u('Rücksichtslos', 'Reckless')} ✓ <span class="reckwarn">⚠ ${u('Gegner im Vorteil', 'enemies have Advantage')}${B.ac ? ` · ${u('RK', 'AC')} ${B.ac}` : ''}</span>`
          : `⚔ ${u('Rücksichtsloser Angriff in diesem Zug', 'Reckless Attack this turn')}`}</button>` : ''}</div>`;
    }
    // Effekte als kurze Merkzettel, Einzelheiten aufklappbar
    const chips = [
      ['🛡', u('Hieb · Stich · Wucht', 'Slash · Pierce · Bludg.')],
      ['⚔', '+' + B.rageDmg + ' ' + u('Schaden', 'damage')],
      ['💪', u('Vorteil STÄ', 'Adv. STR') + ' (' + u('RW', 'save') + ' ' + W.sign(sv) + ')'],
      ['🚫', u('Keine Zauber/Konz.', 'No spells/conc.')]
    ];
    h += `<div class="chips${on ? '' : ' off'}">${chips.map(c => `<span><i>${c[0]}</i>${c[1]}</span>`).join('')}<button class="chipmore" data-r="rules" aria-expanded="${!!WILD.rageRules}">${WILD.rageRules ? u('weniger', 'less') : u('Regeln', 'rules')}</button></div>`;
    if (WILD.rageRules) {
      const li = [];
      li.push(`<b>${u('Resistenz', 'Resistance')}:</b> ${u('Hieb, Stich, Wucht', 'Slashing, Piercing, Bludgeoning')}${B.otherRes.length ? ` <span class="muted">(${u('immer', 'always')}: ${B.otherRes.map(x => esc(tr(x))).join(', ')})</span>` : ''}`);
      li.push(`<b>${u('Kampfrausch-Schaden', 'Rage Damage')}:</b> +${B.rageDmg} ${u('bei Angriffen mit Stärke (Waffe oder waffenlos)', 'on Strength attacks (weapon or unarmed)')}`);
      li.push(`<b>${u('Stärkevorteil', 'Strength Advantage')}:</b> ${u('Vorteil bei Stärkewürfen und Stärkerettungswürfen', 'Advantage on Strength checks and saving throws')}`);
      li.push(`<b>${u('Keine Zauber, keine Konzentration', 'No spells, no Concentration')}</b>${B.caster ? ' – ' + u('auch für Zauber aus anderen Klassen; laufende Konzentration endet.', 'also spells from other classes; ongoing Concentration ends.') : ''}`);
      if (B.level >= 2) li.push(`<b>${u('Rücksichtsloser Angriff', 'Reckless Attack')}:</b> ${u('Vorteil auf Stärke-Angriffe bis zu deinem nächsten Zug, Angriffe gegen dich ebenfalls im Vorteil.', 'Advantage on Strength attacks until your next turn; attacks against you also have Advantage.')}`);
      if (frenzy) li.push(`<b>${u('Raserei', 'Frenzy')}:</b> ${u('Mit Rücksichtslosem Angriff im Kampfrausch: erster Stärke-Treffer im Zug', 'With Reckless Attack while raging: first Strength hit on your turn deals')} +${W6} (${u('Typ der Waffe', 'weapon type')}).`);
      if (B.berserker && B.level >= 6) li.push(`<b>${u('Geistloser Kampfrausch', 'Mindless Rage')}:</b> ${u('Immun gegen Bezaubert und Verängstigt.', 'Immune to Charmed and Frightened.')}`);
      li.push(`<b>${u('Dauer', 'Duration')}:</b> ${u('bis zum Ende deines nächsten Zuges, verlängerbar bis 10 Minuten; endet bei schwerer Rüstung oder Kampfunfähigkeit.', 'until the end of your next turn, extendable up to 10 minutes; ends with heavy armor or Incapacitated.')}`);
      h += `<ul class="ragelist">${li.map(x => '<li>' + x + '</li>').join('')}</ul>`;
    }
    // Reiter: Angriffe | Fertigkeiten
    const tab = WILD.rtabSel || 'atk';
    if (B.level >= 3) h += `<div class="tabs rtabs${on && R.reck ? ' nostick' : ''}" role="tablist"><button role="tab" data-rt="atk" aria-selected="${tab === 'atk'}">${u('Angriffe', 'Attacks')}</button><button role="tab" data-rt="pk" aria-selected="${tab === 'pk'}">${u('Urwissen', 'Primal Knowledge')}</button></div>`;
    if (tab === 'atk' || B.level < 3) {
      const atks = W.barbAttacks(d, B);
      h += '<div class="atks">';
      for (const a of atks) {
        const raged = on && a.str;
        const m = a.mod + (raged ? B.rageDmg : 0);
        const dmg = a.dice ? a.dice + (m ? (m > 0 ? '+' : '−') + Math.abs(m) : '') : String(Math.max(1, m));
        const ready = a.str && frenzy && on && R.reck && !R.fused;
        h += `<div class="atk"><b>${esc(tr(a.name))}</b><span class="hit">${W.sign(a.hit)}${on && R.reck && a.str ? ` <small class="adv">${u('Vorteil', 'Adv.')}</small>` : ''}</span>
          <span class="dmg${raged ? ' raged' : ''}">${dmg}${a.type ? ` <span class="dt">${esc(a.type)}</span>` : ''}</span>
          ${a.extra.length ? `<span class="ex">${a.extra.map(x => `<small title="${esc(x.note)}">+${x.dice} ${esc(x.type)}${x.note ? '*' : ''}</small>`).join(' ')}</span>` : ''}
          ${ready ? `<div class="frzline"><span>🔥 <b>+${W6}${a.type ? ' ' + esc(a.type) : ''}</b> ${u('Raserei', 'Frenzy')}</span><button class="mini" data-r="fused">${u('Getroffen', 'Hit')}</button></div>` : ''}</div>`;
      }
      h += `</div><p class="hint">${on ? u('Orange: inklusive Kampfrausch-Schaden.', 'Orange: includes Rage Damage.') + (frenzy && R.reck && R.fused ? ' ' + u('Raserei in diesem Zug verwendet.', 'Frenzy used this turn.') : '')
        : u('Ohne Kampfrausch. D&amp;D Beyond zeigt den Kampfrausch-Schaden auf dem Bogen immer mit an.', 'Without Rage. D&amp;D Beyond always includes Rage Damage on the sheet.')}${atks.some(a => a.extra.some(x => x.note)) ? ' ' + u('* nur unter Bedingung.', '* conditional.') : ''}</p>`;
    } else {
      const keys = [3, 17, 5, 15, 14];
      h += `<div class="pk">`;
      for (const id of keys) {
        const prof = Math.floor(B.pb * (B.skillMult[id] || 0));
        const norm = B.mods[W.SKILLS[id][1]] + prof, str = B.mods[0] + prof;
        // im Kampfrausch: der Wert, den du würfelst (Stärke, wenn sie besser ist); sonst der normale Wert
        const useStr = on && str > norm;
        const val = useStr ? str : norm;
        const abil = W.abil()[useStr ? 0 : W.SKILLS[id][1]];
        const note = on ? (useStr ? u('statt ', 'instead of ') + W.abil()[W.SKILLS[id][1]] + ' ' + W.sign(norm) : '')
          : (str > norm ? u('im Kampfrausch ', 'raging ') + W.abil()[0] + ' ' + W.sign(str) : '');
        h += `<div class="${useStr ? 'better' : ''}"><b>${W.skill(id)}</b><span class="v">${W.sign(val)}</span><span class="a">${abil}</span>${note ? `<small>${note}</small>` : ''}</div>`;
      }
      h += `</div><p class="hint">${on ? u('Im Kampfrausch darfst du diese Fertigkeiten mit Stärke würfeln.', 'While raging you can roll these skills with Strength.') : u('Mit Stärke nur im Kampfrausch.', 'Strength only while raging.')}</p>`;
    }
    h += `<div class="row small restrow"><button data-u="sync">${u('Von D&amp;D Beyond laden', 'Reload from D&amp;D Beyond')}</button></div>`;
    return h;
  }

  // ---------- Kleriker-Menü: Göttliche Macht und Zauber nach Heilung, Schaden, Unterstützung, Weiteres ----------
  const CL_TABS = [['heal', '💚', ['Heilung', 'Healing']], ['dmg', '💥', ['Schaden', 'Damage']], ['buff', '🛡', ['Unterstützung', 'Support']], ['misc', '📜', ['Weiteres', 'Other']]];
  function freeUsed(f, st) { const loc = (st.fsp || {})[f.id]; return loc === undefined ? f.used : loc; }
  function slotsHtml(d, st) {
    const max = W.slotsMax(d);
    if (!max.length) return '';
    return `<div class="slots">` + max.map((n, i) => {
      const l = i + 1, used = Math.min(n, slotUsed(d, st, l));
      return `<div class="slot"><small>${u(l + '. Grad', 'Level ' + l)}</small><span>${Array.from({ length: n }, (_, k) => {
        const on = k < n - used;
        return `<button class="pip slotpip${on ? ' on' : ''}" ${on ? `data-cast="${l}"` : `data-slotback="${l}"`} aria-label="${on ? u('Zauberplatz verbrauchen', 'Spend slot') : u('Zauberplatz zurück', 'Regain slot')}"><i></i></button>`;
      }).join('')}</span></div>`;
    }).join('') + '</div>';
  }
  const calcText = r => W.dice(r.dice.join(' + ')) + (r.flat ? (r.dice.length ? ' + ' : '') + r.flat : '') || '0';
  function calcParts(r, abil) {
    const name = { '': u('fest', 'fixed'), mod: abil, life: u('Jünger des Lebens (2 + Grad)', 'Disciple of Life (2 + level)'), potent: u('Machtvolles Zaubern', 'Potent Spellcasting') };
    return [W.dice(r.dice.join(' + '))].filter(Boolean).concat(r.parts.map(([v, k]) => v + ' ' + name[k])).join(' + ');
  }

  // Zauber nach Heilung, Schaden, Unterstützung und Weiteres (Kleriker, Paladin); o: { abil: Zauberattribut 1–6, life, potent }
  function spellSection(d, st, o) {
    const B = W.basics(d);
    const all = W.spellList(d, WILD.dom, true);
    WILD.clSpells = all;
    const maxSlot = W.slotsMax(d).length;
    const by = k => all.filter(s => W.spellCat(s.definition) === k);
    // gewählter Reiter, sonst der erste mit Zaubern
    const tab = WILD.clTab && by(WILD.clTab).length ? WILD.clTab : (CL_TABS.find(([k]) => by(k).length) || CL_TABS[0])[0];
    let h = `<h3>📖 ${u('Zauber', 'Spells')}</h3>${slotsHtml(d, st)}
      <div class="tabs cltabs" role="tablist">${CL_TABS.map(([k, ic, l]) => `<button role="tab" data-cltab="${k}" aria-selected="${tab === k}">${ic} ${u(l[0], l[1])} <small>${by(k).length}</small></button>`).join('')}</div>`;
    const list = by(tab);
    if (!list.length) h += `<p class="muted">${u('Keine Zauber in dieser Gruppe.', 'No spells in this group.')}</p>`;
    for (const sp of list) {
      const def = sp.definition, id = 's' + (def.id || def.name), open = WILD.spView === id;
      const abil = sp.spellCastingAbilityId || o.abil;
      const am = B.mods[abil - 1], dc = 8 + B.pb + am, atk = B.pb + am;
      const free = sp.limitedUse && !sp.usesSpellSlot;
      const ctx = { mod: am, level: (d.classes || []).reduce((a, c) => a + c.level, 0), life: o.life && W.spellCat(def) === 'heal', potent: o.potent, slot: !free };
      const lv = def.level ? u(def.level + '. Grad', 'Level ' + def.level) : u('Zaubertrick', 'Cantrip');
      const hit = def.requiresSavingThrow && def.saveDcAbilityId ? W.abil()[def.saveDcAbilityId - 1] + '-' + u('RW', 'save') + ' ' + u('SG ', 'DC ') + dc : def.requiresAttackRoll ? u('Angriff ', 'Attack ') + W.sign(atk) : '';
      const flags = [def.concentration ? u('K', 'C') : '', def.ritual ? u('R', 'R') : '', (def.activation || {}).activationType === 3 ? u('Bonusaktion', 'Bonus Action') : (def.activation || {}).activationType === 4 ? u('Reaktion', 'Reaction') : ''].filter(Boolean);
      const base = W.spellCalc(def, def.level || 0, ctx);
      const val = base.map(r => `<b>${calcText(r)}</b>${r.heal ? '' : ' ' + W.dmgType(r.type)}`).join(' + ');
      let body = '';
      if (open) {
        const grades = def.level && !free ? Array.from({ length: Math.max(0, maxSlot - def.level + 1) }, (_, i) => def.level + i) : [];
        const rows = grades.length ? grades.map(L => {
          const rs = W.spellCalc(def, L, ctx), n = W.slotsMax(d)[L - 1] || 0, left = n - Math.min(n, slotUsed(d, st, L));
          return `<div class="grade"><button data-cast="${L}" data-spid="${esc(id)}" ${left ? '' : 'disabled'}>${u(L + '. Grad', 'Level ' + L)} <small>(${left})</small></button>
            <span>${rs.length ? rs.map(r => `<b>${calcText(r)}</b> <small>Ø ${Math.floor(r.avg)}</small>`).join(' + ') : u('wirken', 'cast')}</span></div>`;
        }).join('') : '';
        const parts = base.filter(r => r.parts.length || r.dice.length).map(r => calcParts(r, W.abil()[abil - 1])).join(' · ');
        body = `<div class="sheet"><p class="meta">${spellMeta(def).join(' · ')}</p>${rows ? `<div class="grades">${rows}</div>` : ''}
          ${parts ? `<p class="hint">${u('Zusammengesetzt', 'Made up of')} (${lv}): ${parts}${ctx.life && def.level && (def.duration || {}).durationType !== 'Instantaneous' && base.some(r => r.heal && r.dice.length) ? '. ' + u(`Jünger des Lebens: +${2 + def.level} (2 + Grad) nur bei der Heilung in dem Zug, in dem du den Zauber wirkst.`, `Disciple of Life: +${2 + def.level} (2 + level) only for healing on the turn you cast the spell.`) : ''}${ctx.life && def.level && (def.duration || {}).durationType === 'Instantaneous' && base.some(r => r.heal && r.dice.length) ? '. ' + u('Jünger des Lebens gilt für jede geheilte Kreatur, aber nur in dem Zug, in dem du den Zauber wirkst.', 'Disciple of Life applies to each creature healed, but only on the turn you cast the spell.') : ''}</p>` : ''}
          ${def.description ? `<div class="rt">${richText(def.description)}</div>` : ''}</div>`;
      }
      let freeH = '';
      if (free) {
        const f = W.freeSpells(d).find(x => x.id === 'f' + (def.id || def.name));
        if (f) {
          const left = f.max - freeUsed(f, st);
          freeH = `<span class="free">${u('frei', 'free')} ${Array.from({ length: f.max }, (_, i) => `<button class="pip respip${i < left ? ' on' : ''}" data-fsp="${esc(f.id)}" data-rd="${i < left ? 1 : -1}" aria-label="${i < left ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`).join('')}</span>`;
        }
      }
      h += `<div class="card spell clspell${sp.unprep ? ' unprep' : ''}"><button class="cardhead" data-sp="${esc(id)}" aria-expanded="${open}"><b>${esc(tr(def.name))}</b>
        <span>${[lv, hit].concat(flags, sp.unprep ? [u('nicht vorbereitet', 'not prepared')] : []).filter(Boolean).join(' · ')}</span>${val ? `<span class="clval">${val}${def.level && base.length && !free ? ` <small>(${u('mit ' + def.level + '. Grad', 'at level ' + def.level)})</small>` : ''}</span>` : ''}</button>${freeH}${body}</div>`;
    }
    return h;
  }

  function clerRender(d, st) {
    const C = W.cleric(d);
    const B = W.basics(d);
    const cls = (d.classes || []).map(c => tr(c.definition.name) + ' ' + c.level + (c.subclassDefinition ? ' · ' + tr(c.subclassDefinition.name) : '')).join(' / ');
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(cls)}</small></div><div class="dcbox"><small>${u('Zauber-SG', 'Spell DC')}</small><b>${C.dc}</b><small>${u('Angriff', 'Attack')} ${W.sign(C.atk)}</small></div></div>${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}`;
    if (st.conc) {
      h += concBox(st, W.druid(d));
      if (!st.concCheck) h += `<div class="row small concdmg"><input id="ccdmg" type="number" inputmode="numeric" min="0" placeholder="${u('Schaden', 'Damage')}" aria-label="${u('Erlittener Schaden', 'Damage taken')}"><button data-conchk>${u('Schaden genommen', 'Took damage')}</button></div>`;
    }

    // Göttliche Macht
    if (C.cd) {
      const used = resUsed(C.cd, st), left = C.cd.max - used;
      h += `<h3>✨ ${u('Göttliche Macht', 'Channel Divinity')} <small>${left} / ${C.cd.max}${C.is2024 ? ' · ' + u('kurze Rast: +1, lange Rast: alle', 'Short Rest: +1, Long Rest: all') : ''}</small></h3>
        <div class="respips cdpips">${Array.from({ length: C.cd.max }, (_, i) => {
          const on = i < left;
          return `<button class="pip respip${on ? ' on' : ''}" data-res="${C.cd.id}" data-rd="${on ? 1 : -1}" aria-label="${on ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`;
        }).join('')}</div>`;
      const fx = [];
      const dmgT = u('gleißend oder nekrotisch', 'radiant or necrotic');
      for (const o of C.opts.length ? C.opts : ['Divine Spark', 'Turn Undead']) {
        const k = o.toLowerCase();
        if (k === 'sear undead') continue; // gehört zu Untote vertreiben
        if (k === 'divine spark') fx.push([u('Göttlicher Funke', 'Divine Spark'), `<b>${W.dice(C.spark + 'd8')} + ${C.wis}</b> <small>(Ø ${Math.floor(C.spark * 4.5 + C.wis)})</small>`,
          u(`Heilt eine Kreatur in ${ft(30)}, oder: ${u('KON', 'CON')}-Rettungswurf SG ${C.dc}, Schaden ${dmgT}, halb bei Erfolg.`, `Heals a creature within ${ft(30)}, or: CON save DC ${C.dc}, ${dmgT} damage, half on success.`), o]);
        else if (k === 'turn undead') fx.push([u('Untote vertreiben', 'Turn Undead'), `<b>${u('WEI', 'WIS')}-${u('RW', 'save')} ${u('SG', 'DC')} ${C.dc}</b>`,
          u(`Untote deiner Wahl in ${ft(30)}: bei Misserfolg 1 Minute verängstigt und kampfunfähig.`, `Undead of your choice within ${ft(30)}: on a failed save Frightened and Incapacitated for 1 minute.`) +
          (C.sear ? ' ' + u(`Untote versengen: jeder, der scheitert, erleidet <b>${W.dice(C.sear + 'd8')}</b> gleißenden Schaden (Ø ${Math.floor(C.sear * 4.5)}).`, `Sear Undead: each one that fails takes <b>${C.sear}d8</b> radiant damage (avg ${Math.floor(C.sear * 4.5)}).`) : ''), o]);
        else if (k === 'preserve life') fx.push([u('Leben bewahren', 'Preserve Life'), `<b>${5 * C.level} ${u('TP', 'HP')}</b>`,
          u(`Auf angeschlagene Kreaturen in ${ft(30)} verteilen (auch dich), je höchstens bis zur Hälfte ihrer maximalen TP.`, `Divide among Bloodied creatures within ${ft(30)} (you included), each up to half its Hit Point maximum.`), o]);
        else if (k === 'radiance of the dawn') fx.push([u('Strahlen der Morgendämmerung', 'Radiance of the Dawn'), `<b>${W.dice('2d10')} + ${C.level}</b>`,
          u(`Kreaturen deiner Wahl in ${ft(30)}: KON-Rettungswurf SG ${C.dc}, gleißender Schaden, halb bei Erfolg.`, `Creatures of your choice within ${ft(30)}: CON save DC ${C.dc}, radiant damage, half on success.`), o]);
        else if (k === 'guided strike') fx.push([u('Gelenkter Schlag', 'Guided Strike'), '<b>+10</b>', u(`Auf einen Angriffswurf, deinen oder den eines Verbündeten in ${ft(30)}.`, `To an attack roll, yours or an ally's within ${ft(30)}.`), o]);
        else fx.push([tr(o), '', u('Beschreibung auf dem Bogen.', 'See the sheet for details.'), o]);
      }
      h += '<div class="cdlist">' + fx.map(([n, val, txt, key]) => `<div class="card cdfx"><div class="cdhead"><b>${esc(n)}</b>${val ? `<span>${val}</span>` : ''}</div><p>${txt}</p>
        <button class="cduse" data-cdo="${esc(key)}" ${left ? '' : 'disabled'} aria-label="${esc(n)}: ${u('einsetzen, 1 Anwendung', 'use, 1 use')}">${u('Einsetzen', 'Use')}</button></div>`).join('') + '</div>';
    }
    if (C.strike) h += `<p class="note">⚔️ ${u('Göttlicher Schlag', 'Divine Strike')}: ${u('einmal pro Zug bei einem Waffentreffer', 'once per turn on a weapon hit')} <b>+${W.dice(C.strike + 'd8')}</b> ${u('gleißend oder nekrotisch', 'radiant or necrotic')}.</p>`;
    if (C.potent) h += `<p class="note">✨ ${u('Machtvolles Zaubern', 'Potent Spellcasting')}: ${u('Weisheit', 'Wisdom')} (+${C.wis}) ${u('ist beim Schaden der Zaubertricks schon eingerechnet.', 'is already added to cantrip damage.')}</p>`;
    if (C.intervention) h += `<p class="note">🙏 ${u('Göttliches Eingreifen: einmal pro langer Rast einen Klerikerzauber bis Grad 5 ohne Zauberplatz wirken.', 'Divine Intervention: once per Long Rest, cast a Cleric spell of level 5 or lower without a spell slot.')}</p>`;

    h += spellSection(d, st, { abil: 5, life: C.life, potent: C.potent });
    h += `<p class="hint">${u('Zauber antippen: Werte je Grad, Wirken verbraucht einen Zauberplatz. K = Konzentration, R = Ritual.', 'Tap a spell: values per level; casting spends a spell slot. C = Concentration, R = Ritual.')}</p>
      <div class="row small restrow"><button data-u="sync">${u('Von D&amp;D Beyond laden', 'Reload from D&amp;D Beyond')}</button></div>`;
    return h;
  }
  // ---------- Paladin-Menü: Handauflegen, Göttlicher Schlag, Göttliche Macht, Auren, Zauber ----------
  function palRender(d, st) {
    const P = W.paladin(d);
    const cls = (d.classes || []).map(c => tr(c.definition.name) + ' ' + c.level + (c.subclassDefinition ? ' · ' + tr(c.subclassDefinition.name) : '')).join(' / ');
    const raging = P.barb && st.rage && st.rage.on;
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(cls)}</small></div><div class="dcbox"><small>${u('Zauber-SG', 'Spell DC')}</small><b>${P.dc}</b><small>${u('Angriff', 'Attack')} ${W.sign(P.atk)}</small></div></div>${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}`;
    if (raging) h += `<p class="warn">🔥 ${u('Im Kampfrausch kannst du keine Zauber wirken, also auch keinen Göttlichen Schlag. Handauflegen geht.', 'While raging you can’t cast spells, so no Divine Smite either. Lay on Hands still works.')}</p>`;
    if (st.conc) h += concBox(st, W.druid(d)) + (st.concCheck ? '' : `<div class="row small concdmg"><input id="ccdmg" type="number" inputmode="numeric" min="0" placeholder="${u('Schaden', 'Damage')}" aria-label="${u('Erlittener Schaden', 'Damage taken')}"><button data-conchk>${u('Schaden genommen', 'Took damage')}</button></div>`);

    // Handauflegen
    if (P.loh) {
      const used = resUsed(P.loh, st), left = P.loh.max - used;
      h += `<h3>🤲 ${u('Handauflegen', 'Lay on Hands')} <small>${u('Bonusaktion · lange Rast', 'Bonus Action · Long Rest')}</small></h3>
        <div class="loh"><div class="lohpool"><b>${left}</b><small>/ ${P.loh.max} ${u('TP im Vorrat', 'HP in pool')}</small></div>
        <div class="lohctl"><input id="lohn" type="number" inputmode="numeric" min="1" max="${left}" value="${Math.min(left, WILD.lohN || 5) || ''}" aria-label="${u('Trefferpunkte', 'Hit points')}">
          <button data-loh="heal" ${left ? '' : 'disabled'}>${u('Heilen', 'Heal')}</button></div>
        <div class="row small lohq">${[1, 5, 10].filter(n => n <= P.loh.max).map(n => `<button data-lohq="${n}">${n}</button>`).join('')}<button data-lohq="${left}">${u('Alles', 'All')}</button>
          <button data-loh="poison" ${left >= 5 ? '' : 'disabled'}>☠ ${u('Vergiftung heilen (5)', 'Cure poison (5)')}</button></div></div>`;
    }

    // Göttlicher Schlag
    if (P.smiteDef) {
      const max = W.slotsMax(d);
      const freeUsed = !!st.freeSmite;
      const sid = 's' + (P.smiteDef.id || P.smiteDef.name);
      h += `<h3>⚡ ${u('Göttlicher Schlag', 'Divine Smite')} <small>${u('Bonusaktion direkt nach einem Treffer', 'Bonus Action right after a hit')}</small></h3>`;
      if (!P.smitePrepared) h += `<p class="muted">${u('Göttlicher Schlag ist nicht vorbereitet.', 'Divine Smite is not prepared.')}</p>`;
      h += '<div class="grades smite">' + max.map((n, i) => {
        const L = i + 1, left = n - Math.min(n, slotUsed(d, st, L));
        const dice = 1 + L; // 2W8 auf Grad 1, +1W8 je Grad
        return `<div class="grade"><button data-cast="${L}" data-spid="${esc(sid)}" ${left && !raging ? '' : 'disabled'}>${u(L + '. Grad', 'Level ' + L)} <small>(${left})</small></button>
          <span><b>${W.dice(dice + 'd8')}</b> ${u('gleißend', 'radiant')} <small>Ø ${Math.floor(dice * 4.5)} · ${u('gegen Unhold/Untote', 'vs Fiend/Undead')} ${W.dice((dice + 1) + 'd8')}</small></span></div>`;
      }).join('') + '</div>';
      if (P.freeSmite) h += `<div class="row small"><button class="cduse" data-freesmite ${freeUsed || raging ? 'disabled' : ''}>${freeUsed ? u('Freier Schlag verbraucht', 'Free smite used') : u('Ohne Zauberplatz (1× pro langer Rast): ', 'Without a slot (1× per Long Rest): ') + W.dice('2d8')}</button></div>`;
      h += `<p class="hint">${u('Kritischer Treffer: die Würfel des Schlags verdoppeln. Der Zauberplatz wird beim Antippen verbraucht.', 'Critical hit: double the smite dice. Tapping spends the spell slot.')}</p>`;
    }
    if (P.radiant) h += `<p class="note">✨ ${u('Gleißende Schläge: jeder Treffer mit einer Nahkampfwaffe oder einem waffenlosen Schlag macht', 'Radiant Strikes: every hit with a melee weapon or an Unarmed Strike deals')} <b>+${W.dice('1d8')}</b> ${u('gleißenden Schaden.', 'radiant damage.')}</p>`;

    // Göttliche Macht
    if (P.cd) {
      const used = resUsed(P.cd, st), left = P.cd.max - used;
      h += `<h3>✨ ${u('Göttliche Macht', 'Channel Divinity')} <small>${left} / ${P.cd.max} · ${u('kurze Rast: +1, lange Rast: alle', 'Short Rest: +1, Long Rest: all')}</small></h3>
        <div class="respips cdpips">${Array.from({ length: P.cd.max }, (_, i) => `<button class="pip respip${i < left ? ' on' : ''}" data-res="${P.cd.id}" data-rd="${i < left ? 1 : -1}" aria-label="${i < left ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`).join('')}</div>`;
      const fx = [];
      for (const o of P.opts) {
        const k = o.toLowerCase();
        if (k === 'divine sense') fx.push([u('Göttliches Gespür', 'Divine Sense'), '', u(`Bonusaktion: 10 Minuten lang spürst du Himmlische, Unholde und Untote in ${ft(60)}.`, `Bonus Action: for 10 minutes you sense Celestials, Fiends and Undead within ${ft(60)}.`), o]);
        else if (k === 'sacred weapon') fx.push([u('Heilige Waffe', 'Sacred Weapon'), `<b>+${Math.max(1, P.cha)}</b> ${u('auf Angriffe', 'to attacks')}`, u('10 Minuten: Charismamodifikator auf Angriffswürfe mit der Waffe, sie leuchtet; Schaden wahlweise gleißend.', '10 minutes: Charisma modifier to attack rolls with the weapon, which sheds light; damage can be radiant.'), o]);
        else if (k === 'vow of enmity') fx.push([u('Feindschaftsschwur', 'Vow of Enmity'), u('Vorteil', 'Advantage'), u(`1 Minute Vorteil auf Angriffswürfe gegen eine Kreatur in ${ft(30)}.`, `1 minute of Advantage on attack rolls against one creature within ${ft(30)}.`), o]);
        else if (k === 'abjure foes') fx.push([u('Feinde bannen', 'Abjure Foes'), `<b>${u('WEI', 'WIS')}-${u('RW', 'save')} ${u('SG', 'DC')} ${P.dc}</b>`, u(`Bis zu ${Math.max(1, P.cha)} Kreaturen in ${ft(60)}: bei Misserfolg 1 Minute verängstigt.`, `Up to ${Math.max(1, P.cha)} creatures within ${ft(60)}: Frightened for 1 minute on a failed save.`), o]);
        else fx.push([tr(o), '', u('Beschreibung auf dem Bogen.', 'See the sheet for details.'), o]);
      }
      h += '<div class="cdlist">' + fx.map(([n, val, txt, key]) => `<div class="card cdfx"><div class="cdhead"><b>${esc(n)}</b>${val ? `<span>${val}</span>` : ''}</div><p>${txt}</p>
        <button class="cduse" data-cdo="${esc(key)}" data-cdk="pal" ${left ? '' : 'disabled'} aria-label="${esc(n)}: ${u('einsetzen, 1 Anwendung', 'use, 1 use')}">${u('Einsetzen', 'Use')}</button></div>`).join('') + '</div>';
    }

    // Auren
    if (P.aura) h += `<h3>🛡 ${u('Auren', 'Auras')}</h3><p class="note">${u('Aura des Schutzes', 'Aura of Protection')} (${ft(P.aura.radius)}): ${u('du und Verbündete', 'you and allies')} <b>+${P.aura.bonus}</b> ${u('auf Rettungswürfe', 'to saving throws')}.${P.courage ? ' ' + u('Aura des Mutes: immun gegen Verängstigt.', 'Aura of Courage: immune to Frightened.') : ''}</p>`;

    h += spellSection(d, st, { abil: 6 });
    h += `<div class="row small restrow"><button data-u="sync">${u('Von D&amp;D Beyond laden', 'Reload from D&amp;D Beyond')}</button></div>`;
    return h;
  }
  // ---------- Schurken-Menü: Hinterhältiger Angriff mit Prüfliste, Ruhiges Zielen, Raffinierter Schlag ----------
  function rogState(st) { return Object.assign({ turn: 1, used: false, adv: false, ally: false, dis: false, aim: false, cs: [] }, st.rog); }
  function rogRender(d, st) {
    const S = W.rogue(d), s = rogState(st);
    const cls = (d.classes || []).map(c => tr(c.definition.name) + ' ' + c.level + (c.subclassDefinition ? ' · ' + tr(c.subclassDefinition.name) : '')).join(' / ');
    const ok = W.sneakOk(s);
    const cost = S.strikes.filter(x => s.cs.includes(x[0])).reduce((a, x) => a + x[1], 0);
    const left = Math.max(0, S.dice - cost);
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(cls)}</small></div><div class="dcbox"><small>${u('Hinterhältig', 'Sneak Attack')}</small><b>${W.dice(S.dice + 'd6')}</b>${S.maxStrikes ? `<small>${u('SG', 'DC')} ${S.dc}</small>` : ''}</div></div>${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}`;
    h += `<div class="turnbar"><span>${u('Zug', 'Turn')} <b>${s.turn}</b></span><button data-rg="next">${u('Nächster Zug', 'Next turn')} ▶</button></div>`;
    h += `<div class="sneak ${s.used ? 'done' : ok ? 'ok' : 'no'}">${s.used ? u('✓ Hinterhältiger Angriff in diesem Zug genutzt', '✓ Sneak Attack used this turn') : ok ? u('Hinterhältiger Angriff möglich', 'Sneak Attack possible') : u('Hinterhältiger Angriff noch nicht möglich', 'Sneak Attack not possible yet')}</div>`;
    const tog = (k, label, sub) => `<button class="chk${s[k] ? ' on' : ''}" data-rg="${k}" aria-pressed="${!!s[k]}"><i>${s[k] ? '✓' : ''}</i><span>${label}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
    h += '<div class="chks">' + tog('adv', u('Vorteil auf den Angriff', 'Advantage on the attack')) +
      tog('ally', u('Verbündeter neben dem Ziel', 'Ally next to the target'), u(`höchstens ${ft(5)} entfernt, nicht kampfunfähig`, `within ${ft(5)}, not Incapacitated`)) +
      tog('dis', u('Nachteil auf den Angriff', 'Disadvantage on the attack'), u('hebt Vorteil auf und sperrt den Verbündeten-Weg', 'cancels Advantage and blocks the ally route')) +
      (S.aim ? tog('aim', u('Ruhiges Zielen', 'Steady Aim'), u('Bonusaktion, nur ohne Bewegung in diesem Zug; Geschwindigkeit danach 0', 'Bonus Action, only if you haven’t moved this turn; Speed 0 afterwards')) : '') + '</div>';
    if (S.assassin) h += `<p class="note">🗡 ${u('Meucheln: in der ersten Runde Vorteil gegen Kreaturen, die noch nicht am Zug waren; trifft dein Hinterhältiger Angriff, +' + S.level + ' Schaden.', 'Assassinate: in the first round Advantage against creatures that haven’t taken a turn; if your Sneak Attack hits, +' + S.level + ' damage.')}</p>`;

    // Raffinierter Schlag
    if (S.maxStrikes) {
      h += `<h3>🎯 ${u('Raffinierter Schlag', 'Cunning Strike')} <small>${u('bis zu', 'up to')} ${S.maxStrikes} · ${u('SG', 'DC')} ${S.dc}</small></h3><div class="cslist">` + S.strikes.map(([k, c, n, sv, txt]) => {
        const on = s.cs.includes(k), can = on || (s.cs.length < S.maxStrikes && c <= left);
        return `<button class="cs${on ? ' on' : ''}" data-cs="${k}" ${can ? '' : 'disabled'} aria-pressed="${on}"><b>${u(n[0], n[1])}</b> <small>−${W.dice(c + 'd6')}${sv ? ' · ' + u(sv[0], sv[1]) + '-' + u('RW', 'save') + ' ' + u('SG', 'DC') + ' ' + S.dc : ''}</small><span>${u(txt[0], txt[1])}</span></button>`;
      }).join('') + '</div>';
    }

    // Waffen
    h += `<h3>⚔️ ${u('Angriffe', 'Attacks')}</h3><div class="rgatk">`;
    for (const a of S.attacks) {
      const can = a.finesse || a.ranged;
      const sn = left ? W.dice(left + 'd6') : '';
      const [wc, wv] = String(a.dice).split(/[Wd]/).map(Number);
      const avg = (wc || 0) * ((wv || 0) + 1) / 2 + a.mod + (can ? left * 3.5 : 0);
      h += `<div class="card rga${can ? '' : ' bad'}"><div class="cdhead"><b>${esc(tr(a.name))}</b><span>${u('Angriff', 'Attack')} ${W.sign(a.hit)}</span></div>
        <p><b>${a.dice} ${a.mod ? (a.mod > 0 ? '+ ' : '− ') + Math.abs(a.mod) : ''}${can && sn ? ' + ' + sn : ''}</b> ${a.type} <small>Ø ${Math.floor(avg)}</small>${a.extra.map(x => ` <small>+ ${x.dice} ${x.type}</small>`).join('')}</p>
        ${can ? `<button class="cduse" data-rg="hit" ${ok ? '' : 'disabled'}>${u('Treffer mit Hinterhältigem Angriff', 'Hit with Sneak Attack')}</button>` : `<p class="muted">${u('Keine Finesse- oder Fernkampfwaffe: kein Hinterhältiger Angriff.', 'Not a Finesse or Ranged weapon: no Sneak Attack.')}</p>`}</div>`;
    }
    h += `</div><p class="hint">${u('Einmal pro Zug. Kritischer Treffer: auch die Würfel des Hinterhältigen Angriffs verdoppeln. „Nächster Zug“ setzt alles zurück.', 'Once per turn. Critical hit: double the Sneak Attack dice too. “Next turn” resets everything.')}</p>`;
    return h;
  }
  // ---------- Merkmale-Menü: Volk und Talente mit fertigen Werten, Anwendungen und Knöpfen ----------
  function featRender(d, st) {
    const T = W.traits(d);
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${esc(T.race ? W.species(T.race) + ' · ' : '')}${u('Übungsbonus', 'Proficiency Bonus')} +${T.pb}</small></div></div>${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}`;
    const card = t => {
      const r = t.res;
      const used = r ? resUsed(r, st) : 0, left = r ? r.max - used : 0;
      const pips = r ? `<span class="respips">${Array.from({ length: r.max }, (_, i) => `<button class="pip respip${i < left ? ' on' : ''}" data-res="${r.id}" data-rd="${i < left ? 1 : -1}" aria-label="${i < left ? u('verbrauchen', 'spend') : u('zurück', 'regain')}"><i></i></button>`).join('')}</span>` : '';
      const reset = r ? (r.reset === 1 ? u('kurze Rast', 'Short Rest') : r.reset === 2 ? u('lange Rast', 'Long Rest') : '') : '';
      const txt = t.txt ? u(t.txt[0], t.txt[1]) : '';
      return `<div class="card trait${t.known ? '' : ' unknown'}"><div class="cdhead"><b>${esc(tr(t.name))}</b>${t.val ? `<span><b>${esc(u(t.val[0], t.val[1]))}</b></span>` : ''}</div>
        ${r ? `<div class="trres">${pips}<small>${left} / ${r.max}${reset ? ' · ' + reset : ''}</small></div>` : ''}
        ${txt ? `<p>${txt}</p>` : t.snippet ? `<div class="rt small">${richText(t.snippet)}</div>` : ''}
        ${t.act.length && r ? `<div class="row small tract">${t.act.map(([k, l]) => `<button class="cduse" data-tr="${k}" data-trid="${r.id}" ${left ? '' : 'disabled'}>${esc(u(l[0], l[1]))}</button>`).join('')}</div>` : ''}</div>`;
    };
    const race = T.list.filter(t => t.kind === 'race'), feats = T.list.filter(t => t.kind === 'feat');
    const main = x => x.filter(t => t.known || t.res), rest = x => x.filter(t => !t.known && !t.res);
    if (race.length) h += `<h3>🧬 ${u('Volk', 'Species')}${T.race ? ': ' + esc(W.species(T.race)) : ''}</h3>` + main(race).map(card).join('') +
      (rest(race).length ? `<div class="trpass">${rest(race).map(t => `<p><b>${esc(tr(t.name))}.</b> ${t.snippet ? richText(t.snippet).replace(/<\/?(p|div)[^>]*>/g, ' ') : ''}</p>`).join('')}</div>` : '');
    if (feats.length) h += `<h3>🍀 ${u('Talente', 'Feats')}</h3>` + main(feats).map(card).join('') +
      (rest(feats).length ? `<details class="trmore"><summary>${u('Weitere Talente', 'More feats')} (${rest(feats).length})</summary>${rest(feats).map(card).join('')}</details>` : '');
    if (!T.list.length) h += `<p class="muted">${u('Keine Merkmale aus Volk oder Talenten gefunden.', 'No species traits or feats found.')}</p>`;
    h += `<p class="hint">${u('Anwendungen werden mit D&amp;D Beyond synchronisiert, wenn der Schalter an ist. Kurztexte unbekannter Merkmale stammen von D&amp;D Beyond.', 'Uses are synced with D&amp;D Beyond when the switch is on. Short texts of unknown traits come from D&amp;D Beyond.')}</p>`;
    return h;
  }
  function wildRender() {
    const d = WILD.data;
    const root = WILD.root;
    wildLabels();
    const body = root.getElementById('body');
    if (!d) { body.innerHTML = '<p class="muted">' + u('Lade Charakter …', 'Loading character …') + '</p>'; return; }
    if (WILD.mode === 'comp') {
      const cst = wstate();
      body.innerHTML = settingsHtml() + `${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}` + compRender(d, cst);
      return;
    }
    if (WILD.mode === 'rage') { body.innerHTML = rageRender(d, wstate()); return; }
    if (WILD.mode === 'atk') { body.innerHTML = atkRender(d, wstate()); return; }
    if (WILD.mode === 'res') { body.innerHTML = resRender(d, wstate()); return; }
    if (WILD.mode === 'cler') { body.innerHTML = clerRender(d, wstate()); return; }
    if (WILD.mode === 'pal') { body.innerHTML = palRender(d, wstate()); return; }
    if (WILD.mode === 'rog') { body.innerHTML = rogRender(d, wstate()); return; }
    if (WILD.mode === 'feat') { body.innerHTML = featRender(d, wstate()); return; }
    const dr = W.druid(d);
    const forms = W.forms(d);
    const st = wstate();
    if ((st.used === undefined || (cfg.sync && !WILD.busy && !WILD.keepLocal)) && dr.uses) st.used = dr.uses.used;
    const maxUses = dr.uses ? dr.uses.max : 0;
    const act = forms.find(b => b.id === st.active);
    const pips = Array.from({ length: maxUses }, (_, i) => {
      const on = i < maxUses - (st.used || 0);
      return `<button class="pip${on ? ' on' : ''}" data-pip="${on ? 'use' : 'back'}" aria-label="${on ? u('Anwendung verbrauchen', 'Spend a use') : u('Anwendung zurück', 'Regain a use')}"><i></i></button>`;
    }).join('');
    let h = `<div class="head"><div><b>${esc(d.name)}</b><small>${u('Druide', 'Druid')} ${dr.level}${dr.sub ? ' · ' + esc(tr(dr.sub)) : ''} · ${u('Regeln ', 'Rules ')}${dr.is2024 ? '2024' : '2014'}</small></div>
      <div class="uses"><small>${u('Anwendungen', 'Uses')}</small><span>${pips}</span></div></div>
      <div class="row small"><button data-u="sync">${u('Von D&amp;D Beyond laden', 'Reload from D&amp;D Beyond')}</button></div>
      ${restHtml()}${settingsHtml()}
      ${WILD.msg && WILD.msg.cls === 'warn' ? `<p class="warn">${WILD.msg.text}</p>` : ''}
      ${st.conc && !act ? concBox(st, dr, null) : ''}`;
    if (act) {
      // TP-Balken: echte TP (ohne Synchronisierung inkl. noch offener Schaden/Heilung) plus temporäre TP
      const temp = st.temp || 0;
      const hp = cfg.sync ? dr.hp : Math.max(0, Math.min(dr.maxHp, dr.hp - (st.over || 0) + (st.heal || 0)));
      const scale = Math.max(dr.maxHp, hp + temp) || 1;
      const low = hp <= dr.maxHp / 4 ? ' low' : hp <= dr.maxHp / 2 ? ' mid' : '';
      const pend = !cfg.sync && (st.over || st.heal);
      const tab = WILD.tab || 'kampf';
      const P = sheetParts(dr, act, true);
      const spells = wildSpells(d, dr, st);
      const tabs = [['kampf', u('Kampf', 'Combat')], ['werte', u('Werte', 'Stats')]].concat(spells ? [['zauber', u('Zauber', 'Spells')]] : []).concat([['gestalten', u('Gestalten', 'Forms')]]);
      const left = st.start ? Math.max(0, Math.min(1, (st.start + dr.hours * 3600000 - Date.now()) / (dr.hours * 3600000 || 1))) : 0;
      h += `<div class="hud"><div class="hudtop">${W.pic(act, 'big')}<b>${esc(tr(act.name))}</b><span>${remaining(st, dr)}</span></div>
        <div class="dur" title="${u('Restdauer', 'Time left')}"><i style="width:${(left * 100).toFixed(1)}%"></i></div>
        ${st.conc ? concBox(st, dr, P) : ''}
        <div class="hpbar" role="img" aria-label="${hp} / ${dr.maxHp} ${u('TP', 'HP')}, ${temp} ${u('temporäre TP', 'temp HP')}"><i class="hp${low}" style="width:${(hp / scale * 100).toFixed(1)}%"></i><i class="tp" style="width:${(temp / scale * 100).toFixed(1)}%"></i></div>
        <div class="hpnums"><span><b>${hp}</b> / ${dr.maxHp} ${u('TP', 'HP')}${pend ? '<sup>*</sup>' : ''}</span>
          <span class="tpctl"><button class="mini" data-t="-1" aria-label="${u('temp. TP −1', 'temp HP −1')}">−</button><b>${temp}</b> ${u('temp. TP', 'temp HP')}<button class="mini" data-t="1" aria-label="${u('temp. TP +1', 'temp HP +1')}">+</button></span></div>
        <div class="row dmgrow"><input id="dmg" type="number" inputmode="numeric" min="0" placeholder="0"><button data-dmg>${u('Schaden', 'Damage')}</button><button data-heal class="heal">${u('Heilung', 'Healing')}</button></div>
        <div class="row quick">${[1, 5, 10].map(n => `<button data-q="${n}">+${n}</button>`).join('')}<button data-q="0" aria-label="${u('Feld leeren', 'Clear')}">C</button></div>
        ${st.over && !cfg.sync ? `<p class="warn">* ${st.over} ${u('Schaden über die temporären TP hinaus: bitte bei deinen TP auf D&amp;D Beyond abziehen.', 'damage beyond your temp HP: subtract it from your HP on D&amp;D Beyond.')} <button data-ok>${u('Erledigt', 'Done')}</button></p>` : ''}
        ${st.heal && !cfg.sync ? `<p class="warn healnote">* ${st.heal} ${u('Heilung: bitte bei deinen TP auf D&amp;D Beyond hinzufügen (wirkt nicht auf temporäre TP).', 'healing: add it to your HP on D&amp;D Beyond (does not affect temp HP).')} <button data-ok>${u('Erledigt', 'Done')}</button></p>` : ''}
        <button class="end" data-end>${u('Zurückverwandeln', 'Leave Wild Shape')}</button></div>
        <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>`;
      if (tab === 'kampf') h += `<div class="sheet">${P.kv}${P.saves}${P.actions}${P.notes}</div>`;
      else if (tab === 'werte') h += `<div class="sheet">${P.sub}${P.speed}${P.abil}${P.skills}${P.senses}${P.traits}</div>`;
      else if (tab === 'zauber') h += spells;
    }
    if (!act || (WILD.tab || 'kampf') === 'gestalten') {
    h += `<h3>${act ? u('Andere Gestalten', 'Other forms') : u('Bekannte Gestalten', 'Known forms')}${dr.known ? ` <small>${forms.length} ${u('von', 'of')} ${dr.known}</small>` : ''}</h3>`;
    if (!forms.length) h += '<p class="muted">' + u('Keine Tiergestalten hinterlegt. Du kannst sie auf D&amp;D Beyond unter „Wild Shape“ hinzufügen.', 'No Wild Shape forms yet. Add them on D&amp;D Beyond under Wild Shape.') + '</p>';
    for (const b of forms.filter(x => x !== act)) {
      const m = W.merge(dr, b);
      const sp = (b.movements || []).filter(x => x.speed).map(x => (x.movementId === 1 ? '' : W.move(x.movementId) + ' ') + ft(x.speed)).join(' · ');
      const open = WILD.view === b.id;
      h += `<div class="card${m.problems.length ? ' bad' : ''}"><button class="cardhead pichead" data-v="${b.id}" aria-expanded="${open}">${W.pic(b)}
        <span class="ct"><b>${esc(tr(b.name))}</b><span>${u('HG', 'CR')} ${W.crText(b.challengeRatingId)} · ${u('RK', 'AC')} ${m.ac} · ${esc(sp)}</span>${m.problems.length ? `<em class="warn">${m.problems.join(', ')}</em>` : ''}</span></button>
        ${open ? wildSheet(dr, b, false) : ''}</div>`;
    }
    }
    // Eingabe im Schadensfeld über das Neuzeichnen retten
    const old = root.getElementById('dmg');
    const keepVal = old && old.value;
    body.innerHTML = h;
    if (keepVal && root.getElementById('dmg') && WILD.keepDmg) root.getElementById('dmg').value = keepVal;
    WILD.keepDmg = false;
  }

  function wildClick(e) {
    if (e.target.matches && e.target.matches('[data-house]')) { cfg.house = e.target.checked; save(); wildRender(); return; }
    if (e.target.matches && e.target.matches('[data-si]')) { cfg.si = e.target.checked; save(); wildRender(); return; }
    if (e.target.matches && e.target.matches('[data-sync]')) {
      cfg.sync = e.target.checked; save();
      WILD.msg = null;
      toast({ cls: 'ok', text: cfg.sync ? u('Änderungen werden ab jetzt auf D&amp;D Beyond gespeichert.', 'Changes are now saved to D&amp;D Beyond.') : u('Synchronisierung aus: Änderungen bleiben im Panel.', 'Sync off: changes stay in the panel.') });
      wildRender(); return;
    }
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-updhide')) { const s = updState(); s.hide = UPD.ver; updSave(s); UPD.ver = null; wildLabels(); return; }
    if (t.hasAttribute('data-unlock')) {
      lockClear(); WILD.msg = null; WILD.keepLocal = true;
      toast({ cls: 'ok', text: u('Speichern wieder freigegeben. Die nächste Änderung wird wieder geprüft.', 'Saving unlocked again. The next change will be checked again.') });
      wildLoad(true).then(wildRender).catch(wildError); return;
    }
    const d = WILD.data;
    if (!d) return;
    const dr = W.druid(d);
    const st = wstate();
    if ((st.used === undefined || (cfg.sync && !WILD.busy && !WILD.keepLocal)) && dr.uses) st.used = dr.uses.used;
    if (WILD.busy && t.dataset.u !== 'sync' && !t.dataset.v) return; // erst fertig speichern
    const max = dr.uses ? dr.uses.max : 0;
    let sync = null;
    if (t.dataset.res) {
      const r = W.resources(d).find(x => x.id === t.dataset.res);
      if (!r) return;
      const used = resUsed(r, st);
      const v = Math.max(0, Math.min(r.max, used + +t.dataset.rd));
      if (v === used) return;
      st.res = Object.assign({}, st.res, { [r.id]: v }); wsave(st); wildRender();
      if (cfg.sync) wildSync({ limited: [{ id: r.id, entityTypeId: r.entityTypeId, used: v, name: r.name, max: r.max }] });
      return;
    }
    if (t.dataset.cltab) { WILD.clTab = t.dataset.cltab; WILD.spView = null; wildRender(); return; }
    if (t.dataset.fsp) {
      const f = W.freeSpells(d).find(x => x.id === t.dataset.fsp);
      if (!f) return;
      st.fsp = Object.assign({}, st.fsp, { [f.id]: Math.max(0, Math.min(f.max, freeUsed(f, st) + +t.dataset.rd)) }); wsave(st); wildRender(); return;
    }
    if (t.dataset.cdo) {
      const C = t.dataset.cdk === 'pal' ? W.paladin(d) : W.cleric(d);
      if (!C || !C.cd) return;
      const used = resUsed(C.cd, st);
      if (used >= C.cd.max) return;
      st.res = Object.assign({}, st.res, { [C.cd.id]: used + 1 }); wsave(st); wildRender();
      const card = t.closest('.cdfx'), label = card && card.querySelector('b') ? card.querySelector('b').textContent : tr(t.dataset.cdo);
      toast({ cls: 'ok', text: esc(label) + ': ' + u('1 Anwendung Göttliche Macht verbraucht', '1 use of Channel Divinity spent') + ' (' + (C.cd.max - used - 1) + '/' + C.cd.max + ').' });
      if (cfg.sync) wildSync({ limited: [{ id: C.cd.id, entityTypeId: C.cd.entityTypeId, used: used + 1, name: C.cd.name, max: C.cd.max }] });
      return;
    }
    if (t.dataset.tr) {
      const r = W.resources(d).find(x => String(x.id) === t.dataset.trid);
      if (!r) return;
      const used = resUsed(r, st);
      if (used >= r.max) return;
      const pb = W.basics(d).pb, k = t.dataset.tr;
      const card = t.closest('.trait'), label = card && card.querySelector('b') ? card.querySelector('b').textContent : r.name;
      st.res = Object.assign({}, st.res, { [r.id]: used + 1 }); wsave(st); wildRender();
      const ch = { limited: [{ id: r.id, entityTypeId: r.entityTypeId, used: used + 1, name: r.name, max: r.max }] };
      let msg = esc(label) + ': ' + u('1 Anwendung verbraucht', '1 use spent');
      if (k === 'adrenaline') { ch.tempMin = pb; msg = esc(label) + ': ' + u(`Spurt als Bonusaktion, ${pb} temporäre TP`, `Dash as a Bonus Action, ${pb} Temporary HP`) + (cfg.sync ? '' : ' ' + u('(bitte auf dem Bogen eintragen)', '(please enter on the sheet)')); }
      if (k === 'relentless') {
        const hp = W.druid(d).hp;
        if (hp > 1) ch.damage = hp - 1; else if (hp < 1) ch.heal = 1;
        msg = esc(label) + ': ' + u('du fällst auf 1 TP statt auf 0', 'you drop to 1 HP instead of 0') + (cfg.sync ? '' : ' ' + u('(bitte auf dem Bogen eintragen)', '(please enter on the sheet)'));
      }
      if (k === 'luck-adv') msg = esc(label) + ': ' + u('Vorteil auf deinen W20-Test', 'Advantage on your D20 Test');
      if (k === 'luck-dis') msg = esc(label) + ': ' + u('Nachteil auf den Angriffswurf gegen dich', 'Disadvantage on the attack roll against you');
      toast({ cls: 'ok', text: msg + ' (' + (r.max - used - 1) + '/' + r.max + ').' });
      ch.note = msg;
      if (cfg.sync) wildSync(ch);
      return;
    }
    if (t.dataset.rg || t.dataset.cs) {
      const S = W.rogue(d); if (!S) return;
      const s = rogState(st);
      if (t.dataset.cs) {
        const k = t.dataset.cs;
        s.cs = s.cs.includes(k) ? s.cs.filter(x => x !== k) : s.cs.concat(k).slice(-S.maxStrikes);
      } else if (t.dataset.rg === 'next') { s.turn += 1; s.used = false; s.adv = false; s.ally = false; s.dis = false; s.aim = false; s.cs = []; }
      else if (t.dataset.rg === 'hit') {
        if (!W.sneakOk(s)) return;
        const names = S.strikes.filter(x => s.cs.includes(x[0])).map(x => u(x[2][0], x[2][1]));
        const cost = S.strikes.filter(x => s.cs.includes(x[0])).reduce((a, x) => a + x[1], 0);
        s.used = true;
        toast({ cls: 'ok', text: u('Hinterhältiger Angriff: ', 'Sneak Attack: ') + W.dice(Math.max(0, S.dice - cost) + 'd6') + (names.length ? ' · ' + names.join(', ') + ' (' + u('SG ', 'DC ') + S.dc + ')' : '') + '.' });
      } else s[t.dataset.rg] = !s[t.dataset.rg];
      st.rog = s; wsave(st); wildRender(); return;
    }
    if (t.dataset.lohq) { const i = WILD.root.getElementById('lohn'); if (i) { i.value = t.dataset.lohq; WILD.lohN = +t.dataset.lohq; } return; }
    if (t.dataset.loh) {
      const P = W.paladin(d);
      if (!P || !P.loh) return;
      const used = resUsed(P.loh, st), left = P.loh.max - used;
      const n = t.dataset.loh === 'poison' ? 5 : Math.max(0, Math.min(left, parseInt((WILD.root.getElementById('lohn') || {}).value, 10) || 0));
      if (!n || n > left) return;
      WILD.lohN = t.dataset.loh === 'poison' ? WILD.lohN : n;
      st.res = Object.assign({}, st.res, { [P.loh.id]: used + n }); wsave(st); wildRender();
      toast({ cls: 'ok', text: (t.dataset.loh === 'poison' ? u('Vergiftung geheilt (5 Punkte)', 'Poison cured (5 points)') : u(n + ' TP geheilt', n + ' HP healed')) + ' · ' + u('Vorrat ', 'pool ') + (left - n) + '/' + P.loh.max + '.' });
      if (cfg.sync) wildSync({ limited: [{ id: P.loh.id, entityTypeId: P.loh.entityTypeId, used: used + n, name: P.loh.name, max: P.loh.max }] });
      return;
    }
    if (t.hasAttribute('data-freesmite')) {
      st.freeSmite = true; wsave(st); wildRender();
      toast({ cls: 'ok', text: u('Göttlicher Schlag ohne Zauberplatz: 2W8 gleißend. Wieder nach einer langen Rast.', 'Divine Smite without a slot: 2d8 radiant. Again after a Long Rest.') });
      return;
    }
    if (t.hasAttribute('data-conchk')) {
      const n = Math.max(0, parseInt((WILD.root.getElementById('ccdmg') || {}).value, 10) || 0);
      if (st.conc && n) { st.concCheck = Math.min(30, Math.max(10, Math.floor(n / 2))); wsave(st); wildRender(); }
      return;
    }
    if (t.dataset.pact) {
      const P = W.pact(d); if (!P) return;
      const used = st.pactUsed !== undefined ? st.pactUsed : P.used;
      st.pactUsed = Math.max(0, Math.min(P.n, used + +t.dataset.pact)); wsave(st); wildRender(); return;
    }
    if (t.dataset.rest && (WILD.mode === 'res' || WILD.mode === 'cler' || WILD.mode === 'pal' || WILD.mode === 'rog' || WILD.mode === 'feat')) {
      if (W.pact(d)) st.pactUsed = 0; // Paktmagie: kurze und lange Rast
      const long = t.dataset.rest === 'long';
      // Freie Zauber (Talente usw.): nur im Panel gezählt
      st.fsp = Object.fromEntries(W.freeSpells(d).map(f => [f.id, (long && [1, 2].includes(f.reset)) || (!long && f.reset === 1) ? 0 : freeUsed(f, st)]));
      if (long) { st.conc = null; st.concCheck = 0; st.freeSmite = false; }
      const list = W.resources(d);
      const ch = [];
      for (const r of list) {
        const used = resUsed(r, st);
        let v = used;
        if (long && [1, 2].includes(r.reset)) v = 0;
        else if (!long && r.reset === 1) v = 0;
        else if (!long && r.oneOnShort) v = Math.max(0, used - 1);
        if (v !== used) ch.push({ id: r.id, entityTypeId: r.entityTypeId, used: v, name: r.name, max: r.max });
      }
      const slotCh = long ? W.slotsMax(d).map((n, i) => i + 1).filter(l => slotUsed(d, st, l) > 0) : [];
      if (long && !confirmIn({ title: u('Lange Rast?', 'Long Rest?'), sub: (ch.length || slotCh.length) ? (cfg.sync ? u('Auf D&D Beyond ändern:', 'Changes on D&D Beyond:') : u('Im Panel:', 'In the panel:')) : u('Nichts zu erneuern.', 'Nothing to restore.'),
        lines: ch.map(c => tr(c.name) + ': ' + c.max + '/' + c.max).concat(slotCh.length ? [u('Zauberplätze zurück', 'Spell slots restored')] : []), yes: u('Rast beenden', 'Finish rest'), sel: '[data-rest="long"]' })) return;
      st.res = Object.assign({}, st.res); for (const c of ch) st.res[c.id] = c.used;
      if (long) st.slots = Object.fromEntries(W.slotsMax(d).map((n, i) => [i + 1, 0]));
      WILD.restOpen = false; wsave(st); wildRender();
      toast({ cls: 'ok', text: (long ? u('Lange Rast', 'Long Rest') : u('Kurze Rast', 'Short Rest')) + ': ' + (ch.length ? ch.length + u(' Ressourcen erneuert', ' resources restored') : u('nichts zu erneuern', 'nothing to restore')) + '.' });
      if (cfg.sync && (ch.length || slotCh.length)) wildSync({ limited: ch, slots: slotCh.map(l => ({ level: l, used: 0 })) });
      return;
    }
    if (t.dataset.rest) {
      if (WILD.mode === 'rage') t.dataset.r = t.dataset.rest;
      else if (t.dataset.rest === 'long') t.dataset.u = 'rest';
      else t.dataset.u = 'short';
    }
    if (t.dataset.m) {
      const M = Object.assign({}, st.mast);
      const k = t.dataset.m;
      if (k === 'next') { M.turn = (M.turn || 1) + 1; M.cleave = false; M.nick = false; M.sap = false; M.vex = M.vex ? M.vex - 1 : 0; }
      else if (k === 'cleave' || k === 'nick') M[k] = true;
      else if (k === 'vex') M.vex = 2;
      else if (k === 'sap') M.sap = true;
      else if (k === 'vexoff') M.vex = 0;
      else if (k === 'sapoff') M.sap = false;
      st.mast = M; wsave(st); wildRender(); return;
    }
    if (t.dataset.rt) { WILD.rtabSel = t.dataset.rt; wildRender(); return; }
    if (t.dataset.r === 'rules') { WILD.rageRules = !WILD.rageRules; wildRender(); return; }
    if (t.dataset.r || t.dataset.rpip) {
      const B = W.barb(d);
      if (!B || !B.uses) return;
      const max = B.uses.max;
      const used = (cfg.sync && !WILD.keepLocal) || st.rused === undefined ? B.uses.used : st.rused;
      const R = Object.assign({}, st.rage);
      let nu = used, rs = null;
      if (t.dataset.rpip) nu = Math.max(0, Math.min(max, used + (t.dataset.rpip === 'use' ? 1 : -1)));
      else if (t.dataset.r === 'start') {
        if (used >= max && !confirmIn({ title: u('Kampfrausch starten?', 'Enter Rage?'), warn: u('Keine Anwendung mehr übrig.', 'No uses left.'), yes: u('Trotzdem starten', 'Start anyway'), sel: '[data-r="start"]' })) return;
        nu = Math.min(max, used + 1); R.on = true; R.round = 1; R.start = Date.now(); R.reck = false; R.fused = false;
        if (B.caster) toast({ cls: 'muted', text: u('Kampfrausch: keine Zauber, Konzentration endet.', 'Rage: no spells, Concentration ends.') });
      } else if (t.dataset.r === 'reck') { R.reck = !R.reck; if (!R.reck) R.fused = false; }
      else if (t.dataset.r === 'fused') { R.fused = true; }
      else if (t.dataset.r === 'next') {
        const M = Object.assign({}, st.mast); M.turn = (M.turn || 1) + 1; M.cleave = false; M.nick = false; M.sap = false; M.vex = M.vex ? M.vex - 1 : 0; st.mast = M;
        R.reck = false; R.fused = false; R.round = (R.round || 1) + 1; if (R.round > 100) { R.on = false; toast({ cls: 'muted', text: u('10 Minuten um: Kampfrausch endet.', '10 minutes are up: Rage ends.') }); } }
      else if (t.dataset.r === 'end') { R.on = false; }
      else if (t.dataset.r === 'short') { nu = Math.max(0, used - 1); toast({ cls: 'ok', text: u('Kurze Rast: 1 Anwendung Kampfrausch zurück.', 'Short Rest: regained 1 use of Rage.') }); }
      else if (t.dataset.r === 'long') {
        if (!confirmIn({ title: u('Lange Rast?', 'Long Rest?'), sub: cfg.sync ? u('Auf D&D Beyond ändern:', 'Changes on D&D Beyond:') : u('Im Panel:', 'In the panel:'),
          lines: [u('Kampfrausch: alle Anwendungen zurück', 'Rage: all uses restored')].concat(R.on ? [u('Kampfrausch endet', 'Rage ends')] : []), yes: u('Rast beenden', 'Finish rest'), sel: t.dataset.rest ? '[data-rest="long"]' : '[data-r="long"]' })) return;
        nu = 0; R.on = false;
        toast({ cls: 'ok', text: u('Lange Rast erledigt. TP und Trefferwürfel bitte auf D&amp;D Beyond erneuern (Knopf „Long Rest“).', 'Long Rest done. Restore HP and Hit Dice on D&amp;D Beyond (Long Rest button).') });
      }
      if (t.dataset.r === 'short' || t.dataset.r === 'long') WILD.restOpen = false;
      st.rage = R; st.rused = nu; wsave(st); wildRender();
      if (cfg.sync && nu !== used) wildSync({ rage: { used: nu } });
      return;
    }
    if (t.dataset.cv) { WILD.cview = WILD.cview === +t.dataset.cv ? null : +t.dataset.cv; wildRender(); return; }
    const cid = +(t.dataset.cid || t.dataset.cdmg || t.dataset.cheal || t.dataset.cfull || 0);
    if (cid) {
      const c = W.companions(d).find(x => x.id === cid);
      if (!c) return;
      if (t.dataset.cq !== undefined) {
        const inp = WILD.root.getElementById('cdmg-' + cid);
        inp.value = +t.dataset.cq ? (parseInt(inp.value, 10) || 0) + +t.dataset.cq : '';
        return;
      }
      const H = compHp(c, st);
      let { removed, temp } = H;
      const n = Math.max(0, parseInt((WILD.root.getElementById('cdmg-' + cid) || {}).value, 10) || 0);
      if (t.dataset.ct) temp = Math.max(0, temp + +t.dataset.ct);
      else if (t.dataset.cdmg) { if (!n) return; const a = Math.min(temp, n); temp -= a; removed = Math.min(H.max, removed + n - a); }
      else if (t.dataset.cheal) { if (!n) return; removed = Math.max(0, removed - n); }
      else if (t.dataset.cfull) { removed = 0; temp = 0; }
      st.comp = Object.assign({}, st.comp, { [cid]: { removed, temp } });
      wsave(st); wildRender();
      if (cfg.sync) wildSync({ creatureHp: { id: cid, removed, temp } });
      return;
    }
    if (t.hasAttribute('data-settings')) { WILD.settings = false; wildRender(); return; }
    if (t.dataset.theme) { cfg.theme = t.dataset.theme; save(); wildRender(); return; }
    if (t.hasAttribute('data-concend') || t.dataset.conc) {
      if (t.hasAttribute('data-concend') || t.dataset.conc === 'lost') st.conc = null;
      st.concCheck = 0; wsave(st); wildRender(); return;
    }
    if (t.dataset.tab) { WILD.tab = t.dataset.tab; WILD.view = null; wildRender(); return; }
    if (t.dataset.q !== undefined) {
      const inp = WILD.root.getElementById('dmg');
      inp.value = +t.dataset.q ? (parseInt(inp.value, 10) || 0) + +t.dataset.q : '';
      return;
    }
    if (t.dataset.pip) {
      if (!max) return;
      const v = Math.max(0, Math.min(max, (st.used || 0) + (t.dataset.pip === 'use' ? 1 : -1)));
      if (v === (st.used || 0)) return;
      st.used = v; wsave(st); wildRender();
      if (cfg.sync) wildSync({ used: v });
      return;
    }
    if (t.dataset.sp) { WILD.spView = WILD.spView === t.dataset.sp ? null : t.dataset.sp; wildRender(); return; }
    if (t.dataset.cast || t.dataset.slotback) {
      const l = +(t.dataset.cast || t.dataset.slotback), add = t.dataset.cast ? 1 : -1;
      const n = W.slotsMax(d)[l - 1] || 0;
      const cur = slotUsed(d, st, l);
      const v = Math.max(0, Math.min(n, cur + add));
      if (v === cur) return;
      st.slots = Object.assign({}, st.slots, { [l]: v });
      if (t.dataset.spid && add > 0) {
        const sp = (WILD.spells || []).concat(WILD.clSpells || []).find(x => 's' + (x.definition.id || x.definition.name) === t.dataset.spid);
        if (sp && sp.definition.concentration) {
          if (st.conc && st.conc !== sp.definition.name) toast({ cls: 'muted', text: u('Konzentration auf ', 'Concentration on ') + esc(tr(st.conc)) + u(' endet.', ' ends.') });
          st.conc = sp.definition.name; st.concCheck = 0;
        }
      }
      wsave(st); wildRender();
      if (cfg.sync) wildSync({ slots: [{ level: l, add }] });
      return;
    }
    if (t.dataset.v) WILD.view = WILD.view === (isNaN(t.dataset.v) ? t.dataset.v : +t.dataset.v) ? null : (isNaN(t.dataset.v) ? t.dataset.v : +t.dataset.v);
    else if (t.dataset.go) {
      const b = W.forms(d).find(x => x.id === +t.dataset.go);
      const m = W.merge(dr, b);
      const newTemp = Math.max(m.tmp, dr.tempHp || 0); // temporäre TP addieren sich nicht: der höhere Wert zählt
      const newUsed = max ? Math.min(max, (st.used || 0) + 1) : undefined;
      const q = [];
      let warn = '';
      if (max && (st.used || 0) >= max) warn = u('Keine Anwendung mehr übrig.', 'No uses left.');
      if (cfg.sync) {
        if (max) q.push(u('Anwendungen ', 'Uses ') + (st.used || 0) + ' → ' + newUsed);
        if (dr.is2024 && newTemp !== (dr.tempHp || 0)) q.push(u('Temp. TP ', 'Temp HP ') + (dr.tempHp || 0) + ' → ' + newTemp);
        q.push(tr(b.name) + u(' als aktive Gestalt', ' as active form'));
      }
      if ((warn || q.length) && !confirmIn({ title: u('In ' + tr(b.name) + ' verwandeln?', 'Wild Shape into ' + tr(b.name) + '?'), warn,
        sub: q.length ? u('Auf D&D Beyond ändern:', 'Changes on D&D Beyond:') : '', lines: q, yes: u('Verwandeln', 'Transform'), sel: `[data-go="${b.id}"]` })) return;
      st.active = b.id; st.start = Date.now(); st.over = 0; st.heal = 0;
      st.temp = newTemp;
      st.grant = m.tmp; // gewährte temp. TP der Tiergestalt, fürs Zurückverwandeln
      if (max) st.used = newUsed;
      WILD.view = null; WILD.tab = 'kampf';
      sync = { usedAdd: max ? 1 : 0, tempMin: dr.is2024 ? newTemp : 0, active: b.id };
    } else if (t.dataset.t) { st.temp = Math.max(0, (st.temp || 0) + +t.dataset.t); sync = { temp: st.temp }; WILD.keepDmg = true; }
    else if (t.hasAttribute('data-dmg')) {
      const inp = WILD.root.getElementById('dmg');
      const n = Math.max(0, parseInt(inp.value, 10) || 0);
      if (!n) return;
      const absorbed = Math.min(st.temp || 0, n);
      st.temp = (st.temp || 0) - absorbed;
      if (st.conc) st.concCheck = Math.min(30, Math.max(10, Math.floor(n / 2)));
      if (cfg.sync) sync = { temp: st.temp, damage: n - absorbed };
      else { // offene Heilung zuerst verrechnen
        const rest = n - absorbed, fromHeal = Math.min(st.heal || 0, rest);
        st.heal = (st.heal || 0) - fromHeal;
        st.over = (st.over || 0) + rest - fromHeal;
      }
    } else if (t.hasAttribute('data-heal')) {
      // Heilung gibt nur echte TP zurück, die temporären TP bleiben unverändert
      const n = Math.max(0, parseInt(WILD.root.getElementById('dmg').value, 10) || 0);
      if (!n) return;
      if (cfg.sync) sync = { heal: n };
      else {
        const fromOver = Math.min(st.over || 0, n);
        st.over = (st.over || 0) - fromOver;
        st.heal = (st.heal || 0) + n - fromOver;
      }
    } else if (t.hasAttribute('data-ok')) { st.over = 0; st.heal = 0; }
    else if (t.hasAttribute('data-end')) {
      // Temporäre TP der Tiergestalt enden mit ihr (so am Tisch entschieden; die Regeln 2024 sind hier nicht eindeutig).
      // Auf D&D Beyond nur löschen, was noch aus der Tiergestalt stammen kann: höhere temp. TP kommen aus einer anderen Quelle.
      const b = W.forms(d).find(x => x.id === st.active);
      const grant = st.grant || (b ? W.merge(dr, b).tmp : 0);
      st.active = null; st.start = 0; st.temp = 0; st.over = 0; st.heal = 0; st.grant = 0;
      sync = { inactive: true, tempIfAtMost: grant };
    }
    else if (t.dataset.u === 'short') {
      st.used = Math.max(0, (st.used || 0) - 1); sync = { used: st.used }; WILD.restOpen = false;
      toast({ cls: 'ok', text: u('Kurze Rast: 1 Anwendung Tiergestalt zurück.', 'Short Rest: regained 1 use of Wild Shape.') });
    }
    else if (t.dataset.u === 'rest') {
      // Lange Rast (Regeln 2024): alle TP zurück, temporäre TP verfallen, Anwendungen und Zauberplätze zurück.
      // Eine Tiergestalt, die keine 8 Stunden mehr hält, endet während der Rast.
      const lv = W.slotsMax(d).map((n, i) => i + 1).filter(l => slotUsed(d, st, l) > 0);
      const ends = !!st.active && st.start + dr.hours * 3600000 - Date.now() < 8 * 3600000;
      const ch = [];
      if (cfg.sync && dr.hp < dr.maxHp) ch.push(u('TP ', 'HP ') + dr.hp + ' → ' + dr.maxHp);
      if (dr.tempHp || st.temp) ch.push(u('temp. TP ', 'temp HP ') + (cfg.sync ? dr.tempHp : st.temp || 0) + ' → 0');
      if (max && (st.used || 0)) ch.push(u('Anwendungen zurück', 'uses restored'));
      if (lv.length) ch.push(u('Zauberplätze zurück', 'spell slots restored'));
      if (ends) ch.push(u('Tiergestalt endet', 'Wild Shape ends'));
      if (!confirmIn({ title: u('Lange Rast?', 'Long Rest?'), sub: ch.length ? (cfg.sync ? u('Auf D&D Beyond ändern:', 'Changes on D&D Beyond:') : u('Im Panel:', 'In the panel:')) : u('Nichts zu erneuern.', 'Nothing to restore.'),
        lines: ch, yes: u('Rast beenden', 'Finish rest'), sel: t.dataset.rest ? '[data-rest="long"]' : '[data-u="rest"]' })) return;
      WILD.restOpen = false;
      st.used = 0; st.slots = Object.fromEntries(W.slotsMax(d).map((n, i) => [i + 1, 0]));
      st.temp = 0; st.over = 0; st.heal = 0; st.conc = null; st.concCheck = 0;
      if (ends) { st.active = null; st.start = 0; }
      sync = { used: 0, slots: lv.map(l => ({ level: l, used: 0 })), fullHp: true, temp: 0, inactive: ends || undefined };
      if (!cfg.sync) toast({ cls: 'ok', text: u('Lange Rast im Panel erledigt. Deine TP und Trefferwürfel bitte auch auf D&amp;D Beyond erneuern (Knopf „Long Rest“).', 'Long Rest done in the panel. Please also restore your HP and Hit Dice on D&amp;D Beyond (Long Rest button).') });
    }
    else if (t.dataset.u === 'sync') { delete st.used; wsave(st); WILD.msg = null; WILD.keepLocal = !!WILD.lock; wildLoad(true).then(wildRender).catch(wildError); return; }
    wsave(st);
    wildRender();
    if (sync && cfg.sync) wildSync(sync);
  }
  // Rückfrage im Panel statt window.confirm (Dialoge blockieren die Seite)
  // Rückfrage als Fenster unten am Bildschirm (dort, wo der Daumen ist), statt window.confirm (Dialoge blockieren die Seite).
  // Nach „Ja“ wird derselbe Knopf noch einmal ausgelöst; dann gibt confirmIn true zurück.
  function confirmIn(o) {
    const a = WILD.root.getElementById('ask');
    if (a.dataset.ok === '1') { a.dataset.ok = ''; askClose(); return true; }
    const set = (id, v) => { const e = WILD.root.getElementById(id); e.textContent = v || ''; e.hidden = !v; };
    set('asktitle', o.title); set('askwarn', o.warn); set('asksub', o.sub);
    WILD.root.getElementById('asklist').innerHTML = (o.lines || []).map(l => '<li>' + esc(l) + '</li>').join('');
    WILD.root.getElementById('askyes').textContent = o.yes || u('Ja', 'Yes');
    WILD.pendingSel = o.sel || null;
    WILD.root.getElementById('toast').hidden = true;
    a.hidden = false;
    requestAnimationFrame(() => { a.classList.add('open'); WILD.root.getElementById('askyes').focus({ preventScroll: true }); });
    return false;
  }
  function askClose() { const a = WILD.root.getElementById('ask'); a.classList.remove('open'); a.hidden = true; }
  // Kurze Einblendung unten, verschwindet von selbst (Fehler bleiben zusätzlich im Panel stehen)
  function toast(msg) {
    const t = WILD.root && WILD.root.getElementById('toast');
    if (!t || !msg) return;
    t.className = msg.cls; t.innerHTML = msg.text; t.hidden = false;
    clearTimeout(WILD.toastTimer);
    if (msg.cls !== 'muted' || !/…$/.test(msg.text)) WILD.toastTimer = setTimeout(() => { t.hidden = true; }, msg.cls === 'warn' ? 6000 : 3000);
  }
  function wildError(err) {
    WILD.root.getElementById('body').innerHTML = `<p class="warn">${u('Charakter konnte nicht geladen werden', 'Could not load the character')} (${esc(err.message || err)}). ${u('Bist du auf D&amp;D Beyond angemeldet?', 'Are you signed in to D&amp;D Beyond?')}</p>`;
  }

  function wildToggle(v, mode) {
    mode = mode || WILD.mode || 'wild';
    if (v === undefined) v = !(WILD.open && WILD.mode === mode);
    WILD.mode = mode;
    WILD.open = v;
    WILD.root.getElementById('panel').hidden = !WILD.open;
    WILD.root.getElementById('panel').classList.toggle('compmode', mode === 'comp');
    WILD.root.getElementById('panel').classList.toggle('ragemode', mode === 'rage');
    WILD.root.getElementById('rtab').setAttribute('aria-expanded', String(WILD.open && mode === 'rage'));
    WILD.root.getElementById('atab').setAttribute('aria-expanded', String(WILD.open && mode === 'atk'));
    WILD.root.getElementById('panel').classList.toggle('atkmode', mode === 'atk');
    WILD.root.getElementById('panel').classList.toggle('resmode', mode === 'res');
    WILD.root.getElementById('wtab').setAttribute('aria-expanded', String(!!WILD.open));
    WILD.root.getElementById('wtab').setAttribute('aria-expanded', String(WILD.open && mode === 'wild'));
    WILD.root.getElementById('ctab').setAttribute('aria-expanded', String(WILD.open && mode === 'comp'));
    clearInterval(WILD.timer);
    if (WILD.open) {
      wildRender();
      wildLoad(false).then(wildRender).catch(wildError);
      WILD.timer = setInterval(() => { if (wstate().active) wildRender(); }, 30000);
    }
  }

  function buildWild() {
    const host = document.createElement('div');
    host.id = 'ddb-de-wild';
    const root = host.attachShadow({ mode: 'open' });
    WILD.host = host; WILD.root = root;
    root.innerHTML = `<style>
      :host{all:initial;--bg:#fdfaf5;--card:#fff;--fg:#222;--muted:#5f5f5f;--line:#d4d0c8;--chip:#ece6dc;--beast:#fbeeee;--beastline:#e3b4b4;--warn:#b00020;--good:#1b6e2a;--tp:#2b6fa8}
      :host(.dark){--bg:#1b1e22;--card:#262a30;--fg:#e9e6e1;--muted:#a3a7ad;--line:#3b4048;--chip:#30353c;--beast:#3a2526;--beastline:#6b3a3c;--warn:#ff7a85;--good:#6fd18a;--tp:#7cbcf2}
      :host(.dark) #panel{border-color:#8f2626}:host(.dark) .hpbar{background:#30353c}
      *{box-sizing:border-box;font-family:system-ui,sans-serif}
      #wtab{position:fixed;left:0;z-index:2147483646;width:36px;height:44px;padding:0;border:1px solid #777;border-left:0;border-radius:0 10px 10px 0;
        background:#1d2226;color:#fff;font-size:20px;opacity:.8;cursor:pointer}
      #wtab[aria-expanded=true]{opacity:1;background:#c53131}
      #ctab{position:fixed;left:0;z-index:2147483646;width:36px;height:44px;padding:0;border:1px solid #777;border-left:0;border-radius:0 10px 10px 0;
        background:#1d2226;color:#fff;font-size:20px;opacity:.8;cursor:pointer;min-height:0}
      #ctab[aria-expanded=true]{opacity:1;background:#2e7d5b}#ctab[hidden],#wtab[hidden],#rtab[hidden]{display:none}
      #rtab{position:fixed;left:0;z-index:2147483646;width:36px;height:44px;padding:0;border:1px solid #777;border-left:0;border-radius:0 10px 10px 0;
        background:#1d2226;color:#fff;font-size:20px;opacity:.8;cursor:pointer;min-height:0}
      #rtab[aria-expanded=true]{opacity:1;background:#d35400}
      #atab{position:fixed;left:0;z-index:2147483646;width:36px;height:44px;padding:0;border:1px solid #777;border-left:0;border-radius:0 10px 10px 0;
        background:#1d2226;color:#fff;font-size:19px;opacity:.8;cursor:pointer;min-height:0}
      #atab[aria-expanded=true]{opacity:1;background:#3d5a80}#atab[hidden]{display:none}
      #wtab.lit{opacity:1;box-shadow:0 0 0 2px #d35400}
      #wtab.warn::after{content:'⚠';position:absolute;right:-8px;top:-8px;font-size:14px;background:#ffd23f;color:#000;border-radius:50%;width:20px;height:20px;line-height:20px;text-align:center}
      #modes{position:relative;display:flex;gap:4px;overflow-x:auto;margin:0 -12px;padding:6px 12px;background:var(--bg);border-bottom:1px solid var(--line);scrollbar-width:none}
      #modes[hidden]{display:none}
      #modes button{flex:1 0 auto;display:flex;flex-direction:column;align-items:center;gap:0;min-height:48px;min-width:64px;padding:4px 6px;border:0;border-radius:10px;background:var(--chip);font-size:12px;font-weight:600;color:var(--fg)}
      #modes button i{font-style:normal;font-size:19px;line-height:1.2}
      #modes button[aria-selected=true]{color:#fff}
      #modes .md-wild[aria-selected=true]{background:#c53131}#modes .md-comp[aria-selected=true]{background:#2e7d5b}#modes .md-rage[aria-selected=true]{background:#d35400}
      #modes .md-atk[aria-selected=true]{background:#3d5a80}#modes .md-res[aria-selected=true]{background:#2a7f7f}#modes .md-cler[aria-selected=true]{background:#9a7209}#modes .md-pal[aria-selected=true]{background:#2f5aa8}#modes .md-rog[aria-selected=true]{background:#4a4a4a}#modes .md-feat[aria-selected=true]{background:#3d7a3a}
      #panel.resmode{border-color:#2a7f7f}#panel.resmode .bar{background:#2a7f7f}#panel.resmode h3{border-color:#2a7f7f}
      .reslist{display:grid;gap:2px;margin:4px 0 8px}
      .res{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 2px;border-bottom:1px solid var(--line)}
      .res .rn{font-size:15px;font-weight:600;display:flex;flex-direction:column}.res .rn small{font-weight:400;font-size:12px;color:var(--muted)}
      .res.empty .rn{color:var(--muted)}
      .respips{display:flex;flex-wrap:wrap;justify-content:flex-end;max-width:62%}
      .pip.pactpip i{border-color:#6b3fa0}.pip.pactpip.on i{background:#6b3fa0}
      .pip.respip i{border-color:#2a7f7f}.pip.respip.on i{background:#2a7f7f}
      .rescnt{display:flex;align-items:center;gap:6px}.rescnt b{font-size:20px;min-width:30px;text-align:right}.rescnt small{color:var(--muted)}
      .rescnt button.mini{min-width:40px;min-height:38px;font-size:20px;padding:0}
      #rtab.lit{opacity:1;box-shadow:0 0 0 2px #d35400}
      #rtab.warn::after{content:'⚠';position:absolute;right:-8px;top:-8px;font-size:14px;background:#ffd23f;color:#000;border-radius:50%;width:20px;height:20px;line-height:20px;text-align:center}
      #panel{position:fixed;left:8px;right:8px;bottom:8px;max-height:82vh;overflow:auto;z-index:2147483646;background:var(--bg);color:var(--fg);
        border:2px solid #c53131;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.45);padding:10px 12px 16px;font-size:15px;line-height:1.35;-webkit-overflow-scrolling:touch}
      #panel[hidden],#ask[hidden],#toast[hidden],#ask [hidden]{display:none}
      .bar{position:sticky;top:-10px;margin:-10px -12px 8px;padding:2px 4px 2px 12px;background:#c53131;color:#fff;display:flex;justify-content:space-between;align-items:center;font-weight:700;z-index:2}
      .bar button{background:none;border:0;color:#fff;font-size:22px;min-width:44px;min-height:36px}
      .head{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .head small,.uses small{display:block;color:var(--muted);font-size:12px}
      .uses span{display:flex;gap:4px;justify-content:flex-end}
      .pip{min-height:0;min-width:0;width:30px;height:34px;padding:0;border:0;background:none;display:inline-flex;align-items:center;justify-content:center}
      .pip i{width:18px;height:18px;border-radius:50%;border:2px solid #c53131;display:block}
      .pip.on i{background:#c53131}
      .slotpip{width:28px;height:32px}.slotpip i{width:15px;height:15px;border-color:#3a6ea5}.slotpip.on i{background:#3a6ea5}
      .uses span{gap:0}
      .row{display:flex;gap:6px;margin:8px 0;flex-wrap:wrap}
      .row.small button{font-size:13px;padding:6px 8px}
      button{font:inherit;border:1px solid var(--line);background:var(--card);border-radius:8px;padding:8px 10px;min-height:40px;color:var(--fg);cursor:pointer}
      button:focus-visible,input:focus-visible{outline:2px solid #c53131;outline-offset:1px}
      input{font:inherit;background:var(--card);color:var(--fg);flex:1;min-width:0;padding:8px;border:1px solid var(--line);border-radius:8px;min-height:40px}
      h3{margin:14px 0 6px;font-size:16px;border-bottom:2px solid #c53131;padding-bottom:2px}
      h3 small{font-weight:400;color:var(--muted);font-size:12px}
      h4{margin:10px 0 4px;font-size:14px;color:#c53131;text-transform:uppercase;letter-spacing:.04em}
      .card{border:1px solid var(--line);border-radius:10px;margin:6px 0;background:var(--card);overflow:hidden}
      .card.bad{opacity:.65}
      .cardhead{display:block;width:100%;text-align:left;border:0;border-radius:0;background:none;padding:10px}
      .cardhead b{display:block;font-size:16px}
      .cardhead span{font-size:13px;color:var(--muted)}
      .warn{color:var(--warn);font-style:normal;font-size:13px;display:block}
      .muted{color:var(--muted);font-size:13px}
      .ok{color:var(--good);font-size:13px}
      .healnote{color:var(--good)}
      .slots{display:flex;flex-wrap:wrap;gap:6px 14px;margin:6px 0}
      .slot{display:flex;align-items:center;gap:6px}.slot small{font-size:12px;color:var(--muted)}
      .slot span{display:flex;gap:3px}.slot i{width:13px;height:13px;border-radius:50%;border:2px solid #3a6ea5}.slot i.on{background:#3a6ea5}
      button.mini{min-height:28px;padding:2px 8px;font-size:13px}
      .meta{font-size:13px;color:var(--muted);margin:4px 0}
      button[disabled]{opacity:.45}
      button.heal{border-color:var(--good);color:var(--good)}
      .sheet{padding:0 10px 10px}
      .card .sheet{border-top:1px solid var(--line);padding-top:8px}
      .sub{color:var(--muted);font-size:13px;margin:4px 0 8px}
      .kv{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0}
      .kv div{border:1px solid var(--line);border-radius:8px;text-align:center;padding:4px;background:var(--card)}
      .kv b{display:block;font-size:11px;color:var(--muted);text-transform:uppercase}
      .kv span{display:block;font-size:24px;font-weight:700}
      .kv small{display:block;font-size:10px;color:var(--muted);min-height:12px}
      .abil{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin:6px 0}
      .ab{border:1px solid var(--line);border-radius:8px;text-align:center;padding:3px 0;background:var(--card)}
      .ab.beast{background:var(--beast);border-color:var(--beastline)}
      .ab b{display:block;font-size:11px}.ab span{display:block;font-size:12px;color:var(--muted)}.ab i{display:block;font-style:normal;font-weight:700;font-size:17px}
      .ab small{display:block;font-size:10px;color:var(--muted)}
      .hint{font-size:12px;color:var(--muted);margin:2px 0 8px}
      p{margin:6px 0}
      .rt p{margin:4px 0}.rt{font-size:14px}
      ul{margin:4px 0;padding-left:18px;font-size:14px}
      sup{color:#c53131;font-size:9px}
      .go{width:100%;margin-top:10px;background:#c53131;color:#fff;border-color:#c53131;font-weight:700}
      .hud{border:2px solid #c53131;border-radius:12px;padding:8px 10px;background:var(--card);margin:8px 0}
      .hudtop{display:flex;justify-content:space-between;align-items:baseline}
      .hudtop b{font-size:18px}.hudtop span{font-size:13px;color:var(--muted)}
      .hpbar{display:flex;height:16px;border-radius:8px;background:var(--chip);overflow:hidden;margin:8px 0 4px}
      .hpbar i{display:block;height:100%;transition:width .25s}
      .hpbar .hp{background:#2e8b57}.hpbar .hp.mid{background:#d39b1e}.hpbar .hp.low{background:#c53131}
      .hpbar .tp{background:#3a8fd6}
      .hpnums{display:flex;justify-content:space-between;align-items:center;font-size:14px}
      .hpnums b{font-size:20px}.tpctl{display:flex;align-items:center;gap:6px;color:var(--tp)}.tpctl b{font-size:17px}
      .tpctl button.mini{min-width:38px;min-height:36px;padding:0;font-size:20px;line-height:1}
      .dmgrow input{flex:1 1 60px;min-width:60px;font-size:20px;text-align:center}
      .dmgrow button{flex:1 1 auto;min-height:46px}
      .quick{margin-top:-2px}.quick button{flex:1;min-height:38px;padding:4px}
      .tabs{position:sticky;top:26px;z-index:1;display:flex;gap:4px;margin:10px 0 4px;background:var(--bg);padding:4px 0;border-bottom:2px solid #c53131}
      .tabs button{flex:1;min-height:40px;border:0;border-radius:8px 8px 0 0;background:var(--chip);font-weight:600;padding:6px 4px}
      .tabs button[aria-selected=true]{background:#c53131;color:#fff}
      .saves{display:flex;flex-wrap:wrap;gap:4px 12px;margin:8px 0;font-size:14px}.saves small{width:100%;color:var(--muted);font-size:12px}
      .kv .sm{font-size:14px;line-height:1.3}
      .end{width:100%;margin-top:4px}
      .sw{display:flex;align-items:center;gap:8px;font-size:14px;margin:4px 0;min-height:36px}
      .sw input{flex:none;width:22px;height:22px;min-height:0;accent-color:#c53131}
      .hr{color:#c53131}small.hr{font-size:10px;margin:0 2px 0 3px;color:var(--muted)}
      #ask{position:fixed;inset:0;z-index:2147483647}
      #ask .shade{position:absolute;inset:0;background:rgba(0,0,0,.45);opacity:0;transition:opacity .2s}
      #ask .dlg{position:absolute;left:8px;right:8px;bottom:8px;max-width:560px;margin:0 auto;background:var(--bg);color:var(--fg);border-radius:16px;
        border-top:4px solid #c53131;padding:16px 16px 12px;box-shadow:0 -6px 30px rgba(0,0,0,.35);transform:translateY(110%);transition:transform .22s ease-out;
        padding-bottom:max(12px,env(safe-area-inset-bottom))}
      #ask.open .shade{opacity:1}#ask.open .dlg{transform:none}
      #asktitle{display:block;font-size:19px;margin-bottom:6px}
      #asksub{margin:6px 0 2px;color:var(--muted);font-size:14px}#askwarn{font-size:14px;margin:4px 0}
      #asklist{margin:0 0 8px;padding-left:20px;font-size:15px}#asklist li{margin:2px 0}
      .dlgbtns{display:flex;gap:8px;margin-top:10px}.dlgbtns button{flex:1;min-height:50px;font-size:16px;font-weight:600}
      #askyes{background:#c53131;border-color:#c53131;color:#fff}
      #toast{position:fixed;left:50%;transform:translateX(-50%);bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483647;max-width:min(92vw,520px);
        padding:10px 14px;border-radius:12px;background:#1d2226;color:#fff;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,.35)}
      #toast.ok{background:#1b6e2a}#toast.warn{background:#b00020}#toast.muted{background:#1d2226}
      .barr{display:flex;align-items:center}
      #panel.compmode{border-color:#2e7d5b}#panel.compmode .bar{background:#2e7d5b}
      #panel.atkmode{border-color:#3d5a80}#panel.atkmode .bar{background:#3d5a80}#panel.atkmode h3{border-color:#3d5a80}
      .mastbar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0;padding:6px 8px 6px 12px;border-radius:10px;background:rgba(61,90,128,.12);font-weight:700}
      .mastbar button{min-height:40px;background:#3d5a80;border-color:#3d5a80;color:#fff;font-weight:700}
      .mrems{display:flex;flex-direction:column;gap:6px;margin:6px 0}
      .mrem{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 6px 6px 10px;border-radius:8px;font-size:14px;font-weight:600}
      .mrem.vex{background:#dceaf7;color:#1d3c5c}.mrem.sap{background:#efe3f7;color:#43205e}.mrem.used{background:var(--chip);color:var(--muted)}
      .mrem button.mini{min-height:30px;min-width:34px;padding:0}
      .mast{width:100%;margin-top:4px;padding:6px 8px;border-radius:8px;background:rgba(61,90,128,.10);font-size:14px;border-left:4px solid #3d5a80}
      .mast .mhead{display:flex;align-items:center;justify-content:space-between;gap:8px}.mast .mhead b{color:#3d5a80}
      .mast .mhead button.mini{min-height:32px;background:#3d5a80;border-color:#3d5a80;color:#fff;font-weight:700}
      .mast.used{opacity:.6}.mast.none{background:none;border-left-color:var(--line);color:var(--muted);font-size:13px}
      :host(.dark) .mast .mhead b{color:#9cc3ef}:host(.dark) .mrem.vex{background:#1f3550;color:#cfe4fb}:host(.dark) .mrem.sap{background:#3a2650;color:#ecdcfb}
      #panel.ragemode{border-color:#d35400}#panel.ragemode .bar{background:#d35400}
      .rpip i{border-color:#d35400}.rpip.on i{background:#d35400}
      .ragego{width:100%;min-height:58px;margin:10px 0;background:#d35400;border-color:#d35400;color:#fff;font-size:18px;font-weight:700}
      .ragego small{display:block;font-size:12px;font-weight:400;opacity:.9}
      .ragebox{border:2px solid #d35400;border-radius:12px;padding:8px 10px;margin:8px 0;background:rgba(211,84,0,.08)}
      .rtop{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.rtop b{font-size:18px}.rtop small{color:var(--muted);font-size:12px}
      .chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
      .chips span{display:inline-flex;align-items:center;gap:4px;padding:4px 9px;border-radius:14px;background:rgba(211,84,0,.12);color:var(--fg);font-size:13px}
      .chips i{font-style:normal}.chips.off span{background:var(--chip);color:var(--muted)}
      .chipmore{min-height:28px;padding:2px 10px;font-size:13px;border-radius:14px}
      .rtabs{top:30px}.rtabs.nostick{position:static}.rtabs button[aria-selected=true]{background:#d35400}#panel.ragemode .tabs{border-bottom-color:#d35400}
      .ragebox .row button,.ragenext{min-height:46px}.restrow{margin-top:14px;opacity:.85}
      .atk .dmg.raged{color:#d35400}
      .reck .reckwarn{display:block;margin:0;padding:0;border:0;background:none;color:#ffd23f;font-size:13px;font-weight:700}
      .ragebox .dur i{background:#d35400}
      .ragenext{flex:2;background:#d35400;border-color:#d35400;color:#fff;font-weight:700;min-height:50px}.ragebox .row button{min-height:50px;flex:1}
      .ragelist li{margin:3px 0}
      .reck{width:100%;margin-top:6px;min-height:46px;font-weight:600;border:2px solid #d35400;color:#d35400;background:var(--card)}
      .atk .dt{font-size:14px;font-weight:600;color:var(--muted)}
      .atk small.adv{color:#d35400;font-weight:700}
      .reckbar{position:sticky;top:26px;z-index:2;margin:0 -12px 6px;padding:6px 12px;background:#ffd23f;color:#3a2400;font-weight:700;font-size:14px;border-bottom:2px solid #b38700}
      .reck.on{background:#7a2e00;border-color:#7a2e00;color:#fff}
      .frz{margin:6px 0 0;padding:6px 8px;border-radius:8px;background:#7a2e00;color:#fff;font-size:14px}.frz.used{background:var(--chip);color:var(--muted)}
      .frzline{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;padding:4px 6px 4px 8px;border-radius:8px;background:#7a2e00;color:#fff;font-size:14px}
      .frzline button.mini{min-height:34px;background:#fff;color:#7a2e00;border-color:#fff;font-weight:700}.ragelist.off{opacity:.6}
      .atks{display:grid;gap:6px;margin:6px 0}
      .atk{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--card)}
      .atk b{flex:1 1 140px;font-size:15px}.atk .hit{font-weight:700;font-size:17px}
      .atk .dmg{font-weight:700;font-size:17px;min-width:84px;text-align:right}.atk .ex{width:100%;text-align:right}.atk small{font-weight:400;color:var(--muted)}
      #panel.ragemode h3{border-color:#d35400}
      .atk .rd{order:4;width:100%;font-style:normal;font-size:12px;color:#d35400}.atk .rd + .rd{order:5}.atk .rd.off{color:var(--muted)}
      .pk{display:grid;gap:4px;margin:6px 0}
      .pk div{display:grid;grid-template-columns:1fr auto auto;align-items:baseline;gap:0 8px;border-bottom:1px solid var(--line);padding:6px 2px;font-size:14px}
      .pk b{font-size:15px;font-weight:600}.pk .v{font-size:19px;font-weight:700;text-align:right;min-width:36px}.pk .a{font-size:13px;font-weight:600;color:var(--muted);min-width:30px}
      .pk small{grid-column:1/-1;font-size:12px;color:var(--muted)}.pk .better .v,.pk .better .a{color:#d35400}
      .comp .pic.big{border-color:#2e7d5b}
      .comp .sheet{border-top:1px solid var(--line);padding-top:8px}
      button.mini.full{width:100%;min-height:36px;margin:2px 0 6px}
      #syncdot{font-size:15px;padding:2px 6px;border-radius:10px;background:rgba(255,255,255,.22);margin-right:2px}
      #syncdot.locked{background:#b3261e}
      #guard{padding:8px 12px 0}
      .guard{border:1px solid #c98a00;background:#fff6dd;color:#4a3500;border-radius:10px;padding:8px 10px;margin-bottom:6px;font-size:13px}
      .guard.lock{border-color:#b3261e;background:#fdecea;color:#5c1410}
      .guard p{margin:4px 0}.guard button{margin-top:4px;padding:6px 10px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit}
      .guard.upd{border-color:#2f6fb3;background:#e8f1fb;color:#0f2f52}
      .guard a.btn,.guard button{vertical-align:middle;line-height:1.3}
      .guard a.btn{display:inline-block;margin-top:4px;padding:6px 10px;border-radius:8px;border:1px solid currentColor;color:inherit;text-decoration:none;font:inherit}
      :host(.dark) .guard.upd{background:#132a40;color:#cfe4fb}
      #wtab.upd:not(.warn)::after{content:'';position:absolute;top:4px;right:4px;width:9px;height:9px;border-radius:50%;background:#2f8be6;box-shadow:0 0 0 2px #fff}
      .dcbox{display:flex;flex-direction:column;align-items:center;border:1px solid var(--line);border-radius:10px;padding:2px 10px;min-width:64px}
      .dcbox b{font-size:20px;line-height:1.1}.dcbox small{font-size:11px;color:var(--muted)}
      .cdpips{margin:2px 0 6px}
      .cdlist{display:grid;gap:6px}
      .cdfx{padding:8px 10px;margin:0;display:grid;grid-template-columns:1fr auto;gap:2px 10px;align-items:end}.cdfx p{margin:2px 0 0;font-size:13px;color:var(--muted)}
      .cdfx .cdhead{grid-column:1/-1}
      .cdhead{display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap}
      .cduse{min-height:40px;padding:4px 12px;white-space:nowrap;border-radius:8px;border:1px solid #b8860b;background:#fff7e0;font-weight:600}
      .cduse[disabled]{opacity:.45}
      :host(.dark) .cduse{background:#3a3014;color:#ffe9a8}
      .tabs.cltabs{border-bottom-color:#b8860b}.cltabs button[aria-selected=true]{background:#b8860b}.cltabs small{font-weight:400;opacity:.8}
      .clspell .cardhead{flex-wrap:wrap}.clval{flex-basis:100%;font-size:14px;margin-top:2px}
      .grades{display:grid;gap:4px;margin:6px 0}
      .grade{display:flex;gap:8px;align-items:center}.grade button{min-width:92px;min-height:36px;border-radius:8px;border:1px solid var(--line);background:var(--chip)}
      .grade button[disabled]{opacity:.45}
      .free{display:flex;align-items:center;gap:4px;padding:0 10px 8px;font-size:12px;color:var(--muted)}
      .note{font-size:13px;margin:6px 0}
      .concdmg input{width:90px}
      .loh{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;align-items:center}
      .lohpool b{font-size:28px;line-height:1}.lohpool small{display:block;color:var(--muted);font-size:12px}
      .lohctl{display:flex;gap:6px}.lohctl input{width:70px;min-height:40px;font-size:18px;text-align:center}.lohctl button{flex:1;min-height:40px;border-radius:8px;border:1px solid #2e7d5b;background:#e6f4ec;font-weight:600}
      .lohq{grid-column:1/-1;flex-wrap:wrap}
      :host(.dark) .lohctl button{background:#173a2a;color:#d7f5e5}
      .clspell.unprep{opacity:.6}
      .turnbar{display:flex;justify-content:space-between;align-items:center;margin:8px 0}.turnbar button{min-height:40px;padding:4px 14px;border-radius:8px;border:1px solid var(--line);background:var(--chip);font-weight:600}
      .sneak{border-radius:10px;padding:10px;font-weight:700;text-align:center;margin:4px 0 8px}
      .sneak.ok{background:#e3f4e8;color:#1d5e33;border:1px solid #2e7d5b}.sneak.no{background:var(--chip);color:var(--muted);border:1px dashed var(--line)}.sneak.done{background:#eef0f3;color:#3d4a5c;border:1px solid #9aa6b5}
      :host(.dark) .sneak.ok{background:#16382a;color:#c9f2da}:host(.dark) .sneak.done{background:#262c35;color:#c4ccd8}
      .chks{display:grid;gap:6px}.chk{display:flex;gap:10px;align-items:center;text-align:left;min-height:44px;padding:6px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card)}
      .chk i{width:24px;height:24px;border-radius:6px;border:2px solid var(--muted);display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:700;flex:none}
      .chk.on i{background:#2e7d5b;border-color:#2e7d5b;color:#fff}.chk small{display:block;color:var(--muted);font-size:12px}
      .cslist{display:grid;gap:6px}.cs{text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card)}.cs span{display:block;font-size:12px;color:var(--muted);margin-top:2px}
      .cs.on{border-color:#4a4a4a;box-shadow:inset 0 0 0 2px #4a4a4a}.cs[disabled]{opacity:.45}
      .rga{padding:8px 10px}.rga p{margin:4px 0}
      .trait{padding:8px 10px}.trait p{margin:4px 0;font-size:13px}.trait .rt.small{font-size:13px;color:var(--muted)}
      .trres{display:flex;align-items:center;gap:8px;margin:2px 0}.trres small{color:var(--muted)}
      .tract{flex-wrap:wrap;margin-top:4px}
      .trpass{font-size:13px;color:var(--muted)}.trpass p{margin:3px 0}
      .trmore summary{cursor:pointer;padding:6px 0;font-weight:600}
      :host(.dark) .guard{background:#3a2f12;color:#ffe3a3}:host(.dark) .guard.lock{background:#3d1714;color:#ffc9c3}
      #gear{font-size:20px}#restbtn{font-size:20px}#restbtn[aria-expanded=true]{background:rgba(255,255,255,.25);border-radius:10px}
      .restpop{display:flex;gap:8px;margin:8px 0}
      .restpop button{flex:1;display:flex;align-items:center;gap:10px;min-height:56px;text-align:left;border:2px solid var(--line);background:var(--card)}
      .restpop i{font-style:normal;font-size:26px}.restpop span{display:flex;flex-direction:column;font-weight:700;font-size:15px}.restpop small{font-weight:400;font-size:12px;color:var(--muted)}
      .settings{border:1px solid var(--line);border-radius:12px;padding:4px 12px 10px;margin:8px 0;background:var(--card)}
      .settings h3{margin-top:8px}
      .seg{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:8px 0}.seg small{width:100%;color:var(--muted);font-size:12px}
      .seg button{flex:1;min-height:40px}.seg button[aria-checked=true]{background:#c53131;border-color:#c53131;color:#fff}
      .done{width:100%;margin-top:4px}
      .pichead{display:flex;align-items:center;gap:10px}
      .cardhead .ct{display:block;font-size:inherit;color:inherit;min-width:0}
      .pic{width:44px;height:44px;border-radius:50%;object-fit:cover;flex:none;background:var(--chip);border:2px solid var(--line)}
      .cardhead .emo,.emo{display:inline-flex;align-items:center;justify-content:center;font-size:24px;color:inherit}
      .pic.big{width:52px;height:52px;border-color:#c53131}.emo.big{font-size:28px}
      .hudtop{align-items:center;gap:10px}.hudtop b{flex:1;text-align:left}.hudtop .pic{font-size:28px;color:inherit}
      .dur{height:4px;border-radius:2px;background:var(--chip);overflow:hidden;margin:6px 0 0}.dur i{display:block;height:100%;background:#8a6fbf}
      .conc{border:1px solid #8a6fbf;border-radius:10px;padding:6px 8px;margin:8px 0;background:rgba(138,111,191,.10);font-size:14px}
      .conc.check{border-width:2px;background:rgba(138,111,191,.20)}
      .concrow{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .concrow button.mini{min-height:34px}
      .concchk{margin-top:6px}.concchk .row{margin:6px 0 0}.concchk .row button{flex:1;min-height:42px}
      @media (max-width:480px){.abil{grid-template-columns:repeat(3,1fr);gap:6px}.ab i{font-size:20px}.ab b{font-size:12px}.ab span{font-size:13px}}
      @media (min-width:900px){#panel{left:auto;right:12px;top:12px;bottom:12px;width:440px;max-height:none}
        .tabs{top:30px}}
    </style>
    <button id="wtab" type="button" aria-expanded="false">🐾</button>
    <button id="ctab" class="tabbtn2" type="button" aria-expanded="false" hidden>🐶</button>
    <button id="rtab" class="tabbtn2" type="button" aria-expanded="false" hidden>🔥</button>
    <button id="atab" class="tabbtn2" type="button" aria-expanded="false" hidden>⚔️</button>
    <div id="panel" hidden role="dialog">
      <div class="bar"><span id="ttl"></span><span class="barr"><span id="syncdot" hidden>⇅</span><button type="button" id="restbtn">⛺</button><button type="button" id="gear">⚙</button><button type="button" id="close">×</button></span></div>
      <div id="modes" role="tablist"></div>
      <div id="guard" hidden></div>
      <div id="body"></div>
    </div>
    <div id="ask" hidden><div class="shade"></div><div class="dlg" role="alertdialog" aria-labelledby="asktitle">
      <b id="asktitle"></b><p id="askwarn" class="warn"></p><p id="asksub"></p><ul id="asklist"></ul>
      <div class="dlgbtns"><button type="button" id="askno"></button><button type="button" id="askyes"></button></div></div></div>
    <div id="toast" hidden role="status"></div>`;
    const tab = root.getElementById('wtab');
    const ctab = root.getElementById('ctab');
    const rtab = root.getElementById('rtab');
    const atab = root.getElementById('atab');
    // sichtbare Knöpfe untereinander am Rand stapeln
    const place = () => {
      let n = WILD_ONLY ? 0 : 1;
      for (const b of [tab, ctab, rtab, atab]) { if (b.hidden) continue; b.style.top = 'calc(' + cfg.y + '% + ' + (n * 52) + 'px)'; n++; }
    };
    place();
    WILD.place = place;
    tab.addEventListener('click', () => wildToggle(undefined, WILD.mode || 'wild'));
    root.getElementById('modes').addEventListener('click', e => {
      const b = e.target.closest('[data-mode]');
      if (!b) return;
      WILD.restOpen = false; WILD.settings = false;
      wildToggle(true, b.dataset.mode);
      root.getElementById('panel').scrollTop = 0;
    });
    ctab.addEventListener('click', () => wildToggle(undefined, 'comp'));
    rtab.addEventListener('click', () => wildToggle(undefined, 'rage'));
    atab.addEventListener('click', () => wildToggle(undefined, 'atk'));
    root.getElementById('close').addEventListener('click', () => wildToggle(false));
    root.getElementById('restbtn').addEventListener('click', () => { WILD.restOpen = !WILD.restOpen; WILD.settings = false; wildRender(); if (WILD.restOpen) root.getElementById('panel').scrollTop = 0; });
    root.getElementById('gear').addEventListener('click', () => { WILD.settings = !WILD.settings; WILD.restOpen = false; wildRender(); if (WILD.settings) root.getElementById('panel').scrollTop = 0; });
    // Bild nicht ladbar: Symbol zeigen
    root.getElementById('body').addEventListener('error', e => {
      const img = e.target;
      if (img.tagName !== 'IMG' || !img.dataset.emo) return;
      const sp = document.createElement('span'); sp.className = img.className + ' emo'; sp.textContent = img.dataset.emo; img.replaceWith(sp);
    }, true);
    root.getElementById('body').addEventListener('click', wildClick);
    root.getElementById('guard').addEventListener('click', wildClick);
    root.getElementById('askyes').addEventListener('click', () => {
      const a = root.getElementById('ask');
      const btn = WILD.pendingSel && root.getElementById('body').querySelector(WILD.pendingSel);
      if (!btn) { askClose(); return; }
      a.dataset.ok = '1';
      btn.click();
      a.dataset.ok = ''; askClose(); // falls der Knopf nicht bis zur Rückfrage kam
    });
    const no = () => { root.getElementById('ask').dataset.ok = ''; askClose(); };
    root.getElementById('askno').addEventListener('click', no);
    root.querySelector('#ask .shade').addEventListener('click', no);
    root.getElementById('toast').addEventListener('click', e => { e.currentTarget.hidden = true; });
    wildLabels();
    document.documentElement.appendChild(host);
  }

  // Panel nur zeigen, wenn der Charakter Tiergestalten oder Begleiter hat
  async function wildInit() {
    if (!charId()) return;
    WILD.lock = lockGet();
    if (WILD.lock) WILD.keepLocal = true;
    try {
      const d = await wildLoad(true);
      if (!d || !wildModes(d).length) return;
      buildWild();
      wildLabels();
      updCheck();
    } catch (e) { /* kein Zugriff: dann eben kein Panel */ }
  }

  if (!WILD_ONLY) {
    buildOverlay();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    rescan();
  }
  wildInit();
})();
