/* Speed Triage Mode (Zero-Flash Correct + 1s Wrong Flash with Diff) + Split Missed (50/kit) + Wiktionary Fallback */
(function () {
  'use strict';

  var SK = window.SK = window.SK || {};
  var triageOn = false;
  try { triageOn = localStorage.getItem('sk_speed_triage') === '1'; } catch (e) {}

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

  /* ---------- 1. Speed Triage: Word-Only Fast Audio + Exact Correct/Wrong Detection ---------- */
  var origSpeak = SK.speak;
  if (typeof origSpeak === 'function') {
    SK.speak = function (parts, onDone, rateOverride) {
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

  // Build a clear letter-by-letter comparison so you can see exactly what went wrong at a glance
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
          ? '<span style="color:#15803d;">' + escHtml(ca) + '</span>'
          : '<span style="background:#fee2e2;color:#b91c1c;padding:0 2px;border-radius:3px;text-decoration:line-through;">' + escHtml(ca) + '</span>';
      }
      if (cb) {
        rightHtml += match
          ? '<span style="color:#15803d;">' + escHtml(cb) + '</span>'
          : '<span style="background:#dcfce7;color:#15803d;padding:0 2px;border-radius:3px;font-weight:700;">' + escHtml(cb) + '</span>';
      }
    }

    return '<div id="skWrongDiff" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fff1f2;border:1px solid #fecdd3;font-family:monospace;font-size:1.05rem;line-height:1.5;">' +
      '<div><strong style="font-family:sans-serif;font-size:0.8rem;color:#9f1239;">YOURS:</strong> ' + (typedHtml || '<em style="color:#9f1239;">(blank)</em>') + '</div>' +
      '<div><strong style="font-family:sans-serif;font-size:0.8rem;color:#166534;">RIGHT:</strong> ' + rightHtml + '</div>' +
      '</div>';
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ---------- 2. Split Missed Words into 50-Word Kits ---------- */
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

  /* ---------- 3. Inject Toggle, Wrong Diff, & Speed Triage Auto-Advance ---------- */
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

    var nextBtn = findNextWordButton();
    if (!nextBtn) {
      lastHandledKey = '';
      clearTimeout(advanceTimer);
      return;
    }

    var P = SK.P;
    var wordIdx = (P && typeof P.i === 'number') ? P.i : -1;
    var targetWord = (P && P.list && P.list[wordIdx] && P.list[wordIdx].word) || '';
    var inp = document.getElementById('answer');
    var userGuess = inp ? inp.value : '';

    // Determine correctness accurately from the target word or exact "Correct" heading (NEVER broad [class*="ok"])
    var lines = (document.body.innerText || '').split('\n').map(function (l) { return l.trim(); });
    var hasCorrectHeading = lines.indexOf('Correct') !== -1 || lines.indexOf('Correct!') !== -1;
    var isCorrect = targetWord ? (normWord(userGuess) === normWord(targetWord)) : hasCorrectHeading;

    // On wrong answers (both in and out of Speed Triage), show the clear letter-by-letter diff!
    if (!isCorrect && targetWord && !document.getElementById('skWrongDiff')) {
      var diffHtml = buildLetterDiffHtml(userGuess, targetWord);
      if (diffHtml && nextBtn.parentElement) {
        nextBtn.insertAdjacentHTML('beforebegin', diffHtml);
      }
    }

    if (!triageOn) return;

    var key = wordIdx + ':' + userGuess;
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
      // Wrong answer: keep the Wrong screen + diff visible for 1 second, then advance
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
