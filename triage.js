/* Speed Triage Mode + Split Missed Words into 50-Word Kits */
(function () {
  'use strict';

  var SK = window.SK = window.SK || {};
  var triageOn = false;
  try { triageOn = localStorage.getItem('sk_speed_triage') === '1'; } catch (e) {}

  /* ---------- 1. Speed Triage Audio & Auto-Advance ---------- */
  var origSpeak = SK.speak;
  if (typeof origSpeak === 'function') {
    SK.speak = function (parts, onDone, rateOverride) {
      if (triageOn && Array.isArray(parts) && parts.length > 2) {
        // Rapid triage: pronounce only the word itself at 1.15x speed
        var fastRate = rateOverride || Math.min(1.3, ((SK.prefs && SK.prefs.rate) || 0.92) * 1.18);
        return origSpeak.call(this, [parts[0]], onDone, fastRate);
      }
      return origSpeak.apply(this, arguments);
    };
  }

  function triggerInstantMiss() {
    var P = SK.P;
    if (!P || SK.view !== 'practice' || P.stage !== 'asking') return;
    var inp = document.getElementById('answer');
    if (inp) inp.value = '__TRIAGE_MISS__';
    if (typeof SK.submitAnswer === 'function') SK.submitAnswer();
    setTimeout(function () {
      if (SK.P && SK.P.stage === 'checked') {
        var nextBtn = document.getElementById('nextBtn') || document.querySelector('[data-act="next"]');
        if (nextBtn) nextBtn.click();
      }
    }, 320);
  }

  document.addEventListener('keydown', function (e) {
    if (!triageOn || SK.view !== 'practice') return;
    if (e.altKey && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      triggerInstantMiss();
    }
  });

  /* ---------- 2. Split Missed Words into 50-Word Kits ---------- */
  function findMissedWordsAndStorageKey() {
    var bestKey = null;
    var bestArr = null;

    // Check common SK state properties first
    var candidates = [SK.missed, SK.missedWords, SK.state && SK.state.missed];
    for (var c = 0; c < candidates.length; c++) {
      if (Array.isArray(candidates[c]) && candidates[c].length) {
        bestArr = candidates[c];
        break;
      }
    }

    // Scan localStorage for SpellKits data & missed list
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

    // Normalize & deduplicate words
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
      '(They will be split into 50-word kits named <prefix>_missed_1, <prefix>_missed_2, etc.):',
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

    // Save into SK.kits and localStorage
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

  /* ---------- 3. Inject UI Controls & Auto-Advance Observer ---------- */
  var lastAdvancedIndex = -1;

  function syncUI() {
    // 1. Practice View: Speed Triage Toggle + Miss & Next button
    var speakBtn = document.getElementById('speakBtn');
    if (speakBtn && speakBtn.parentElement && !document.getElementById('triageToggleBtn')) {
      var bar = speakBtn.parentElement;

      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.id = 'triageToggleBtn';
      toggle.className = 'btn';
      toggle.style.cssText = 'margin-left:6px;font-weight:600;';
      toggle.onclick = function () {
        triageOn = !triageOn;
        try { localStorage.setItem('sk_speed_triage', triageOn ? '1' : '0'); } catch (e) {}
        updateTriageButtons();
      };
      bar.appendChild(toggle);

      var missBtn = document.createElement('button');
      missBtn.type = 'button';
      missBtn.id = 'triageMissBtn';
      missBtn.className = 'btn';
      missBtn.textContent = '⚡ Miss & Next (Alt+X)';
      missBtn.title = 'Immediately mark unfamiliar word missed and jump to next word';
      missBtn.style.cssText = 'margin-left:6px;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;';
      missBtn.onclick = triggerInstantMiss;
      bar.appendChild(missBtn);

      updateTriageButtons();
    }

    // 2. Dashboard / Missed View: Split Missed into 50-Word Kits button
    if (!document.getElementById('splitMissedBtn')) {
      var headings = document.querySelectorAll('h1, h2, h3, .section-head, .dash-head');
      for (var i = 0; i < headings.length; i++) {
        var txt = (headings[i].textContent || '').trim();
        if (/^(your kits|my kits|missed words|kits)/i.test(txt)) {
          var splitBtn = document.createElement('button');
          splitBtn.type = 'button';
          splitBtn.id = 'splitMissedBtn';
          splitBtn.className = 'btn';
          splitBtn.textContent = '✂️ Split Missed into 50-Word Kits';
          splitBtn.style.cssText = 'margin-left:10px;font-size:0.85rem;padding:5px 10px;';
          splitBtn.onclick = splitMissedIntoKits;
          headings[i].appendChild(splitBtn);
          break;
        }
      }
    }

    // 3. Auto-advance immediately when answered correctly in Speed Triage mode
    if (triageOn && SK.P && SK.view === 'practice' && SK.P.stage === 'checked' && lastAdvancedIndex !== SK.P.i) {
      var banner = document.querySelector('.result.ok, .feedback.ok, [data-result="ok"]');
      var pageText = document.body.innerText || '';
      var isCorrect = !!banner || /\bCorrect!\b/i.test(pageText);
      if (isCorrect) {
        lastAdvancedIndex = SK.P.i;
        setTimeout(function () {
          if (SK.P && SK.P.stage === 'checked') {
            var nextBtn = document.getElementById('nextBtn') || document.querySelector('[data-act="next"]');
            if (nextBtn) nextBtn.click();
          }
        }, 350);
      }
    } else if (SK.P && SK.P.stage === 'asking') {
      lastAdvancedIndex = -1;
    }
  }

  function updateTriageButtons() {
    var toggle = document.getElementById('triageToggleBtn');
    var missBtn = document.getElementById('triageMissBtn');
    if (toggle) {
      toggle.textContent = triageOn ? '⚡ Speed Triage: ON' : '⚡ Speed Triage: OFF';
      toggle.style.background = triageOn ? '#fef3c7' : '';
      toggle.style.color = triageOn ? '#92400e' : '';
      toggle.style.border = triageOn ? '1px solid #f59e0b' : '';
    }
    if (missBtn) {
      missBtn.style.display = triageOn ? 'inline-flex' : 'none';
    }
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
