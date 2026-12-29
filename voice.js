(function () {
  'use strict';

  var $ = SK.$;
  var esc = SK.esc;

  /* ---------- Text-to-Speech: Studio Audio + Dictionary IPA Phonetic Engine ---------- */
  var hasTTS = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  function voices() { return hasTTS ? speechSynthesis.getVoices() : []; }

  var isUS = function (v) { return /^en[-_]US/i.test(v.lang); };
  var NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy|grandma|grandpa|rocko|shelley|eddy|flo|reed|sandy)\b/i;

  var BAILLY_VOICES = [
    /\bchristopher\b.*natural/i,
    /\beric\b.*natural/i,
    /\bsteffan\b.*natural/i,
    /\bdavis\b.*natural/i,
    /\bguy\b.*natural/i,
    /\bandrew\b.*natural/i,
    /\bbrian\b.*natural/i,
    /\bjason\b.*natural/i,
    /\btony\b.*natural/i,
    /google us english/i
  ];

  var PREFERRED = [
    /\b(christopher|eric|steffan|davis|guy|andrew|brian|aria|jenny|michelle)\b.*natural/i,
    /google us english/i,
    /natural/i,
    /\b(samantha|allison|alex|zoe|nicky|daniel|sonia|ryan|libby)\b/i,
    /microsoft/i
  ];

  function voiceScore(v) {
    if (NOVELTY.test(v.name)) return 99;
    var penalty = /multilingual/i.test(v.name) ? 8 : 0;
    for (var i = 0; i < PREFERRED.length; i++) if (PREFERRED[i].test(v.name)) return i + penalty;
    return PREFERRED.length + penalty + (v.localService ? 0 : 1);
  }

  function usVoices() {
    return voices().filter(isUS).sort(function (a, b) { return voiceScore(a) - voiceScore(b); });
  }

  function pickBaillyVoice() {
    var us = usVoices();
    for (var i = 0; i < BAILLY_VOICES.length; i++) {
      var match = us.find(function (v) { return BAILLY_VOICES[i].test(v.name); });
      if (match) return match;
    }
    return us[0] || voices().find(function (v) { return /^en/i.test(v.lang) && !NOVELTY.test(v.name); }) || null;
  }

  function getSavedURI() {
    var sel = $('#voiceSel');
    if (sel && sel.value) return sel.value;
    if (SK.prefs && SK.prefs.voiceURI) return SK.prefs.voiceURI;
    try { return localStorage.getItem('sk_voice_uri') || '__bailly__'; } catch (e) { return '__bailly__'; }
  }

  function pickVoice() {
    var vs = voices();
    var uri = getSavedURI();
    if (uri && uri !== '__bailly__' && uri !== '__human_dict__') {
      var match = vs.find(function (v) { return v.voiceURI === uri; });
      if (match) return match;
    }
    return pickBaillyVoice();
  }

  function setVoiceStatus(label) {
    var hint = $('#voiceHint');
    if (hint && label) hint.textContent = label;
  }

  /* ---------- IPA → American English Phonetic Respelling Converter ---------- */
  function ipaToRespelling(ipa) {
    if (!ipa) return '';
    var s = String(ipa)
      .replace(/^\/+|\/+$/g, '')
      .replace(/^\[+|\]+$/g, '')
      .replace(/\(ə\)/g, 'uh')
      .replace(/\(.\)/g, '')
      .trim();

    if (!s) return '';

    // Split on syllable dots or stress markers while keeping stress awareness
    var rawSyllables = s
      .replace(/([ˈˌ])/g, '.$1')
      .split('.')
      .map(function (part) { return part.trim(); })
      .filter(Boolean);

    var mapped = rawSyllables.map(function (syl) {
      var stressed = syl.indexOf('ˈ') !== -1;
      var t = syl.replace(/[ˈˌːˑ]/g, '');

      // Multi-character diphthongs & affricates first
      t = t
        .replace(/tʃ/g, 'ch')
        .replace(/dʒ/g, 'j')
        .replace(/eɪ/g, 'ay')
        .replace(/aɪ/g, 'eye')
        .replace(/ɔɪ/g, 'oy')
        .replace(/aʊ/g, 'ow')
        .replace(/oʊ|əʊ/g, 'oh')
        .replace(/juː|ju/g, 'yoo')
        .replace(/ɪər|ɪə/g, 'eer')
        .replace(/eər|ɛər|ɛə/g, 'air')
        .replace(/ʊər|ʊə/g, 'oor')
        .replace(/ɑːr|ɑr/g, 'ar')
        .replace(/ɔːr|ɔr/g, 'or')
        .replace(/ɜːr|ɝ|ɚ/g, 'ur')
        .replace(/iː/g, 'ee')
        .replace(/uː/g, 'oo')
        .replace(/ɑː/g, 'ah')
        .replace(/ɔː/g, 'aw');

      // Single IPA symbols -> clear American phonetic spelling
      t = t
        .replace(/æ/g, 'a')
        .replace(/ɛ/g, 'eh')
        .replace(/e/g, 'eh')
        .replace(/ɪ/g, 'ih')
        .replace(/i/g, 'ee')
        .replace(/ɒ|ɑ/g, 'ah')
        .replace(/ɔ/g, 'aw')
        .replace(/ʊ/g, 'uu')
        .replace(/u/g, 'oo')
        .replace(/ʌ|ə/g, 'uh')
        .replace(/ʃ/g, 'sh')
        .replace(/ʒ/g, 'zh')
        .replace(/θ/g, 'th')
        .replace(/ð/g, 'th')
        .replace(/ŋ/g, 'ng')
        .replace(/ɹ|ɾ/g, 'r')
        .replace(/j/g, 'y')
        .replace(/ɡ/g, 'g')
        .replace(/ʔ/g, '');

      // Clean leftover non-ASCII IPA characters
      t = t.replace(/[^a-zA-Z'-]/g, '');
      return stressed ? t.toUpperCase() : t.toLowerCase();
    }).filter(Boolean);

    return mapped.join('-');
  }

  var speakTimer = null;
  var watchdogTimer = null;
  var keepAliveTimer = null;
  var activeAudio = null;
  var speakGen = 0;
  var dictCache = {}; // { cleanWord: { audioUrl, ipa, respelling } }
  var activeUtterances = [];

  function clearSpeechTimers() {
    clearTimeout(speakTimer);
    clearTimeout(watchdogTimer);
    clearInterval(keepAliveTimer);
    activeUtterances = [];
  }

  function setSpeaking(on) {
    var b = $('#speakBtn');
    if (b) b.classList.toggle('on', on);
  }

  function unmuteMicSoon(onDone) {
    clearSpeechTimers();
    setSpeaking(false);
    setTimeout(function () {
      V.muted = false;
      SK.renderVoice();
      if (onDone) onDone();
    }, 450);
  }

  SK.stopSpeech = function () {
    speakGen++;
    clearSpeechTimers();
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (e) {}
      activeAudio = null;
    }
    if (hasTTS) {
      try { speechSynthesis.cancel(); } catch (e) {}
    }
    setSpeaking(false);
  };

  SK.stopPronouncer = function () {
    SK.stopSpeech();
    document.querySelectorAll('audio, video').forEach(function (m) { try { m.pause(); } catch (e) {} });
  };

  function lookupDictionaryData(clean) {
    if (clean in dictCache) return Promise.resolve(dictCache[clean]);

    var dHost = ['api', 'dictionaryapi', 'dev'].join('.');
    var dPath = ['', 'api', 'v2', 'entries', 'en', encodeURIComponent(clean)].join('/');

    var timeoutPromise = new Promise(function (resolve) {
      setTimeout(function () { resolve(null); }, 3500);
    });

    var fetchPromise = fetch('https://' + dHost + dPath)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var audioUrl = null;
        var ipa = '';

        if (Array.isArray(data)) {
          for (var i = 0; i < data.length; i++) {
            if (!ipa && data[i].phonetic) ipa = data[i].phonetic;
            var phs = data[i].phonetics || [];
            for (var j = 0; j < phs.length; j++) {
              if (!ipa && phs[j].text) ipa = phs[j].text;
              if (!audioUrl && phs[j].audio && /-us\.mp3$/i.test(phs[j].audio)) {
                audioUrl = phs[j].audio;
                if (phs[j].text) ipa = phs[j].text;
              }
            }
            if (!audioUrl) {
              for (var k = 0; k < phs.length; k++) {
                if (phs[k].audio && /^https?:\/\//i.test(phs[k].audio)) {
                  audioUrl = phs[k].audio;
                  break;
                }
              }
            }
          }
        }

        var result = {
          audioUrl: audioUrl,
          ipa: ipa,
          respelling: ipaToRespelling(ipa)
        };
        dictCache[clean] = result;
        return result;
      })
      .catch(function () {
        var empty = { audioUrl: null, ipa: '', respelling: '' };
        dictCache[clean] = empty;
        return empty;
      });

    return Promise.race([fetchPromise, timeoutPromise]).then(function (res) {
      return res || { audioUrl: null, ipa: '', respelling: '' };
    });
  }

  function runTTS(parts, onDone, rateOverride, retryCount, gen, phoneticMeta) {
    if (gen !== speakGen) return;
    if (!hasTTS) { unmuteMicSoon(onDone); return; }

    var v = pickVoice();
    if ((!v || !/natural/i.test(v.name)) && (retryCount || 0) < 3) {
      setTimeout(function () { runTTS(parts, onDone, rateOverride, (retryCount || 0) + 1, gen, phoneticMeta); }, 200);
      return;
    }

    var baseRate = rateOverride || (SK.prefs && SK.prefs.rate) || 0.92;
    if (v) {
      var cleanV = v.name.replace(/^Microsoft\s+/i, '').replace(/\s+Online.*$/i, '');
      var extra = phoneticMeta && phoneticMeta.ipa ? ' · ' + phoneticMeta.ipa : '';
      setVoiceStatus('Pronouncer: ' + cleanV + extra);
    }

    var spokenParts = parts.map(function (text) {
      var trimmed = String(text || '').trim();
      if (/^[a-zA-Z'-]+$/.test(trimmed) && phoneticMeta && phoneticMeta.respelling) {
        return phoneticMeta.respelling;
      }
      return trimmed;
    });

    try {
      if (speechSynthesis.paused) speechSynthesis.resume();
    } catch (e) {}

    var totalChars = spokenParts.join(' ').length;
    var maxExpectedMs = Math.max(4000, Math.min(25000, totalChars * 95));

    clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(function () {
      if (gen === speakGen) {
        try { speechSynthesis.cancel(); } catch (e) {}
        unmuteMicSoon(onDone);
      }
    }, maxExpectedMs);

    clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(function () {
      if (gen !== speakGen || !speechSynthesis.speaking) {
        clearInterval(keepAliveTimer);
        return;
      }
      try {
        speechSynthesis.pause();
        speechSynthesis.resume();
      } catch (e) {}
    }, 10000);

    activeUtterances = [];
    spokenParts.forEach(function (text, i) {
      var u = new SpeechSynthesisUtterance(text);
      activeUtterances.push(u);
      if (v) { u.voice = v; u.lang = v.lang || 'en-US'; } else u.lang = 'en-US';
      u.rate = baseRate;
      u.pitch = 1.0;
      if (i === spokenParts.length - 1) {
        u.onend = u.onerror = function () {
          if (gen === speakGen) unmuteMicSoon(onDone);
        };
      }
      speechSynthesis.speak(u);
    });
    setSpeaking(true);
  }

  SK.speak = function (parts, onDone, rateOverride) {
    var list = Array.isArray(parts) ? parts : [String(parts || '')];
    list = list.filter(Boolean);
    var gen = ++speakGen;

    clearSpeechTimers();
    if (V.on && !V.skipMode) {
      V.muted = true;
      SK.renderVoice();
    }
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (e) {}
      activeAudio = null;
    }
    if (hasTTS) {
      try { speechSynthesis.cancel(); } catch (e) {}
    }

    speakTimer = setTimeout(function () {
      if (gen !== speakGen) return;
      if (!list.length) {
        V.muted = false;
        SK.renderVoice();
        if (onDone) onDone();
        return;
      }

      var uri = getSavedURI();
      var baseRate = rateOverride || (SK.prefs && SK.prefs.rate) || 0.92;
      var isSingleWord = list.length === 1 && /^[a-zA-Z'-]+$/.test(list[0].trim());

      if (!isSingleWord) {
        runTTS(list, onDone, rateOverride, 0, gen, null);
        return;
      }

      setSpeaking(true);
      var clean = list[0].trim().toLowerCase().replace(/[^a-z'-]/g, '');
      var allowHumanAudio = !uri || uri === '__bailly__' || uri === '__human_dict__';

      lookupDictionaryData(clean).then(function (meta) {
        if (gen !== speakGen) return;
        if (!allowHumanAudio || !meta.audioUrl) {
          runTTS(list, onDone, rateOverride, 0, gen, meta);
          return;
        }

        var audio = new Audio(meta.audioUrl);
        activeAudio = audio;
        audio.playbackRate = Math.min(1.25, Math.max(0.75, baseRate / 0.92));

        clearTimeout(watchdogTimer);
        watchdogTimer = setTimeout(function () {
          if (gen === speakGen) {
            try { audio.pause(); } catch (e) {}
            activeAudio = null;
            runTTS(list, onDone, rateOverride, 0, gen, meta);
          }
        }, 5000);

        audio.onplaying = function () {
          if (gen === speakGen) {
            setVoiceStatus('Pronouncer: Studio Audio' + (meta.ipa ? ' · ' + meta.ipa : ''));
          }
        };
        audio.onended = function () {
          if (gen !== speakGen) return;
          activeAudio = null;
          unmuteMicSoon(onDone);
        };
        audio.onerror = function () {
          if (gen !== speakGen) return;
          activeAudio = null;
          runTTS(list, onDone, rateOverride, 0, gen, meta);
        };
        audio.play().catch(function () {
          if (gen !== speakGen) return;
          activeAudio = null;
          runTTS(list, onDone, rateOverride, 0, gen, meta);
        });
      });
    }, 80);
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

    function optGroup(label, list) {
      if (!list.length) return '';
      return '<optgroup label="' + esc(label) + '">' + list.map(function (v) {
        var cleanName = v.name.replace(/^Microsoft\s+/i, '').replace(/\s+Online\s+\(Natural\)\s+-\s+English.*$/i, ' (Natural)');
        return '<option value="' + esc(v.voiceURI) + '">' + esc(cleanName + ' [' + v.lang + ']') + '</option>';
      }).join('') + '</optgroup>';
    }

    sel.innerHTML =
      '<option value="__bailly__">★ Scripps Pronouncer (Studio Audio + IPA Phonetics)</option>' +
      optGroup('American English (US)', usList) +
      optGroup('Other English Accents', otherList);

    if (!sel.dataset.skBound) {
      sel.dataset.skBound = '1';
      sel.addEventListener('change', function () {
        if (SK.prefs) SK.prefs.voiceURI = sel.value;
        try { localStorage.setItem('sk_voice_uri', sel.value); } catch (e) {}
      });
    }

    var cur = (SK.prefs && SK.prefs.voiceURI)
      ? SK.prefs.voiceURI
      : (function () { try { return localStorage.getItem('sk_voice_uri'); } catch (e) { return ''; } })();

    if (!cur || cur === '__bailly__' || cur === '__google_us__' || cur === '__human_dict__') {
      sel.value = '__bailly__';
    } else if (available.some(function (v) { return v.voiceURI === cur; })) {
      sel.value = cur;
    } else {
      sel.value = '__bailly__';
    }

    sel.disabled = false;
    var bailly = pickBaillyVoice();
    setVoiceStatus(
      bailly
        ? 'Ready: Dictionary IPA Phonetics + ' + bailly.name.replace(/^Microsoft\s+/i, '').replace(/\s+Online.*$/i, '')
        : 'Ready: Dictionary IPA Phonetics'
    );
  };
  if (hasTTS) {
    speechSynthesis.addEventListener('voiceschanged', SK.fillVoiceSelect);
    var vTries = 0;
    var vPoll = setInterval(function () {
      if (voices().length) SK.fillVoiceSelect();
      if (voices().length > 1 || ++vTries > 15) clearInterval(vPoll);
    }, 200);
  }

  /* ---------- Spoken Letters Parser (Single Letters + ALL-CAPS Letter Runs + Phonetics) ---------- */
  var LETTER_WORDS = {
    a: ['ay', 'eh', 'hey', 'alpha'],
    b: ['bee', 'be', 'bravo'],
    c: ['see', 'sea', 'cee', 'charlie'],
    d: ['dee', 'delta'],
    e: ['ee', 'echo'],
    f: ['eff', 'ef', 'foxtrot'],
    g: ['gee', 'jee', 'golf'],
    h: ['aitch', 'haitch', 'age', 'hotel'],
    i: ['eye', 'aye', 'india'],
    j: ['jay', 'juliet', 'juliett'],
    k: ['kay', 'okay', 'kilo'],
    l: ['el', 'ell', 'lima'],
    m: ['em', 'am', 'mike'],
    n: ['en', 'in', 'november'],
    o: ['oh', 'owe', 'oscar'],
    p: ['pea', 'pee', 'papa'],
    q: ['cue', 'queue', 'kew', 'quebec'],
    r: ['are', 'ar', 'our', 'romeo'],
    s: ['ess', 'es', 'ass', 'sierra'],
    t: ['tea', 'tee', 'tango'],
    u: ['you', 'ewe', 'yew', 'uniform'],
    v: ['vee', 'victor'],
    w: ['dubya', 'whiskey'],
    x: ['ex', 'eggs', 'xray'],
    y: ['why', 'wye', 'yankee'],
    z: ['zee', 'zed', 'zulu']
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
    'the', 'and', 'then', 'um', 'uh', 'uhm', 'er', 'erm', 'hm', 'hmm', 'mm', 'ok', 'so',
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
    var toks = spelledTokens(transcript), out = '', kept = 0, dropped = 0, singleLetters = 0, times = 1;
    var target = (SK.P && SK.P.list && SK.P.list[SK.P.i] && SK.P.list[SK.P.i].word)
      ? SK.foldMarks(SK.P.list[SK.P.i].word).toLowerCase().replace(/[^a-z]/g, '')
      : '';

    if (target && toks.length > 1 && SK.foldMarks(toks[0]).toLowerCase() === target) toks.shift();
    if (target && toks.length > 1 && SK.foldMarks(toks[toks.length - 1]).toLowerCase() === target) toks.pop();

    var low = function (k) { return toks[k] ? toks[k].toLowerCase() : ''; };

    for (var i = 0; i < toks.length; i++) {
      var raw = toks[i], t = raw.toLowerCase();
      if (SPOKEN_REPEAT[t]) { times = SPOKEN_REPEAT[t]; continue; }
      var ch = letterOf(raw);
      if (ch) {
        if (low(i + 1) === 'as' && low(i + 2) === 'in' && toks[i + 3]) {
          i += 3;
        } else if (low(i + 1) === 'for' && toks[i + 2] && low(i + 2).startsWith(ch)) {
          i += 2;
        }
        var j = i + 1;
        if (low(j) === 'with') { j++; if ((low(j) === 'a' || low(j) === 'an') && SPOKEN_ACCENT[low(j + 1)]) j++; }
        if (low(j) === 'accent' && SPOKEN_ACCENT[low(j + 1)]) j++;
        var mark = SPOKEN_ACCENT[low(j)];
        if (mark) { ch = (ch + mark).normalize('NFC'); i = j; if (low(i + 1) === 'accent') i++; }
        out += ch.repeat(times); kept++; singleLetters++; times = 1; continue;
      }
      if (t in SPOKEN_SYMBOL) { out += SPOKEN_SYMBOL[t]; kept++; singleLetters++; times = 1; continue; }
      if (SPOKEN_FILLER.has(t)) continue;

      if (raw.length >= 2 && /^\p{L}+$/u.test(raw) && raw === raw.toUpperCase() && raw !== raw.toLowerCase()) {
        out += raw.toLowerCase(); kept += raw.length; times = 1; continue;
      }

      dropped++; times = 1;
    }
    return {
      text: out.replace(/ {2,}/g, ' ').replace(/^ | $/g, '').normalize('NFC'),
      kept: kept,
      dropped: dropped,
      singleLetters: singleLetters
    };
  }

  SK.normalizeSpelledLetters = function (transcript) { return parseSpelled(transcript).text; };
  SK.foldMarks = function (s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'); };
  SK.hasMarks = function (s) { return /[\u0300-\u036f]/.test(String(s).normalize('NFD')); };

  function bestAlternative(result) {
    var best = result[0] ? result[0].transcript : '', bestScore = -Infinity;
    for (var a = 0; a < result.length; a++) {
      var tr = result[a].transcript, r = parseSpelled(tr);
      var score = r.singleLetters * 5 + r.kept * 2 - r.dropped * 4;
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

  /* ---------- Always-On Speech Recognition Controller ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  SK.hasSR = typeof SR === 'function';
  SK.hasTTS = hasTTS;
  SK.MIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  var V = {
    rec: null,
    on: false,
    muted: false,
    skipMode: false,
    userStopped: false,
    netRetries: 0,
    restartCount: 0,
    ignoreBefore: 0,
    lastResultCount: 0,
    savedChunks: [],
    finals: '',
    interim: '',
    heard: '',
    note: '',
    err: '',
    wordIndex: -1,
    settle: null
  };
  SK.V = V;

  var VOICE_ERRORS = {
    'not-allowed': 'Microphone access is blocked. Allow the microphone for this site in your browser settings.',
    'service-not-allowed': 'Speech recognition is blocked in this browser. Try Chrome, Edge or Safari.',
    'audio-capture': 'No microphone was found. Connect one, then try again.',
    'network': 'Speech recognition had a connection hiccup. Check your internet or try again.',
    'language-not-supported': 'This browser cannot recognize American English speech.'
  };

  function clearVoiceTimers() { clearTimeout(V.settle); }
  function voiceSay(msg) { var el = $('#voiceSay'); if (el) el.textContent = msg; }

  function flushTranscript() {
    V.savedChunks = [];
    V.finals = '';
    V.interim = '';
    V.heard = '';
  }

  function bindRecognitionEvents(r) {
    r.onresult = function (e) {
      if (V.rec !== r) return;
      V.netRetries = 0;
      V.restartCount = 0;
      V.lastResultCount = e.results.length;

      if (V.muted) {
        V.ignoreBefore = e.results.length;
        return;
      }

      var sessionFinals = [], interimChunks = [];
      for (var i = V.ignoreBefore; i < e.results.length; i++) {
        var res = e.results[i];
        if (res.isFinal) sessionFinals.push(bestAlternative(res));
        else if (res[0]) interimChunks.push(res[0].transcript);
      }

      var allFinals = V.savedChunks.concat(sessionFinals);
      V.finals = mergeChunks(allFinals);
      V.interim = mergeChunks(interimChunks);
      V.heard = mergeChunks([V.finals, V.interim]);

      if (V.skipMode) {
        if (/\b(skip|next|continue|go|move on)\b/i.test(V.heard)) {
          V.skipMode = false;
          V.ignoreBefore = e.results.length;
          flushTranscript();
          SK.stopSpeech();
          if (SK.onVoiceCommand) SK.onVoiceCommand('next');
        }
        return;
      }

      var det = detectCommand(V.heard);
      var parsed = parseSpelled(det.clean);
      var letters = parsed.text, inp = $('#answer');
      if (inp && SK.P && SK.P.i === V.wordIndex && SK.P.stage === 'asking') {
        inp.value = letters;
        SK.P.voice = true;
      }
      SK.renderVoice();

      if (det.cmd) {
        if (det.cmd === 'done') {
          if (letters) {
            V.ignoreBefore = e.results.length;
            flushTranscript();
            SK.submitAnswer();
          } else {
            V.ignoreBefore = e.results.length;
            flushTranscript();
            V.note = 'Say the letters first, then say "done".';
            SK.renderVoice();
          }
          return;
        }
        if (det.cmd === 'clear') {
          V.ignoreBefore = e.results.length;
          flushTranscript();
          if (inp) { inp.value = ''; SK.P.voice = false; }
          V.note = 'Cleared. Start spelling again.';
          SK.renderVoice();
          return;
        }
        if (det.cmd === 'skip') {
          V.ignoreBefore = e.results.length;
          flushTranscript();
          if (SK.onVoiceCommand) SK.onVoiceCommand('skip');
          return;
        }
        V.ignoreBefore = e.results.length;
        V.savedChunks = det.clean ? [det.clean] : [];
        V.finals = det.clean;
        V.interim = '';
        V.heard = det.clean;
        if (SK.onVoiceCommand) SK.onVoiceCommand(det.cmd);
        return;
      }
    };

    r.onerror = function (e) {
      if (V.rec !== r || e.error === 'aborted' || e.error === 'no-speech') return;
      if (e.error === 'network') {
        if (V.netRetries < 2) {
          V.netRetries++;
          return;
        }
      }
      V.err = VOICE_ERRORS[e.error] || 'Spell Aloud stopped due to a speech recognition error.';
      V.userStopped = true;
    };

    r.onend = function () {
      if (V.rec !== r) return;
      if (V.on && !V.userStopped && !V.err && SK.P && SK.view === 'practice' && V.restartCount < 20) {
        V.restartCount++;
        if (V.heard) V.savedChunks = [V.heard];
        V.ignoreBefore = 0;
        V.lastResultCount = 0;
        var delay = Math.min(800, V.restartCount * 120);
        setTimeout(function () {
          if (!V.on || V.userStopped || V.err || !SK.P || SK.view !== 'practice') return;
          var nextRec = new SR();
          nextRec.lang = 'en-US';
          nextRec.interimResults = true;
          nextRec.maxAlternatives = 5;
          nextRec.continuous = true;
          V.rec = nextRec;
          bindRecognitionEvents(nextRec);
          try {
            nextRec.start();
          } catch (err) {
            finishVoice();
          }
        }, delay);
        return;
      }
      finishVoice();
    };
  }

  SK.voiceStart = function () {
    var P = SK.P;
    if (!SK.hasSR) { V.err = 'Spell Aloud is not available in this browser.'; SK.renderVoice(); return; }
    if (!P || SK.view !== 'practice') return;

    if (V.on && V.rec) {
      V.muted = false;
      V.skipMode = false;
      V.restartCount = 0;
      V.wordIndex = P.i;
      SK.renderVoice();
      return;
    }

    var r = new SR();
    r.lang = 'en-US'; r.interimResults = true; r.maxAlternatives = 5; r.continuous = true;
    V = {
      rec: r, on: true, muted: false, skipMode: false, userStopped: false, netRetries: 0, restartCount: 0,
      ignoreBefore: 0, lastResultCount: 0,
      savedChunks: [], finals: '', interim: '', heard: '', note: '', err: '',
      wordIndex: P.i, settle: null
    };
    SK.V = V;
    bindRecognitionEvents(r);

    try { r.start(); } catch (err) {
      V.on = false; V.rec = null; V.err = 'The microphone could not start. Try again.'; SK.renderVoice(); return;
    }
    SK.renderVoice();
    voiceSay('Microphone is always on. Spell letter by letter, then say "done".');
  };

  SK.voiceListenForSkip = function () {
    var P = SK.P;
    if (!SK.hasSR || !P || SK.view !== 'practice' || P.stage !== 'checked') return;
    V.ignoreBefore = V.lastResultCount;
    flushTranscript();
    V.skipMode = true;
    V.muted = false;
    if (!V.on || !V.rec) SK.voiceStart();
  };

  SK.voiceStop = function () {
    if (!V.on || !V.rec) return;
    var det = detectCommand(V.heard);
    var letters = parseSpelled(det.clean).text, inp = $('#answer');
    if (letters && inp) { inp.value = letters; SK.P.voice = true; }
    V.ignoreBefore = V.lastResultCount;
    flushTranscript();
    if (letters) SK.submitAnswer();
    else SK.voiceAbort();
  };

  SK.voiceAbort = function () {
    if (!V.on) return;
    V.userStopped = true;
    var r = V.rec; V.rec = null; V.on = false; V.muted = false; V.skipMode = false; clearVoiceTimers();
    try { r.abort(); } catch (e) {}
    SK.renderVoice();
  };

  function finishVoice() {
    if (!V.rec) return;
    V.rec = null; V.on = false; V.muted = false; V.skipMode = false; clearVoiceTimers();
    SK.renderVoice();
  }

  SK.renderVoice = function () {
    var b = $('#micBtn'), live = $('#voiceLive'); if (!b || !live || !SK.hasSR) return;
    var activeAsking = V.on && !V.skipMode;
    var state = activeAsking ? 'on' : 'idle';
    if (b.dataset.state !== state) {
      b.dataset.state = state;
      b.classList.toggle('on', activeAsking);
      b.setAttribute('aria-pressed', String(activeAsking));
      b.innerHTML = activeAsking ? '<span class="dot" aria-hidden="true"></span>Mic Always On' : SK.MIC_SVG + 'Spell Aloud';
    }
    b.disabled = !activeAsking && !(SK.P && SK.P.stage === 'asking');
    var html = '';
    if (activeAsking) {
      html += '<div class="vstate"><span class="dot" aria-hidden="true"></span>' +
        (V.muted ? 'Pronouncing… mic stays open (start spelling right after)' : 'Mic always on — spell letters (or "B as in boy"), then say "done"') +
        '</div>';
    }
    if (!V.skipMode && V.heard) html += '<div class="heard"><span class="splabel">Heard</span> ' + esc(V.finals) + (V.interim ? ' <i>' + esc(V.interim) + '</i>' : '') + '</div>';
    if (V.err || V.note) html += '<div class="vnote' + (V.err ? ' err' : '') + '">' + esc(V.err || V.note) + '</div>';
    live.innerHTML = html;
  };

  SK.voiceResetForWord = function () {
    V.ignoreBefore = V.lastResultCount;
    flushTranscript();
    V.note = '';
    V.err = '';
    V.skipMode = false;
    if (SK.P) V.wordIndex = SK.P.i;
    SK.renderVoice();
    voiceSay('');
  };
})();
