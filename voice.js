/* Real Human Dictionary Audio + US-First Browser Voices + Echo-Free Smart Voice Spelling */
(function () {
  var SK = window.SK = window.SK || {};
  var synth = window.speechSynthesis;
  var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var voices = [];
  var voiceTimer = null;
  var activeAudio = null;
  var audioCache = {};
  var isSpeaking = false;

  SK.hasRec = !!SpeechRecognition;
  SK.canListen = !!SpeechRecognition;
  SK.micIcon = '🎙️ ';
  SK.voices = voices;
  SK.rec = null;
  SK.listening = false;

  SK.V = SK.V || {
    voiceURI: '__human_dict__',
    rate: 0.92,
    autoSubmit: true,
    alwaysOn: false
  };

  /* ---------- 1. Narrator Voices (Real Human Audio + US-First Browser Voices) ---------- */
  function scoreVoice(v) {
    var name = v.name || '';
    var lang = v.lang || '';
    var score = 100;
    if (/^en-US$/i.test(lang)) score -= 40;
    else if (/^en-(GB|CA|AU)$/i.test(lang)) score -= 20;
    if (/natural|neural|online/i.test(name)) score -= 30;
    if (/\b(ava|aria|jenny|andrew|christopher|guy|eric|steffan|michelle|emma|brian|samantha|daniel)\b/i.test(name)) score -= 15;
    return score;
  }

  function loadVoices() {
    if (!synth) return;
    var raw = synth.getVoices() || [];
    if (!raw.length) return;
    voices = raw.filter(function (v) { return /^en/i.test(v.lang); });
    voices.sort(function (a, b) {
      var diff = scoreVoice(a) - scoreVoice(b);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
    SK.voices = voices;
    SK.fillVoiceSelect();
  }

  SK.fillVoiceSelect = SK.populateVoices = function () {
    var sel = document.getElementById('voiceSelect');
    if (!sel) return;
    var cur = SK.V.voiceURI || '__human_dict__';
    var html = '<option value="__human_dict__">★ Real Human Voice (Dictionary Audio)</option>';
    html += voices.map(function (v) {
      return '<option value="' + v.voiceURI.replace(/"/g, '&quot;') + '">' +
        v.name.replace(/Microsoft |Google /g, '') + ' (' + v.lang + ')</option>';
    }).join('');
    sel.innerHTML = html;
    sel.value = cur;
    if (!sel.value) sel.value = '__human_dict__';

    if (!sel.dataset.skBound) {
      sel.dataset.skBound = '1';
      sel.addEventListener('change', function () {
        SK.V.voiceURI = sel.value;
        try { localStorage.setItem('sk_voice_uri', sel.value); } catch (e) {}
      });
    }

    var info = document.getElementById('voiceHint') || document.getElementById('voiceCount');
    if (info) {
      info.textContent = voices.length
        ? 'Real Human Dictionary Audio + ' + voices.length + ' English voices ready.'
        : 'Real Human Dictionary Audio active (loading browser voices...).';
    }
  };

  try {
    var savedURI = localStorage.getItem('sk_voice_uri');
    if (savedURI) SK.V.voiceURI = savedURI;
  } catch (e) {}

  SK.initVoice = function () {
    loadVoices();
    SK.fillVoiceSelect();
  };

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices;
    }
  }

  // Keep #voiceSelect populated even after app.js renders the DOM
  function ensureVoiceDropdown() {
    var sel = document.getElementById('voiceSelect');
    if (sel && sel.options.length <= 1) {
      loadVoices();
      SK.fillVoiceSelect();
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureVoiceDropdown);
  } else {
    setTimeout(ensureVoiceDropdown, 50);
  }
  var pollCount = 0;
  var pollTimer = setInterval(function () {
    ensureVoiceDropdown();
    if ((voices.length > 1 && document.getElementById('voiceSelect') && document.getElementById('voiceSelect').options.length > 1) || ++pollCount > 20) {
      clearInterval(pollTimer);
    }
  }, 250);

  function pickBrowserVoice() {
    if (!voices.length && synth) loadVoices();
    if (SK.V.voiceURI && SK.V.voiceURI !== '__human_dict__') {
      var found = voices.find(function (v) { return v.voiceURI === SK.V.voiceURI; });
      if (found) return found;
    }
    return voices[0] || null;
  }

  /* ---------- 2. Echo-Safe Speech Gate (Mutes Mic While Narrator Speaks) ---------- */
  function beginSpeaking() {
    isSpeaking = true;
    if (SK.rec && SK.listening) {
      try { SK.rec.abort(); } catch (e) {}
    }
  }

  function endSpeaking() {
    isSpeaking = false;
    if (SK.V.alwaysOn && SK.view === 'practice') {
      setTimeout(function () {
        if (!isSpeaking && SK.V.alwaysOn && SK.view === 'practice' && !SK.listening) {
          SK.startListen(true);
        }
      }, 400);
    }
  }

  SK.stopSpeak = SK.stopSpeaking = function () {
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
    if (typeof opts === 'function') opts = { onend: opts };
    opts = opts || {};
    if (!synth || !text) { endSpeaking(); return; }
    try { synth.cancel(); } catch (e) {}
    beginSpeaking();

    var u = new SpeechSynthesisUtterance(text);
    var v = pickBrowserVoice();
    if (v) {
      u.voice = v;
      u.lang = v.lang || 'en-US';
    } else {
      u.lang = 'en-US';
    }
    u.rate = opts.rate || SK.V.rate || 0.92;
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

    var endpoint = 'https://' + 'api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(clean);
    return fetch(endpoint)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var url = null;
        if (Array.isArray(data)) {
          for (var i = 0; i < data.length && !url; i++) {
            var phs = data[i].phonetics || [];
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

  SK.say = SK.speak = function (text, opts) {
    if (typeof opts === 'function') opts = { onend: opts };
    opts = opts || {};
    if (!text) return;
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (e) {}
      activeAudio = null;
    }

    var clean = String(text).trim();
    var isSingleWord = /^[a-zA-Z'-]+$/.test(clean);
    var useHuman = SK.V.voiceURI === '__human_dict__' && isSingleWord && !opts.forceBrowser;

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
      audio.playbackRate = Math.min(1.3, Math.max(0.7, (opts.rate || SK.V.rate || 0.92) / 0.92));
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

  /* ---------- 3. Smart Voice Spelling Parser ---------- */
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

  SK.parseSpeech = function (transcript, targetWord) {
    var clean = (transcript || '').toLowerCase()
      .replace(/\bdouble\s+u\b/g, 'w')
      .replace(/\bdouble\s+([a-z])\b/g, '$1 $1')
      .replace(/[^a-z\s'-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!clean) return '';
    clean = clean.replace(/\b([a-z])\s+(?:as in|for|like)\s+([a-z]+)\b/g, '$1');

    var tokens = clean.split(' ');
    var target = (targetWord || (SK.P && SK.P.list && SK.P.list[SK.P.i] && SK.P.list[SK.P.i].word) || '')
      .toLowerCase().replace(/[^a-z]/g, '');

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
        for (var c = 0; c < tok.length; c++) {
          letters.push(tok[c]);
        }
      }
    }
    return letters.join('');
  };

  /* ---------- 4. Speech Recognition Loop ---------- */
  SK.updateMicUI = function () {
    var btn = document.getElementById('micBtn');
    var bar = document.getElementById('voiceBar');
    if (btn) {
      btn.classList.toggle('on', !!SK.listening);
      btn.textContent = SK.listening
        ? (SK.V.alwaysOn ? '● Mic Always On' : '● Listening...')
        : (SK.V.alwaysOn ? 'Mic Paused' : SK.micIcon + 'Spell Aloud');
    }
    if (bar) {
      bar.classList.toggle('on', !!SK.listening);
    }
  };

  SK.startListen = function (silent) {
    if (!SpeechRecognition) {
      if (!silent) {
        var st = document.getElementById('status');
        if (st) st.textContent = 'Voice recognition is not supported in this browser. Try Microsoft Edge or Chrome.';
      }
      return;
    }
    if (isSpeaking) return;
    if (SK.listening && SK.rec) return;

    var rec = new SpeechRecognition();
    SK.rec = rec;
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = function () {
      SK.listening = true;
      SK.updateMicUI();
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

      var heardEl = document.getElementById('voiceHeard');
      if (heardEl) heardEl.textContent = raw;

      var lower = raw.toLowerCase().replace(/[^a-z\s]/g, '').trim();
      if (!finalChunk) return;

      if (/^(repeat|say it again|again|word)$/.test(lower)) {
        var rep = document.getElementById('hearBtn');
        if (rep) rep.click();
        return;
      }
      if (/^(definition|define|meaning)$/.test(lower)) {
        var defBtn = document.querySelector('[data-clue="definition"]');
        if (defBtn) defBtn.click();
        return;
      }
      if (/^(origin|etymology|language)$/.test(lower)) {
        var origBtn = document.querySelector('[data-clue="origin"]');
        if (origBtn) origBtn.click();
        return;
      }
      if (/^(sentence|example|use it in a sentence)$/.test(lower)) {
        var sentBtn = document.querySelector('[data-clue="sentence"]');
        if (sentBtn) sentBtn.click();
        return;
      }
      if (/^(clear|erase|start over|reset)$/.test(lower)) {
        var inp = document.getElementById('spellInput');
        if (inp) { inp.value = ''; inp.focus(); }
        return;
      }
      if (/^(skip|next|next word|pass|i dont know)$/.test(lower)) {
        var skipBtn = document.getElementById('skipBtn');
        if (skipBtn) skipBtn.click();
        return;
      }

      var hasDone = /\b(done|submit|check|finished)\b/.test(lower);
      var withoutDone = lower.replace(/\b(done|submit|check|finished)\b/g, '').trim();
      var spelled = SK.parseSpeech(withoutDone);

      if (spelled) {
        var box = document.getElementById('spellInput');
        if (box) {
          box.value = (box.value + spelled).toLowerCase();
        }
      }

      clearTimeout(voiceTimer);
      var submitBtn = document.getElementById('checkBtn');
      if (hasDone) {
        if (submitBtn) submitBtn.click();
      } else if (spelled && SK.V.autoSubmit) {
        voiceTimer = setTimeout(function () {
          if (submitBtn) submitBtn.click();
        }, 1600);
      }
    };

    rec.onerror = function (e) {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      var st = document.getElementById('status');
      if (st) st.textContent = 'Mic notice: ' + e.error;
    };

    rec.onend = function () {
      SK.listening = false;
      SK.updateMicUI();
      if (!isSpeaking && SK.V.alwaysOn && SK.view === 'practice') {
        setTimeout(function () {
          if (!isSpeaking && SK.V.alwaysOn && SK.view === 'practice' && !SK.listening) {
            SK.startListen(true);
          }
        }, 250);
      }
    };

    try {
      rec.start();
    } catch (err) {}
  };

  SK.stopListen = SK.voiceAbort = function () {
    clearTimeout(voiceTimer);
    if (SK.rec) {
      try { SK.rec.abort(); } catch (e) {}
      SK.rec = null;
    }
    SK.listening = false;
    SK.updateMicUI();
  };

  SK.toggleListen = function () {
    if (SK.listening) SK.stopListen();
    else SK.startListen(false);
  };
})();
