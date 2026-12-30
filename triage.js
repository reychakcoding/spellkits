/* Speed Triage Mode (Zero-Frame Correct + 1s Wrong Flash) + Split Missed (50/kit) + Wiktionary Fallback */
(function () {
  'use strict';

  var SK = window.SK = window.SK || {};
  var triageOn = false;
  try { triageOn = localStorage.getItem('sk_speed_triage') === '1'; } catch (e) {}

  // Inject CSS rule to suppress any green "Correct" result card while Speed Triage is active
  var style = document.createElement('style');
  style.textContent =
    'body.sk-triage-on .res.ok, body.sk-triage-on .result.ok, body.sk-triage-on .feedback.ok, body.sk-triage-on [data-result="ok"] { display: none !important; }';
  (document.head || document.documentElement).appendChild(style);

  function applyBodyFlag() {
    if (document.body) document.body.classList.toggle('sk-triage-on', triageOn);
  }
  applyBodyFlag();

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

  /* ---------- 1. Speed Triage: Word-Only Fast Audio + Capture-Phase Zero-Frame Skip ---------- */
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

  function clickNextWord() {
    if (!SK.P || SK.P.stage !== 'checked') return;
    var nextBtn = document.getElementById('nextBtn') || document.querySelector('[data-act="next"]');
    if (nextBtn) {
      nextBtn.click();
      return;
    }
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      if (/^(next|finish|done)\b/i.test((btns[i].textContent || '').trim())) {
        btns[i].click();
        return;
      }
    }
  }

  var wrongTimer = null;
  var handledIndex = -1;

  function handleSubmissionTransition() {
    if (!triageOn || !SK.P || SK.view !== 'practice') return;
    var P = SK.P;
    if (P.stage !== 'asking') return;
    var inp = document.getElementById('answer');
    var targetWord = (P.list && P.list[P.i] && P.list[P.i].word) || '';
    var userGuess = inp ? inp.value : '';
    var willBeCorrect = targetWord && normWord(userGuess) === normWord(targetWord);

    // Run right after app.js's synchronous submit handler finishes in the same event turn
    Promise.resolve().then(function () {
      if (!triageOn || !SK.P || SK.P.stage !== 'checked') return;
      handledIndex = SK.P.i;
      clearTimeout(wrongTimer);
      if (willBeCorrect) {
        clickNextWord();
      } else {
        wrongTimer = setTimeout(clickNextWord, 1000);
      }
    });
  }

  // Capture-phase listeners catch Enter / Submit / Check button BEFORE app.js runs!
  document.addEventListener('submit', function () {
    handleSubmissionTransition();
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && document.activeElement && document.activeElement.id === 'answer') {
      handleSubmissionTransition();
    }
  }, true);

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'checkBtn' || btn.type === 'submit' || /^check\b/i.test((btn.textContent || '').trim())) {
      handleSubmissionTransition();
    }
  }, true);

  // Also wrap SK.submitAnswer for voice-triggered "done" submissions
  function hookSubmitAnswer() {
    if (typeof SK.submitAnswer !== 'function' || SK.submitAnswer._triageHooked) return;
    var origSubmit = SK.submitAnswer;
    SK.submitAnswer = function () {
      var P = SK.P;
      var inp = document.getElementById('answer');
      var targetWord = (P && P.list && P.list[P.i] && P.list[P.i].word) || '';
      var userGuess = inp ? inp.value : '';
      var willBeCorrect = triageOn && P && P.stage === 'asking' && targetWord &&
        normWord(userGuess) === normWord(targetWord);

      var res = origSubmit.apply(this, arguments);

      if (triageOn && SK.P && SK.P.stage === 'checked') {
        handledIndex = SK.P.i;
        clearTimeout(wrongTimer);
        if (willBeCorrect) {
          clickNextWord();
        } else {
          wrongTimer = setTimeout(clickNextWord, 1000);
        }
      }
      return res;
    };
    SK.submitAnswer._triageHooked = true;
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

  /* ---------- 3. Inject Toggle & Fallback Observer ---------- */
  function syncUI() {
    applyBodyFlag();
    hookSubmitAnswer();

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
        applyBodyFlag();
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

    if (triageOn && SK.P && SK.view === 'practice' && SK.P.stage === 'checked' && handledIndex !== SK.P.i) {
      handledIndex = SK.P.i;
      clearTimeout(wrongTimer);
      var okEl = document.querySelector('.result.ok, .feedback.ok, .res.ok, .ok');
      var isCorrect = !!okEl || /\b(correct|right|nice|nailed)\b/i.test((document.querySelector('.result, .feedback, .res') || {}).textContent || '');
      if (isCorrect) {
        clickNextWord();
      } else {
        wrongTimer = setTimeout(clickNextWord, 1000);
      }
    } else if (SK.P && SK.P.stage === 'asking') {
      handledIndex = -1;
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
