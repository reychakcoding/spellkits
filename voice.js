(function () {
  'use strict';

  var $ = SK.$;
  var esc = SK.esc;

  /* ---------- Text-to-Speech (All English Voices Ranked) ---------- */
  var hasTTS = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  function voices() { return hasTTS ? speechSynthesis.getVoices() : []; }

  var isUS = function (v) { return /^en[-_]US/i.test(v.lang); };
  var NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy|grandma|grandpa|rocko|shelley|eddy|flo|reed|sandy)\b/i;
  var PREFERRED = [
    /natural/i,
    /google us english/i,
    /\b(aria|jenny|guy|ava|andrew|emma|brian|christopher|steffan|michelle|eric|ana|samantha|allison|alex|zoe|nicky|sonia|ryan|libby|natasha|william|clara|liam)\b/i,
    /google uk english/i,
    /microsoft/i
  ];

  function voiceScore(v) {
    if (NOVELTY.test(v.name)) return 99;
    for (var i = 0; i < PREFERRED.length; i++) if (PREFERRED[i].test(v.name)) return i;
    return PREFERRED.length + (v.localService ? 0 : 1);
  }

  function usVoices() {
    return voices().filter(isUS).sort(function (a, b) { return voiceScore(a) - voiceScore(b); });
  }

  function pickVoice() {
    var vs = voices();
    return vs.find(function (v) { return v.voiceURI === SK.prefs.voiceURI; }) ||
           usVoices()[0] ||
           vs.find(function (v) { return /^en/i.test(v.lang); }) ||
           null;
  }

  var speakTimer = null;
  function setSpeaking(on) { var b = $('#speakBtn'); if (b) b.classList.toggle('on', on); }

  SK.stopSpeech = function () {
    clearTimeout(speakTimer);
    if (hasTTS) { speechSynthesis.cancel(); setSpeaking(false); }
  };

  SK.stopPronouncer = function () {
    SK.stopSpeech();
    document.querySelectorAll('audio, video').forEach(function (m) { try { m.pause(); } catch (e) {} });
  };

  SK.speak = function (parts, onDone, rateOverride) {
    if (!hasTTS) { if (onDone) onDone(); return; }
    if (V.on && !V.skipMode) {
      SK.voiceAbort();
      V.note = 'Stopped listening so the microphone does not hear the narrator.';
      SK.renderVoice();
    }
    speechSynthesis.cancel();
    clearTimeout(speakTimer);
    var v = pickVoice();
    speakTimer = setTimeout(function () {
      if (!parts.length) { if (onDone) onDone(); return; }
      parts.forEach(function (text, i) {
        var u = new SpeechSynthesisUtterance(text);
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
        u.rate = rateOverride || SK.prefs.rate;
        if (i === parts.length - 1) {
          u.onend = u.onerror = function () {
            setSpeaking(false);
            if (onDone) onDone();
          };
        }
        speechSynthesis.speak(u);
      });
      setSpeaking(true);
    }, 60);
  };

  SK.fullParts = function (w) {
    var p = [w.word];
    if (w.pos) p.push(w.pos + '.');
    if (w.origin) p.push('Language of origin: ' + w.origin + '.');
    if (w.definition) p.push('Definition: ' + w.definition);
    if (w.sentence) p.push('Sentence: ' + w.sentence);
    p.push(w.word);
    return p;
  };

  SK.clueParts = function (w, key) {
    if (key === 'pos') return [w.pos ? 'Part of speech: ' + w.pos : 'No part of speech available.'];
    if (key === 'origin') return [w.origin ? 'Language of origin: ' + w.origin : 'No language of origin available.'];
    if (key === 'definition') return [w.definition ? 'Definition: ' + w.definition : 'No definition available.'];
    return [w.sentence ? 'Sentence: ' + w.sentence : 'No example sentence available.'];
  };

  SK.fillVoiceSelect = function () {
    var sel = $('#voiceSel'); if (!sel) return;
    var available = voices().filter(function (v) { return /^en/i.test(v.lang) && !NOVELTY.test(v.name); });
    var usList = available.filter(isUS).sort(function (a, b) { return voiceScore(a) - voiceScore(b); });
    var otherList = available.filter(function (v) { return !isUS(v); }).sort(function (a, b) { return voiceScore(a) - voiceScore(b); });

    var defaultVoice = usList[0] || otherList[0];
    var defLabel = defaultVoice ? 'Default: ' + defaultVoice.name : 'Default (American English)';

    function optGroup(label, list) {
      var filtered = list.filter(function (v) { return !defaultVoice || v.voiceURI !== defaultVoice.voiceURI; });
      if (!filtered.length) return '';
      return '<optgroup label="' + esc(label) + '">' + filtered.map(function (v) {
        var cleanName = v.name.replace(/^Microsoft\s+/i, '').replace(/\s+Online\s+\(Natural\)\s+-\s+English.*$/i, ' (Natural)');
        return '<option value="' + esc(v.voiceURI) + '">' + esc(cleanName + ' [' + v.lang + ']') + '</option>';
      }).join('') + '</optgroup>';
    }

    sel.innerHTML = '<option value="">' + esc(defLabel) + '</option>' +
      optGroup('American English (US)', usList) +
      optGroup('Other English Accents', otherList);

    sel.value = available.some(function (v) { return v.voiceURI === SK.prefs.voiceURI; }) ? SK.prefs.voiceURI : '';
    sel.disabled = !hasTTS;
    var hint = $('#voiceHint');
    if (hint) {
      hint.textContent = !hasTTS ? 'Spoken audio is unavailable in this browser.' :
        available.length + ' English voices found. (Tip: Microsoft Edge unlocks 30+ free US neural voices.)';
    }
  };
  if (hasTTS) speechSynthesis.addEventListener('voiceschanged', SK.fillVoiceSelect);

  /* ---------- Spoken Letters Parser & Deduplication ---------- */
  var LETTER_WORDS = {
    a: ['ay', 'eh'], b: ['bee', 'be'], c: ['see', 'sea', 'cee'], d: ['dee'], e: ['ee'], f: ['eff', 'ef'], g: ['gee', 'jee'],
    h: ['aitch', 'haitch'], i: ['eye', 'aye'], j: ['jay'], k: ['kay'], l: ['el', 'ell'], m: ['em'], n: ['en'], o: ['oh', 'owe'],
    p: ['pea', 'pee'], q: ['cue', 'queue'], r: ['are', 'ar'], s: ['ess', 'es'], t: ['tea', 'tee'], u: ['you', 'ewe', 'yew'],
    v: ['vee'], w: ['dubya'], x: ['ex'], y: ['why', 'wye'], z: ['zee', 'zed']
  };
  var LETTER_OF = {};
  Object.keys(LETTER_WORDS).forEach(function (l) {
    LETTER_OF[l] = l;
    LETTER_WORDS[l].forEach(function (wd) { LETTER_OF[wd] = l; });
  });
  var SPOKEN_SYMBOL = { hyphen: '-', dash: '-', apostrophe: "'", space: ' ' };
  var SPOKEN_REPEAT = { double: 2, triple: 3 };
  var SPOKEN_ACCENT = { acute: '\u0301', aigu: '\u0301', grave: '\u0300', umlaut: '\u0308', diaeresis: '\u0308', dieresis: '\u0308', tilde: '\u0303', cedilla: '\u0327', circumflex: '\u0302' };
  var SPOKEN_FILLER = new Set([
    'capital', 'uppercase', 'upper', 'lowercase', 'lower', 'small', 'letter', 'letters', 'case',
    'the', 'and', 'then', 'um', 'uh', 'uhm', 'er', 'erm', 'hm', 'hmm', 'mm', 'ok', 'okay', 'so',
    'spell', 'spelling', 'word', 'is', 'please', 'can', 'you', 'give', 'me', 'a', 'an', 'of'
  ]);

  function spelledTokens(transcript) {
    var s = String(transcript || '').normalize('NFC');
    s = s.replace(/(^|[^a-z])double[\s-]*(?:u|you|ewe|yew)(?![a-z])/gi, '$1 w ');
    return s.split(/[\s,.;:!?"“”()\[\]\/_\u2010-\u2014-]+/).map(function (t) { return t.replace(/['’]/g, ''); }).filter(Boolean);
  }

  function letterOf(tok) {
    var t = tok.toLowerCase();
    if (LETTER_OF[t]) return LETTER_OF[t];
    return /^\p{L}$/u.test(t) ? t : '';
  }

  function mergeChunks(chunks) {
    var merged = [];
    chunks.forEach(function (chunk) {
      var words = String(chunk || '').trim().split(/\s+/).filter(Boolean);
      if (!words.length) return;
      if (!merged.length) { merged = words; return; }
      var lowMerged = merged.map(function (w) { return w.toLowerCase(); });
      var lowWords = words.map(function (w) { return w.toLowerCase(); });
      if (lowMerged.length >= lowWords.length &&
          lowMerged.slice(-lowWords.length).join(' ') === lowWords.join(' ')) {
        return;
      }
      var overlap = 0;
      var maxCheck = Math.min(lowMerged.length, lowWords.length);
      for (var k = maxCheck; k >= 1; k--) {
        if (lowMerged.slice(-k).join(' ') === lowWords.slice(0, k).join(' ')) {
          overlap = k;
          break;
        }
      }
      merged = merged.concat(words.slice(overlap));
    });
    return merged.join(' ');
  }

  function parseSpelled(transcript) {
    var toks = spelledTokens(transcript), out = '', kept = 0, dropped = 0, times = 1;
    var low = function (k) { return toks[k] ? toks[k].toLowerCase() : ''; };

    for (var i = 0; i < toks.length; i++) {
      var raw = toks[i], t = raw.toLowerCase();
      if (SPOKEN_REPEAT[t]) { times = SPOKEN_REPEAT[t]; continue; }
      var ch = letterOf(raw);
      if (ch) {
        var j = i + 1;
        if (low(j) === 'with') { j++; if ((low(j) === 'a' || low(j) === 'an') && SPOKEN_ACCENT[low(j + 1)]) j++; }
        if (low(j) === 'accent' && SPOKEN_ACCENT[low(j + 1)]) j++;
        var mark = SPOKEN_ACCENT[low(j)];
        if (mark) { ch = (ch + mark).normalize('NFC'); i = j; if (low(i + 1) === 'accent') i++; }
        out += ch.repeat(times); kept++; times = 1; continue;
      }
      if (t in SPOKEN_SYMBOL) { out += SPOKEN_SYMBOL[t]; kept++; times = 1; continue; }
      if (SPOKEN_FILLER.has(t)) continue;

      if (raw.length > 1 && /^\p{L}+$/u.test(raw) && raw === raw.toUpperCase() && raw !== raw.toLowerCase()) {
        out += raw.toLowerCase(); kept += raw.length; times = 1; continue;
      }

      dropped++; times = 1;
    }
    return { text: out.replace(/ {2,}/g, ' ').replace(/^ | $/g, '').normalize('NFC'), kept: kept, dropped: dropped };
  }

  SK.normalizeSpelledLetters = function (transcript) { return parseSpelled(transcript).text; };
  SK.foldMarks = function (s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'); };
  SK.hasMarks = function (s) { return /[\u0300-\u036f]/.test(String(s).normalize('NFD')); };

  function bestAlternative(result) {
    var best = result[0] ? result[0].transcript : '', bestScore = -Infinity;
    for (var a = 0; a < result.length; a++) {
      var tr = result[a].transcript, r = parseSpelled(tr), score = r.kept * 2 - r.dropped * 3;
      if (score > bestScore) { best = tr; bestScore = score; }
    }
    return best;
  }

  /* ---------- Voice Commands Detector ---------- */
  var CMD_RULES = [
    { cmd: 'clear',      re: /[\s.,!?;:]*\b(clear|reset|start over|scratch that|erase)\b[\s.,!?;:]*$/i },
    { cmd: 'skip',       re: /[\s.,!?;:]*\b(skip|pass|next word|i don'?t know)\b[\s.,!?;:]*$/i },
    { cmd: 'repeat',     re: /[\s.,!?;:]*\b(repeat|say again|say the word|say it again)\b[\s.,!?;:]*$/i },
    { cmd: 'definition', re: /[\s.,!?;:]*\b(definition|meaning|define)\b[\s.,!?;:]*$/i },
    { cmd: 'origin',     re: /[\s.,!?;:]*\b(origin|language|etymology)\b[\s.,!?;:]*$/i },
    { cmd: 'sentence',   re: /[\s.,!?;:]*\b(sentence|example|use it in a sentence)\b[\s.,!?;:]*$/i },
    { cmd: 'pos',        re: /[\s.,!?;:]*\b(part of speech|word type)\b[\s.,!?;:]*$/i },
    { cmd: 'done',       re: /[\s.,!?;:]*\b(done|submit|finished)\b[\s.,!?;:]*$/i }
  ];

  function detectCommand(transcript) {
    var s = String(transcript || '').trim();
    for (var i = 0; i < CMD_RULES.length; i++) {
      if (CMD_RULES[i].re.test(s)) {
        return { cmd: CMD_RULES[i].cmd, clean: s.replace(CMD_RULES[i].re, '').trim() };
      }
    }
    return { cmd: '', clean: s };
  }

  /* ---------- Speech Recognition Controller ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  SK.hasSR = typeof SR === 'function';
  SK.hasTTS = hasTTS;
  SK.MIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  var V = {
    rec: null,
    on: false,
    skipMode: false,
    userStopped: false,
    netRetries: 0,
    savedChunks: [],
    finals: '',
    interim: '',
    heard: '',
    note: '',
    err: '',
    wordIndex: -1,
    silence: null,
    cap: null,
    settle: null
  };
  SK.V = V;

  var PAUSE_AFTER_LETTERS_MS = 4500;
  var PAUSE_BEFORE_START_MS = 9000;

  var VOICE_ERRORS = {
    'not-allowed': 'Microphone access is blocked. Allow the microphone for this site in your browser settings.',
    'service-not-allowed': 'Speech recognition is blocked in this browser. Try Chrome, Edge or Safari.',
    'audio-capture': 'No microphone was found. Connect one, then try again.',
    'network': 'Speech recognition had a connection hiccup. Check your internet or try again.',
    'language-not-supported': 'This browser cannot recognize American English speech.'
  };

  function clearVoiceTimers() { clearTimeout(V.silence); clearTimeout(V.cap); clearTimeout(V.settle); }
  function voiceSay(msg) { var el = $('#voiceSay'); if (el) el.textContent = msg; }

  function bindRecognitionEvents(r) {
    r.onresult = function (e) {
      if (V.rec !== r) return;
      V.netRetries = 0;
      var sessionFinals = [], interimChunks = [];
      for (var i = 0; i < e.results.length; i++) {
        var res = e.results[i];
        if (res.isFinal) sessionFinals.push(bestAlternative(res));
        else if (res[0]) interimChunks.push(res[0].transcript);
      }

      var allFinals = V.savedChunks.concat(sessionFinals);
      V.finals = mergeChunks(allFinals);
      V.interim = mergeChunks(interimChunks);
      V.heard = mergeChunks([V.finals, V.interim]);

      // In skip-feedback mode (while wrong answer is being spelled out), listen for "skip" / "next"
      if (V.skipMode) {
        if (/\b(skip|next|continue|go|move on)\b/i.test(V.heard)) {
          SK.voiceAbort();
          SK.stopSpeech();
          if (SK.onVoiceCommand) SK.onVoiceCommand('next');
        }
        return;
      }

      var det = detectCommand(V.heard);
      var letters = SK.normalizeSpelledLetters(det.clean), inp = $('#answer');
      if (inp && SK.P && SK.P.i === V.wordIndex && SK.P.stage === 'asking') {
        inp.value = letters;
        SK.P.voice = true;
      }
      SK.renderVoice();

      if (det.cmd) {
        if (det.cmd === 'done') {
          if (letters) {
            SK.voiceStop();
          } else {
            // User said "done" before any letters—clear command and keep listening
            V.savedChunks = []; V.finals = ''; V.interim = ''; V.heard = '';
            V.note = 'Say the letters first, then say "done".';
            SK.renderVoice();
          }
          return;
        }
        if (det.cmd === 'clear') {
          V.savedChunks = []; V.finals = ''; V.interim = ''; V.heard = '';
          V.note = 'Cleared. Start spelling again.';
          if (inp) { inp.value = ''; SK.P.voice = false; }
          SK.renderVoice();
          clearTimeout(V.silence);
          V.silence = setTimeout(SK.voiceStop, PAUSE_BEFORE_START_MS);
          return;
        }
        if (det.cmd === 'skip') {
          SK.voiceAbort();
          if (SK.onVoiceCommand) SK.onVoiceCommand('skip');
          return;
        }
        // Clue/repeat commands ('repeat', 'definition', 'origin', 'sentence', 'pos'):
        // Strip the command phrase from saved transcript so existing letters stay intact!
        V.savedChunks = det.clean ? [det.clean] : [];
        V.finals = det.clean;
        V.interim = '';
        V.heard = det.clean;
        SK.voiceAbort();
        if (SK.onVoiceCommand) SK.onVoiceCommand(det.cmd);
        return;
      }

      clearTimeout(V.silence);
      V.silence = setTimeout(SK.voiceStop, letters ? PAUSE_AFTER_LETTERS_MS : PAUSE_BEFORE_START_MS);
    };

    r.onerror = function (e) {
      if (V.rec !== r || e.error === 'aborted' || e.error === 'no-speech') return;
      if (V.skipMode) return;
      if (e.error === 'network') {
        var det = detectCommand(V.heard);
        var hasLetters = !!SK.normalizeSpelledLetters(det.clean);
        if (V.userStopped || hasLetters) return;
        if (V.netRetries < 1) {
          V.netRetries++;
          return;
        }
      }
      V.err = VOICE_ERRORS[e.error] || 'Spell Aloud stopped due to a speech recognition error.';
      V.userStopped = true;
    };

    r.onend = function () {
      if (V.rec !== r) return;
      if (V.skipMode) {
        if (V.on && SK.P && SK.view === 'practice' && SK.P.stage === 'checked') {
          var nextSkip = new SR();
          nextSkip.lang = 'en-US'; nextSkip.interimResults = true; nextSkip.continuous = true;
          V.rec = nextSkip;
          bindRecognitionEvents(nextSkip);
          try { nextSkip.start(); return; } catch (err) {}
        }
        V.rec = null; V.on = false; V.skipMode = false;
        return;
      }
      if (V.on && !V.userStopped && !V.err && SK.P && SK.view === 'practice' && SK.P.stage === 'asking' && SK.P.i === V.wordIndex) {
        if (V.heard) V.savedChunks = [V.heard];
        var nextRec = new SR();
        nextRec.lang = 'en-US';
        nextRec.interimResults = true;
        nextRec.maxAlternatives = 3;
        nextRec.continuous = true;
        V.rec = nextRec;
        bindRecognitionEvents(nextRec);
        try {
          nextRec.start();
          return;
        } catch (err) {}
      }
      finishVoice();
    };
  }

  SK.voiceStart = function (keepExisting) {
    var P = SK.P;
    if (!SK.hasSR) { V.err = 'Spell Aloud is not available in this browser.'; SK.renderVoice(); return; }
    if (!P || SK.view !== 'practice' || P.stage !== 'asking' || V.on) return;
    SK.stopPronouncer();

    var prevSaved = keepExisting && V.wordIndex === P.i ? V.savedChunks.slice() : [];
    var prevHeard = keepExisting && V.wordIndex === P.i ? V.heard : '';

    var r = new SR();
    r.lang = 'en-US'; r.interimResults = true; r.maxAlternatives = 3; r.continuous = true;
    V = {
      rec: r, on: true, skipMode: false, userStopped: false, netRetries: 0, savedChunks: prevSaved,
      finals: prevHeard, interim: '', heard: prevHeard, note: '', err: '',
      wordIndex: P.i, silence: null, cap: null, settle: null
    };
    SK.V = V;
    bindRecognitionEvents(r);

    try { r.start(); } catch (err) {
      V.on = false; V.rec = null; V.err = 'The microphone could not start. Try again.'; SK.renderVoice(); return;
    }
    V.silence = setTimeout(SK.voiceStop, prevHeard ? PAUSE_AFTER_LETTERS_MS : PAUSE_BEFORE_START_MS);
    V.cap = setTimeout(SK.voiceStop, 60000);
    SK.renderVoice();
    voiceSay('Listening. Spell letter by letter, or say definition, origin, sentence, repeat, clear, or skip.');
  };

  /* Listen briefly during wrong-answer readout so user can say "skip" to jump straight to next word */
  SK.voiceListenForSkip = function () {
    var P = SK.P;
    if (!SK.hasSR || !P || SK.view !== 'practice' || P.stage !== 'checked') return;
    SK.voiceAbort();
    var r = new SR();
    r.lang = 'en-US'; r.interimResults = true; r.continuous = true;
    V = {
      rec: r, on: true, skipMode: true, userStopped: false, netRetries: 0, savedChunks: [],
      finals: '', interim: '', heard: '', note: '', err: '',
      wordIndex: P.i, silence: null, cap: null, settle: null
    };
    SK.V = V;
    bindRecognitionEvents(r);
    try { r.start(); } catch (err) { V.on = false; V.rec = null; V.skipMode = false; }
  };

  SK.voiceStop = function () {
    if (!V.on || !V.rec) return;
    V.userStopped = true;
    clearTimeout(V.silence);
    try { V.rec.stop(); } catch (e) {}
    var r = V.rec; clearTimeout(V.settle);
    V.settle = setTimeout(function () { if (V.rec === r) finishVoice(); }, 1000);
  };

  SK.voiceAbort = function () {
    if (!V.on) return;
    V.userStopped = true;
    var r = V.rec; V.rec = null; V.on = false; V.skipMode = false; clearVoiceTimers();
    try { r.abort(); } catch (e) {}
    SK.renderVoice();
  };

  function finishVoice() {
    if (!V.rec) return;
    V.rec = null; V.on = false; V.skipMode = false; clearVoiceTimers();
    var P = SK.P;
    var det = detectCommand(V.heard);
    var letters = SK.normalizeSpelledLetters(det.clean), inp = $('#answer');
    if (!P || SK.view !== 'practice' || P.stage !== 'asking' || P.i !== V.wordIndex || !inp) { SK.renderVoice(); return; }
    if (letters) { inp.value = letters; P.voice = true; }
    if (V.err && !letters) { SK.renderVoice(); voiceSay(V.err); return; }
    V.err = '';
    if (!letters) {
      V.note = V.heard ? 'That did not sound like letters. Say one letter at a time.' : 'No letters were heard. Click Spell Aloud or press Space to try again.';
      SK.renderVoice(); voiceSay(V.note);
      var mb = $('#micBtn'); if (mb) mb.focus();
      return;
    }
    if (SK.prefs.voiceAuto || P.voiceMode) {
      SK.renderVoice();
      SK.submitAnswer();
      return;
    }
    V.note = 'Check the letters. Press Enter to check your spelling, or fix them by typing.';
    SK.renderVoice();
    voiceSay('Heard ' + Array.from(letters).join(' ') + '. ' + V.note);
    var g = $('#goBtn'); if (g) g.focus();
  }

  SK.renderVoice = function () {
    var b = $('#micBtn'), live = $('#voiceLive'); if (!b || !live || !SK.hasSR) return;
    var activeAsking = V.on && !V.skipMode;
    var state = activeAsking ? 'on' : 'idle';
    if (b.dataset.state !== state) {
      b.dataset.state = state;
      b.classList.toggle('on', activeAsking);
      b.setAttribute('aria-pressed', String(activeAsking));
      b.innerHTML = activeAsking ? '<span class="dot" aria-hidden="true"></span>Listening…' : SK.MIC_SVG + 'Spell Aloud';
    }
    b.disabled = !activeAsking && !(SK.P && SK.P.stage === 'asking');
    var html = '';
    if (activeAsking) {
      html += '<div class="vstate"><span class="dot" aria-hidden="true"></span>' +
        (V.heard ? 'Listening… pause 4.5s or say "done" when finished' : 'Listening… say letters, or "definition", "origin", "sentence", "repeat", "clear", "skip"') +
        '</div>';
    }
    if (!V.skipMode && V.heard) html += '<div class="heard"><span class="splabel">Heard</span> ' + esc(V.finals) + (V.interim ? ' <i>' + esc(V.interim) + '</i>' : '') + '</div>';
    if (!activeAsking && (V.err || V.note)) html += '<div class="vnote' + (V.err ? ' err' : '') + '">' + esc(V.err || V.note) + '</div>';
    live.innerHTML = html;
  };

  SK.voiceResetForWord = function () {
    SK.voiceAbort();
    V.heard = V.finals = V.interim = V.note = V.err = '';
    V.savedChunks = [];
    SK.renderVoice();
    voiceSay('');
  };
})();
