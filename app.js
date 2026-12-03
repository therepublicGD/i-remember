// ITCH COPY (3 Dec): this file is the online copy below, changed for itch.io. Every change is marked "ITCH" (see notes.md).
// On itch.io there is no window.claude: no sign-in and no online saving, so the database code below never runs and
// this device's localStorage is the only store; the PDF is downloaded by the browser itself; counts go through count.js.
// Memory writer, online copy (to run as a Claude artifact). Same app as ../memory-writer/app.js: one random "I remember"
// line, one memory written about it, every memory kept in the order written, and a PDF of them all. What differs:
//    this device's localStorage is only a cache of the words (and the only store when the person is not signed in);
//  - the PDF is made here with jsPDF and handed to the artifact's downloads (window.print is refused in the frame).
(function () {
  var KEY = 'i-remember-itch-v1';          // ITCH: own name (every itch.io browser game shares one storage); was 'memory-writer-online-v1'. This device's copy: {uid, dirty, state}
  var all = window.PROMPTS || [];
  var $ = function (id) { return document.getElementById(id); };

  // ---------- this device's copy (localStorage may be missing or throw: every use is guarded) ----------
  function readCache() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { return {}; }
    if (!raw) return {};
    try { return JSON.parse(raw) || {}; } catch (e) {
      // "never delete fully": if the saved words cannot be read, keep a copy before anything is saved over them
      try { localStorage.setItem(KEY + '-unreadable-' + Date.now(), raw); } catch (e2) {}
      return {};
    }
  }
  var cache = readCache();
  var cacheUid = cache.uid || null;        // whose words this device copy holds (null: written while not signed in)
  var dirty = !!cache.dirty;               // true while this device holds changes not yet saved online
  var state = tidy(cache.state || {});

  function tidy(s) {
    s = (s && typeof s === 'object') ? s : {};
    var okMemory = function (m) { return m && typeof m === 'object' && typeof m.text === 'string'; };
    return {
      memories: Array.isArray(s.memories) ? s.memories.filter(okMemory) : [],   // [{age, prompt, text, at, versions?}] in the order written
      bin: Array.isArray(s.bin) ? s.bin.filter(okMemory) : [],
      draft: typeof s.draft === 'string' ? s.draft : '',
      title: typeof s.title === 'string' ? s.title : '',     // the person's own title; empty means "I Remember" (Ian, 3 Dec)
      author: typeof s.author === 'string' ? s.author : '',
      current: (s.current && typeof s.current.text === 'string') ? s.current : null,
      adding: typeof s.adding === 'string' ? s.adding : '',   // OPTION 3: the time-written of the short memory she may add to ('' when none)
      addingBase: typeof s.addingBase === 'string' ? s.addingBase : '',   // FINAL: that memory's words when the note was shown ('' when none)
      updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : ''
    };
  }
  function plain(s) { return JSON.parse(JSON.stringify(s)); }   // a clean copy for writing (no undefined, no shared objects)

  function writeCache() {
    try { localStorage.setItem(KEY, JSON.stringify({ uid: cacheUid, dirty: dirty, state: state })); } catch (e) { storageTrouble(); }   // ITCH: say so on screen
  }
  // ITCH: whether this browser keeps what the page stores (blocked in some browsers' itch.io frames, or full). When it
  // does not, the line at the bottom says so and asks her to save a copy; the words stay on screen meanwhile.
  var storageOk = (function () {
    try { localStorage.setItem(KEY + '-check', '1'); var ok = localStorage.getItem(KEY + '-check') === '1'; localStorage.removeItem(KEY + '-check'); return ok; } catch (e) { return false; }
  })();
  function storageTrouble() { storageOk = false; var k = document.getElementById('keep-note'); if (k) k.textContent = NOT_KEPT; }

  // Every change goes through save(): the device copy at once, the database after a pause (typing) or at once (buttons).
  function save(now) {
    state.updatedAt = new Date().toISOString();
    dirty = true;
    writeCache();
    scheduleRemote(now ? 0 : 800);
  }

  // ---------- the database: one document per person, memories/<user id> ----------
  var ref = null;          // the person's document, once signed in
  var loaded = false;      // true once the online copy has been read (nothing is written online before that)
  var loading = false;
  var writing = false, again = false, timer = null;

  function note(text) { $('keep-note').textContent = text || ''; }
  var NOT_SIGNED_IN = 'Not signed in: your memories are only kept on this device.';
  var KEPT_HERE = 'Your memories are kept only on this phone or computer, in this browser. Save a copy now and then to keep them safe.';
  var NOT_KEPT = 'Your memories are not being kept here. Save a copy before you close this page.';
  var NOT_SAVED = 'Not saved online yet. Your words are kept on this device.';
  // stand-in for the UX writer: shown when the saved memories take more than 10 seconds to arrive
  var NOT_REACHED = 'Your saved memories cannot be reached yet. Your words are kept on this device.';

  function scheduleRemote(ms) {
    if (!ref) return;
    clearTimeout(timer);
    timer = setTimeout(function () { if (loaded) writeRemote(); else loadRemote(); }, ms);
  }

  function writeRemote() {
    if (!ref || !loaded) return;
    if (writing) { again = true; return; }        // one write at a time per document
    writing = true;
    var sent = plain(state);
    ref.set(sent).then(function () {
      if (state.updatedAt === sent.updatedAt) { dirty = false; writeCache(); }
      note('');
    }, function (err) {
      // never lose words: the device copy stays (dirty), the line says so, and the next change tries again
      note(NOT_SAVED);
      if (err && err.code === 'unavailable' && !again) setTimeout(function () { if (dirty) scheduleRemote(0); }, 1500 + Math.random() * 1500);
    }).then(function () {
      writing = false;
      if (again) { again = false; writeRemote(); }
    });
  }

  function keyOf(m) { return String(m.at) + '|' + String(m.prompt); }
  function insertInOrder(list, m) {
    var i = 0;
    while (i < list.length && !(String(list[i].at) > String(m.at))) i++;
    list.splice(i, 0, m);
  }
  // Join the online copy and this device's copy without losing any words. The newer copy decides the order and the bin;
  // a memory only the other copy has is added; a different wording of the same memory is kept in its earlier wordings.
  function merge(remote, local, localDirty) {
    if (!remote) return local;
    if (!localDirty) return remote;
    var win = (local.updatedAt > remote.updatedAt) ? local : remote;
    var lose = win === local ? remote : local;
    win = tidy(plain(win)); lose = tidy(plain(lose));
    var have = {};
    win.memories.concat(win.bin).forEach(function (m) { have[keyOf(m)] = m; });
    function take(m, toBin) {
      var k = keyOf(m), w = have[k];
      if (!w) { insertInOrder(toBin ? win.bin : win.memories, m); have[k] = m; return; }
      var known = [w.text].concat((w.versions || []).map(function (v) { return v.text; }));
      [m.text].concat((m.versions || []).map(function (v) { return v.text; })).forEach(function (t) {
        if (known.indexOf(t) < 0) { w.versions = w.versions || []; w.versions.push({ text: t, until: new Date().toISOString() }); known.push(t); }
      });
    }
    lose.memories.forEach(function (m) { take(m, false); });
    lose.bin.forEach(function (m) { take(m, true); });
    if (!win.draft.trim() && lose.draft.trim() && !win.memories.concat(win.bin).some(function (m) { return m.text === lose.draft.trim(); })) {
      win.draft = lose.draft;
      // OPTION 3: words she was adding to a short memory come with the memory they belong to, so Save still changes that memory
      if (!win.adding && lose.adding && win.memories.some(function (m) { return m.at === lose.adding; })) { win.adding = lose.adding; win.addingBase = lose.addingBase; }
    }
    if (!win.current) win.current = lose.current;
    if (!win.author.trim() && lose.author.trim()) win.author = lose.author;
    if (!win.title.trim() && lose.title.trim()) win.title = lose.title;
    return win;
  }

  function loadRemote() {
    if (!ref || loaded || loading) return;
    loading = true;
    var slow = setTimeout(function () { note(NOT_REACHED); }, 10000);   // time-limit loading
    ref.get().then(function (snap) {
      clearTimeout(slow);
      loading = false;
      var remote = (snap && snap.exists) ? tidy(snap.data()) : null;
      var had = JSON.stringify(remote);
      var next = merge(remote, state, dirty);
      if (!next.current) next.current = pickPrompt(null, next);
      var changed = JSON.stringify(next) !== had;
      state = next;
      loaded = true;
      note('');
      $('ian-note').hidden = true;
      lastDeleted = null;
      refresh();
      changed = JSON.stringify(state) !== had;   // FINAL: refresh() may have tidied a short memory changed elsewhere
      if (changed && (remote || state.memories.length || state.bin.length || state.draft)) { dirty = true; writeCache(); writeRemote(); }
      else { dirty = false; writeCache(); }
    }, function () {
      clearTimeout(slow);
      loading = false;
      note(NOT_SAVED);      // tried again on the next change
    });
  }

  // ---------- the platform's capabilities: each may be null; the page works without them ----------
  function useCap(name) {
    try {
      if (window.claude && typeof window.claude.use === 'function') {
        return Promise.race([
          Promise.resolve(window.claude.use(name)).catch(function () { return null; }),
          new Promise(function (r) { setTimeout(function () { r(null); }, 12000); })
        ]);
      }
    } catch (e) {}
    return Promise.resolve(null);
  }
  var downloads = null;
  function connect() {
    useCap('downloads').then(function (d) { downloads = d || localDownloads; $('pdf-btn').hidden = false; });   // ITCH: the browser's own download when there is no Claude
    Promise.all([useCap('db'), useCap('user')]).then(function (r) {
      var db = r[0], user = r[1];
      if (!db || !user) return null;
      return Promise.resolve(user.id()).catch(function () { return null; }).then(function (uid) { return uid ? { db: db, uid: uid } : null; });
    }).then(function (c) {
      if (!c) { note(storageOk ? KEPT_HERE : NOT_KEPT); return; }   // ITCH: was note(NOT_SIGNED_IN)
      if (cacheUid && cacheUid !== c.uid) {
        // this device holds someone else's words: keep them under their own name ("never delete fully") and start clean
        try { localStorage.setItem(KEY + '-other-' + Date.now(), JSON.stringify({ uid: cacheUid, dirty: dirty, state: state })); } catch (e) {}
        state = tidy({}); dirty = false;
      }
      cacheUid = c.uid;
      try { ref = c.db.doc('memories/' + c.uid); } catch (e) { note(NOT_SAVED); return; }
      loadRemote();
    });
  }
  if (window.claude) connect();
  else if (document.readyState === 'complete') setTimeout(connect, 0);
  else window.addEventListener('load', connect);

  // ---------- the writing screen (as the local app) ----------
  function pickPrompt(notThis, s) {
    s = s || state;
    var used = {};
    s.memories.forEach(function (m) { used[m.prompt] = true; });
    var left = all.filter(function (p) { return !used[p.text] && p.text !== notThis; });
    if (!left.length) left = all.filter(function (p) { return p.text !== notThis; });
    if (!left.length) left = all;
    return left[Math.floor(Math.random() * left.length)] || null;
  }

  function show() {
    var p = state.current;
    $('age').textContent = p ? p.age : '';
    showLine(p ? p.text : 'Something went wrong. Reload the page to get a line.');
    var n = state.memories.length;
    $('count').textContent = n === 0 ? '' : (n === 1 ? '1 memory written' : n + ' memories written');
  }
  // the line, with its opening words "I remember" in italic (direction A); the words themselves are not changed
  function showLine(text) {
    var el = $('prompt'), m = /^I remember\b/.exec(text);
    el.textContent = '';
    if (!m) { el.textContent = text; return; }
    var k = document.createElement('span'); k.className = 'kicker'; k.textContent = m[0];
    el.appendChild(k); el.appendChild(document.createTextNode(text.slice(m[0].length)));
  }

  // after the online copy arrives: show it on whichever screen is open
  function refresh() {
    if (document.activeElement !== $('answer') || $('answer').value !== state.draft) $('answer').value = state.draft;
    grow($('answer'));
    show();
    if (document.activeElement !== $('author')) $('author').value = state.author;
    if (document.activeElement !== $('book-title')) $('book-title').value = state.title;
    if (!$('preview-screen').hidden) buildBook();
    if (!$('bin-screen').hidden) buildBin();
    syncAdding();   // OPTION 3 / FINAL: the online copy may hold a short memory she was adding to, changed or gone
  }

  // ITCH: counts (count.js; never her words) and the version of the writing page this device has (A or B)
  var C = window.IRCount || { track: function () {}, features: { example: true, starts: true } };
  var F = C.features;
  var savedThisVisit = 0, exampleCounted = false;
  C.track('visit', { memories_before: state.memories.length });
  window.addEventListener('pagehide', function once() { window.removeEventListener('pagehide', once); C.track('visit-end', { memories_this_visit: savedThisVisit }); });
  function trackGrown(before, after) { if (after && before !== after) C.track('short-memory-grown', { words_before: wordCount(before), words_after: wordCount(after) }); }

  if (!state.current) { state.current = pickPrompt(); writeCache(); }
  $('answer').value = state.draft;
  show();

  // SAVE FIX (Stable, 3 Dec, round 4; Ian: "put the save fix in", "try the new fix"): adding to the short memory ends when all
  // her words are replaced or removed in one go (select all, then type, paste or delete), or the box is emptied. The short
  // memory stays saved as it was, and what she writes next is a new memory. Fixing a typo or carrying on still adds to it.
  function endAdding() { state.adding = ''; state.addingBase = ''; showExample(); }
  $('answer').addEventListener('beforeinput', function (e) {
    var v = this.value;
    // all her words selected, spaces at either end aside (Ian, 3 Dec: "yes close the gap before the upload")
    var lead = v.length - v.replace(/^\s+/, '').length, trail = v.length - v.replace(/\s+$/, '').length;
    if (state.adding && v.trim() && this.selectionStart <= lead && this.selectionEnd >= v.length - trail && !/^history/.test(e.inputType || '')) endAdding();
  });
  $('answer').addEventListener('input', function () {
    state.draft = this.value;
    if (state.adding && !this.value.trim()) endAdding();
    save(false);
  });

  // Save memory always saves at once. If the memory is very short (under SHORT words; the number is the designer's guess,
  // to be tuned by watching people), the line and her words stay where they are and a note takes the Save button's place:
  // "Add more" puts the cursor back in the box (typing in the box does the same); "Leave it as it is" brings the next line.
  // Saving again changes that same memory and keeps its earlier wording, as Edit does. The note is shown once per memory.
  var SHORT = 12;
  var SAVED = 'Saved. One full memory a day is plenty. Here is a new line for when you are ready.';
  function wordCount(t) { return (t.trim().match(/\S+/g) || []).length; }
  function addingTo() { if (!state.adding) return null; return state.memories.filter(function (m) { return m.at === state.adding; })[0] || null; }
  function setNudge(on, n) {
    $('nudge').hidden = !on;
    $('save-btn').hidden = on;
    showExample();
    // FINAL: shorter sentence; the sentence starts below it now do what its list did
    if (on) $('nudge-text').textContent = 'Saved. Your memory is ' + (n === 1 ? '1 word' : n + ' words') + ' long so far. There is room for more.';
  }
  // the same memory takes the new words; its earlier wording is kept, as Edit does ("never delete fully")
  function addTo(m, text) {
    if (!text || text === m.text) return;
    m.versions = m.versions || [];
    m.versions.push({ text: m.text, until: new Date().toISOString() });
    m.text = text;
    m.editedAt = new Date().toISOString();
  }
  // the note shows while her words in the box are still the short memory's own (after a reload, the online copy arriving,
  // or coming back from the PDF screen); it goes if that memory is gone or changed. Not while she is in the box (Add more).
  function syncNudge() {
    var m = addingTo();
    var on = !!m && state.draft.trim() === m.text;
    if (on && (!$('nudge').hidden || document.activeElement !== $('answer'))) setNudge(true, wordCount(m.text));   // also refreshes the count
    else if (!on && !$('nudge').hidden) setNudge(false);
  }
  function nextLine() {
    state.adding = ''; state.addingBase = '';
    state.draft = '';
    state.current = pickPrompt(state.current && state.current.text);
    save(true);
    $('answer').value = ''; grow($('answer'));
    setNudge(false);
    show();
    $('status').textContent = SAVED;
    $('prompt').scrollIntoView({ block: 'center' });
  }
  $('save-btn').addEventListener('click', function () {
    var text = $('answer').value.trim();
    if (!text) { $('status').textContent = 'Write your memory in the box first.'; $('answer').focus(); return; }
    var m = addingTo();
    if (m) {   // she added to the short memory: the same memory is changed, its earlier wording kept
      trackGrown(m.text, text);   // ITCH
      addTo(m, text);
      nextLine();
      return;
    }
    var mem = { age: state.current ? state.current.age : '', prompt: state.current ? state.current.text : '', text: text, at: new Date().toISOString() };
    state.memories.push(mem);
    var n = wordCount(text);
    savedThisVisit++;
    C.track('memory-saved', { words: n, short: n < SHORT, nth_this_visit: savedThisVisit });   // ITCH: the number of words only
    if (n >= SHORT) { nextLine(); return; }
    C.track('short-note-shown', { words: n });   // ITCH
    state.adding = mem.at; state.addingBase = text;
    state.draft = text;
    save(true);
    show();
    $('status').textContent = '';
    setNudge(true, n);
    $('sr-note').textContent = ''; setTimeout(function () { $('sr-note').textContent = $('nudge-text').textContent; }, 50);
    $('nudge').focus();   // FINAL: focus on the note itself (tabindex -1), so the next Tab reaches the first sentence start
    $('nudge').scrollIntoView({ block: 'nearest' });
  });
  $('more-btn').addEventListener('click', function () {
    C.track('short-note-choice', { choice: 'add-more' });   // ITCH
    setNudge(false);
    var ta = $('answer'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  });
  $('leave-btn').addEventListener('click', function () { C.track('short-note-choice', { choice: 'leave' }); var lm = addingTo(); if (lm) { trackGrown(lm.text, state.draft.trim()); addTo(lm, state.draft.trim()); } nextLine(); $('status').textContent = 'Saved. Here is a new line for when you are ready.'; $('other-btn').focus({ preventScroll: true }); });
  $('answer').addEventListener('input', function () { if (!$('nudge').hidden) { C.track('short-note-choice', { choice: 'typed-on' }); setNudge(false); } });   // ITCH: counted   // typing on is the same as Add more

  // ---------- FINAL: what joins option 3 ----------
  // From option 1: the example under the box. It shows only while she is writing a new memory and fewer than three full
  // memories (SHORT words or more; the bin does not count) are saved. Never with the note, or while she adds to a short memory.
  function fullCount() { return state.memories.filter(function (m) { return wordCount(m.text) >= SHORT; }).length; }
  function showExample() {
    $('example').hidden = !F.example || !!state.adding || fullCount() >= 3;   // ITCH: version B has no example
    if (!$('example').hidden && !exampleCounted) { exampleCounted = true; C.track('example-shown', {}); }   // ITCH: once a visit
  }
  if (!F.starts) document.querySelector('#nudge .starts').hidden = true;   // ITCH: version B has no sentence starts
  // From option 2: four sentence starts, inside the note only. Tapping one is "Add more" that begins with those words:
  // the note goes, the words join the end of hers (a full stop first only when her last sentence has none), the cursor
  // sits after them and Save memory is back. The words are then ordinary draft words, saved as typing is.
  var STARTS = ['I was', 'I could see', 'Someone said', 'I felt'];
  STARTS.forEach(function (words) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn second start';
    b.innerHTML = '<span></span>'; b.querySelector('span').textContent = words + '\u2026';
    b.setAttribute('aria-label', 'Carry on with: ' + words);
    b.addEventListener('click', function () {
      C.track('short-note-choice', { choice: 'start', start: words });   // ITCH: which start (fixed words, never hers)
      setNudge(false);
      var ta = $('answer'), v = ta.value, t = v.replace(/\s+$/, '');
      var lead = !t ? '' : (/[.!?\u2026,;:]["'\u201d\u2019)]?$/.test(t) ? ' ' : '. ');
      var addText = lead + words + ' ', done = false;
      ta.focus();
      ta.setSelectionRange(t.length, v.length);
      try { done = document.execCommand('insertText', false, addText); } catch (e) {}   // keeps the keyboard's own undo
      if (!done || ta.value.indexOf(words, t.length) < 0) { ta.value = t + addText; ta.dispatchEvent(new Event('input', { bubbles: true })); }
      ta.setSelectionRange(ta.value.length, ta.value.length);
      $('sr-note').textContent = ''; setTimeout(function () { $('sr-note').textContent = 'Added to your memory: ' + words; }, 50);
    });
    $('starts-row').appendChild(b);
  });
  // Whenever the writing screen is shown again (opening the page, the online copy arriving, Back to writing) while a short
  // memory is waiting, the box must not hold stale words (the designer's ruling, final-build-brief.md section 5):
  //  - the memory was deleted: adding ends; the box is cleared only if she typed nothing new (those words are in the bin);
  //  - it was edited on the PDF screen and nothing new was typed here: 12 words or more ends adding and clears the box;
  //    still short: the box, the draft and addingBase take its new words and the note shows the new count;
  //  - she typed more here: her box is left alone (Save then keeps the PDF-screen edit among the earlier wordings).
  // Then the note shows while the box still holds the memory's own words (as option 3), and the example rule is applied.
  function syncAdding() {
    if (state.adding) {
      var m = addingTo(), box = $('answer').value.trim();
      var base = state.addingBase || (m ? m.text : null);   // a record from before addingBase: take the memory's words
      var untouched = box === base;
      if (!m) {
        state.adding = ''; state.addingBase = '';
        if (untouched) { state.draft = ''; $('answer').value = ''; grow($('answer')); }
        save(true);
      } else if (m.text !== base && untouched) {
        if (wordCount(m.text) >= SHORT) { state.adding = ''; state.addingBase = ''; state.draft = ''; $('answer').value = ''; }
        else { state.addingBase = m.text; state.draft = m.text; $('answer').value = m.text; }
        grow($('answer'));
        save(true);
      }
    }
    syncNudge();
    showExample();
  }
  // coming back to the page while a short memory is waiting
  syncAdding();

  $('other-btn').addEventListener('click', function () {
    C.track('other-line', { during_note: !$('nudge').hidden });   // ITCH
    if (!$('nudge').hidden) C.track('short-note-choice', { choice: 'other-line' });   // ITCH
    if (state.adding) {   // OPTION 3: the short memory is saved already; words she had added to it go into it first (never lose words)
      var am = addingTo();
      if (am) { trackGrown(am.text, state.draft.trim()); addTo(am, state.draft.trim()); state.draft = ''; $('answer').value = ''; grow($('answer')); }
      state.adding = ''; state.addingBase = '';   // if that memory is gone (deleted meanwhile), her words stay in the box as an ordinary draft
      setNudge(false);
    }
    state.current = pickPrompt(state.current && state.current.text);
    save(true);
    show();
    $('status').textContent = '';
    $('sr-note').textContent = '';
    setTimeout(function () { $('sr-note').textContent = 'Here is another line.'; }, 50);
  });

  $('ian-note').textContent = '';

  // saved; nothing in this app removes a memory for good (no empty-bin, no clear, no expiry). Undo (until the person leaves
  // the PDF screen or deletes another) and "Put back" in the bin both return it to its place in the order written.
  var lastDeleted = null;   // {memory, index}: the memory (also in the bin) that Undo would put back
  var ICON_BIN = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>';
  var ICON_UNDO = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>';

  function deleteMemory(i) {
    var m = state.memories[i];
    m.deletedAt = new Date().toISOString();   // the day it went to the bin, shown there as "Deleted 3 Dec" (added 3 Dec; older bin items have none)
    state.bin.push(m);
    state.memories.splice(i, 1);
    lastDeleted = { memory: m, index: i };   // a newer delete replaces the older Undo; the older one stays in the bin
    save(true);
    show();
    buildBook();
    var u = $('undo-btn'); if (u) u.focus();
  }
  // Out of the bin, back into its place in the order written (by the time it was saved). Returns where it went.
  function putBack(m) {
    var b = state.bin.indexOf(m);
    if (b < 0) return -1;
    var i = 0;
    while (i < state.memories.length && !(String(state.memories[i].at) > String(m.at))) i++;
    state.memories.splice(i, 0, m);
    state.bin.splice(b, 1);
    delete m.deletedAt;   // back in the book, so no longer deleted (its words and every other field are untouched)
    if (lastDeleted && lastDeleted.memory === m) lastDeleted = null;
    save(true);
    show();
    return i;
  }
  function undoDelete() {
    if (!lastDeleted) return;
    var i = putBack(lastDeleted.memory);
    buildBook();
    var d = document.querySelector('[data-del="' + i + '"]'); if (d) d.focus();
  }

  // changed) and, in line with "never delete fully", keeps every earlier wording in m.versions [{text, until}].
  var ICON_PEN = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/></svg>';
  var ICON_TICK = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>';
  var ICON_CROSS = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function makeButton(label, icon, name, onClick, id) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn second small';
    if (id) b.id = id;
    b.setAttribute('aria-label', name);
    b.innerHTML = icon + '<span>' + label + '</span>';   // label is always one of this file's own words, never saved data
    b.addEventListener('click', onClick);
    return b;
  }
  function startEdit(m, i) {
    m.editDraft = m.text;
    save(true);
    buildBook();
    var t = $('edit-' + i); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }
  function saveEdit(m, i) {
    var text = m.editDraft.trim();
    if (!text) { var t = $('edit-' + i); if (t) t.focus(); return; }   // an empty edit is not saved; the words stay
    if (text !== m.text) {
      m.versions = m.versions || [];
      m.versions.push({ text: m.text, until: new Date().toISOString() });   // the earlier wording is kept, never thrown away
      m.text = text;
      m.editedAt = new Date().toISOString();
    }
    delete m.editDraft;
    save(true);
    buildBook();
    var b = $('editbtn-' + i); if (b) b.focus();
  }
  function cancelEdit(m, i) {
    delete m.editDraft;   // the saved words were never changed
    save(true);
    buildBook();
    var b = $('editbtn-' + i); if (b) b.focus();
  }

  // Newest deleted first. Each memory: its age line, "Deleted 3 Dec" when the day is known (older bin items have no
  // date and show none), then its first paragraph only, at most five lines; a longer paragraph is cut after the last whole
  // sentence that fits (Primer's truncation guidance) and ends "...". Put back comes first, so it never moves; Show all
  // (only when something is hidden) opens the whole memory in place and becomes Show less. The saved words never change.
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayMonth(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '' : d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  var ICON_CHEV = '<svg class="icon chev" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
  var opened = [];   // memories opened with Show all (on screen only, not saved)
  function parasOf(m) { return String(m.text).split(/\n\s*\n/).map(function (p) { return p.replace(/\n/g, ' ').trim(); }).filter(Boolean); }
  // fills a memory's words, whole or cut; returns true when the cut hides something
  function fillBinText(box, m, open) {
    var paras = parasOf(m);
    box.textContent = '';
    if (open) {
      paras.forEach(function (t) { var q = document.createElement('p'); q.textContent = t; box.appendChild(q); });
      return paras.length > 1;
    }
    var p = document.createElement('p'), first = paras[0] || '';
    p.textContent = first;
    box.appendChild(p);
    var max = (parseFloat(getComputedStyle(p).lineHeight) || 36) * 5 + 2, cut = false;
    if (p.getBoundingClientRect().height > max) {
      cut = true;
      var fits = function (t) { p.textContent = t + ' ...'; return p.getBoundingClientRect().height <= max; };
      var sentences = first.match(/[^.!?]+(?:[.!?]+["'’”)]*|$)\s*/g) || [first];
      var best = '', acc = '';
      for (var i = 0; i < sentences.length; i++) { if (fits((acc + sentences[i]).trim())) { acc += sentences[i]; best = acc.trim(); } else break; }
      if (!best) {   // not even one whole sentence fits: cut after the last whole word that fits
        var words = first.split(/\s+/), lo = 1, hi = words.length - 1;
        while (lo < hi) { var mid = Math.ceil((lo + hi) / 2); if (fits(words.slice(0, mid).join(' '))) lo = mid; else hi = mid - 1; }
        best = words.slice(0, lo).join(' ');
      }
      p.textContent = best + ' ...';
    }
    return cut || paras.length > 1;
  }
  var binShown = [];   // what the bin shows: [{box, m, show}], so a change of width or font can cut again in place
  function buildBin() {
    var list = $('bin-list');
    list.textContent = '';
    binShown = [];
    opened = opened.filter(function (o) { return state.bin.indexOf(o) >= 0; });
    if (!state.bin.length) {
      var e = document.createElement('p'); e.className = 'empty';
      e.textContent = 'The bin is empty.';
      list.appendChild(e);
    }
    state.bin.slice().reverse().forEach(function (m, k) {   // newest deleted first
      var entry = document.createElement('section');
      entry.className = 'bin-entry';
      var when = m.deletedAt ? dayMonth(m.deletedAt) : '';
      if (m.age || when) {
        var meta = document.createElement('p');
        meta.className = 'bin-meta'; meta.id = 'bin-meta-' + k;
        meta.textContent = m.age || '';
        if (when) {
          if (m.age) meta.appendChild(document.createTextNode(' '));
          var w = document.createElement('span'); w.className = 'when'; w.textContent = 'Deleted ' + when; meta.appendChild(w);
        }
        entry.setAttribute('aria-labelledby', meta.id);
        entry.appendChild(meta);
      }
      var box = document.createElement('div');
      box.className = 'bin-text'; box.id = 'bin-text-' + k;
      entry.appendChild(box);
      var tools = document.createElement('div');
      tools.className = 'bin-tools';
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'btn second small';
      b.innerHTML = ICON_UNDO + '<span>Put back</span>';
      b.addEventListener('click', function () {
        putBack(m);
        buildBin();
        updateBinButton();
        var n = $('bin-note'); n.textContent = ''; setTimeout(function () { n.textContent = 'Put back in your PDF.'; }, 50);
        var next = document.querySelector('#bin-list button') || $('bin-back-btn'); next.focus();
      });
      tools.appendChild(b);
      entry.appendChild(tools);
      list.appendChild(entry);   // in the page before the cut is measured
      var isOpen = opened.indexOf(m) >= 0;
      var s = document.createElement('button');   // Show all: shown only when the cut hides something (or while open)
      s.type = 'button'; s.className = 'btn second small show';
      s.setAttribute('aria-controls', box.id);
      s.setAttribute('aria-expanded', String(isOpen));
      s.innerHTML = ICON_CHEV + '<span>' + (isOpen ? 'Show less' : 'Show all') + '</span>';
      s.addEventListener('click', function () {
        var open = s.getAttribute('aria-expanded') !== 'true';
        if (open) opened.push(m); else opened = opened.filter(function (o) { return o !== m; });
        fillBinText(box, m, open);
        s.setAttribute('aria-expanded', String(open));
        s.querySelector('span').textContent = open ? 'Show less' : 'Show all';
      });
      tools.appendChild(s);
      binShown.push({ box: box, m: m, show: s });
    });
    fitBin();
    binWidth = list.clientWidth;
    fitBin();   // again, in case a scroll bar came or went while the list was filled
  }
  // cuts each closed memory to the width it has now
  function fitBin() {
    binShown.forEach(function (e) {
      var open = e.show.getAttribute('aria-expanded') === 'true';
      var hides = fillBinText(e.box, e.m, open);
      e.show.hidden = !(open || hides);
    });
  }
  // the cut depends on the width and the font: cut again when either changes (keeps what is open, and the focus)
  function recutBin() { if (!$('bin-screen').hidden) fitBin(); }
  // a change of width (the window, or a scroll bar appearing once the list is long) cuts again
  var recutTimer = null, binWidth = 0;
  function binResized() { var wd = $('bin-list').clientWidth; if (wd && wd !== binWidth) { binWidth = wd; clearTimeout(recutTimer); recutTimer = setTimeout(recutBin, 50); } }
  if (window.ResizeObserver) new ResizeObserver(binResized).observe($('bin-list'));
  else window.addEventListener('resize', binResized);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(recutBin);
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', recutBin);
  function updateBinButton() {
    var n = state.bin.length;
    $('bin-btn').hidden = n === 0;
    $('bin-btn-label').textContent = 'Bin (' + n + ')';
  }

  function buildBook() {
    var book = $('book');
    book.textContent = '';
    var h = document.createElement('h2');
    h.textContent = bookTitle();
    book.appendChild(h);
    if (state.author.trim()) { var by = document.createElement('p'); by.className = 'byline'; by.textContent = state.author.trim(); book.appendChild(by); }
    if (!state.memories.length && !lastDeleted) {
      var e = document.createElement('p'); e.className = 'empty';
      e.textContent = 'No memories saved yet. Go back to write your first one.';
      book.appendChild(e);
    }
    // what the page shows, in order: the memories, with the Undo line in the deleted memory's place
    var items = state.memories.map(function (m, i) { return { m: m, i: i }; });
    if (lastDeleted) items.splice(Math.min(lastDeleted.index, items.length), 0, { undo: true });
    items.forEach(function (it, k) {
      if (k > 0) {
        var g = document.createElement('p'); g.textContent = '* * *'; g.setAttribute('aria-hidden', 'true');
        g.className = (it.undo || (k === 1 && items[0].undo)) ? 'gap screen-only' : 'gap';
        book.appendChild(g);
      }
      if (it.undo) {
        var row = document.createElement('div');
        row.className = 'undo-row screen-only';
        row.innerHTML = '<p class="undo-text" id="undo-text">Memory deleted</p>' +
          '<button type="button" class="btn second small" id="undo-btn" aria-describedby="undo-text">' + ICON_UNDO + '<span>Undo</span></button>';
        row.querySelector('button').addEventListener('click', undoDelete);
        book.appendChild(row);
        return;
      }
      var m = it.m, editing = typeof m.editDraft === 'string';
      var div = document.createElement('div');
      div.className = 'memory';
      m.text.split(/\n\s*\n/).forEach(function (para) {
        var p = document.createElement('p');
        if (editing) p.className = 'print-only';   // while editing, the saved words still go in the PDF
        p.textContent = para.replace(/\n/g, ' ');
        div.appendChild(p);
      });
      var tools = document.createElement('div');
      tools.className = 'mem-tools screen-only';
      if (editing) {
        var ta = document.createElement('textarea');
        ta.className = 'edit-box screen-only';
        ta.id = 'edit-' + it.i;
        ta.setAttribute('aria-label', 'Edit memory ' + (it.i + 1));
        ta.value = m.editDraft;
        ta.addEventListener('input', function () { m.editDraft = ta.value; save(false); });   // the edit is saved as it is typed
        div.appendChild(ta);
        tools.appendChild(makeButton('Save', ICON_TICK, 'Save memory ' + (it.i + 1), function () { saveEdit(m, it.i); }, 'save-' + it.i));
        tools.appendChild(makeButton('Cancel', ICON_CROSS, 'Cancel editing memory ' + (it.i + 1), function () { cancelEdit(m, it.i); }));
      } else {
        tools.appendChild(makeButton('Edit', ICON_PEN, 'Edit memory ' + (it.i + 1), function () { startEdit(m, it.i); }, 'editbtn-' + it.i));
        var del = makeButton('Delete', ICON_BIN, 'Delete memory ' + (it.i + 1), function () { deleteMemory(it.i); });
        del.setAttribute('data-del', it.i);
        tools.appendChild(del);
      }
      div.appendChild(tools);
      book.appendChild(div);
    });
    updateBinButton();
  }
  window.addEventListener('beforeprint', buildBook);

  // ---------- the PDF, made here (A5, as the local app's printed copy: title 24 pt, words 19 pt) ----------
  // The built-in PDF fonts only hold Western European letters: curly quotes and dashes become plain ones, and anything
  // else they cannot draw (an emoji, say) is left out of the PDF only. The saved words are never changed.
  function bookTitle() { return state.title.trim() || 'I Remember'; }
  // the file is named after the title; characters a file name cannot hold are left out
  function fileName() { var n = bookTitle().replace(/[\\\/:*?"<>|\u0000-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100); return (n || 'I Remember') + '.pdf'; }
  function pdfText(s) {
    return String(s).replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"')
      .replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/[   ]/g, ' ')
      .replace(/[^\n\x20-\x7E¡-ÿ]/g, '');
  }
  function makePdf() {
    var JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) return null;
    var doc = new JsPDF({ unit: 'mm', format: 'a5', orientation: 'portrait' });
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    var mx = 16, top = 18, bottom = H - 18, width = W - 2 * mx, PT = 25.4 / 72;
    var y = top;
    function room(h) { if (y + h > bottom) { doc.addPage(); y = top; } }
    function lines(text, size, lh) {
      doc.setFontSize(size);
      doc.splitTextToSize(text, width).forEach(function (l) {
        room(size * PT * lh);
        doc.text(l, mx, y, { baseline: 'top' });
        y += size * PT * lh;
      });
    }
    doc.setFont('helvetica', 'bold');
    lines(pdfText(bookTitle()), 24, 1.2);
    if (state.author.trim()) {   // the author's name under the title (Ian, 3 Dec), as the local app's printed byline
      y += 4;
      doc.setTextColor(90, 83, 72);
      lines(pdfText(state.author.trim()), 14, 1.3);
      doc.setTextColor(34, 32, 29);
    }
    y += 12;
    doc.setFont('times', 'normal');
    if (!state.memories.length) lines('No memories saved yet. Go back to write your first one.', 19, 1.5);
    state.memories.forEach(function (m, k) {
      if (k > 0) {
        y += 2;
        room(19 * PT * 1.5);
        doc.setFontSize(19);
        doc.text('* * *', W / 2, y, { baseline: 'top', align: 'center' });
        y += 19 * PT * 1.5 + 8;
      }
      m.text.split(/\n\s*\n/).forEach(function (para) {
        var t = pdfText(para.replace(/\n/g, ' ')).trim();
        if (!t) return;
        lines(t, 19, 1.5);
        y += 4;
      });
    });
    return doc.output('blob');
  }
  window.__makeMemoryPdf = makePdf;   // for the test page only

  function loadJsPdfAgain() {
    var s = document.createElement('script');
    s.src = 'lib/jspdf.umd.min.js';   // ITCH: the copy in the zip (was the cdnjs address)
    document.head.appendChild(s);
  }

  $('pdf-btn').addEventListener('click', function () {
    var pn = $('pdf-note');
    pn.textContent = '';
    if (!downloads) return;
    if (!state.author.trim()) { $('author-error').hidden = false; $('author').focus(); return; }
    var blob = null;
    try { blob = makePdf(); } catch (e) { blob = null; }
    if (!blob) {
      loadJsPdfAgain();
      pn.textContent = 'The PDF is not ready yet. Please try again in a moment.';   // stand-in for the UX writer
      return;
    }
    C.track('pdf-made', { memories: state.memories.length });   // ITCH
    // called from the click itself; the person may say no to the download, which is fine
    Promise.resolve().then(function () { return downloads.save({ filename: fileName(), data: blob }); }).then(function (url) {
      if (typeof url === 'string') showOpenLink(pn, url);   // ITCH: in case the itch.io frame stops the download
    }).catch(function () {
      pn.textContent = 'The PDF was not saved. Press Download PDF to try again.';   // stand-in for the UX writer
    });
  });

  // ---------- ITCH: downloads made by the browser itself, a saved copy of her memories, and the Privacy screen ----------
  // A file is handed over as a normal browser download (a link with "download", clicked by the page). Returns its address,
  // kept for a minute so "open it here" can show the same file in a new tab if the itch.io frame stopped the download.
  var lastUrl = null;
  var localDownloads = {
    save: function (o) {
      if (lastUrl) { try { URL.revokeObjectURL(lastUrl); } catch (e) {} }
      var url = URL.createObjectURL(o.data), a = document.createElement('a');
      lastUrl = url;
      a.href = url; a.download = o.filename; a.rel = 'noopener'; a.style.display = 'none';
      document.body.appendChild(a); a.click(); a.remove();
      return url;
    }
  };
  if (!window.claude) { downloads = localDownloads; $('pdf-btn').hidden = false; }
  window.__downloads = localDownloads;   // for the test page only
  function showOpenLink(el, url) {
    el.textContent = 'If your PDF did not appear, ';
    var a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.id = 'pdf-open'; a.textContent = 'open it here';
    a.addEventListener('click', function () { C.track('pdf-opened-in-tab', {}); });
    el.appendChild(a); el.appendChild(document.createTextNode('.'));
  }

  // A saved copy: a text file she can read, with the app's own copy of everything at the end, so "Open a saved copy" can
  // bring it all back (after the browser has cleared what this page keeps, or on another device).
  var COPY_MARK = 'Please do not change anything below this line. I Remember needs it to bring your memories back.';
  function longDate(d) { return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }
  function copyText() {
    var today = longDate(new Date()), out = [];
    out.push('Your memories from I Remember, saved on ' + today + '. Keep this file somewhere safe. To get your memories back, open I Remember, press Open a saved copy, then choose this file.');
    out.push('', bookTitle());
    if (state.author.trim()) out.push(state.author.trim());
    state.memories.forEach(function (m) {
      out.push('', '* * *', '');
      if (m.age) out.push(m.age);
      if (m.prompt) out.push(m.prompt, '');
      out.push(m.text);
    });
    out.push('', '', COPY_MARK, JSON.stringify(plain(state)));
    return out.join('\r\n');
  }
  function copyName() { return 'I Remember - my memories ' + longDate(new Date()) + '.txt'; }
  function saidOnBottom(text) { var n = $('copy-note'); n.textContent = ''; setTimeout(function () { n.textContent = text; }, 50); }
  $('copy-btn').addEventListener('click', function () {
    try { localDownloads.save({ filename: copyName(), data: new Blob([copyText()], { type: 'text/plain;charset=utf-8' }) }); } catch (e) {}
    C.track('copy-downloaded', { memories: state.memories.length });
  });
  // reads a saved copy; returns its state, or null when the file is not one
  function readCopy(text) {
    text = String(text || '');
    var i = text.lastIndexOf(COPY_MARK), json = i >= 0 ? text.slice(i + COPY_MARK.length) : text;
    try { var o = JSON.parse(json.trim()); } catch (e) { return null; }
    if (!o || typeof o !== 'object' || !Array.isArray(o.memories)) return null;
    return tidy(o);
  }
  window.__readCopy = readCopy;   // for the test page only
  // never lose words: the copy is joined to what is here as the online copy was (merge): every memory of both is kept, a
  // different wording of the same memory is kept among its earlier wordings, and what she is writing now stays in the box.
  function openCopy(text) {
    var imp = readCopy(text);
    if (!imp || !(imp.memories.length || imp.bin.length)) { saidOnBottom('That file is not a saved copy of your memories. Nothing has changed. Choose the file with I Remember in its name.'); return false; }
    imp.memories.concat(imp.bin).forEach(function (m) { delete m.editDraft; });   // an edit left open in the file is not brought back
    var local = state, next = merge(imp, tidy(plain(local)), true);
    // an edit she has open here (unsaved words on the PDF screen) stays open, whichever copy the join kept
    var open = {}; local.memories.forEach(function (m) { if (typeof m.editDraft === 'string') open[keyOf(m)] = m.editDraft; });
    next.memories.forEach(function (m) { delete m.editDraft; if (open.hasOwnProperty(keyOf(m))) m.editDraft = open[keyOf(m)]; });
    if (local.draft.trim()) { next.draft = local.draft; next.adding = local.adding; next.addingBase = local.addingBase; }
    else {
      next.adding = ''; next.addingBase = '';
      if (next.memories.some(function (m) { return m.text === next.draft.trim(); })) next.draft = '';
    }
    next.current = local.current || next.current;
    state = next;
    lastDeleted = null;
    save(true);
    refresh();
    var n = state.memories.length;
    saidOnBottom('Your memories are back. You have ' + (n === 1 ? '1 memory.' : n + ' memories.'));
    C.track('copy-brought-back', { memories: n });
    return true;
  }
  window.__openCopy = openCopy;   // for the test page only
  $('open-copy-btn').addEventListener('click', function () { $('copy-file').value = ''; $('copy-file').click(); });
  $('copy-file').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
    var r = new FileReader();
    r.onload = function () { openCopy(r.result); };
    r.onerror = function () { saidOnBottom('That file is not a saved copy of your memories. Nothing has changed. Choose the file with I Remember in its name.'); };
    r.readAsText(file);
  });

  // the Privacy screen: what is counted, and counting on or off for this device
  function showCounting() {
    var st = $('count-state'), b = $('count-btn');
    b.hidden = true;
    if (!C.configured || !C.configured()) { st.textContent = ''; return; }   // version A: no counting at all; the screen says so
    if (C.dnt) { st.textContent = 'Your browser asks not to be tracked, so nothing is counted.'; return; }
    b.hidden = false;
    st.textContent = C.isOff() ? 'Counting is off for this phone or computer. Nothing is sent.' : 'Counting is on for this phone or computer.';
    b.querySelector('span').textContent = C.isOff() ? 'Turn counting on' : 'Turn counting off';
  }
  $('count-btn').addEventListener('click', function () { C.setOff(!C.isOff()); showCounting(); });
  $('privacy-btn').addEventListener('click', function () { go('privacy', 'privacy-back-btn'); });
  $('privacy-back-btn').addEventListener('click', function () { go('write', 'privacy-btn'); });

  // three screens: write, preview (the PDF), bin (ITCH: and privacy)
  function go(name, focusId) {
    lastDeleted = null;   // leaving the PDF screen ends the Undo; the memory stays in the bin
    $('privacy-screen').hidden = name !== 'privacy';   // ITCH
    $('intro-screen').hidden = name !== 'intro';       // INTRO
    if (name === 'privacy') showCounting();            // ITCH
    $('write-screen').hidden = name !== 'write';
    $('preview-screen').hidden = name !== 'preview';
    $('bin-screen').hidden = name !== 'bin';
    if (name === 'preview') { buildBook(); $('pdf-note').textContent = ''; }
    if (name === 'bin') buildBin();
    if (name === 'write') syncAdding();   // OPTION 3 / FINAL: the short memory may have been edited or deleted on the PDF screen
    window.scrollTo(0, 0);
    $(focusId).focus();
  }
  $('book-title').value = state.title;
  $('book-title').addEventListener('input', function () { state.title = this.value; save(false); buildBook(); });
  $('author').value = state.author;
  $('author').addEventListener('input', function () { state.author = this.value; save(false); $('author-error').hidden = true; buildBook(); });
  $('see-btn').addEventListener('click', function () { go('preview', 'back-btn'); });
  $('back-btn').addEventListener('click', function () { go('write', 'see-btn'); });
  $('bin-btn').addEventListener('click', function () { go('bin', 'bin-back-btn'); });
  $('bin-back-btn').addEventListener('click', function () { go('preview', state.bin.length ? 'bin-btn' : 'back-btn'); });
  // Shown first while nothing is saved, the bin is empty, the box is empty and no kept-aside words wait, so the first save
  // ends it with no "seen" flag and a half-written first memory is never hidden behind it. "How it works" brings it back;
  // its one button then reads "Back to writing" and returns to the writing screen exactly as it was. Nothing here saves.
  function showIntroFirst() { return !state.memories.length && !state.bin.length && !String(state.draft || '').trim() && !(state.keptDrafts || []).length; }
  var introFromWriting = false;
  function setIntroButton(back) {
    introFromWriting = back;
    $('start-label').textContent = back ? 'Back to writing' : 'Start';
    $('start-icon').toggleAttribute('hidden', back); $('back-icon').toggleAttribute('hidden', !back);   // SVG has no .hidden property: the attribute
  }
  $('start-btn').addEventListener('click', function () { go('write', introFromWriting ? 'how-btn' : 'prompt'); });
  $('how-btn').addEventListener('click', function () { setIntroButton(true); go('intro', 'intro-title'); });
  if (showIntroFirst()) { setIntroButton(false); $('write-screen').hidden = true; $('intro-screen').hidden = false; }

  // (the answer box and the edit boxes), as in the local app.
  function grow(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 4 + 'px'; }
  document.addEventListener('input', function (e) { if (e.target.tagName === 'TEXTAREA') grow(e.target); });
  window.addEventListener('resize', function () { Array.prototype.forEach.call(document.querySelectorAll('textarea'), grow); });
  new MutationObserver(function () { Array.prototype.forEach.call(document.querySelectorAll('textarea'), function (t) { if (t.offsetParent) grow(t); }); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  grow($('answer'));
})();
