/* Speech synthesis (Real Human Dictionary Audio + Browser Voices) & Smart Voice Spelling */
(function () {
  var SK = window.SK = window.SK || {};
  var synth = window.speechSynthesis;
  var voices = [];
  var voiceTimer = null;
  var activeAudio = null;
  var audioCache = {};
  var isSpeaking = false;

  SK.voice = {
    voiceURI: '__human_dict__',
    rate: 0.92,
    autoSubmit: true,
    alwaysOn: false
  };

  /* ---------- 1. Narrator Voices (Real Human Audio + Browser Voices) ---------- */
  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices().filter(function (v) { return /^en/i.test(v.lang); });
    voices.sort(function (a, b) {
      var an = /natural|neural|online|google|samantha|daniel|aria|guy|jenny|ava/i.test(a.name) ? 0 : 1;
      var bn = /natural|neural|online|google|samantha|daniel|aria|guy|jenny|ava/i.test(b.name) ? 0 : 1;
      if (an !== bn) return an - bn;
      return a.name.localeCompare(b.name);
    });
    SK.fillVoiceSelect();
  }

  SK.fillVoiceSelect = function () {
    var sel = document.getElementById('voiceSelect');
    if (!sel) return;
    var cur = SK.voice.voiceURI;
    var html = '<option value="__human_dict__">★ Real Human Voice (Dictionary Audio)</option>';
    html += voices.map(function (v) {
      return '<option value="' + v.voiceURI.replace(/"/g, '&quot;') + '">' +
        v.name.replace(/Microsoft |Google /g, '') + ' (' + v.lang + ')</option>';
    }).join('');
    sel.innerHTML = html;
    sel.value = cur || '__human_dict__';
    if (!sel.value) sel.value = '__human_dict__';

    var info = document.getElementById('voiceCount');
    if (info) {
      info.textContent = 'Real Human Dictionary Audio + ' + voices.length + ' browser voices ready.';
    }
  };

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices;
    }
  }

  function pickBrowserVoice() {
    if (!voices.length && synth) loadVoices();
    if (SK.voice.voiceURI && SK.voice.voiceURI !== '__human_dict__') {
      var found = voices.find(function (v) { return v.voiceURI === SK.voice.voiceURI; });
      if (found) return found;
    }
    return voices[0] || null;
  }

  /* ---------- Echo-Safe Speech Gate (Prevents Mic From Hearing Narrator) ---------- */
  function beginSpeaking() {
    isSpeaking = true;
    if (SK.rec && SK.isListening) {
      try { SK.rec.abort(); } catch (e) {}
    }
  }

  function endSpeaking() {
    isSpeaking = false;
    if (SK.voice.alwaysOn && SK.view === 'practice') {
      setTimeout(function () {
        if (!isSpeaking && SK.voice.alwaysOn && SK.view === 'practice' && !SK.isListening) {
          SK.startListening(true);
        }
      }, 380);
    }
  }

  SK.stopSpeaking = function () {
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (e) {}
      activeAudio = null;
    }
    if (synth) {
      try { synth.cancel(); } catch (e) {}
    }
    endSpeaking();
  };

  function speakBrowser(text, opts) {
    opts = opts || {};
    if (!synth || !text) { endSpeaking(); return; }
    try { synth.cancel(); } catch (e) {}
    beginSpeaking();

    var u = new SpeechSynthesisUtterance(text);
    var v = pickBrowserVoice();
    if (v) u.voice = v;
    u.rate = opts.rate || SK.voice.rate || 0.92;
    u.pitch = 1;
    u.onend = function () {
      if (opts.onend) opts.onend();
      endSpeaking();
    };
    u.onerror = function () {
      endSpeaking();
    };
    synth.speak(u);
  }

  function fetchHumanAudioUrl(word) {
    var clean = (word || '').trim().toLowerCase().replace(/[^a-z'-]/g, '');
    if (!clean) return Promise.resolve(null);
    if (clean in audioCache) return Promise.resolve(audioCache[clean]);

    return fetch('https://dictionaryapi.dev' + encodeURIComponent(clean))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var url = null;
        if (Array.isArray(data)) {
          for (var i = 0; i < data.length && !url; i++) {
            var phs = data[i].phonetics || [];
            // Prefer US audio first, then any valid mp3
            for (var j = 0; j < phs.length; j++) {
              if (phs[j].audio && /-us\.mp3$/i.test(phs[j].audio)) { url = phs[j].audio; break; }
            }
            if (!url) {
              for (var k = 0; k < phs.length; k++) {
                if (phs[k].audio && /^https?:\/\//i.test(phs[k].audio)) { url = phs[k].audio; break; }
              }
            }
          }
        }
        audioCache[clean] = url;
        return url;
      })
      .catch(function () {
        audioCache[clean] = null;
        return null;
      });
  }

  SK.speak = function (text, opts) {
    opts = opts || {};
    if (!text) return;
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (e) {}
      activeAudio = null;
    }

    var clean = text.trim();
    var isSingleWord = /^[a-zA-Z'-]+$/.test(clean);
    var useHuman = SK.voice.voiceURI === '__human_dict__' && isSingleWord && !opts.forceBrowser;

    if (!useHuman) {
      speakBrowser(clean, opts);
      return;
    }

    beginSpeaking();
    fetchHumanAudioUrl(clean).then(function (url) {
      if (!url) {
        speakBrowser(clean, opts);
        return;
      }
      var audio = new Audio(url);
      activeAudio = audio;
      audio.playbackRate = Math.min(1.3, Math.max(0.7, (opts.rate || SK.voice.rate || 0.92) / 0.92));
      audio.onended = function () {
        activeAudio = null;
        if (opts.onend) opts.onend();
        endSpeaking();
      };
      audio.onerror = function () {
        activeAudio = null;
        speakBrowser(clean, opts);
      };
      audio.play().catch(function () {
        activeAudio = null;
        speakBrowser(clean, opts);
      });
    });
  };

  SK.spellOut = function (word) {
    if (!word) return;
    var letters = word.toUpperCase().split('').join('. ');
    speakBrowser(word + '. ' + letters + '. ' + word + '.', { rate: 0.85, forceBrowser: true });
  };

  /* ---------- 2. Smart Voice Spelling Parser ---------- */
  var LETTER_ALIASES = {
    a: 'a', ay: 'a', eh: 'a',
    b: 'b', bee: 'b', be: 'b',
    c: 'c', see: 'c', sea: 'c',
    d: 'd', dee: 'd',
    e: 'e', ee: 'e',
    f: 'f', eff: 'f', ef: 'f',
    g: 'g', gee: 'g', jee: 'g',
    h: 'h', aitch: 'h', haitch: 'h',
    i: 'i', eye: 'i', aye: 'i',
    j: 'j', jay: 'j',
    k: 'k', kay: 'k', okay: 'k',
    l: 'l', el: 'l', ell: 'l',
    m: 'm', em: 'm',
    n: 'n', en: 'n',
    o: 'o', oh: 'o', owe: 'o',
    p: 'p', pea: 'p', pee: 'p',
    q: 'q', cue: 'q', queue: 'q', kew: 'q',
    r: 'r', are: 'r', ar: 'r',
    s: 's', ess: 's', es: 's',
    t: 't', tea: 't', tee: 't',
    u: 'u', you: 'u', ewe: 'u',
    v: 'v', vee: 'v',
    w: 'w', doubleyou: 'w',
    x: 'x', ex: 'x',
    y: 'y', why: 'y',
    z: 'z', zee: 'z', zed: 'z'
  };

  var NATO = {
    alpha: 'a', apple: 'a', adam: 'a',
    bravo: 'b', boy: 'b', baker: 'b',
    charlie: 'c', cat: 'c',
    delta: 'd', dog: 'd', david: 'd',
    echo: 'e', edward: 'e', elephant: 'e',
    foxtrot: 'f', frank: 'f', fox: 'f',
    golf: 'g', george: 'g',
    hotel: 'h', henry: 'h',
    india: 'i', ida: 'i', igloo: 'i',
    juliet: 'j', john: 'j', jack: 'j',
    kilo: 'k', king: 'k',
    lima: 'l', larry: 'l', lion: 'l',
    mike: 'm', mary: 'm', mother: 'm',
    november: 'n', nancy: 'n',
    oscar: 'o', ocean: 'o',
    papa: 'p', peter: 'p', paul: 'p',
    quebec: 'q', queen: 'q',
    romeo: 'r', robert: 'r', red: 'r',
    sierra: 's', sam: 's', sugar: 's',
    tango: 't', tom: 't', tiger: 't',
    uniform: 'u', uncle: 'u',
    victor: 'v',
    whiskey: 'w', william: 'w',
    xray: 'x',
    yankee: 'y', yellow: 'y',
    zulu: 'z', zebra: 'z'
  };

  function extractSpelledLetters(transcript, targetWord) {
    var clean = (transcript || '').toLowerCase()
      .replace(/\bdouble\s+u\b/g, 'w')
      .replace(/\bdouble\s+([a-z])\b/g, '$1 $1')
      .replace(/[^a-z\s'-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!clean) return '';

    // Handle "B as in boy" or "B for boy"
    clean = clean.replace(/\b([a-z])\s+(?:as in|for|like)\s+([a-z]+)\b/g, '$1');

    var tokens = clean.split(' ');
    var target = (targetWord || '').toLowerCase().replace(/[^a-z]/g, '');

    // Strip the spoken target word if the speller said it at the start and/or end
    if (target && tokens.length > 1 && tokens[0] === target) tokens.shift();
    if (target && tokens.length > 1 && tokens[tokens.length - 1] === target) tokens.pop();

    var letters = [];
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i].replace(/[^a-z]/g, '');
      if (!tok) continue;
      if (tok === 'space' || tok === 'hyphen' || tok === 'dash') {
        letters.push(tok === 'space' ? ' ' : '-');
      } else if (tok.length === 1) {
        letters.push(tok);
      } else if (LETTER_ALIASES[tok]) {
        letters.push(LETTER_ALIASES[tok]);
      } else if (NATO[tok] && tokens.length > 1) {
        letters.push(NATO[tok]);
      } else if (tok !== target && tokens.length > 1) {
        // Edge Speech Recognition often merges rapid spelled letters into chunks like "armat" + "ure"
        for (var c = 0; c < tok.length; c++) {
          letters.push(tok[c]);
        }
      }
    }
    return letters.join('');
  }

  /* ---------- 3. Speech Recognition Loop ---------- */
  var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  SK.rec = null;
  SK.isListening = false;

  SK.startListening = function (silent) {
    if (!SpeechRecognition) {
      if (!silent && SK.onVoiceStatus) SK.onVoiceStatus('Voice recognition is not supported in this browser. Try Microsoft Edge or Chrome.');
      return;
    }
    if (isSpeaking) return;
    if (SK.isListening && SK.rec) return;

    var rec = new SpeechRecognition();
    SK.rec = rec;
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = function () {
      SK.isListening = true;
      if (SK.onVoiceState) SK.onVoiceState(true);
    };

    rec.onresult = function (e) {
      if (isSpeaking) return;
      var interim = '';
      var finalChunk = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var tr = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalChunk += ' ' + tr;
        else interim += ' ' + tr;
      }

      var raw = (finalChunk || interim).trim();
      if (!raw) return;
      if (SK.onVoiceHeard) SK.onVoiceHeard(raw);

      var lower = raw.toLowerCase().replace(/[^a-z\s]/g, '').trim();
      if (!finalChunk) return;

      // Voice commands
      if (/^(repeat|say it again|again|word)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('repeat');
        return;
      }
      if (/^(definition|define|meaning)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('definition');
        return;
      }
      if (/^(origin|etymology|language)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('origin');
        return;
      }
      if (/^(sentence|example|use it in a sentence)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('sentence');
        return;
      }
      if (/^(clear|erase|start over|reset)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('clear');
        return;
      }
      if (/^(skip|next|next word|pass|i dont know)$/.test(lower)) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('skip');
        return;
      }

      var hasDone = /\b(done|submit|check|finished)\b/.test(lower);
      var withoutDone = lower.replace(/\b(done|submit|check|finished)\b/g, '').trim();
      var target = SK.currentWord ? SK.currentWord() : '';
      var spelled = extractSpelledLetters(withoutDone, target);

      if (spelled && SK.onVoiceLetters) {
        SK.onVoiceLetters(spelled);
      }

      clearTimeout(voiceTimer);
      if (hasDone) {
        if (SK.onVoiceCommand) SK.onVoiceCommand('done');
      } else if (spelled && SK.voice.autoSubmit) {
        voiceTimer = setTimeout(function () {
          if (SK.onVoiceCommand) SK.onVoiceCommand('done');
        }, 1600);
      }
    };

    rec.onerror = function (e) {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      if (SK.onVoiceStatus) SK.onVoiceStatus('Mic notice: ' + e.error);
    };

    rec.onend = function () {
      SK.isListening = false;
      if (SK.onVoiceState) SK.onVoiceState(false);
      if (!isSpeaking && SK.voice.alwaysOn && SK.view === 'practice') {
        setTimeout(function () {
          if (!isSpeaking && SK.voice.alwaysOn && SK.view === 'practice' && !SK.isListening) {
            SK.startListening(true);
          }
        }, 250);
      }
    };

    try {
      rec.start();
    } catch (err) {}
  };

  SK.stopListening = function () {
    clearTimeout(voiceTimer);
    if (SK.rec) {
      try { SK.rec.abort(); } catch (e) {}
      SK.rec = null;
    }
    SK.isListening = false;
    if (SK.onVoiceState) SK.onVoiceState(false);
  };
})();
