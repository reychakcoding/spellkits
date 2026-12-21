(function () {
  'use strict';

  var $ = SK.$;
  var esc = SK.esc;
  var uid = SK.uid;
  var nz = SK.nz;

  /* ---------- Theme ---------- */
  var THEME_KEY = 'spellkits.theme';
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else { t = 'system'; document.documentElement.removeAttribute('data-theme'); }
    document.querySelectorAll('#themeSel [data-theme-opt]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-opt') === t));
    });
  }
  applyTheme((function () { try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; } })());
  $('#themeSel').addEventListener('click', function (e) {
    var b = e.target.closest('[data-theme-opt]'); if (!b) return;
    var t = b.getAttribute('data-theme-opt');
    try { if (t === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, t); } catch (err) {}
    applyTheme(t);
  });

  /* ---------- State & Dedicated Missed Words Storage ---------- */
  var MISSED_KEY = 'spellkits.missed.v1';
  var CWL_KEY = 'spellkits.cwl.v1';
  var kits = SK.loadKits().filter(function (k) { return k.id !== 'missed-words'; });
  var missedWords = (function () {
    var raw = SK.readJSON(MISSED_KEY);
    return Array.isArray(raw) ? raw : [];
  })();
  var cwlPacks = (function () {
    var raw = SK.readJSON(CWL_KEY);
    return Array.isArray(raw) ? raw : [];
  })();

  function saveMissed() { SK.writeJSON(MISSED_KEY, missedWords); }
  function saveCWL() { SK.writeJSON(CWL_KEY, cwlPacks); }

  var kitId = kits.length ? kits[0].id : null;
  SK.view = 'kit';
  SK.P = null;

  var editId = null, draft = null, lastRemoved = null, confirmDel = false;
  var pending = new Set(), failed = new Set(), suggest = new Map();
  var defFix = null, choiceCache = new Map();
  var advanceTimer = null;

  function curKit() { return kits.find(function (k) { return k.id === kitId; }) || null; }
  function needs(w) { return !(w.pos && w.origin && w.definition && w.sentence); }
  function touch(kit) { kit.updated = Date.now(); kit._virtual = false; SK.saveKits(kits); }

  function recordMissedWord(w, sourceKitName) {
    var key = nz(w.word);
    if (!key) return;
    var existing = missedWords.find(function (x) { return nz(x.word) === key; });
    if (!existing) {
      missedWords.unshift({
        id: uid(),
        word: w.word,
        pos: w.pos || '',
        origin: w.origin || '',
        definition: w.definition || '',
        sentence: w.sentence || '',
        fromKit: sourceKitName || ''
      });
      saveMissed();
      renderNav();
    }
  }

  function graduateMissedWord(w) {
    var key = nz(w.word);
    var before = missedWords.length;
    missedWords = missedWords.filter(function (x) { return nz(x.word) !== key; });
    if (missedWords.length !== before) {
      saveMissed();
      renderNav();
    }
  }

  /* ---------- Sidebar Navigation Tabs ---------- */
  var asideEl = $('.kits');
  if (asideEl) {
    asideEl.insertAdjacentHTML('afterbegin',
      '<nav class="nav-tabs" aria-label="Workspace">' +
        '<button type="button" class="nav-tab on" id="tabKitsBtn">My Kits</button>' +
        '<button type="button" class="nav-tab" id="tabMissedBtn">Missed <span class="nav-badge" id="missedBadge" hidden>0</span></button>' +
      '</nav>'
    );
  }

  function renderNav() {
    var isMissedTab = SK.view === 'missed' || (SK.P && SK.P.fromMissedTab);
    var tk = $('#tabKitsBtn'), tm = $('#tabMissedBtn'), badge = $('#missedBadge');
    if (tk) tk.classList.toggle('on', !isMissedTab);
    if (tm) tm.classList.toggle('on', isMissedTab);
    if (badge) {
      badge.textContent = missedWords.length;
      badge.hidden = missedWords.length === 0;
    }
  }

  /* ---------- Status Bar ---------- */
  var stTimer;
  function setStatus(msg, opts) {
    opts = opts || {};
    var el = $('#status');
    el.textContent = msg || '';
    if (msg && opts.undo) {
      var b = document.createElement('button');
      b.className = 'btn quiet'; b.dataset.act = 'undo'; b.type = 'button'; b.textContent = 'Undo';
      el.append(b);
    }
    clearTimeout(stTimer);
    if (msg && !opts.sticky) stTimer = setTimeout(function () { el.textContent = ''; }, opts.ms || 7000);
  }

  /* ---------- Dictionary Queue ---------- */
  var lookupQ = [], lookupTimer = null, lookupBusy = false, lookupTotal = 0, lookupDone = 0, lookupOk = 0, netDown = false;
  function queueLookup(kit, ids) {
    var mine = 0;
    ids.forEach(function (id) {
      if (pending.has(id)) return;
      pending.add(id); failed.delete(id); lookupQ.push({ kitId: kit ? kit.id : 'missed', id: id }); mine++;
    });
    if (lookupBusy) lookupTotal += mine;
    renderRows(); renderMeta();
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(pump, 400);
  }
  async function worker() {
    while (lookupQ.length) {
      var b = lookupQ.shift();
      var isM = b.kitId === 'missed';
      var k = isM ? null : kits.find(function (x) { return x.id === b.kitId; });
      var list = isM ? missedWords : (k ? k.words : null);
      var w = list && list.find(function (x) { return x.id === b.id; });
      if (!w) { pending.delete(b.id); continue; }
      try {
        var r = await SK.lookupDetails(w.word);
        if (!w.pos && r.pos) w.pos = r.pos;
        if (!w.origin && r.origin) w.origin = r.origin;
        if (!w.definition && r.definition) w.definition = r.definition;
        if (!w.sentence && r.sentence) w.sentence = r.sentence;
        if (r.suggestion) suggest.set(w.id, r.suggestion);
        if (r.found) lookupOk++; else failed.add(w.id);
        if (isM) saveMissed(); else touch(k);
      } catch (e) {
        failed.add(w.id);
        if (e && e.net) netDown = true;
      }
      pending.delete(b.id); lookupDone++;
      if (SK.view === 'kit' || SK.view === 'missed') { renderMeta(); renderRows(); }
      setStatus('Looking up details… ' + lookupDone + ' of ' + lookupTotal, { sticky: true });
    }
  }
  async function pump() {
    if (lookupBusy || !lookupQ.length) return;
    lookupBusy = true; netDown = false; lookupDone = 0; lookupOk = 0; lookupTotal = lookupQ.length;
    setStatus('Looking up details… 0 of ' + lookupTotal, { sticky: true });
    await Promise.all([worker(), worker(), worker()]);
    lookupBusy = false;
    var bad = lookupDone - lookupOk;
    if (netDown && lookupOk === 0) setStatus('Could not reach online dictionaries. Check your connection.');
    else setStatus('Looked up ' + lookupDone + (lookupDone === 1 ? ' word' : ' words') + '.' + (bad ? ' ' + bad + ' not found.' : ''), { ms: 9000 });
    if (SK.view === 'kit' || SK.view === 'missed') { renderMeta(); renderRows(); }
    if (lookupQ.length) pump();
  }

  /* ---------- Add Words ---------- */
  function addEntries(kit, entries) {
    var added = [], skipped = 0, updated = 0;
    var seen = new Set(kit.words.map(function (w) { return nz(w.word); }));
    entries.forEach(function (e) {
      var key = nz(e.word);
      if (!key) { skipped++; return; }
      if (seen.has(key)) {
        var ex = kit.words.find(function (w) { return nz(w.word) === key; }), ch = false;
        ['pos', 'origin', 'definition', 'sentence'].forEach(function (f) { if (ex && !ex[f] && e[f]) { ex[f] = e[f]; ch = true; } });
        if (ch) updated++; else skipped++;
        return;
      }
      seen.add(key);
      var w = { id: uid(), word: e.word.trim(), pos: (e.pos || '').toLowerCase(), origin: e.origin || '', definition: e.definition || '', sentence: e.sentence || '' };
      kit.words.push(w); added.push(w);
    });
    if (added.length || updated) touch(kit);
    return { added: added, skipped: skipped, updated: updated };
  }
  function afterAdd(kit, res, label) {
    renderKits(); renderMeta(); renderRows();
    var need = res.added.filter(needs).map(function (w) { return w.id; });
    var msg = label + ' ' + res.added.length + (res.added.length === 1 ? ' word' : ' words') +
      (res.updated ? ', filled in details for ' + res.updated : '') +
      (res.skipped ? ', skipped ' + res.skipped + ' duplicate' : '') + '.';
    if (need.length) { setStatus(msg + ' Filling in details…', { sticky: true }); queueLookup(kit, need); }
    else setStatus(msg);
  }

  /* ---------- Diff & Links ---------- */
  function diffMarks(a, b) {
    var x = Array.from(a.toLowerCase()), y = Array.from(b.toLowerCase()), n = x.length, m = y.length, i, j;
    var dp = []; for (i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    var am = new Array(n).fill(false), bm = new Array(m).fill(false);
    i = 0; j = 0;
    while (i < n && j < m) { if (x[i] === y[j]) { am[i] = bm[j] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++; }
    return { am: am, bm: bm, xa: Array.from(a), yb: Array.from(b) };
  }
  function spellHtml(chars, marks, cls) {
    return chars.map(function (c, i) { return marks[i] ? '<span>' + esc(c) + '</span>' : '<span class="' + cls + '">' + esc(c) + '</span>'; }).join('');
  }
  function mwLink(word) {
    return '<a class="mw" href="https://merriam-webster.com' + encodeURIComponent(String(word).trim().toLowerCase()) + '" target="_blank" rel="noopener noreferrer">See ' + esc(word) + ' on Merriam-Webster</a>';
  }
  function mask(text, word) {
    if (!text || !word) return text || '';
    var re = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
    return text.replace(re, '_____');
  }

  /* ---------- Sidebar Kits Rendering ---------- */
  function renderKits() {
    renderNav();
    var activeInKits = SK.view === 'kit';
    $('#kitList').innerHTML = kits.map(function (k) {
      var on = activeInKits && k.id === kitId;
      return '<li><button type="button" class="kitbtn' + (on ? ' on' : '') + '" data-act="pickKit" data-kit="' + esc(k.id) + '"' + (on ? ' aria-current="true"' : '') + '><span class="kn">' + esc(k.name) + '</span><span class="kc">' + k.words.length + '</span></button></li>';
    }).join('') || '<li class="dim">No kits yet</li>';
  }

  /* ---------- Kit View & Missed Tab View ---------- */
  function kitShell(kit) {
    return '<section class="kitpane">' +
      '<label class="sr" for="kitName">Kit name</label>' +
      '<input id="kitName" class="kitname" type="text" value="' + esc(kit.name) + '" maxlength="60" autocomplete="off">' +
      '<p id="kitMeta" class="kitmeta"></p>' +
      '<div class="startbar">' +
        '<button type="button" class="btn primary" id="startBtn" data-act="start">Start practice</button>' +
        (SK.hasSR ? '<label class="chk" title="Automatically listens after pronouncing each word and advances hands-free"><input type="checkbox" id="optVoiceMode"> Voice mode (hands-free)</label>' : '') +
        '<label class="chk"><input type="checkbox" id="optShuffle"> Shuffle</label>' +
        '<label class="selbox">Words per round <select id="optCount"><option value="all">All</option><option value="10">10</option><option value="20">20</option><option value="50">50</option></select></label>' +
      '</div>' +
      '<form id="addForm" class="addform" autocomplete="off">' +
        '<label class="lbl" for="newWord">Add a word</label>' +
        '<div class="addrow"><input id="newWord" type="text" placeholder="Type a word and press Enter. Details fill in automatically." maxlength="60" spellcheck="false" autocapitalize="none"><button class="btn" type="submit">Add</button></div>' +
      '</form>' +
      '<details class="imp" id="imp"><summary>Import a list, paste words, or export</summary><div class="impbody">' +
        '<p class="hint">Upload a CSV or PDF. Columns: <code>word,part_of_speech,language_of_origin,definition,sentence</code></p>' +
        '<div class="improw">' +
          '<label class="btn" for="fileIn">Choose CSV or PDF</label><input class="sr" id="fileIn" type="file" accept=".csv,.tsv,.txt,.pdf,text/csv,application/pdf">' +
          '<button type="button" class="btn quiet" data-act="template">Download CSV template</button>' +
          '<button type="button" class="btn quiet" data-act="export">Export this kit as CSV</button>' +
        '</div>' +
        '<div><label class="lbl" for="bulk">Or paste words, one per line</label><textarea id="bulk" rows="4" spellcheck="false" placeholder="chrysanthemum&#10;sphygmomanometer&#10;vichyssoise"></textarea></div>' +
        '<div><button type="button" class="btn" data-act="bulkAdd">Add pasted words</button></div>' +
      '</div></details>' +
      '<ul id="rows" class="rows"></ul>' +
    '</section>';
  }

  function missedShell() {
    return '<section class="kitpane">' +
      '<h2 class="kitname" style="border:0;">Missed Words</h2>' +
      '<p id="kitMeta" class="kitmeta"></p>' +
      '<div class="startbar">' +
        '<button type="button" class="btn primary" id="startBtn" data-act="startMissed">Practice missed words</button>' +
        (SK.hasSR ? '<label class="chk" title="Automatically listens after pronouncing each word and advances hands-free"><input type="checkbox" id="optVoiceMode"> Voice mode (hands-free)</label>' : '') +
        '<label class="chk"><input type="checkbox" id="optShuffle"> Shuffle</label>' +
        '<label class="selbox">Words per round <select id="optCount"><option value="all">All</option><option value="10">10</option><option value="20">20</option><option value="50">50</option></select></label>' +
      '</div>' +
      '<ul id="rows" class="rows"></ul>' +
    '</section>';
  }
  function renderMeta() {
    var el = $('#kitMeta'); if (!el) return;
    if (SK.view === 'missed') {
      var mn = missedWords.length;
      var mMiss = missedWords.filter(function (w) { return needs(w) && !pending.has(w.id); }).length;
      var mHtml = '<span>' + mn + (mn === 1 ? ' word to master' : ' words to master') + '</span>' +
        '<span>Words graduate automatically when you spell them right here.</span>';
      if (mMiss) mHtml += '<button type="button" class="btn quiet" data-act="fillAllMissed">Fill in missing details</button>';
      if (mn) {
        mHtml += '<button type="button" class="btn quiet" data-act="exportMissed">Export CSV</button>';
        mHtml += '<button type="button" class="btn quiet danger" data-act="clearMissed">' + (confirmDel ? 'Click again to clear all' : 'Clear list') + '</button>';
      }
      el.innerHTML = mHtml;
      var sb1 = $('#startBtn'); if (sb1) sb1.disabled = !mn;
      return;
    }

    var kit = curKit(); if (!kit) return;
    var n = kit.words.length, miss = kit.words.filter(function (w) { return needs(w) && !pending.has(w.id); }).length;
    var html = '<span>' + n + (n === 1 ? ' word' : ' words') + '</span>';
    if (pending.size && kit.words.some(function (w) { return pending.has(w.id); })) html += '<span class="pulse">Filling in details…</span>';
    else if (miss) html += '<span>' + miss + ' missing details</span><button type="button" class="btn quiet" data-act="fillAll">Fill in missing details</button>';
    if (kit._virtual) html += '<span>Example kit</span>';
    html += '<button type="button" class="btn quiet danger" data-act="delKit">' + (confirmDel ? 'Click again to delete this kit' : 'Delete kit') + '</button>';
    el.innerHTML = html;
    var sb2 = $('#startBtn'); if (sb2) sb2.disabled = !n;
  }

  function defFixHtml(w, inPractice) {
    if (!defFix || defFix.id !== w.id) return '';
    var show = function (d) { return esc(inPractice ? mask(d, w.word) : d); };
    var body;
    if (defFix.loading) body = '<p class="hint pulse">Finding other meanings…</p>';
    else {
      var opts = (defFix.choices || []).map(function (c, i) { return { c: c, i: i }; }).filter(function (o) { return SK.defKey(o.c.def) !== SK.defKey(w.definition); });
      body = defFix.err ? '<p class="hint">' + esc(defFix.err) + '</p>'
        : opts.length ? '<ul class="defopts">' + opts.slice(0, 6).map(function (o) {
            return '<li><button type="button" class="defopt" data-act="pickDef" data-i="' + o.i + '">' + (o.c.pos ? '<span class="dpos">' + esc(o.c.pos) + '</span>' : '') + show(o.c.def) + '</button></li>';
          }).join('') + '</ul>'
        : '<p class="hint">No other meanings found online.</p>';
    }
    return '<div class="deffix"><h4 id="defFixTitle">Fix the definition</h4>' + body +
      '<label class="lbl" for="ownDef">Or type the right definition</label><textarea id="ownDef" rows="2">' + esc(defFix.own || '') + '</textarea>' +
      '<div class="btns"><button type="button" class="btn primary" data-act="saveOwnDef">Save definition</button><button type="button" class="btn" data-act="closeDefFix">Cancel</button></div></div>';
  }

  function rowHtml(w) {
    var isMissedView = SK.view === 'missed';
    if (!isMissedView && editId === w.id && draft) {
      return '<li class="row" data-id="' + esc(w.id) + '"><div class="edit">' +
        '<div class="two"><div><label class="lbl" for="ed-word">Word</label><input id="ed-word" type="text" data-draft="word" value="' + esc(draft.word) + '"></div>' +
        '<div><label class="lbl" for="ed-pos">Word type</label><input id="ed-pos" type="text" data-draft="pos" value="' + esc(draft.pos) + '"></div></div>' +
        '<div><label class="lbl" for="ed-origin">Language of origin</label><input id="ed-origin" type="text" data-draft="origin" value="' + esc(draft.origin) + '"></div>' +
        '<div><label class="lbl" for="ed-def">Definition</label><textarea id="ed-def" rows="2" data-draft="definition">' + esc(draft.definition) + '</textarea></div>' +
        '<div><label class="lbl" for="ed-sen">Sentence</label><textarea id="ed-sen" rows="2" data-draft="sentence">' + esc(draft.sentence) + '</textarea></div>' +
        '<div class="btns"><button type="button" class="btn primary" data-act="saveEdit">Save</button><button type="button" class="btn" data-act="cancelEdit">Cancel</button>' +
        '<button type="button" class="btn quiet" data-act="refetch">Look up again</button></div></div></li>';
    }
    var isP = pending.has(w.id), isF = failed.has(w.id), meta;
    if (isP) meta = '<span class="pulse">Looking up details…</span>';
    else {
      var bits = [w.pos, w.origin].filter(Boolean).map(esc);
      meta = bits.length ? bits.join(' · ') : '<span>No details yet</span>';
      if (isF) meta += ' · <span>Not found online</span>';
    }
    var sg = suggest.get(w.id);
    return '<li class="row" data-id="' + esc(w.id) + '"><div class="rowmain">' +
      '<div class="w">' + esc(w.word) + '</div><div class="meta">' + meta + '</div>' +
      (isMissedView && w.fromKit ? '<div class="missed-origin">From: ' + esc(w.fromKit) + '</div>' : '') +
      (w.definition ? '<p class="def">' + esc(w.definition) + '</p>' + (!isMissedView && !isP ? '<button type="button" class="btn quiet wrongdef" data-act="wrongDef">Wrong definition?</button>' : '') : '') +
      (!isMissedView ? defFixHtml(w, false) : '') +
      (!isMissedView && sg ? '<p class="sugg">Did you mean <b>' + esc(sg) + '</b>? <button type="button" class="btn quiet" data-act="useSugg">Use</button><button type="button" class="btn quiet" data-act="dismissSugg">Keep</button></p>' : '') +
      '</div><div class="rowact">' +
      (SK.hasTTS ? '<button type="button" class="btn quiet" data-act="hearRow">Hear</button>' : '') +
      (needs(w) && !isP ? '<button type="button" class="btn quiet" data-act="fillOne">Fill in</button>' : '') +
      (!isMissedView ? '<button type="button" class="btn quiet" data-act="edit">Edit</button>' : '') +
      '<button type="button" class="btn quiet danger" data-act="delWord">' + (isMissedView ? 'Mastered' : 'Remove') + '</button>' +
      '</div></li>';
  }

  function renderRows() {
    var el = $('#rows'); if (!el) return;
    if (SK.view === 'missed') {
      el.innerHTML = missedWords.length ? missedWords.map(rowHtml).join('') :
        '<li class="empty">No missed words right now! Any word you miss or skip in a practice round will show up in this tab automatically.</li>';
      return;
    }
    var kit = curKit(); if (!kit) return;
    el.innerHTML = kit.words.length ? kit.words.map(rowHtml).join('') :
      '<li class="empty">No words in this kit yet. Type a word above or import a list.</li>';
  }

  /* ---------- Practice Rendering & Hands-Free Loop ---------- */
  function practiceShell() {
    var P = SK.P;
    return '<section class="practice">' +
      '<div class="ptop"><button type="button" class="btn" data-act="end">End session</button><span class="pcount" id="pcount"></span>' +
      (P && P.voiceMode ? '<span class="vmode-pill">Hands-free Voice Mode</span>' : '') +
      '<span class="pbarwrap"><span id="pbar"></span></span></div>' +
      '<div class="card">' +
        '<div class="hear"><button type="button" class="speak" id="speakBtn" data-act="speakFull" aria-label="Hear the word with all clues"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 9.5v5h3.6L11 18.5v-13L6.6 9.5H3z"/><path d="M14.2 8.4a4.6 4.6 0 0 1 0 7.2l-1.2-1.5a2.7 2.7 0 0 0 0-4.2l1.2-1.5z"/><path d="M16.9 5.6a8.6 8.6 0 0 1 0 12.8l-1.2-1.5a6.6 6.6 0 0 0 0-9.8l1.2-1.5z"/></svg></button>' +
        '<div class="hearcol"><strong>Hear the word and its clues</strong><div class="hearsub"><button type="button" class="btn quiet" data-act="speakWord">Word only</button><button type="button" class="btn quiet" data-act="toggleAudio" id="audioBtn"></button></div></div></div>' +
        '<dl class="clues" id="clues"></dl><div id="defFixBox"></div>' +
        '<form class="answer" id="answerForm" autocomplete="off">' +
          '<label class="lbl" for="answer">' + (SK.hasSR ? 'Type the spelling or spell it aloud' : 'Type the spelling') + '</label>' +
          '<div class="answerrow"><input id="answer" type="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-describedby="fb">' +
            '<button type="button" class="btn mic" id="micBtn" data-act="voice" aria-pressed="false"' + (SK.hasSR ? '' : ' disabled') + '>' + SK.MIC_SVG + 'Spell Aloud</button>' +
            '<button type="submit" class="btn primary" id="goBtn">Check spelling</button><button type="button" class="btn quiet" id="skipBtn" data-act="skip">I don\'t know</button></div>' +
          (SK.hasSR
            ? '<div class="voicerow"><label class="chk"><input type="checkbox" id="voiceAuto"' + ((SK.prefs.voiceAuto || (P && P.voiceMode)) ? ' checked' : '') + '> Auto-submit after speaking</label>' +
              '<span class="hint voicekeys">Say <b>definition</b>, <b>origin</b>, <b>sentence</b>, <b>repeat</b>, <b>clear</b>, <b>skip</b>, or <b>done</b>.</span></div>' +
              '<div class="voicelive" id="voiceLive"></div><span class="sr" id="voiceSay" role="status" aria-live="polite"></span>'
            : '<p class="hint">Spell Aloud requires Chrome, Edge, or Safari.</p>') +
          '<div class="fb" id="fb" role="status" aria-live="polite"></div>' +
        '</form>' +
      '</div>' +
      '<details class="voice"><summary>Playback settings</summary><div class="voicebody">' +
        '<label>Speed <input type="range" id="rate" min="0.5" max="1.3" step="0.05" value="' + SK.prefs.rate + '"></label>' +
        '<label><input type="checkbox" id="autoplay"' + (SK.prefs.autoplay ? ' checked' : '') + '> Play each word automatically</label>' +
        '<label><input type="checkbox" id="sfxToggle"' + (SK.prefs.sfx ? ' checked' : '') + '> Sound effects</label>' +
      '</div></details>' +
    '</section>';
  }

  var CLUES = [['pos', 'Word type'], ['origin', 'Language of origin'], ['definition', 'Definition'], ['sentence', 'Sentence']];
  function renderClues(w) {
    var P = SK.P;
    $('#audioBtn').textContent = SK.prefs.audioOnly ? 'Written clues: hidden' : 'Written clues: shown';
    $('#audioBtn').setAttribute('aria-pressed', String(SK.prefs.audioOnly));
    var rows = CLUES.filter(function (c) { return w[c[0]]; }).map(function (c) {
      var k = c[0], hidden = SK.prefs.audioOnly && !P.revealed[k];
      var val = (k === 'definition' || k === 'sentence') ? mask(w[k], w.word) : w[k];
      return '<div class="clue"><dt>' + c[1] + '</dt><dd' + (hidden ? ' class="hid"' : '') + '>' + (hidden ? 'Hidden' : esc(val)) + '</dd><span>' +
        (hidden ? '<button type="button" class="btn quiet" data-act="reveal" data-clue="' + k + '">Show</button>' : '') +
        (SK.hasTTS ? '<button type="button" class="btn quiet" data-act="speakClue" data-clue="' + k + '">Play</button>' : '') +
        (k === 'definition' && !hidden ? '<button type="button" class="btn quiet" data-act="wrongDef">Wrong?</button>' : '') + '</span></div>';
    });
    var box = $('#defFixBox'); if (box) box.innerHTML = defFixHtml(w, true);
    $('#clues').innerHTML = rows.length ? rows.join('') : '<div class="clue"><dt>Clues</dt><dd class="hid">No details yet.</dd><span></span></div>';
  }

  function showWord() {
    clearTimeout(advanceTimer);
    var P = SK.P, w = P.queue[P.i];
    P.stage = 'asking'; P.revealed = {}; defFix = null;
    $('#goBtn').disabled = false;
    $('#pcount').textContent = 'Word ' + (P.i + 1) + ' of ' + P.queue.length;
    $('#pbar').style.width = (P.i / P.queue.length * 100) + '%';
    renderClues(w);
    var inp = $('#answer'); inp.value = ''; inp.readOnly = false; P.voice = false;
    $('#fb').innerHTML = '';
    $('#goBtn').textContent = 'Check spelling'; $('#skipBtn').hidden = false;
    SK.voiceResetForWord();
    if (P.voiceMode && SK.hasSR) $('#micBtn').focus(); else inp.focus();

    if (P.voiceMode && SK.hasSR) {
      SK.speak([w.word], function () {
        if (SK.P === P && P.stage === 'asking') SK.voiceStart();
      });
    } else if (SK.prefs.autoplay) {
      SK.speak(SK.fullParts(w));
    }
  }

  function nextStep() {
    clearTimeout(advanceTimer);
    var P = SK.P;
    if (!P) return;
    if (P.i < P.queue.length - 1) { P.i++; showWord(); }
    else { SK.stopSpeech(); SK.voiceAbort(); SK.view = 'results'; renderMain(); }
  }

  /* ---------- Voice Commands Handler ---------- */
  SK.onVoiceCommand = function (cmd) {
    var P = SK.P;
    if (!P || SK.view !== 'practice') return;
    if (cmd === 'next') {
      if (P.stage === 'checked') nextStep();
      return;
    }
    if (P.stage !== 'asking') return;
    var w = P.queue[P.i];
    if (cmd === 'skip') {
      finishWord('', true, true);
      return;
    }
    if (cmd === 'repeat') {
      SK.speak([w.word]);
    } else if (cmd === 'definition' || cmd === 'origin' || cmd === 'sentence' || cmd === 'pos') {
      SK.speak(SK.clueParts(w, cmd));
    }
  };

  function finishWord(attempt, skipped, spoken) {
    clearTimeout(advanceTimer);
    var P = SK.P, w = P.queue[P.i], ok = !skipped && nz(attempt) === nz(w.word);
    var accentsSkipped = !ok && !skipped && spoken && !SK.hasMarks(attempt) && SK.hasMarks(w.word) && SK.foldMarks(nz(attempt)) === SK.foldMarks(nz(w.word));
    if (accentsSkipped) ok = true;

    SK.playSound(ok ? 'correct' : 'wrong');

    if (!ok) {
      recordMissedWord(w, P.kitName);
    } else if (P.fromMissedTab) {
      graduateMissedWord(w);
    }

    P.stage = 'checked';
    P.results.push({ w: w, attempt: attempt, ok: ok, skipped: !!skipped, spoken: !!spoken });
    SK.V.note = ''; SK.V.err = ''; SK.renderVoice();
    var inp = $('#answer'); inp.readOnly = true;

    var html;
    if (ok) {
      html = '<div class="fbbox ok"><h3>Correct</h3><div class="spell">' + esc(w.word) + '</div>' +
        (P.fromMissedTab ? '<p class="hint">Graduated from Missed Words!</p>' : '') +
        '<div>' + mwLink(w.word) + '</div></div>';
    } else {
      var d = diffMarks(attempt, w.word);
      html = '<div class="fbbox no"><h3>' + (skipped ? 'Skipped' : 'Not quite') + '</h3>' +
        (skipped ? '' : '<div><div class="splabel">' + (spoken ? 'You spelled aloud' : 'You wrote') + '</div><div class="spell">' + spellHtml(d.xa, d.am, 'x') + '</div></div>') +
        '<div><div class="splabel">Correct spelling</div><div class="spell">' + spellHtml(d.yb, d.bm, 'm') + '</div></div>' +
        '<p class="hint">Saved to your Missed Words tab.' + (P.voiceMode ? ' Say <b>"skip"</b> to advance immediately.' : '') + '</p>' +
        '<div class="improw">' + (SK.hasTTS ? '<button type="button" class="btn" data-act="hearSpelling">Hear it spelled out</button>' : '') + mwLink(w.word) + '</div></div>';
    }

    $('#fb').innerHTML = html;
    $('#skipBtn').hidden = true;
    var last = P.i === P.queue.length - 1;
    $('#goBtn').textContent = last ? 'See results' : 'Next word';
    $('#goBtn').disabled = false;
    $('#goBtn').focus();
    $('#pbar').style.width = ((P.i + 1) / P.queue.length * 100) + '%';

    if (P.voiceMode) {
      if (ok) {
        SK.speak(['Correct.'], function () {
          advanceTimer = setTimeout(function () { if (SK.P === P && P.stage === 'checked') nextStep(); }, 750);
        }, Math.max(1.15, SK.prefs.rate));
      } else {
        var letters = Array.from(w.word).filter(function (c) { return c.trim(); }).map(function (c) { return c === '-' ? 'hyphen' : c.toUpperCase(); });
        SK.voiceListenForSkip();
        SK.speak(['Incorrect.', letters.join(', ')], function () {
          advanceTimer = setTimeout(function () { if (SK.P === P && P.stage === 'checked') nextStep(); }, 800);
        }, Math.max(1.25, SK.prefs.rate + 0.25));
      }
    }
  }

  SK.submitAnswer = function () {
    var f = $('#answerForm'); if (!f) return;
    if (f.requestSubmit) f.requestSubmit();
    else f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };

  function resultsHtml() {
    var P = SK.P, total = P.results.length, right = P.results.filter(function (r) { return r.ok; }).length;
    var missed = P.results.filter(function (r) { return !r.ok; });
    return '<section class="results"><div class="card">' +
      '<div><div class="splabel">Round finished</div><div class="score">' + right + ' of ' + total + ' correct</div></div>' +
      (missed.length ? '<div><div class="splabel" style="margin-bottom:6px">Missed words (saved to Missed tab)</div><ul class="misslist">' + missed.map(function (r) {
        return '<li><span class="w">' + esc(r.w.word) + '</span>' + (r.skipped ? '<span class="meta">skipped</span>' : '<span class="meta">you wrote ' + esc(r.attempt || '(blank)') + '</span>') + mwLink(r.w.word) + '</li>';
      }).join('') + '</ul></div>' : '<p>No missed words.</p>') +
      '<div class="improw">' +
        (missed.length ? '<button type="button" class="btn primary" data-act="practiceMissed">Practice missed words</button>' : '') +
        '<button type="button" class="btn' + (missed.length ? '' : ' primary') + '" data-act="again">' + (P.fromMissedTab ? 'Practice remaining missed words' : 'Practice this kit again') + '</button>' +
        '<button type="button" class="btn" data-act="back">' + (P.fromMissedTab ? 'Back to Missed Words' : 'Back to kit') + '</button>' +
      '</div></div></section>';
  }

  function startPractice(words, fromMissedTab) {
    var kit = fromMissedTab ? null : curKit();
    if (!fromMissedTab && !kit) return;
    var base = words || (fromMissedTab ? missedWords : kit.words);
    var list = base.map(function (w) { return Object.assign({}, w); });
    if (!list.length) return;
    if (!words) {
      if (SK.prefs.shuffle) {
        for (var i = list.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1)), t = list[i];
          list[i] = list[j]; list[j] = t;
        }
      }
      if (SK.prefs.count !== 'all') list = list.slice(0, +SK.prefs.count);
    } else if (SK.prefs.shuffle) {
      list.sort(function () { return Math.random() - 0.5; });
    }
    var vm = !!(SK.prefs.voiceMode && SK.hasSR);
    SK.P = {
      kitId: kit ? kit.id : null,
      kitName: kit ? kit.name : 'Missed Words',
      fromMissedTab: !!fromMissedTab,
      queue: list,
      i: 0,
      results: [],
      stage: 'asking',
      revealed: {},
      voiceMode: vm
    };
    SK.view = 'practice';
    renderMain();
  }

  function renderMain() {
    clearTimeout(advanceTimer);
    if (SK.view !== 'practice') SK.voiceAbort();
    var m = $('#main'), kit = curKit();
    if (SK.view === 'practice' && SK.P) { renderKits(); m.innerHTML = practiceShell(); showWord(); return; }
    if (SK.view === 'results' && SK.P) { renderKits(); m.innerHTML = resultsHtml(); return; }
    if (SK.view === 'missed') {
      renderKits();
      m.innerHTML = missedShell();
      var vm1 = $('#optVoiceMode'); if (vm1) vm1.checked = !!SK.prefs.voiceMode;
      $('#optShuffle').checked = !!SK.prefs.shuffle;
      $('#optCount').value = SK.prefs.count;
      renderMeta(); renderRows();
      return;
    }
    SK.view = 'kit';
    renderKits();
    if (!kit) { m.innerHTML = '<p class="empty">Make your first kit on the left.</p>'; return; }
    m.innerHTML = kitShell(kit);
    var vm2 = $('#optVoiceMode'); if (vm2) vm2.checked = !!SK.prefs.voiceMode;
    $('#optShuffle').checked = !!SK.prefs.shuffle;
    $('#optCount').value = SK.prefs.count;
    renderMeta(); renderRows();
  }

  /* ---------- Event Handlers ---------- */
  function findWord(id) {
    if (SK.view === 'missed') return missedWords.find(function (w) { return w.id === id; }) || null;
    var k = curKit();
    return k ? k.words.find(function (w) { return w.id === id; }) : null;
  }
  function saveFile(name, data) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'text/csv' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    setStatus('Saved ' + name + '.');
  }

  var H = {
    pickKit: function (t) { SK.stopSpeech(); defFix = null; kitId = t.dataset.kit; SK.view = 'kit'; editId = null; draft = null; confirmDel = false; SK.P = null; renderMain(); },
    start: function () { var k = curKit(); if (k && k.words.length) startPractice(null, false); },
    startMissed: function () { if (missedWords.length) startPractice(null, true); },
    hearRow: function (t, id) { var w = findWord(id); if (w) SK.speak(SK.fullParts(w)); },
    edit: function (t, id) { var w = findWord(id); if (!w) return; editId = id; draft = Object.assign({}, w); renderRows(); var f = $('#ed-word'); if (f) f.focus(); },
    wrongDef: function (t, id) {
      var w = (SK.view === 'practice' && SK.P) ? SK.P.queue[SK.P.i] : findWord(id);
      if (!w) return;
      if (defFix && defFix.id === w.id) { defFix = null; if (SK.view === 'practice') renderClues(w); else renderRows(); return; }
      var key = nz(w.word), cached = choiceCache.get(key);
      defFix = { id: w.id, loading: !cached, choices: cached || [], own: '' };
      if (SK.view === 'practice') renderClues(w); else renderRows();
      if (cached) return;
      SK.lookupDetails(w.word).then(function (r) { choiceCache.set(key, r.choices); return { choices: r.choices }; }, function () {
        return { choices: [], err: 'Could not look up other meanings.' };
      }).then(function (res) {
        if (!defFix || defFix.id !== w.id) return;
        defFix.loading = false; defFix.choices = res.choices; defFix.err = res.err || '';
        if (SK.view === 'practice') renderClues(w); else renderRows();
      });
    },
    pickDef: function (t) {
      if (!defFix) return;
      var c = defFix.choices[+t.dataset.i];
      if (!c) return;
      var kit = kits.find(function (k) { return k.id === (SK.P && SK.view === 'practice' ? SK.P.kitId : kitId); });
      var kw = kit && kit.words.find(function (x) { return x.id === defFix.id; });
      if (kw) { kw.definition = c.def; if (c.pos) kw.pos = c.pos; touch(kit); }
      if (SK.P && SK.P.queue[SK.P.i]) { SK.P.queue[SK.P.i].definition = c.def; if (c.pos) SK.P.queue[SK.P.i].pos = c.pos; }
      defFix = null;
      if (SK.view === 'practice') renderClues(SK.P.queue[SK.P.i]); else renderRows();
      setStatus('Definition updated.');
    },
    saveOwnDef: function () {
      if (!defFix) return;
      var d = String(defFix.own || '').trim();
      if (!d) return;
      var kit = kits.find(function (k) { return k.id === (SK.P && SK.view === 'practice' ? SK.P.kitId : kitId); });
      var kw = kit && kit.words.find(function (x) { return x.id === defFix.id; });
      if (kw) { kw.definition = d; touch(kit); }
      if (SK.P && SK.P.queue[SK.P.i]) SK.P.queue[SK.P.i].definition = d;
      defFix = null;
      if (SK.view === 'practice') renderClues(SK.P.queue[SK.P.i]); else renderRows();
      setStatus('Definition saved.');
    },
    closeDefFix: function () { defFix = null; if (SK.view === 'practice') renderClues(SK.P.queue[SK.P.i]); else renderRows(); },
    cancelEdit: function () { editId = null; draft = null; renderRows(); },
    saveEdit: function () {
      var kit = curKit(), w = findWord(editId); if (!kit || !w || !draft) return;
      var word = draft.word.trim().replace(/\s+/g, ' ');
      if (!word) { setStatus('Word cannot be empty.'); return; }
      w.word = word; w.pos = draft.pos.trim().toLowerCase(); w.origin = draft.origin.trim(); w.definition = draft.definition.trim(); w.sentence = draft.sentence.trim();
      editId = null; draft = null; touch(kit); renderMeta(); renderRows(); renderKits();
    },
    refetch: function () {
      var kit = curKit(), w = findWord(editId); if (!kit || !w || !draft) return;
      w.word = draft.word.trim() || w.word; w.pos = ''; w.origin = ''; w.definition = ''; w.sentence = '';
      editId = null; draft = null; touch(kit); queueLookup(kit, [w.id]); renderMeta();
    },
    delWord: function (t, id) {
      if (SK.view === 'missed') {
        var mi = missedWords.findIndex(function (w) { return w.id === id; }); if (mi < 0) return;
        var removedM = missedWords.splice(mi, 1)[0];
        saveMissed(); renderNav(); renderMeta(); renderRows();
        setStatus('Marked "' + removedM.word + '" as mastered.');
        return;
      }
      var kit = curKit(), i = kit ? kit.words.findIndex(function (w) { return w.id === id; }) : -1; if (i < 0) return;
      lastRemoved = { kitId: kit.id, word: kit.words[i], index: i };
      kit.words.splice(i, 1); touch(kit); renderKits(); renderMeta(); renderRows();
      setStatus('Removed ' + lastRemoved.word.word + '.', { undo: true });
    },
    undo: function () {
      var r = lastRemoved; if (!r) return;
      var kit = kits.find(function (k) { return k.id === r.kitId; }); if (!kit) return;
      kit.words.splice(Math.min(r.index, kit.words.length), 0, r.word); lastRemoved = null; touch(kit);
      renderKits(); if (SK.view === 'kit') { renderMeta(); renderRows(); } setStatus('Restored ' + r.word.word + '.');
    },
    fillOne: function (t, id) {
      if (SK.view === 'missed') { queueLookup(null, [id]); renderMeta(); return; }
      var kit = curKit(); if (kit) { queueLookup(kit, [id]); renderMeta(); }
    },
    fillAll: function () { var kit = curKit(); if (!kit) return; var ids = kit.words.filter(function (w) { return needs(w) && !pending.has(w.id); }).map(function (w) { return w.id; }); if (ids.length) queueLookup(kit, ids); },
    fillAllMissed: function () { var ids = missedWords.filter(function (w) { return needs(w) && !pending.has(w.id); }).map(function (w) { return w.id; }); if (ids.length) queueLookup(null, ids); },
    useSugg: function (t, id) { var kit = curKit(), w = findWord(id), sg = suggest.get(id); if (!kit || !w || !sg) return; w.word = sg; suggest.delete(id); touch(kit); renderRows(); },
    dismissSugg: function (t, id) { suggest.delete(id); renderRows(); },
    bulkAdd: function () {
      var kit = curKit(), ta = $('#bulk'); if (!kit || !ta) return;
      var entries = SK.textToEntries(ta.value, 'text'); if (!entries.length) { setStatus('Paste one word per line.'); return; }
      ta.value = ''; afterAdd(kit, addEntries(kit, entries), 'Added');
    },
    template: function () { saveFile('spelling-kit-template.csv', SK.toCSV([{ word: 'bouillabaisse', pos: 'noun', origin: 'French', definition: 'a fish stew', sentence: 'We ordered bouillabaisse.' }])); },
    export: function () { var kit = curKit(); if (kit) saveFile((kit.name.replace(/[^\w\- ]+/g, '').trim() || 'kit') + '.csv', SK.toCSV(kit.words)); },
    exportMissed: function () { if (missedWords.length) saveFile('missed-words.csv', SK.toCSV(missedWords)); },
    clearMissed: function () {
      if (!confirmDel) { confirmDel = true; renderMeta(); setTimeout(function () { if (confirmDel) { confirmDel = false; if (SK.view === 'missed') renderMeta(); } }, 4000); return; }
      confirmDel = false; missedWords = []; saveMissed(); renderNav(); renderMeta(); renderRows(); setStatus('Cleared Missed Words.');
    },
    delKit: function () {
      var kit = curKit(); if (!kit) return;
      if (!confirmDel) { confirmDel = true; renderMeta(); setTimeout(function () { if (confirmDel) { confirmDel = false; if (SK.view === 'kit') renderMeta(); } }, 4000); return; }
      confirmDel = false; kits = kits.filter(function (k) { return k.id !== kit.id; }); SK.saveKits(kits);
      kitId = kits.length ? kits[0].id : null; renderMain(); setStatus('Deleted ' + kit.name + '.');
    },
    speakFull: function () { if (SK.P) SK.speak(SK.fullParts(SK.P.queue[SK.P.i])); },
    speakWord: function () { if (SK.P) SK.speak([SK.P.queue[SK.P.i].word]); },
    speakClue: function (t) { if (SK.P) SK.speak(SK.clueParts(SK.P.queue[SK.P.i], t.dataset.clue)); },
    reveal: function (t) { SK.P.revealed[t.dataset.clue] = true; renderClues(SK.P.queue[SK.P.i]); },
    toggleAudio: function () { SK.prefs.audioOnly = !SK.prefs.audioOnly; SK.savePrefs(); SK.P.revealed = {}; renderClues(SK.P.queue[SK.P.i]); },
    skip: function () { if (SK.P && SK.P.stage === 'asking') finishWord('', true); },
    voice: function () { if (SK.V.on) SK.voiceStop(); else SK.voiceStart(); },
    hearSpelling: function () { if (SK.P) SK.speak(Array.from(SK.P.queue[SK.P.i].word).filter(function (c) { return c.trim(); }).map(function (c) { return c === '-' ? 'hyphen' : c.toUpperCase(); })); },
    end: function () { clearTimeout(advanceTimer); SK.stopSpeech(); SK.voiceAbort(); defFix = null; var wasM = SK.P && SK.P.fromMissedTab; SK.P = null; SK.view = wasM ? 'missed' : 'kit'; renderMain(); },
    again: function () { startPractice(null, !!(SK.P && SK.P.fromMissedTab)); },
    practiceMissed: function () { var m = SK.P.results.filter(function (r) { return !r.ok; }).map(function (r) { return r.w; }); startPractice(m, !!(SK.P && SK.P.fromMissedTab)); },
    back: function () { SK.voiceAbort(); var wasM = SK.P && SK.P.fromMissedTab; SK.P = null; SK.view = wasM ? 'missed' : 'kit'; renderMain(); }
  };

  document.addEventListener('click', function (e) {
    if (e.target.id === 'tabKitsBtn') { SK.stopSpeech(); SK.voiceAbort(); SK.P = null; confirmDel = false; SK.view = 'kit'; renderMain(); return; }
    if (e.target.id === 'tabMissedBtn') { SK.stopSpeech(); SK.voiceAbort(); SK.P = null; confirmDel = false; SK.view = 'missed'; renderMain(); return; }
    if (e.target.id === 'testVoiceBtn') { SK.speak(['Welcome to Spelling Kits. Spell the word beaumontage.']); return; }
    var t = e.target.closest('[data-act]'); if (!t) return;
    var row = t.closest('[data-id]'), fn = H[t.dataset.act];
    if (fn) fn(t, row ? row.dataset.id : null, e);
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.draft && draft) draft[t.dataset.draft] = t.value;
    else if (t.id === 'ownDef' && defFix) defFix.own = t.value;
    else if (t.id === 'kitName') { var k = curKit(); if (k) { k.name = t.value.trim() || 'Untitled kit'; touch(k); renderKits(); } }
    else if (t.id === 'rate') { SK.prefs.rate = +t.value; SK.savePrefs(); }
    else if (t.id === 'answer' && SK.P) { SK.P.voice = false; }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'optVoiceMode') { SK.prefs.voiceMode = t.checked; SK.savePrefs(); }
    else if (t.id === 'optShuffle') { SK.prefs.shuffle = t.checked; SK.savePrefs(); }
    else if (t.id === 'optCount') { SK.prefs.count = t.value; SK.savePrefs(); }
    else if (t.id === 'autoplay') { SK.prefs.autoplay = t.checked; SK.savePrefs(); }
    else if (t.id === 'sfxToggle') { SK.prefs.sfx = t.checked; SK.savePrefs(); }
    else if (t.id === 'voiceAuto') { SK.prefs.voiceAuto = t.checked; SK.savePrefs(); }
    else if (t.id === 'voiceSel') { SK.stopSpeech(); SK.prefs.voiceURI = t.value; SK.savePrefs(); }
    else if (t.id === 'fileIn' && t.files && t.files[0]) {
      var kit = curKit(), file = t.files[0]; if (!kit) return;
      var isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      (isPdf ? file.arrayBuffer().then(SK.pdfToText) : file.text()).then(function (txt) {
        var entries = SK.textToEntries(txt, isPdf ? 'pdf' : 'csv');
        if (!entries.length) setStatus('No words found in ' + file.name + '.');
        else afterAdd(kit, addEntries(kit, entries), 'Imported');
      }).catch(function () { setStatus('Could not read ' + file.name + '.'); });
      t.value = '';
    }
  });

  document.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    if (f.id === 'newKit') {
      var inp = $('#newKitName'), name = inp.value.trim(); if (!name) return;
      var kit = { id: uid(), name: name, created: Date.now(), updated: Date.now(), words: [] };
      kits.push(kit); inp.value = ''; kitId = kit.id; SK.view = 'kit'; SK.P = null; touch(kit); renderMain();
    } else if (f.id === 'addForm') {
      var kit2 = curKit(), nwi = $('#newWord'), word = nwi.value.trim().replace(/\s+/g, ' '); if (!kit2 || !word) return;
      nwi.value = '';
      var res = addEntries(kit2, [{ word: word }]);
      if (!res.added.length) { setStatus(word + ' is already in this kit.'); return; }
      afterAdd(kit2, res, 'Added'); nwi.focus();
    } else if (f.id === 'answerForm') {
      if (!SK.P) return;
      if (SK.P.stage === 'asking') {
        var v = $('#answer').value;
        if (!v.trim()) { $('#fb').textContent = 'Type or spell aloud your answer first, or choose I don’t know.'; return; }
        SK.stopSpeech(); finishWord(v, false, !!SK.P.voice);
      } else {
        nextStep();
      }
    }
  });

  /* ---------- Keyboard Shortcuts for Voice ---------- */
  document.addEventListener('keydown', function (e) {
    if (!SK.hasSR || SK.view !== 'practice' || !SK.P) return;
    if (e.key === 'Escape' && SK.V.on) { e.preventDefault(); SK.voiceAbort(); return; }
    var a = document.activeElement;
    var isInput = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
    if (e.altKey && e.code === 'KeyV' && SK.P.stage === 'asking') {
      e.preventDefault();
      if (SK.V.on) SK.voiceStop(); else SK.voiceStart();
    } else if (!isInput && (e.code === 'KeyV' || e.key === ' ') && SK.P.stage === 'asking') {
      e.preventDefault();
      if (SK.V.on) SK.voiceStop(); else SK.voiceStart();
    }
  });

  /* ---------- Popular Kits Library & 791-Page CWL PDF Parser ---------- */
  var libTab = 'One Bee';
  var cwlLetter = 'A';
  var newKitForm = $('#newKit');
  if (newKitForm && window.SK_LIBRARY) {
    newKitForm.insertAdjacentHTML('afterend', '<button type="button" class="btn lib-btn" id="openLibBtn">Browse Popular Kits</button>');
  }

  function parseFullCWLPdfText(rawText) {
    var lines = String(rawText || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var skipLine = /^(2004 Scripps National Spelling Bee|Consolidated Word List|Words Appearing|Page \d+ of \d+)/i;
    var posRe = /^(n|v|adj|adv|pron|prep|conj|interj|n pl|pron pl|adj\/adv|v\/n)$/i;
    var pronRe = /^\/.*\/$/;
    var originRe = /^(L|Gk|F|E|It|Sp|G|D|Ar|Skt|Jpn|Chin|Russ|Heb|ON|AF|OProv|Catal|Pg|Hindi|Malay|Tupi|Nahuatl|Algonquian|ISV|Ecf|Ecff|Gmc|Celt|IrGael|ScotGael|Sw|Norw|Pol|Czech|Hung|Turk|Per|Tamil|American|British|African|geog|name|imit|acronym|unknown)/;

    var entriesByLetter = {};
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(function (L) { entriesByLetter[L] = []; });
    var seen = new Set();

    var cur = null;
    function flushCur() {
      if (!cur || !cur.word) return;
      var w = cur.word.replace(/^\\+/, '').trim();
      var first = w.charAt(0).toUpperCase();
      if (!entriesByLetter[first]) return;
      var key = w.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);

      var bodyLines = cur.body.filter(function (b) { return !skipLine.test(b) && !pronRe.test(b); });
      var origin = '';
      if (bodyLines.length && originRe.test(bodyLines[0]) && bodyLines[0].length < 45 && !/[.!?]$/.test(bodyLines[0])) {
        origin = bodyLines.shift().replace(/\$/g, '');
      }
      var fullText = bodyLines.join(' ').replace(/\s+/g, ' ').trim();
      var def = fullText, sen = '';
      var splitMatch = fullText.match(/^(.*?\.)\s+([A-Z“"'].*[.!?]["”']?)$/);
      if (splitMatch && splitMatch[2].toLowerCase().indexOf(w.toLowerCase().slice(0, 4)) !== -1) {
        def = splitMatch[1].trim();
        sen = splitMatch[2].trim();
      }
      entriesByLetter[first].push({
        word: w,
        pos: cur.pos || '',
        origin: origin,
        definition: def,
        sentence: sen
      });
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (skipLine.test(line)) continue;
      var next = lines[i + 1] || '';
      var isHeadword = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{1,35}$/.test(line) &&
        (posRe.test(next) || pronRe.test(next) || /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{1,35}$/.test(next));

      if (isHeadword && !posRe.test(line)) {
        flushCur();
        cur = { word: line, pos: '', body: [] };
        if (posRe.test(next)) {
          cur.pos = next.toLowerCase();
          i++;
        }
      } else if (cur) {
        cur.body.push(line);
      }
    }
    flushCur();

    var built = [];
    var BATCH = 250;
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(function (L) {
      var list = entriesByLetter[L];
      list.sort(function (a, b) { return a.word.localeCompare(b.word); });
      for (var k = 0; k < list.length; k += BATCH) {
        var part = Math.floor(k / BATCH) + 1;
        var slice = list.slice(k, k + BATCH);
        built.push({
          id: 'cwl-2004-' + L.toLowerCase() + '-' + part,
          tier: '2004 CWL',
          letter: L,
          name: '2004 CWL: Letter ' + L + ' (Part ' + part + ')',
          range: slice[0].word + ' – ' + slice[slice.length - 1].word,
          words: slice
        });
      }
    });
    return built;
  }

  function openLibrary() {
    var existing = $('#libModal');
    if (existing) existing.remove();
    var tiers = ['One Bee', 'Two Bee', 'Three Bee', '2004 CWL'];
    var allPacks = (window.SK_LIBRARY || []).concat(cwlPacks);
    var packs = allPacks.filter(function (p) {
      if (p.tier !== libTab) return false;
      if (libTab === '2004 CWL') return p.letter === cwlLetter;
      return true;
    });
    var installedNames = new Set(kits.map(function (k) { return nz(k.name); }));

    var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    var letterBar = libTab === '2004 CWL'
      ? '<div class="cwl-filter">' +
          '<div class="cwl-filter-left">' +
            '<label class="lbl-inline" for="cwlLetterSel">Letter:</label>' +
            '<select id="cwlLetterSel">' + letters.map(function (L) {
              var count = allPacks.filter(function (p) { return p.tier === '2004 CWL' && p.letter === L; }).length;
              return '<option value="' + L + '"' + (L === cwlLetter ? ' selected' : '') + '>Letter ' + L + ' (' + count + (count === 1 ? ' part' : ' parts') + ')</option>';
            }).join('') + '</select>' +
          '</div>' +
          '<div>' +
            '<label class="btn primary" for="cwlPdfInput">' + (cwlPacks.length ? 'Reload full_cwl.pdf' : 'Load full_cwl.pdf (All 791 Pages)') + '</label>' +
            '<input class="sr" id="cwlPdfInput" type="file" accept=".pdf,application/pdf">' +
          '</div>' +
        '</div>'
      : '';

    var emptyCwlMsg = '<p class="hint">Click <b>Load full_cwl.pdf (All 791 Pages)</b> above and select your <code>full_cwl.pdf</code> file once. Your browser will automatically organize all 24,000+ words alphabetically from <b>Letter A (Part 1)</b> through <b>Letter Z</b> with definitions, origins, and sample sentences included!</p>';

    var html = '<div class="modal-backdrop" id="libModal">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="libTitle">' +
        '<div class="modal-head"><h2 id="libTitle">Popular Spelling Kits</h2><button type="button" class="btn quiet" id="closeLibBtn">Close</button></div>' +
        '<div class="modal-tabs">' + tiers.map(function (t) {
          return '<button type="button" data-lib-tab="' + t + '"' + (t === libTab ? ' class="on"' : '') + '>' + t + '</button>';
        }).join('') + '</div>' +
        letterBar +
        '<div class="modal-body">' + (packs.length ? packs.map(function (p) {
          var already = installedNames.has(nz(p.name));
          var hasClues = p.words.some(function (w) { return typeof w === 'object' && w.definition; });
          return '<div class="lib-card"><div><strong>' + esc(p.name) + '</strong><span>' + p.words.length + ' words · ' + esc(p.range) + (hasClues ? ' · Includes clues' : '') + '</span></div>' +
            '<button type="button" class="btn' + (already ? '' : ' primary') + '" data-lib-add="' + esc(p.id) + '">' + (already ? 'Added (Add copy)' : 'Download to Kits') + '</button></div>';
        }).join('') : (libTab === '2004 CWL' ? emptyCwlMsg : '<p class="hint">No parts found.</p>')) + '</div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
  }

  document.addEventListener('change', function (e) {
    if (e.target.id === 'cwlLetterSel') {
      cwlLetter = e.target.value;
      openLibrary();
    } else if (e.target.id === 'cwlPdfInput' && e.target.files && e.target.files[0]) {
      var file = e.target.files[0];
      var body = $('#libModal .modal-body');
      if (body) body.innerHTML = '<p class="hint pulse">Parsing all 791 pages of ' + esc(file.name) + '… This takes about 5–10 seconds.</p>';
      file.arrayBuffer().then(SK.pdfToText).then(function (txt) {
        cwlPacks = parseFullCWLPdfText(txt);
        saveCWL();
        openLibrary();
        var totalW = cwlPacks.reduce(function (acc, p) { return acc + p.words.length; }, 0);
        setStatus('Loaded ' + totalW.toLocaleString() + ' words across ' + cwlPacks.length + ' alphabetical CWL parts!');
      }).catch(function () {
        openLibrary();
        setStatus('Could not parse ' + file.name + '.');
      });
      e.target.value = '';
    }
  });

  document.addEventListener('click', function (e) {
    if (e.target.id === 'openLibBtn') { openLibrary(); return; }
    if (e.target.id === 'closeLibBtn' || e.target.id === 'libModal') { var m = $('#libModal'); if (m) m.remove(); return; }
    var tabBtn = e.target.closest('[data-lib-tab]');
    if (tabBtn) { libTab = tabBtn.getAttribute('data-lib-tab'); openLibrary(); return; }
    var addBtn = e.target.closest('[data-lib-add]');
    if (addBtn) {
      var id = addBtn.getAttribute('data-lib-add');
      var allPacks = (window.SK_LIBRARY || []).concat(cwlPacks);
      var pack = allPacks.find(function (p) { return p.id === id; });
      if (!pack) return;
      var newKit = {
        id: uid(),
        name: pack.name,
        created: Date.now(),
        updated: Date.now(),
        words: pack.words.map(function (item) {
          if (typeof item === 'string') {
            return { id: uid(), word: item, pos: '', origin: '', definition: '', sentence: '' };
          }
          return {
            id: uid(),
            word: item.word,
            pos: item.pos || '',
            origin: item.origin || '',
            definition: item.definition || '',
            sentence: item.sentence || ''
          };
        })
      };
      kits.push(newKit);
      kitId = newKit.id;
      SK.view = 'kit';
      SK.P = null;
      touch(newKit);
      renderMain();
      openLibrary();
      setStatus('Downloaded "' + pack.name + '" (' + pack.words.length + ' words) to your kits.');
    }
  });

  /* ---------- Boot ---------- */
  renderMain();
  SK.fillVoiceSelect();
})();
