(function () {
  'use strict';

  window.SK = {
    $: function (s, r) { return (r || document).querySelector(s); },
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    uid: function () { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); },
    nz: function (s) { return String(s || '').trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' '); }
  };

  var PREF_KEY = 'spellkits.prefs.v1';
  var KIT_KEY = 'spellkits.kits.v1';

  SK.readJSON = function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  SK.writeJSON = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  SK.prefs = Object.assign({
    voiceURI: '',
    rate: 0.9,
    autoplay: true,
    audioOnly: false,
    shuffle: true,
    count: 'all',
    voiceAuto: false,
    voiceMode: false,
    sfx: true
  }, SK.readJSON(PREF_KEY) || {});

  SK.savePrefs = function () { SK.writeJSON(PREF_KEY, SK.prefs); };
  if (!SK.prefs.voiceUS) { SK.prefs.voiceURI = ''; SK.prefs.voiceUS = true; SK.savePrefs(); }

  /* ---------- Sound Effects (Loud, Clear Chimes) ---------- */
  var audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  SK.playSound = function (type) {
    if (!SK.prefs.sfx) return;
    var ctx = getAudioCtx();
    if (!ctx) return;
    var now = ctx.currentTime;

    var comp = ctx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-12, now);
    comp.knee.setValueAtTime(10, now);
    comp.ratio.setValueAtTime(6, now);
    comp.attack.setValueAtTime(0.005, now);
    comp.release.setValueAtTime(0.15, now);
    comp.connect(ctx.destination);

    if (type === 'correct') {
      // Bright, loud ascending two-note bell (C5 -> G5 + octave harmonic)
      [523.25, 783.99].forEach(function (freq, idx) {
        var t0 = now + idx * 0.10;
        var osc1 = ctx.createOscillator();
        var osc2 = ctx.createOscillator();
        var gain = ctx.createGain();

        osc1.type = 'triangle';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, t0);
        osc2.frequency.setValueAtTime(freq * 2, t0);

        var subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.25, t0);
        osc2.connect(subGain);

        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.95, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.48);

        osc1.connect(gain);
        subGain.connect(gain);
        gain.connect(comp);

        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(t0 + 0.50);
        osc2.stop(t0 + 0.50);
      });
    } else if (type === 'wrong') {
      // Punchy, unmistakable low double-tap (E3 -> C3)
      [196.00, 146.83].forEach(function (freq, idx) {
        var t0 = now + idx * 0.13;
        var osc1 = ctx.createOscillator();
        var osc2 = ctx.createOscillator();
        var gain = ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, t0);
        osc2.frequency.setValueAtTime(freq * 0.5, t0);

        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.95, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(comp);

        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(t0 + 0.36);
        osc2.stop(t0 + 0.36);
      });
    }
  };

  /* ---------- Kits & Persistence ---------- */
  var EXAMPLE = [
    ['appoggiatura', 'noun', 'Italian', 'a grace note that takes time from the note that follows it', 'The pianist played the appoggiatura with a soft touch.'],
    ['bouillabaisse', 'noun', 'French', 'a highly seasoned stew made of several kinds of fish', 'We ordered bouillabaisse at the harbor restaurant.'],
    ['chiaroscuro', 'noun', 'Italian', 'the use of strong contrasts between light and dark in a painting', 'The artist is known for her dramatic chiaroscuro.'],
    ['mnemonic', 'adjective', 'Greek', 'meant to help the memory', 'She used a mnemonic device to remember the planets.'],
    ['onomatopoeia', 'noun', 'Greek', 'the formation of a word from a sound associated with the thing named', 'Buzz and sizzle are examples of onomatopoeia.'],
    ['pterodactyl', 'noun', 'Greek', 'an extinct flying reptile with a long beak and leathery wings', 'The museum hung a pterodactyl from the ceiling.'],
    ['rhythm', 'noun', 'Greek', 'a regular, repeated pattern of sound or movement', 'The drummer kept a steady rhythm.'],
    ['schadenfreude', 'noun', 'German', "pleasure felt at someone else's misfortune", 'He tried to hide his schadenfreude when the rival team lost.']
  ];

  SK.exampleKit = function () {
    return {
      id: 'example-kit', name: 'Example kit', created: 0, updated: 0, _virtual: true,
      words: EXAMPLE.map(function (e, i) {
        return { id: 'ex' + i, word: e[0], pos: e[1], origin: e[2], definition: e[3], sentence: e[4] };
      })
    };
  };

  SK.serialize = function (k) {
    return {
      id: k.id, name: k.name, created: k.created, updated: k.updated,
      words: k.words.map(function (w) {
        return { id: w.id, word: w.word, pos: w.pos || '', origin: w.origin || '', definition: w.definition || '', sentence: w.sentence || '' };
      })
    };
  };

  SK.loadKits = function () {
    var saved = SK.readJSON(KIT_KEY);
    if (Array.isArray(saved) && saved.length) {
      return saved.map(function (k) {
        return {
          id: k.id, name: k.name || 'Untitled kit', created: k.created || 0, updated: k.updated || 0,
          words: (k.words || []).map(function (w) {
            return Object.assign({ pos: '', origin: '', definition: '', sentence: '' }, w, { id: w.id || SK.uid() });
          })
        };
      }).sort(function (a, b) { return a.created - b.created; });
    }
    return [SK.exampleKit()];
  };

  SK.saveKits = function (kits) {
    SK.writeJSON(KIT_KEY, kits.filter(function (k) { return !k._virtual; }).map(SK.serialize));
  };

  /* ---------- CSV / PDF Parsing ---------- */
  function detectDelim(text) {
    var first = text.split(/\r?\n/).filter(function (l) { return l.trim(); })[0] || '';
    var best = ',', n = 0;
    [',', '\t', ';', '|'].forEach(function (d) { var c = first.split(d).length - 1; if (c > n) { n = c; best = d; } });
    return best;
  }

  function parseDelimited(text, delim) {
    var rows = [], row = [], cur = '', q = false;
    text = text.replace(/^\uFEFF/, '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
      } else if (c === '"' && cur === '') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }

  var HDR = {
    word: ['word', 'words', 'term', 'spelling'],
    pos: ['type', 'word type', 'part of speech', 'pos', 'speech', 'partofspeech'],
    origin: ['origin', 'language', 'language of origin', 'etymology', 'lang'],
    definition: ['definition', 'definitions', 'meaning', 'def'],
    sentence: ['sentence', 'example', 'example sentence', 'usage', 'use', 'use in a sentence']
  };

  function rowsToEntries(rows) {
    if (!rows.length) return [];
    var hn = function (s) { return String(s).trim().toLowerCase().replace(/[_\s]+/g, ' '); };
    var found = {}, first = rows[0].map(hn);
    first.forEach(function (h, i) {
      Object.keys(HDR).forEach(function (k) { if (HDR[k].indexOf(h) >= 0 && !(k in found)) found[k] = i; });
    });
    var map = { word: 0, pos: 1, origin: 2, definition: 3, sentence: 4 }, start = 0;
    if ('word' in found && (Object.keys(found).length >= 2 || rows[0].length === 1)) {
      map = { word: found.word, pos: found.pos, origin: found.origin, definition: found.definition, sentence: found.sentence };
      start = 1;
    }
    var get = function (r, i) { return i == null ? '' : String(r[i] == null ? '' : r[i]).trim(); };
    var out = [];
    rows.slice(start).forEach(function (r) {
      var word = get(r, map.word).replace(/\s+/g, ' ');
      if (!word || word.length > 60) return;
      out.push({ word: word, pos: get(r, map.pos).toLowerCase(), origin: get(r, map.origin), definition: get(r, map.definition), sentence: get(r, map.sentence) });
    });
    return out;
  }

  SK.textToEntries = function (text, kind) {
    if (kind === 'pdf') {
      var rows = [];
      text.split(/\n/).forEach(function (line) {
        line = line.trim();
        if (!line || /^\d+$/.test(line) || /^page\s+\d+(\s+of\s+\d+)?$/i.test(line)) return;
        if (line.indexOf('|') >= 0) rows.push(line.split(/\s*\|\s*/));
        else if (line.indexOf('\t') >= 0) rows.push(line.split('\t'));
        else if ((line.match(/,/g) || []).length >= 3) rows.push(parseDelimited(line, ',')[0]);
        else if (line.split(/\s+/).length <= 3) rows.push([line]);
      });
      return rowsToEntries(rows);
    }
    var lines = text.replace(/^\uFEFF/, '');
    return rowsToEntries(parseDelimited(lines, detectDelim(lines)));
  };

  SK.toCSV = function (entries) {
    var q = function (s) { s = String(s || ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var lines = [['word', 'part_of_speech', 'language_of_origin', 'definition', 'sentence'].join(',')];
    entries.forEach(function (e) { lines.push([e.word, e.pos, e.origin, e.definition, e.sentence].map(q).join(',')); });
    return lines.join('\n') + '\n';
  };

  var pdfLoading = null;
  SK.pdfToText = async function (buf) {
    if (!window.pdfjsLib) {
      if (!pdfLoading) {
        pdfLoading = new Promise(function (res, rej) {
          var s = document.createElement('script');
          s.src = 'https://cloudflare.com';
          s.onload = function () {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cloudflare.com';
            res(window.pdfjsLib);
          };
          s.onerror = function () { pdfLoading = null; rej(new Error('pdfjs')); };
          document.head.appendChild(s);
        });
      }
      await pdfLoading;
    }
    var pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    var lines = [];
    for (var p = 1; p <= pdf.numPages; p++) {
      var page = await pdf.getPage(p), tc = await page.getTextContent(), rows = new Map();
      tc.items.forEach(function (it) {
        var y = Math.round(it.transform[5] / 3);
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push(it);
      });
      Array.from(rows.keys()).sort(function (a, b) { return b - a; }).forEach(function (y) {
        var line = rows.get(y).sort(function (a, b) { return a.transform[4] - b.transform[4]; }).map(function (i) { return i.str; }).join(' ').replace(/[ ]+/g, ' ').trim();
        if (line) lines.push(line);
      });
    }
    return lines.join('\n');
  };

  /* ---------- Online Dictionary Lookup ---------- */
  var LANG_CODES = {
    fr: 'French', fro: 'French', frm: 'French', la: 'Latin', grc: 'Greek', el: 'Greek', gkm: 'Greek',
    de: 'German', gmh: 'German', goh: 'German', it: 'Italian', es: 'Spanish', osp: 'Spanish', pt: 'Portuguese',
    nl: 'Dutch', dum: 'Dutch', af: 'Afrikaans', ja: 'Japanese', zh: 'Chinese', cmn: 'Chinese', yue: 'Chinese', ko: 'Korean',
    ar: 'Arabic', he: 'Hebrew', yi: 'Yiddish', hi: 'Hindi', ur: 'Urdu', ru: 'Russian', uk: 'Ukrainian', pl: 'Polish', cs: 'Czech',
    sv: 'Swedish', da: 'Danish', no: 'Norwegian', nb: 'Norwegian', nn: 'Norwegian', is: 'Icelandic', non: 'Old Norse', fi: 'Finnish',
    hu: 'Hungarian', tr: 'Turkish', ota: 'Turkish', fa: 'Persian', sa: 'Sanskrit', ta: 'Tamil', bn: 'Bengali', ro: 'Romanian', ca: 'Catalan',
    ang: 'Old English', enm: 'Middle English', ga: 'Irish', gd: 'Scottish Gaelic', cy: 'Welsh', nci: 'Nahuatl', nah: 'Nahuatl', qu: 'Quechua',
    tl: 'Tagalog', haw: 'Hawaiian', sw: 'Swahili', mi: 'Maori', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay'
  };
  var POS_SET = { 'noun': 1, 'verb': 1, 'adjective': 1, 'adverb': 1, 'proper noun': 1, 'pronoun': 1, 'preposition': 1, 'conjunction': 1, 'interjection': 1, 'determiner': 1, 'numeral': 1 };
  var OLD_SENSE = /\b(obsolete|archaic|dated|historical|rare|nonstandard|dialectal|dialect|poetic|uncommon|slang|humorous|vulgar|offensive|derogatory|ethnic slur)\b/i;
  SK.defKey = function (d) { return SK.nz(d).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); };

  function langName(code) {
    var c = String(code || '').toLowerCase().trim();
    if (LANG_CODES[c]) return LANG_CODES[c];
    if (/^la(-|$)/.test(c) || /^(ml|ll|nl|vl)\.$/.test(c)) return 'Latin';
    return '';
  }

  function fetchJSON(url) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 12000);
    return fetch(url, { signal: ctl.signal }).then(function (r) { clearTimeout(t); return r.ok ? r.json() : null; }, function (e) { clearTimeout(t); throw e; });
  }

  function fmtSentence(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    s = s.charAt(0).toUpperCase() + s.slice(1);
    return /[.!?"”']$/.test(s) ? s : s + '.';
  }

  function usesWord(sentence, word) {
    var w = String(word).toLowerCase(), stem = w.slice(0, Math.max(4, w.length - 2));
    return String(sentence).toLowerCase().indexOf(stem) >= 0;
  }

  function wikiClean(s) {
    s = String(s || '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1');
    s = s.replace(/\{\{(?:ux|uxi|usex)\|en\|([^|}]+)[^}]*\}\}/g, '$1').replace(/\{\{(?:w|l|m|ll|taxfmt|vern|taxlink)\|(?:en\|)?([^|{}]+)[^{}]*\}\}/g, '$1');
    for (var i = 0; i < 4; i++) s = s.replace(/\{\{[^{}]*\}\}/g, '');
    return s.replace(/'{2,}/g, '').replace(/<[^>]+>/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s+/g, ' ').trim();
  }

  SK.lookupDetails = async function (word) {
    var enc = encodeURIComponent(String(word).trim().toLowerCase()), tried = 0, net = 0;
    var out = { found: false, pos: '', origin: '', definition: '', sentence: '', suggestion: '', choices: [], fdCands: [], wkCands: [], bad: [] };
    try {
      tried++;
      var j1 = await fetchJSON('https://dictionaryapi.dev' + enc);
      if (Array.isArray(j1) && j1.length) {
        var meanings = [];
        j1.forEach(function (e) { (e.meanings || []).forEach(function (m) { meanings.push(m); }); });
        meanings.forEach(function (m) {
          (m.definitions || []).forEach(function (d) {
            if (d.definition) out.fdCands.push({ pos: String(m.partOfSpeech || '').toLowerCase(), def: String(d.definition).trim() });
          });
        });
        var ex = [];
        meanings.slice(0, 3).forEach(function (m) {
          (m.definitions || []).forEach(function (d) { if (d.example && usesWord(d.example, word)) ex.push(d.example); });
        });
        if (ex.length) out.sentence = fmtSentence(ex[0]);
      }
    } catch (e) { net++; }

    var fdSentence = out.sentence; out.sentence = '';
    try {
      tried++;
      var j2 = await fetchJSON('https://wiktionary.org' + enc);
      var pg = j2 && j2.query && j2.query.pages && j2.query.pages[0];
      var wt = pg && pg.revisions && pg.revisions[0] && pg.revisions[0].slots && pg.revisions[0].slots.main && pg.revisions[0].slots.main.content;
      if (wt) {
        var m = wt.match(/(?:^|\n)==English==[ \t]*\n([\s\S]*?)(?=\n==[^=]|$)/);
        if (m) {
          var sec = m[1];
          var em = sec.match(/(?:^|\n)===Etymology(?: \d+)?===[ \t]*\n([\s\S]*?)(?=\n===|$)/);
          if (em) {
            var re = /\{\{(bor\+?|lbor|ubor|slbor|der\+?|inh\+?|cal|pcal|psm)\|en\|([^|}\s]+)/g, ematch, chain = [];
            while ((ematch = re.exec(em[1]))) {
              var n = langName(ematch[2]);
              if (n && n !== 'Middle English' && chain[chain.length - 1] !== n) chain.push(n);
            }
            if (chain.length) {
              var first = chain[0], last = chain[chain.length - 1];
              out.origin = (last !== first && (last === 'Greek' || last === 'Latin')) ? last + ' via ' + first : first;
            }
          }
          var pos = '', def = '', ex2 = '';
          sec.split('\n').forEach(function (ln) {
            var h = ln.match(/^={3,5}\s*([^=]+?)\s*={3,5}\s*$/);
            if (h) { var hn = h[1].toLowerCase(); pos = POS_SET[hn] ? hn : ''; return; }
            if (!pos) return;
            var d = ln.match(/^#(?![:*#])\s*(.+)$/);
            if (d) {
              var c = wikiClean(d[1]), lb = (d[1].match(/\{\{(?:lb|lbl|label)\|en\|([^}]*)\}\}/) || [])[1] || '';
              if (!c) return;
              if (OLD_SENSE.test(lb) || /\b(?:plural|alternative|obsolete|archaic|misspelling|nonstandard|superseded) (?:form |spelling )?of\b/i.test(c)) { out.bad.push(c); return; }
              out.wkCands.push({ pos: pos, def: c });
              def = def || c;
              return;
            }
            var e = ln.match(/^#:\s*(.+)$/);
            if (e && def && !ex2 && out.wkCands.length === 1) { var ec = wikiClean(e[1]); if (ec && !/^\(/.test(ec) && usesWord(ec, word)) ex2 = ec; }
          });
          if (ex2) out.sentence = fmtSentence(ex2);
        }
      }
    } catch (e) { net++; }

    if (net === tried) { var err = new Error('network'); err.net = true; throw err; }
    var bad = new Set(out.bad.map(SK.defKey)), seen = new Set(), list = [];
    out.wkCands.concat(out.fdCands).forEach(function (c) {
      var k = SK.defKey(c.def);
      if (!k || bad.has(k) || seen.has(k)) return;
      seen.add(k); list.push(c);
    });
    out.choices = list;
    if (out.choices.length) { out.definition = out.choices[0].def; out.pos = out.choices[0].pos; }
    if (!out.sentence) out.sentence = fdSentence;
    out.found = !!out.definition;
    if (!out.found) {
      try {
        var s = await fetchJSON('https://wiktionary.org' + enc);
        var t = s && s[1] && s[1][0];
        if (t && SK.nz(t) !== SK.nz(word)) out.suggestion = t;
      } catch (e) {}
    }
    return out;
  };
})();
