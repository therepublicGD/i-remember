// ITCH: usage counts and the two-version comparison, for the itch.io copy of I Remember.
// What this file may send: only the event names in EVENTS, with only the numbers, true/false values and fixed words
// listed there. It can never send what she writes, her name or her title: track() drops anything not on the list.
// Nothing at all is sent while UMAMI_WEBSITE_ID is empty, while counting is turned off on this device (Privacy screen),
// or while the browser asks not to be tracked (Do Not Track or Global Privacy Control).
(function () {
  // ======================================================================================================
  // IAN: after signing up to Umami Cloud (free plan), paste the website id it gives you between the quotes.
  // Empty means counting is off and nothing is ever sent.
  var UMAMI_WEBSITE_ID = '';
  // ======================================================================================================
  var UMAMI_SCRIPT = 'https://cloud.umami.is/script.js';

  // The two versions of the writing page. A new visitor gets one at random, kept on this device.
  // To compare something else later, change what B (or A) turns off here; every event already carries the version.
  //   example: the example of a full memory under the box;  starts: the four sentence starts in the short-memory note.
  var VERSIONS = {
    A: { example: true, starts: true },    // the current design
    B: { example: false, starts: false }   // the same without the example and the sentence starts
  };

  // Every event and what it may carry: 'n' a whole number (0 to 100000), 'b' true or false, or a list of allowed words.
  var STARTS = ['I was', 'I could see', 'Someone said', 'I felt'];
  var EVENTS = {
    'visit':             { memories_before: 'n' },
    'memory-saved':      { words: 'n', short: 'b', nth_this_visit: 'n' },
    'short-note-shown':  { words: 'n' },
    'short-note-choice': { choice: ['add-more', 'start', 'leave', 'other-line', 'typed-on'], start: STARTS },
    'short-memory-grown':{ words_before: 'n', words_after: 'n' },
    'other-line':        { during_note: 'b' },
    'example-shown':     {},
    'visit-end':         { memories_this_visit: 'n' },
    'pdf-made':          { memories: 'n' },
    'pdf-opened-in-tab': {},
    'copy-downloaded':   { memories: 'n' },
    'copy-brought-back': { memories: 'n' }
  };

  var KEY = 'i-remember-itch-counting-v1';   // this device: { version, off }
  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function write() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {} }
  var settings = read();
  if (!VERSIONS[settings.version]) { settings.version = Math.random() < 0.5 ? 'A' : 'B'; write(); }
  var version = settings.version;

  var nav = window.navigator || {};
  var dnt = nav.doNotTrack === '1' || nav.doNotTrack === 'yes' || window.doNotTrack === '1' || nav.msDoNotTrack === '1' || nav.globalPrivacyControl === true;

  function configured() { return !!UMAMI_WEBSITE_ID; }
  function allowed() { return configured() && !settings.off && !dnt; }

  // keeps only what EVENTS allows; returns null for an event not on the list
  function clean(name, data) {
    var spec = EVENTS[name];
    if (!spec) return null;
    var out = { version: version };
    Object.keys(data || {}).forEach(function (k) {
      var rule = spec[k], v = data[k];
      if (!rule) return;
      if (rule === 'n') { if (typeof v === 'number' && isFinite(v)) out[k] = Math.max(0, Math.min(100000, Math.round(v))); }
      else if (rule === 'b') { if (typeof v === 'boolean') out[k] = v; }
      else if (Array.isArray(rule) && rule.indexOf(v) >= 0) out[k] = v;
    });
    return out;
  }

  var queue = [], loaded = false, loading = false;
  function load() {
    if (loading || !allowed()) return;
    loading = true;
    var s = document.createElement('script');
    s.defer = true;
    s.src = UMAMI_SCRIPT;
    s.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
    s.setAttribute('data-auto-track', 'false');     // nothing is sent by itself; only the events below
    s.setAttribute('data-do-not-track', 'true');
    s.setAttribute('data-exclude-search', 'true');
    s.setAttribute('data-exclude-hash', 'true');
    s.setAttribute('data-tag', version);
    s.onload = function () { loaded = true; flush(); };
    document.head.appendChild(s);
  }
  function flush() {
    if (!loaded || !window.umami || typeof window.umami.track !== 'function') return;
    while (queue.length) {
      var e = queue.shift();
      if (!allowed()) { queue = []; return; }
      try { if (e === 'pageview') window.umami.track(); else window.umami.track(e[0], e[1]); } catch (x) {}
    }
  }
  var sentLog = [];   // for the test page only: what would have been handed to Umami
  function track(name, data) {
    var d = clean(name, data);
    if (!d || !allowed()) return false;
    sentLog.push([name, d]);
    queue.push([name, d]);
    load(); flush();
    return true;
  }
  function setOff(off) {
    settings.off = !!off; write();
    if (settings.off) queue = [];
  }

  window.IRCount = {
    version: version,
    features: VERSIONS[version],
    track: track,
    isOff: function () { return !!settings.off; },
    setOff: setOff,
    dnt: dnt,
    configured: configured,
    allowed: allowed,
    _clean: clean, _sent: sentLog,                                               // test page only
    _setIdForTest: function (id) { UMAMI_WEBSITE_ID = id; UMAMI_SCRIPT = 'about:blank'; }   // test page only: never a real address
  };
  if (allowed()) queue.push('pageview');
})();
