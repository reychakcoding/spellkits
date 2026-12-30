/* Speed Triage Mode + Kit Completion Counter ("Done #x") + Split Missed (50/kit) + Wiktionary Fallback */
(function () {
  'use strict';

  var SK = window.SK = window.SK || {};
  var triageOn = false;
  try { triageOn = localStorage.getItem('sk_speed_triage') === '1'; } catch (e) {}

  var lastSpokenWord = '';

  /* ---------- 0. Wiktionary Definition Fallback ---------- */
  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var m = url.match(/dictionaryapi\.dev\/api\/v2\/entries\/en\/([^/?#]+)/i);
      if (!m) return origFetch.apply(this, arguments);
      var word = decodeURIComponent(m[1]).trim().toLowerCase();
      return origFetch.apply(this, arguments)
        .then(function (resp) { return (resp && resp.ok) ? resp : fetchFromWiktionary(word); })
        .catch(function () { return fetchFromWiktionary(word); });
    };
  }

  function stripHtml(html) {
    var tmp = document.createElement('div');
    tmp.innerHTML = String(html || '');
    return (tmp.textContent || tmp.innerText || '').replace(/\s+/g, ' ').trim();
  }

  function fetchFromWiktionary(word) {
    var host = ['en', 'wiktionary', 'org'].join('.');
    var path = ['', 'api', 'rest_v1', 'page', 'definition', encodeURIComponent(word)].join('/');
    var wikiUrl = 'https://' + host + path;

    return origFetch(wikiUrl)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var enList = data && data.en;
        if (!Array.isArray(enList) || !enList.length) {
          return new Response(JSON.stringify({ title: 'No Definitions Found' }), {
            status: 404, headers: { 'Content-Type': 'application/json' }
          });
        }
        var meanings = [];
        enList.forEach(function (entry) {
          var pos = (entry.partOfSpeech || '').toLowerCase();
          var defs = (entry.definitions || []).slice(0, 3).map(function (d) {
            var defText = stripHtml(d.definition);
            var exText = '';
            if (Array.isArray(d.examples) && d.examples.length) exText = stripHtml(d.examples[0]);
            else if (Array.isArray(d.parsedExamples) && d.parsedExamples.length) exText = stripHtml(d.parsedExamples[0].example);
            return defText ? { definition: defText, example: exText } : null;
          }).filter(Boolean);
          if (defs.length) meanings.push({ partOfSpeech: pos || 'word', definitions: defs });
        });
        if (!meanings.length) {
          return new Response(JSON.stringify({ title: 'No Definitions Found' }), {
            status: 404, headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify([{ word: word, phonetics: [], meanings: meanings }]), {
          status: 200, headers: { 'Content-Type': 'application/json' }
        });
      })
      .catch(function () {
        return new Response(JSON.stringify({ title: 'Lookup Failed' }), {
          status: 404, headers: { 'Content-Type': 'application/json' }
        });
      });
  }

  /* ---------- 1. Kit Completion Counter ("Done #x") ---------- */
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
      if (el.closest('#splitMissedBtn') || el.id === 'splitMissedBtn') return;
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

  /* ---------- 2. Speed Triage & Wrong Diff Card ---------- */
  var origSpeak = SK.speak;
  if (typeof origSpeak === 'function') {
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
      var pools = [P.words, P.queue, P.list, P.items, P.deck, P.cards, P.kit && P.kit.words];
      for (var p = 0; p < pools.length; p++) {
        if (Array.isArray(pools[p]) && pools[p][idx]) {
          var item = pools[p][idx];
          var w = typeof item === 'string' ? item : (item && item.word);
          if (w) return w;
        }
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

  function clearWrongDiff() {
    var old = document.getElementById('skWrongDiff');
    if (old) old.remove();
  }

  function clickNextWord() {
    clearWrongDiff();
    var btn = findNextWordButton();
    if (!btn) return;
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    if (findNextWordButton()) btn.click();
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function buildLetterDiffHtml(typed, correct) {
    var a = String(typed || '').trim();
    var b = String(correct || '').trim();
    if (!b) return '';
    var maxLen = Math.max(a.length, b.length);
    var typedHtml = '';
    var rightHtml = '';

    for (var i = 0; i < maxLen; i++) {
      var ca = a[i] || '';
      var cb = b[i] || '';
      var match = ca && cb && normWord(ca) === normWord(cb);
      if (ca) {
        typedHtml += match
          ? '<span style="color:#86efac;">' + escHtml(ca) + '</span>'
          : '<span style="background:rgba(239,68,68,0.28);color:#fca5a5;padding:0 2px;border-radius:3px;text-decoration:line-through;">' + escHtml(ca) + '</span>';
      }
      if (cb) {
        rightHtml += match
          ? '<span style="color:#86efac;">' + escHtml(cb) + '</span>'
          : '<span style="background:rgba(34,197,94,0.28);color:#86efac;padding:0 2px;border-radius:3px;font-weight:700;">' + escHtml(cb) + '</span>';
      }
    }

    return '<div id="skWrongDiff" style="margin-top:12px;padding:10px 14px;border-radius:10px;background:#261419;border:1px solid #991b1b;font-family:monospace;font-size:1.1rem;line-height:1.55;">' +
      '<div style="font-family:sans-serif;font-size:0.82rem;font-weight:700;color:#fca5a5;margin-bottom:4px;">✗ Incorrect</div>' +
      '<div><strong style="font-family:sans-serif;font-size:0.78rem;color:#fda4af;">YOURS:</strong> ' + (typedHtml || '<em style="color:#fda4af;">(blank)</em>') + '</div>' +
      '<div><strong style="font-family:sans-serif;font-size:0.78rem;color:#86efac;">RIGHT:</strong> ' + rightHtml + '</div>' +
      '</div>';
  }

  /* ---------- 3. Split Missed Words into 50-Word Kits ---------- */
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

  /* ---------- 4. Inject UI Controls, Completion Tracker & Speed Triage ---------- */
  var lastHandledKey = '';
  var advanceTimer = null;

  function syncUI() {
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
          splitBtn.style.cssText = 'display:block;width:100%;margin:6px 0 8px;font-size:0.78rem;padding:5px 8px;text-align:center;';
          splitBtn.onclick = splitMissedIntoKits;
          headings[i].insertAdjacentElement('afterend', splitBtn);
          break;
        }
      }
    }

    var bodyText = document.body.innerText || '';
    var arrLen = (SK.P && (SK.P.words || SK.P.queue || SK.P.list) || []).length;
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
      clearWrongDiff();
      lastHandledKey = '';
      clearTimeout(advanceTimer);
      return;
    }

    var P = SK.P;
    var wordIdx = (P && typeof P.i === 'number') ? P.i : -1;
    var targetWord = getCurrentTargetWord();
    var inp = document.getElementById('answer');
    var userGuess = inp ? inp.value : '';

    var lines = bodyText.split('\n').map(function (l) { return l.trim(); });
    var hasCorrectHeading = lines.indexOf('Correct') !== -1 || lines.indexOf('Correct!') !== -1;
    var isCorrect = targetWord ? (normWord(userGuess) === normWord(targetWord)) : hasCorrectHeading;

    if (!isCorrect && targetWord && !document.getElementById('skWrongDiff')) {
      var diffHtml = buildLetterDiffHtml(userGuess, targetWord);
      var voiceSayEl = document.getElementById('voiceSay');
      var anchor = (voiceSayEl && voiceSayEl.parentElement) || nextBtn.closest('form') || nextBtn.parentElement;
      if (diffHtml && anchor) {
        anchor.insertAdjacentHTML('afterend', diffHtml);
      }
    }

    if (!triageOn) return;

    var key = wordIdx + ':' + userGuess + ':' + targetWord;
    if (lastHandledKey === key) return;
    lastHandledKey = key;
    clearTimeout(advanceTimer);

    if (isCorrect) {
      var cards = document.querySelectorAll('div');
      for (var c = 0; c < cards.length; c++) {
        if (/^Correct\b/.test((cards[c].innerText || '').trim()) && cards[c].offsetHeight < 220) {
          cards[c].style.display = 'none';
        }
      }
      advanceTimer = setTimeout(clickNextWord, 15);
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
