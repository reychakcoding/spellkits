/* WOTC Auto-Definitions (Offline + Wiktionary + Datamuse) + Native Wrong Card Fix + Speed Triage + Done Counter */
(function () {
  'use strict';

  var SK = window.SK = window.SK || {};
  var triageOn = false;
  try { triageOn = localStorage.getItem('sk_speed_triage') === '1'; } catch (e) {}

  var lastSpokenWord = '';
  var DEF_CACHE_KEY = 'sk_wotc_defs_v4';
  var defCache = {};
  try { defCache = JSON.parse(localStorage.getItem(DEF_CACHE_KEY) || '{}') || {}; } catch (e) {}
  var inFlight = {};

  function saveDefCache() {
    try { localStorage.setItem(DEF_CACHE_KEY, JSON.stringify(defCache)); } catch (e) {}
  }

  function getLocalEntry(word) {
    var w = String(word || '').trim().toLowerCase();
    if (!w) return null;
    var local = window.SK_LOCAL_DICT || {};
    if (local[w] && local[w].definition) return local[w];
    if (defCache[w] && defCache[w].definition) return defCache[w];
    return null;
  }

  /* ---------- 0. Intercept ALL Dictionary Requests Before app.js Runs ---------- */
  var origFetch = window.fetch;

  function fetchWithTimeout(url, ms) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; resolve(null); }
      }, ms || 2500);

      origFetch(url)
        .then(function (r) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(r && r.ok ? r.json() : null);
        })
        .catch(function () {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(null);
        });
    });
  }

  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var m = url.match(/dictionaryapi\.dev\/api\/v2\/entries\/en\/([^/?#]+)/i);
      if (!m) return origFetch.apply(this, arguments);
      var word = decodeURIComponent(m[1]).trim().toLowerCase();
      return fetchWordEntry(word).then(function (entry) {
        if (!entry || !entry.definition) {
          return new Response(JSON.stringify({ title: 'No Definitions Found' }), {
            status: 404, headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify([{
          word: word,
          origin: entry.origin || '',
          phonetics: [],
          meanings: [{
            partOfSpeech: entry.pos || 'word',
            definitions: [{ definition: entry.definition, example: entry.sentence || '' }]
          }]
        }]), {
          status: 200, headers: { 'Content-Type': 'application/json' }
        });
      });
    };
  }

  function parseWiktionaryExtract(extract) {
    var lines = String(extract || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var pos = '';
    var def = '';
    var inEnglish = false;
    var posSet = /^(noun|verb|adjective|adverb|preposition|conjunction|interjection|pronoun|determiner|article|prefix|suffix)$/i;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^==\s*English\s*==$/i.test(line)) { inEnglish = true; continue; }
      if (inEnglish && /^==[^=]/.test(line)) break;
      if (!inEnglish) continue;

      var headingMatch = line.match(/^===+\s*([^=]+?)\s*===+$/);
      if (headingMatch) {
        var h = headingMatch[1].trim();
        if (posSet.test(h)) pos = h.toLowerCase();
        continue;
      }
      if (pos && !def && line.length > 8 && !/^(=|Etymology|Pronunciation|Synonyms|Antonyms|Derived|Related|Translations|References|Further reading)/i.test(line)) {
        def = line;
        break;
      }
    }
    return def ? { pos: pos, definition: def } : null;
  }

  function fetchWordEntry(rawWord) {
    var word = String(rawWord || '').trim().toLowerCase();
    if (!word) return Promise.resolve(null);

    var cached = getLocalEntry(word);
    if (cached) return Promise.resolve(cached);
    if (inFlight[word]) return inFlight[word];

    // CORS-safe Wiktionary Action API (origin=*) + Datamuse fallback (skips blocked dictionaryapi.dev!)
    var wikiApiUrl = 'https://' + ['en', 'wiktionary', 'org'].join('.') +
      '/w/api.php?action=query&prop=extracts&explaintext=1&format=json&origin=*&titles=' + encodeURIComponent(word);
    var dmUrl = 'https://' + ['api', 'datamuse', 'com'].join('.') +
      '/words?sp=' + encodeURIComponent(word) + '&md=dp&max=1';

    inFlight[word] = fetchWithTimeout(wikiApiUrl, 2500)
      .then(function (wjson) {
        var pages = wjson && wjson.query && wjson.query.pages;
        if (!pages) return null;
        var pageKeys = Object.keys(pages);
        for (var i = 0; i < pageKeys.length; i++) {
          var ext = pages[pageKeys[i]] && pages[pageKeys[i]].extract;
          var parsed = parseWiktionaryExtract(ext);
          if (parsed && parsed.definition) {
            return {
              word: word,
              pos: parsed.pos || '',
              origin: '',
              definition: parsed.definition,
              sentence: ''
            };
          }
        }
        return null;
      })
      .then(function (res) {
        if (res) return res;
        return fetchWithTimeout(dmUrl, 2200).then(function (dm) {
          if (Array.isArray(dm) && dm[0] && Array.isArray(dm[0].defs) && dm[0].defs.length) {
            var parts = dm[0].defs[0].split('\t');
            return {
              word: word,
              pos: parts[0] || '',
              origin: '',
              definition: parts[1] || parts[0] || '',
              sentence: ''
            };
          }
          return null;
        });
      })
      .then(function (finalEntry) {
        delete inFlight[word];
        if (finalEntry && finalEntry.definition) {
          defCache[word] = finalEntry;
          saveDefCache();
        }
        return finalEntry;
      });

    return inFlight[word];
  }

  /* ---------- 1. Hydrate window.SK_LIBRARY for All WOTC Kits ---------- */
  function hydrateWotcLibrary() {
    var lib = window.SK_LIBRARY;
    if (!Array.isArray(lib)) return;
    lib.forEach(function (kit) {
      if (!kit || !/\bWOTC\b|Words of the Champions/i.test(kit.name || '')) return;
      if (!Array.isArray(kit.words)) return;
      kit.words = kit.words.map(function (item) {
        var wStr = typeof item === 'string' ? item : (item && item.word);
        if (!wStr) return item;
        var entry = getLocalEntry(wStr);
        if (!entry) return item;
        if (typeof item === 'string') {
          return {
            word: item,
            pos: entry.pos || '',
            origin: entry.origin || '',
            definition: entry.definition || '',
            sentence: entry.sentence || ''
          };
        }
        return Object.assign({}, item, {
          pos: item.pos || entry.pos || '',
          origin: item.origin || entry.origin || '',
          definition: item.definition || entry.definition || '',
          sentence: item.sentence || entry.sentence || ''
        });
      });
    });
  }
  hydrateWotcLibrary();

  /* ---------- Batch Cache All WOTC Words (Saves Offline + Optional dict-local.js Download) ---------- */
  var batchRunning = false;
  function batchCacheAllWotc(btn) {
    if (batchRunning) return;
    var lib = window.SK_LIBRARY || [];
    var allWords = [];
    var seen = {};
    lib.forEach(function (kit) {
      if (!kit || !/\bWOTC\b|Words of the Champions/i.test(kit.name || '')) return;
      (kit.words || []).forEach(function (item) {
        var w = typeof item === 'string' ? item : (item && item.word);
        var key = String(w || '').trim().toLowerCase();
        if (key && !seen[key]) {
          seen[key] = true;
          allWords.push(key);
        }
      });
    });

    if (!allWords.length) {
      alert('No WOTC words found in SK_LIBRARY.');
      return;
    }

    var missing = allWords.filter(function (w) { return !getLocalEntry(w); });
    if (!missing.length) {
      hydrateWotcLibrary();
      if (confirm('All ' + allWords.length + ' WOTC definitions are already cached! Download full dict-local.js file to commit to GitHub?')) {
        downloadDictLocalFile(allWords);
      }
      return;
    }

    batchRunning = true;
    var done = 0;
    var total = missing.length;
    var idx = 0;

    function nextWorker() {
      if (idx >= total) return Promise.resolve();
      var w = missing[idx++];
      return fetchWordEntry(w).then(function () {
        done++;
        if (btn) btn.textContent = '⏳ Caching WOTC: ' + done + '/' + total;
        return nextWorker();
      });
    }

    // Run 6 concurrent requests so 750 words finish in ~12 seconds
    var workers = [];
    for (var k = 0; k < 6; k++) workers.push(nextWorker());

    Promise.all(workers).then(function () {
      batchRunning = false;
      hydrateWotcLibrary();
      if (btn) btn.textContent = '✅ WOTC Defs Ready (' + allWords.length + ')';
      if (confirm('Finished caching all ' + allWords.length + ' WOTC definitions! Download dict-local.js so you can commit it permanently to your repo?')) {
        downloadDictLocalFile(allWords);
      }
    });
  }

  function downloadDictLocalFile(allWords) {
    var out = {};
    allWords.forEach(function (w) {
      var e = getLocalEntry(w);
      if (e && e.definition) {
        out[w] = {
          pos: e.pos || '',
          origin: e.origin || '',
          definition: e.definition || '',
          sentence: e.sentence || ''
        };
      }
    });
    var content = '/* Complete Offline WOTC Dictionary for SpellKits */\nwindow.SK_LOCAL_DICT = ' + JSON.stringify(out, null, 2) + ';\n';
    var blob = new Blob([content], { type: 'application/javascript' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dict-local.js';
    a.click();
  }

  /* ---------- Direct Handler for "Fill in" & "Fill in missing details" Buttons ---------- */
  function fillRowInputs(row, entry) {
    if (!row || !entry) return false;
    var changed = false;
    var inputs = row.querySelectorAll('input, textarea, select');
    inputs.forEach(function (el) {
      var hint = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
      if (/pos|part/.test(hint) && !el.value && entry.pos) {
        el.value = entry.pos;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        changed = true;
      } else if (/origin|lang|etym/.test(hint) && !el.value && entry.origin) {
        el.value = entry.origin;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        changed = true;
      } else if (/def|meaning/.test(hint) && !el.value && entry.definition) {
        el.value = entry.definition;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        changed = true;
      } else if (/sent|example/.test(hint) && !el.value && entry.sentence) {
        el.value = entry.sentence;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        changed = true;
      }
    });
    return changed;
  }

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest('button');
    if (!btn) return;
    var label = (btn.textContent || '').trim();

    if (/^fill in$/i.test(label)) {
      var row = btn.closest('tr, .word-row, .editor-row, li, div');
      if (!row) return;
      var wordInp = row.querySelector('input[type="text"], input:not([type])');
      var w = wordInp ? wordInp.value.trim() : '';
      if (!w) return;
      btn.textContent = 'Filling…';
      fetchWordEntry(w).then(function (entry) {
        btn.textContent = 'Fill in';
        if (entry) fillRowInputs(row, entry);
      });
    }

    if (/^fill in missing details$/i.test(label)) {
      var rows = document.querySelectorAll('tr, .word-row, .editor-row');
      rows.forEach(function (r) {
        var inp = r.querySelector('input[type="text"], input:not([type])');
        var w = inp ? inp.value.trim() : '';
        if (w) {
          fetchWordEntry(w).then(function (entry) {
            if (entry) fillRowInputs(r, entry);
          });
        }
      });
    }
  }, true);

  /* ---------- Auto-Enrich WOTC Active Word & CLUES Box ---------- */
  function isWotcSession() {
    var P = SK.P;
    var kitObj = P && (P.kit || (Array.isArray(SK.kits) && P.kitId ? SK.kits.find(function (k) { return k.id === P.kitId; }) : null));
    var titleText = ((kitObj && kitObj.name) || (P && (P.kitName || P.name)) || document.body.innerText || '').slice(0, 500);
    return /\bWOTC\b|Words of the Champions/i.test(titleText);
  }

  function getActivePool() {
    var P = SK.P;
    if (!P) return [];
    var pools = [P.words, P.queue, P.list, P.items, P.deck, P.cards, P.kit && P.kit.words];
    for (var i = 0; i < pools.length; i++) {
      if (Array.isArray(pools[i]) && pools[i].length) return pools[i];
    }
    return [];
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var lastEnrichedWord = '';
  function enrichWotcCurrentAndNext() {
    if (!isWotcSession()) return;
    var pool = getActivePool();
    var P = SK.P;
    var idx = (P && typeof P.i === 'number') ? P.i : 0;
    var curItem = pool[idx];
    var wStr = typeof curItem === 'string' ? curItem : (curItem && curItem.word) || lastSpokenWord;
    if (!wStr) return;

    for (var offset = 0; offset < 4; offset++) {
      var future = pool[idx + offset];
      var fw = typeof future === 'string' ? future : (future && future.word);
      if (fw) fetchWordEntry(fw);
    }

    var key = wStr.toLowerCase();
    if (lastEnrichedWord === key && document.getElementById('skWotcClues')) return;

    fetchWordEntry(wStr).then(function (entry) {
      if (!entry || !entry.definition) return;
      lastEnrichedWord = key;

      if (typeof pool[idx] === 'string') {
        pool[idx] = {
          word: pool[idx],
          pos: entry.pos,
          origin: entry.origin,
          definition: entry.definition,
          sentence: entry.sentence
        };
      } else if (pool[idx] && typeof pool[idx] === 'object') {
        if (!pool[idx].definition) pool[idx].definition = entry.definition;
        if (!pool[idx].pos) pool[idx].pos = entry.pos;
        if (!pool[idx].origin && entry.origin) pool[idx].origin = entry.origin;
        if (!pool[idx].sentence && entry.sentence) pool[idx].sentence = entry.sentence;
      }

      var clueCells = document.querySelectorAll('div, td, p, span');
      for (var c = 0; c < clueCells.length; c++) {
        if ((clueCells[c].textContent || '').trim() === 'No details yet.') {
          var box = document.getElementById('skWotcClues') || document.createElement('div');
          box.id = 'skWotcClues';
          box.style.cssText = 'color:#e2e8f0;font-size:0.92rem;line-height:1.45;';
          box.innerHTML =
            (entry.pos ? '<span style="color:#93c5fd;font-weight:700;text-transform:uppercase;font-size:0.76rem;margin-right:6px;">' + escHtml(entry.pos) + '</span>' : '') +
            (entry.origin ? '<span style="color:#fcd34d;font-size:0.76rem;margin-right:8px;">[' + escHtml(entry.origin) + ']</span>' : '') +
            '<span>' + escHtml(entry.definition) + '</span>' +
            (entry.sentence ? '<div style="color:#94a3b8;font-style:italic;margin-top:4px;">“' + escHtml(entry.sentence) + '”</div>' : '');
          clueCells[c].innerHTML = '';
          clueCells[c].appendChild(box);
          break;
        }
      }
    });
  }

  /* ---------- 2. Kit Completion Counter ("Done #x") ---------- */
  var COUNTS_KEY = 'sk_kit_done_counts';
  var countedSessionToken = '';

  function loadDoneCounts() {
    try { return JSON.parse(localStorage.getItem(COUNTS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveDoneCounts(map) {
    try { localStorage.setItem(COUNTS_KEY, JSON.stringify(map)); } catch (e) {}
  }

  function normKitKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function getActiveKitInfo() {
    var P = SK.P;
    if (!P) return null;
    var kitObj = P.kit || (Array.isArray(SK.kits) && P.kitId ? SK.kits.find(function (k) { return k.id === P.kitId; }) : null);
    var name = (kitObj && kitObj.name) || P.kitName || P.name || '';
    if (!name) {
      var h = document.querySelector('.practice-head h2, .kit-title, main h1, main h2');
      if (h) name = (h.textContent || '').trim();
    }
    var id = (kitObj && kitObj.id) || P.kitId || normKitKey(name);
    if (!id && !name) return null;
    return { id: String(id), name: String(name || id) };
  }

  function incrementKitDone(info) {
    if (!info) return;
    var map = loadDoneCounts();
    var k1 = info.id;
    var k2 = normKitKey(info.name);
    var cur = Math.max(map[k1] || 0, map[k2] || 0) + 1;
    if (k1) map[k1] = cur;
    if (k2) map[k2] = cur;
    saveDoneCounts(map);
  }

  function renderKitDoneBadges() {
    var map = loadDoneCounts();
    if (!Object.keys(map).length) return;

    var items = document.querySelectorAll('[data-kit-id], [data-id], .kit-item, .kit-row, .side-item, aside button, aside li, nav button, nav li');
    items.forEach(function (el) {
      if (el.closest('#splitMissedBtn') || el.id === 'splitMissedBtn' || el.id === 'cacheWotcBtn') return;
      var rawId = el.getAttribute('data-kit-id') || el.getAttribute('data-id') || '';
      var labelEl = el.querySelector('.kit-name, .name, strong, span') || el;
      var rawText = (labelEl.textContent || el.textContent || '').replace(/Done\s*\d+x/gi, '').trim();
      if (!rawText || rawText.length > 90) return;

      var count = (rawId && map[rawId]) || map[normKitKey(rawText)] || 0;
      if (!count) return;

      var existingBadge = el.querySelector('.sk-done-badge');
      var badgeText = 'Done ' + count + 'x';
      if (existingBadge) {
        if (existingBadge.textContent !== badgeText) existingBadge.textContent = badgeText;
        return;
      }

      var badge = document.createElement('span');
      badge.className = 'sk-done-badge';
      badge.textContent = badgeText;
      badge.title = 'Completed ' + count + ' time(s) — click to edit count';
      var isFivePlus = count >= 5;
      badge.style.cssText =
        'display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;font-size:0.72rem;font-weight:700;vertical-align:middle;cursor:pointer;' +
        (isFivePlus
          ? 'background:#14532d;color:#86efac;border:1px solid #22c55e;'
          : 'background:#0c4a6e;color:#7dd3fc;border:1px solid #0284c7;');

      badge.addEventListener('click', function (ev) {
        ev.stopPropagation();
        ev.preventDefault();
        var nextVal = prompt('Set completed count for "' + rawText + '":', String(count));
        if (nextVal === null) return;
        var parsed = parseInt(nextVal, 10);
        if (isNaN(parsed) || parsed < 0) return;
        var updated = loadDoneCounts();
        if (rawId) updated[rawId] = parsed;
        updated[normKitKey(rawText)] = parsed;
        saveDoneCounts(updated);
        if (parsed === 0) badge.remove();
        else badge.textContent = 'Done ' + parsed + 'x';
      });

      el.appendChild(badge);
    });
  }

  /* ---------- 3. Speed Triage ---------- */
  function hookSpeak() {
    if (typeof SK.speak !== 'function' || SK.speak._triageWrapped) return;
    var origSpeak = SK.speak;
    SK.speak = function (parts, onDone, rateOverride) {
      var list = Array.isArray(parts) ? parts : [String(parts || '')];
      if (list[0] && !/^(Part of speech|Language of origin|Definition|Sentence|No )/i.test(list[0])) {
        lastSpokenWord = String(list[0]).trim();
      }
      if (triageOn && Array.isArray(parts) && parts.length > 2) {
        var fastRate = rateOverride || Math.min(1.3, ((SK.prefs && SK.prefs.rate) || 0.92) * 1.18);
        return origSpeak.call(this, [parts[0]], onDone, fastRate);
      }
      return origSpeak.apply(this, arguments);
    };
    SK.speak._triageWrapped = true;
  }

  function normWord(s) {
    var str = String(s || '').trim().toLowerCase();
    if (typeof SK.foldMarks === 'function') str = SK.foldMarks(str);
    return str.replace(/\s+/g, ' ');
  }

  function getCurrentTargetWord() {
    var P = SK.P;
    if (P) {
      var idx = typeof P.i === 'number' ? P.i : 0;
      var pool = getActivePool();
      if (pool[idx]) {
        var item = pool[idx];
        var w = typeof item === 'string' ? item : (item && item.word);
        if (w) return w;
      }
      if (P.cur && (typeof P.cur === 'string' || P.cur.word)) {
        return typeof P.cur === 'string' ? P.cur : P.cur.word;
      }
      if (P.word && typeof P.word === 'string') return P.word;
    }
    return lastSpokenWord || '';
  }

  function findNextWordButton() {
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var label = (btns[i].textContent || '').trim();
      if (/^(next word|finish|see results)\b/i.test(label) && !btns[i].disabled) {
        return btns[i];
      }
    }
    return null;
  }

  function clickNextWord() {
    var btn = findNextWordButton();
    if (!btn) return;
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    if (findNextWordButton()) btn.click();
  }

  function ensureNativeResultVisible() {
    var all = document.querySelectorAll('div');
    for (var i = 0; i < all.length; i++) {
      if (all[i].style.display === 'none' && /^(Correct|Incorrect|Wrong|The right spelling|Almost)\b/i.test((all[i].textContent || '').trim())) {
        all[i].style.display = '';
      }
    }
  }

  /* ---------- 4. Split Missed Words into 50-Word Kits ---------- */
  function findMissedWordsAndStorageKey() {
    var bestKey = null;
    var bestArr = null;
    var candidates = [SK.missed, SK.missedWords, SK.state && SK.state.missed];
    for (var c = 0; c < candidates.length; c++) {
      if (Array.isArray(candidates[c]) && candidates[c].length) {
        bestArr = candidates[c];
        break;
      }
    }
    var kitsKey = null;
    var kitsArr = null;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!/sk|spell|kit|miss/i.test(k)) continue;
      try {
        var parsed = JSON.parse(localStorage.getItem(k));
        if (Array.isArray(parsed) && parsed.length) {
          if (parsed[0] && Array.isArray(parsed[0].words)) {
            kitsKey = k;
            kitsArr = parsed;
          } else if (!bestArr && (typeof parsed[0] === 'string' || (parsed[0] && parsed[0].word))) {
            bestKey = k;
            bestArr = parsed;
          }
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.kits)) { kitsKey = k; kitsArr = parsed; }
          if (!bestArr && Array.isArray(parsed.missed) && parsed.missed.length) {
            bestKey = k;
            bestArr = parsed.missed;
          }
        }
      } catch (e) {}
    }
    return { missed: bestArr || [], missedKey: bestKey, kitsKey: kitsKey, kitsData: kitsArr };
  }

  function splitMissedIntoKits() {
    var found = findMissedWordsAndStorageKey();
    var rawMissed = found.missed;
    if (!rawMissed.length) {
      alert('You have 0 missed words right now! Practice a kit first so missed words are collected.');
      return;
    }

    var seen = {};
    var cleanWords = [];
    rawMissed.forEach(function (item) {
      var wObj = typeof item === 'string' ? { word: item } : item;
      if (!wObj || !wObj.word) return;
      var key = String(wObj.word).trim().toLowerCase();
      if (!key || seen[key]) return;
      seen[key] = true;
      cleanWords.push(wObj);
    });

    var prefix = prompt(
      'Enter a kit name prefix for your ' + cleanWords.length + ' missed words\n' +
      '(Creates <prefix>_missed_1, <prefix>_missed_2, etc. in 50-word kits):',
      'wotc'
    );
    if (!prefix) return;
    prefix = prefix.trim().replace(/\s+/g, '_');

    var CHUNK = 50;
    var newKits = [];
    for (var i = 0, num = 1; i < cleanWords.length; i += CHUNK, num++) {
      var slice = cleanWords.slice(i, i + CHUNK);
      newKits.push({
        id: prefix + '_missed_' + num + '_' + Date.now(),
        name: prefix + '_missed_' + num,
        created: Date.now(),
        words: slice
      });
    }

    if (Array.isArray(SK.kits)) {
      SK.kits = newKits.concat(SK.kits);
    }
    if (found.kitsKey && found.kitsData) {
      if (Array.isArray(found.kitsData)) {
        localStorage.setItem(found.kitsKey, JSON.stringify(newKits.concat(found.kitsData)));
      } else if (Array.isArray(found.kitsData.kits)) {
        found.kitsData.kits = newKits.concat(found.kitsData.kits);
        localStorage.setItem(found.kitsKey, JSON.stringify(found.kitsData));
      }
    } else {
      var existing = [];
      try { existing = JSON.parse(localStorage.getItem('sk_kits') || '[]'); } catch (e) {}
      localStorage.setItem('sk_kits', JSON.stringify(newKits.concat(existing)));
    }

    alert('Created ' + newKits.length + ' kit(s) (' + prefix + '_missed_1 to ' + prefix + '_missed_' + newKits.length + ')! Reloading dashboard...');
    location.reload();
  }

  /* ---------- 5. Inject UI Controls, Completion Tracker & Speed Triage ---------- */
  var lastHandledKey = '';
  var advanceTimer = null;

  function syncUI() {
    hookSpeak();
    hydrateWotcLibrary();
    ensureNativeResultVisible();

    var speakBtn = document.getElementById('speakBtn');
    if (speakBtn && speakBtn.parentElement && !document.getElementById('triageToggleBtn')) {
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.id = 'triageToggleBtn';
      toggle.className = 'btn';
      toggle.style.cssText = 'margin-left:6px;font-weight:600;';
      toggle.onclick = function () {
        triageOn = !triageOn;
        try { localStorage.setItem('sk_speed_triage', triageOn ? '1' : '0'); } catch (e) {}
        updateTriageToggle();
      };
      speakBtn.parentElement.appendChild(toggle);
      updateTriageToggle();
    }

    if (!document.getElementById('splitMissedBtn')) {
      var headings = document.querySelectorAll('h1, h2, h3, .section-head, .dash-head, .side-label');
      for (var i = 0; i < headings.length; i++) {
        var txt = (headings[i].textContent || '').trim();
        if (/^(your kits|my kits|missed words|kits)$/i.test(txt)) {
          var splitBtn = document.createElement('button');
          splitBtn.type = 'button';
          splitBtn.id = 'splitMissedBtn';
          splitBtn.className = 'btn';
          splitBtn.textContent = '✂️ Split Missed (50/kit)';
          splitBtn.title = 'Split all missed words into 50-word kits';
          splitBtn.style.cssText = 'display:block;width:100%;margin:6px 0 4px;font-size:0.78rem;padding:5px 8px;text-align:center;';
          splitBtn.onclick = splitMissedIntoKits;
          headings[i].insertAdjacentElement('afterend', splitBtn);

          var cacheBtn = document.createElement('button');
          cacheBtn.type = 'button';
          cacheBtn.id = 'cacheWotcBtn';
          cacheBtn.className = 'btn';
          cacheBtn.textContent = '📥 Cache All WOTC Defs';
          cacheBtn.title = 'Fetch & save definitions for the entire WOTC list';
          cacheBtn.style.cssText = 'display:block;width:100%;margin:0 0 8px;font-size:0.78rem;padding:5px 8px;text-align:center;';
          cacheBtn.onclick = function () { batchCacheAllWotc(cacheBtn); };
          splitBtn.insertAdjacentElement('afterend', cacheBtn);
          break;
        }
      }
    }

    enrichWotcCurrentAndNext();

    var bodyText = document.body.innerText || '';
    var arrLen = getActivePool().length;
    if (/\b(Practice again|Session complete|Kit complete)\b/i.test(bodyText)) {
      var info = getActiveKitInfo();
      var sessionSig = info ? (info.id + ':' + arrLen) : '';
      if (info && countedSessionToken !== sessionSig) {
        countedSessionToken = sessionSig;
        incrementKitDone(info);
      }
    } else if (SK.P && SK.P.stage === 'asking' && SK.P.i === 0) {
      countedSessionToken = '';
    }

    renderKitDoneBadges();

    var nextBtn = findNextWordButton();
    if (!nextBtn) {
      lastHandledKey = '';
      clearTimeout(advanceTimer);
      return;
    }

    if (!triageOn) return;

    var P = SK.P;
    var wordIdx = (P && typeof P.i === 'number') ? P.i : -1;
    var targetWord = getCurrentTargetWord();
    var inp = document.getElementById('answer');
    var userGuess = inp ? inp.value : '';

    var lines = bodyText.split('\n').map(function (l) { return l.trim(); });
    var hasCorrectHeading = lines.indexOf('Correct') !== -1 || lines.indexOf('Correct!') !== -1;
    var isCorrect = targetWord ? (normWord(userGuess) === normWord(targetWord)) : hasCorrectHeading;

    var key = wordIdx + ':' + userGuess + ':' + targetWord;
    if (lastHandledKey === key) return;
    lastHandledKey = key;
    clearTimeout(advanceTimer);

    if (isCorrect) {
      advanceTimer = setTimeout(clickNextWord, 0);
    } else {
      advanceTimer = setTimeout(clickNextWord, 1000);
    }
  }

  function updateTriageToggle() {
    var toggle = document.getElementById('triageToggleBtn');
    if (!toggle) return;
    toggle.textContent = triageOn ? '⚡ Speed Triage: ON' : '⚡ Speed Triage: OFF';
    toggle.style.background = triageOn ? '#fef3c7' : '';
    toggle.style.color = triageOn ? '#92400e' : '';
    toggle.style.border = triageOn ? '1px solid #f59e0b' : '';
  }

  var observer = new MutationObserver(syncUI);
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
    syncUI();
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      observer.observe(document.body, { childList: true, subtree: true });
      syncUI();
    });
  }
})();
