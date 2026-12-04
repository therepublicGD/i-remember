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
  var seen = null;   // this device's copy as this tab last read or wrote it: anything else there was written by another tab
  var KEPT_MAX = 32000;   // characters of kept-aside words in the saved copy (the online document is limited to 256 KB)
  var OVER = KEY + '-kept-aside';   // kept-aside words past KEPT_MAX: this device only, shown in the same panel
  var TABS = KEY + '-tabs';   // the screens open on this device just now: {id: last time it said so}
  // QA round 3: this screen's (tab's) id survives its own reload (sessionStorage), so an edit it left open reopens there.
  // A new tab, or a copy of this tab while it is still open, gets an id of its own.
  // screens never share one (a copied tab copies sessionStorage). The ids this tab held before (sessionStorage, kept
  // through its own reload) are asked about at once on a BroadcastChannel: if no open screen answers "that is me", the
  // id was this tab before its reload, and an edit it left open reopens here (adoptEdits). If one answers, this tab is a
  // copy: that screen's edit stays its own, and its words are kept aside here as for any other screen.
  var TAB = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  var startedAt = new Date().toISOString();   // when this page opened
  var undecided = {}, adopted = {};   // earlier ids of this tab: not yet asked about / answered by nobody (this tab's own)
  (function () {
    var ids = [];
    try { ids = JSON.parse(sessionStorage.getItem(KEY + '-tab-ids') || '[]') || []; } catch (e) {}
    ids.forEach(function (id) { if (typeof id === 'string') undecided[id] = true; });
    try { sessionStorage.setItem(KEY + '-tab-ids', JSON.stringify(ids.concat([TAB]).slice(-10))); } catch (e) {}
    try { var t = JSON.parse(localStorage.getItem(TABS) || '{}') || {}; t[TAB] = Date.now(); localStorage.setItem(TABS, JSON.stringify(t)); } catch (e) {}
  })();
  var chan = null;
  try { chan = new BroadcastChannel(KEY + '-screens'); } catch (e) {}
  if (chan) chan.onmessage = function (e) {
    var d = e.data || {};
    if (d.ask && d.ask.indexOf(TAB) >= 0) chan.postMessage({ have: TAB });   // "that is me": the asker is a copy of this tab
    if (d.have && undecided[d.have]) delete undecided[d.have];             // that id is another open screen's
    if (d.gone) screenClosed(d.gone);                                        // a screen closed (QA round 5)
  };
  // QA round 5: when another screen whose words this tab holds in mind (pending) closes, they are kept aside and saved at
  // once, so they show in this tab's panel without waiting for her next save. Web Locks say so when the screen's lock is
  // let go (a closed or reloaded page); otherwise the closing page's own message does (pagehide, above).
  var watched = {};
  function watchScreen(id) {
    if (!LOCKS || !id || id === TAB || watched[id] || undecided[id] || adopted[id]) return;   // never this tab's own earlier ids
    watched[id] = true;
    try { LOCKS.request(KEY + '-screen-' + id, function () { screenClosed(id); }).catch(function () {}); } catch (e) {}
  }
  function screenClosed(id) {
    if (!id || id === TAB || !document.defaultView) return;   // not from a page that is itself gone
    try { var t = JSON.parse(localStorage.getItem(TABS) || '{}') || {}; if (t[id]) { delete t[id]; localStorage.setItem(TABS, JSON.stringify(t)); } } catch (e) {}
    if (pending[id] && (pending[id].edits.length || pending[id].text !== state.draft)) { save(true); return; }   // save() keeps them aside
    showKept();
  }
  // Each open screen holds a Web Lock named after its id for as long as it is open (the browser lets it go when the page
  // closes or reloads, and keeps it while the page sleeps in the background). So the browser itself can say whether an
  // earlier id of this tab is still open somewhere: held means this tab is a copy; free means it was this tab.
  var LOCKS = (function () { try { return navigator.locks && typeof navigator.locks.request === 'function' && typeof navigator.locks.query === 'function' ? navigator.locks : null; } catch (e) { return null; } })();
  if (LOCKS) { try { LOCKS.request(KEY + '-screen-' + TAB, function () { return new Promise(function () {}); }).catch(function () {}); } catch (e) {} }
  function decideEarlierIds(held) {
    Object.keys(undecided).forEach(function (id) { if (!held[id]) adopted[id] = true; });
    var was = undecided;
    undecided = {};
    Object.keys(was).forEach(function (id) { if (held[id]) watchScreen(id); });   // the screen this tab is a copy of
    claimEdits(state);   // adopts this tab's own edits, puts any other screen's in the panel
    refreshSoon();
  }
  function askAboutEarlierIds() {
    var ids = Object.keys(undecided);
    if (!ids.length) return;
    if (LOCKS) {
      Promise.resolve().then(function () { return LOCKS.query(); }).then(function (q) {
        var held = {};
        (q.held || []).concat(q.pending || []).forEach(function (l) { var n = String(l.name || ''); if (n.indexOf(KEY + '-screen-') === 0) held[n.slice((KEY + '-screen-').length)] = true; });
        decideEarlierIds(held);
      }, askOnChannel);
      return;
    }
    askOnChannel();
  }
  // no Web Locks in this browser: ask the open screens on a BroadcastChannel instead
  function askOnChannel() {
    var ids = Object.keys(undecided);
    if (!chan) {   // QA round 5: no BroadcastChannel either (older browsers): ask through this device's storage instead
      try { localStorage.setItem(KEY + '-ask', JSON.stringify({ ids: ids, by: TAB, n: Math.random() })); }
      catch (e) { var all = {}; ids.forEach(function (id) { all[id] = true; }); decideEarlierIds(all); return; }   // cannot ask: their edits go to the panel
    } else chan.postMessage({ ask: ids });
    setTimeout(function () { var held = {}; ids.forEach(function (id) { if (!undecided[id]) held[id] = true; }); decideEarlierIds(held); }, 300);
  }


  // ---------- this device's copy (localStorage may be missing or throw: every use is guarded) ----------
  function readCache() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { return {}; }
    seen = raw;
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
  claimEdits(state);   // an edit left open elsewhere is not reopened here
  askAboutEarlierIds();   // one left open by this tab before its reload is (QA round 4)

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
      updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : '',
      // TWO TABS (3 Dec): unsaved words from another screen (tab or device) that this screen wrote over, kept aside
      // [{text, at, from}], at most one per screen (its newest words). Shown at the top of the writing page (kept-aside-brief.md)
      // and never thrown away while the words are found nowhere else ("never delete fully").
      keptDrafts: Array.isArray(s.keptDrafts) ? s.keptDrafts.filter(function (k) { return k && typeof k.text === 'string'; })
        .map(function (k) { return { text: k.text, at: typeof k.at === 'string' ? k.at : '', from: typeof k.from === 'string' && k.from ? k.from : 'other' }; }) : [],
      from: typeof s.from === 'string' ? s.from : ''   // the screen that last wrote this copy (its draft is that screen's box)
    };
  }
  function plain(s) { return JSON.parse(JSON.stringify(s)); }   // a clean copy for writing (no undefined, no shared objects)

  // TWO TABS (the QA tester's bug, 3 Dec): with two tabs open, each used to write its whole copy over the other's, so a
  // memory saved in one tab was lost when she typed in the other. Now another tab's copy is always joined in first.
  function writeCache() {
    catchUp();
    stashOther();
    state.from = TAB;
    try { var text = JSON.stringify({ uid: cacheUid, dirty: dirty, state: state, online: lastOnline }); localStorage.setItem(KEY, text); seen = text; } catch (e) { storageTrouble(); }   // ITCH: say so on screen
  }
  // ITCH: whether this browser keeps what the page stores (blocked in some browsers' itch.io frames, or full). When it
  // does not, the line at the bottom says so and asks her to save a copy; the words stay on screen meanwhile.
  var storageOk = (function () {
    try { localStorage.setItem(KEY + '-check', '1'); var ok = localStorage.getItem(KEY + '-check') === '1'; localStorage.removeItem(KEY + '-check'); return ok; } catch (e) { return false; }
  })();
  function storageTrouble() { storageOk = false; var k = document.getElementById('keep-note'); if (k) k.textContent = NOT_KEPT; }
  // If another tab has written this device's copy since this tab last looked, join its copy into this tab's (nothing of
  // either is lost). Returns true when this tab's copy changed.
  function catchUp() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { return false; }
    if (!raw || raw === seen) return false;
    seen = raw;
    var c = null;
    try { c = JSON.parse(raw); } catch (e) {}
    if (!c || typeof c !== 'object') { try { localStorage.setItem(KEY + '-unreadable-' + Date.now(), raw); } catch (e) {} return false; }
    // someone else's words (another person signed in): kept under their own name, never joined or written over
    if (c.uid && cacheUid && c.uid !== cacheUid) { try { localStorage.setItem(KEY + '-other-' + Date.now(), raw); } catch (e) {} return false; }
    return joinOther(tidy(c.state), !!c.dirty);
  }
  // the other tab saved: this tab's screen learns of it at once (what she is typing here is left alone)
  window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) { catchUp(); putBackMissing(); } });
  // OLD TAB (3 Dec): a tab still running the page from before the two-tabs fix writes its whole copy over this device's,
  // without joining. If the copy now stored lacks a memory this tab holds (book or bin), this tab writes the joined copy
  // back at once, so that memory is stored again even if this tab is closed next. Two tabs with the fix never need it
  // (each joins before it writes), so they do not answer each other in a loop. Nothing is written when the stored copy
  // is gone or unreadable (a browser cleared on purpose is not filled again by this).
  function putBackMissing() {
    var c = null;
    try { c = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return; }
    if (!c || typeof c !== 'object' || (c.uid && cacheUid && c.uid !== cacheUid)) return;
    var s = tidy(c.state), there = {};
    s.memories.concat(s.bin).forEach(function (m) { there[keyOf(m)] = true; });
    if (state.memories.concat(state.bin).some(function (m) { return !there[keyOf(m)]; })) writeCache();
  }

  // Join another tab's (or device's) copy into this tab's with merge(), as on load. What is on this tab's screen stays
  // this tab's own: the words in the box, the short memory being added to, the line, and an edit that is open here.
  // The other screen's box words are noted (pending) and kept aside only when this tab writes over them (stashOther).
  var pending = {};   // from -> {text, at, edits: [{key, text}]}: the newest box words and open edits of each other screen
  // QA round 4: the copy this tab opened with was written by another screen (perhaps still open, as when a tab is copied):
  // the words in its box are that screen's too, so if this tab writes other words over them they are kept aside
  if (state.from && state.from !== TAB) pending[state.from] = { text: state.draft, at: state.updatedAt, edits: [] };
  if (state.from && !undecided[state.from]) watchScreen(state.from);   // not an earlier id of this tab: asked about below
  function joinOther(other, otherDirty) {
    var mine = state, before = JSON.stringify(mine);
    var from = other.from || 'other';
    // an id taken for this tab's own earlier one that writes now is another open screen after all (its answer came late)
    if (adopted[from] && String(other.updatedAt) > startedAt) delete adopted[from];
    watchScreen(from);
    if (from !== TAB) {
      state.keptDrafts = state.keptDrafts.filter(function (k) {
        var src = k.from.split('#')[0];
        return src !== from || String(k.at) >= String(other.updatedAt);
      });
      pending[from] = { text: other.draft, at: other.updatedAt, edits: [] };
      other.memories.concat(other.bin).forEach(function (m) { if (typeof m.editDraft === 'string') pending[from].edits.push({ key: keyOf(m), text: m.editDraft }); });
    }
    var next = merge(other, mine, true);
    next.draft = mine.draft; next.adding = mine.adding; next.addingBase = mine.addingBase;
    if (mine.current) next.current = mine.current;
    if (mine.updatedAt > next.updatedAt) next.updatedAt = mine.updatedAt;
    next.from = TAB;
    // words this tab's own box once had, kept aside by another tab: this box (or its own later write) now has them
    next.keptDrafts = next.keptDrafts.filter(function (k) { return k.from !== TAB && k.from.indexOf(TAB + '#') !== 0; });
    keepObjects(next, mine);
    // QA round 2 (3 Dec): a memory another screen moved to the bin while an edit of it was open here: the delete stands
    // (Undo there still works). The edit here closes; words typed in it that differ from the memory go to the kept-aside panel.
    var closed = false;
    next.bin.forEach(function (m) {
      if (typeof m.editDraft !== 'string' || mine.memories.indexOf(m) < 0) return;
      if (m.editDraft.trim() && m.editDraft !== m.text) keepAside(next, m.editDraft, new Date().toISOString(), 'closed-' + TAB + '#' + keyOf(m));
      delete m.editDraft; delete m.editBy; closed = true;
    });
    pruneKept(next);
    state = next;
    if (otherDirty) dirty = true;
    var changed = JSON.stringify(state) !== before;
    if (changed) refreshSoon();
    if (closed) setTimeout(function () { save(true); }, 0);
    return changed;
  }
  // Before this tab writes: another screen's box words (and open edits) that this write would put out of reach are kept
  // aside, one entry per screen, its newest words replacing its older ones
  function stashOther() {
    Object.keys(pending).forEach(function (from) {
      var p = pending[from];
      if (adopted[from]) { delete pending[from]; return; }   // this tab itself before its reload: words it rubbed out are not kept
      p.edits.forEach(function (e) {
        var m = state.memories.concat(state.bin).filter(function (x) { return keyOf(x) === e.key; })[0];
        if (!m || (e.text !== m.text && e.text !== m.editDraft)) keepAside(state, e.text, p.at, from + '#' + e.key);
      });
      p.edits = [];
      if (p.text === state.draft) return;   // still the same words in this box: kept in mind until they are written over
      keepAside(state, p.text, p.at, from);
      delete pending[from];
    });
    pruneKept(state);
  }
  // merge() works on copies; this puts the joined words back into this tab's own memory objects, so the buttons on screen
  // (Edit, Delete, Undo, Put back) still reach the memory they were made for
  function keepObjects(next, mine) {
    var old = {};
    mine.memories.concat(mine.bin).forEach(function (m) { old[keyOf(m)] = m; });
    function same(n) {
      var o = old[keyOf(n)];
      if (!o) { delete n.editDraft; delete n.editBy; return n; }   // new from the other tab: an edit open there is not opened here (kept aside)
      var ed = o.editDraft, eb = o.editBy;
      Object.keys(o).forEach(function (k) { delete o[k]; });
      Object.keys(n).forEach(function (k) { o[k] = n[k]; });
      if (typeof ed === 'string') { o.editDraft = ed; o.editBy = eb; } else { delete o.editDraft; delete o.editBy; }
      return o;
    }
    next.memories = next.memories.map(same);
    next.bin = next.bin.map(same);
  }
  // one entry per screen: its newest words replace its older ones (QA, 3 Dec: a copy per typo fix grew without limit)
  function keepAside(s, text, at, from) {
    text = String(text || ''); at = at || new Date().toISOString(); from = from || 'other';
    if (!text.trim()) return;
    for (var i = 0; i < s.keptDrafts.length; i++) {
      if (s.keptDrafts[i].from !== from) continue;
      if (String(s.keptDrafts[i].at) > String(at)) return;   // already holds newer words from that screen
      s.keptDrafts.splice(i, 1);
      break;
    }
    s.keptDrafts.push({ text: text, at: at, from: from });
  }
  // words kept aside are only let go when the same words are still in the book, the bin, an earlier wording, the box,
  // an open edit, or another kept-aside piece (the newer, or longer, one stays)
  // Words kept aside past KEPT_MAX characters live in this device's own store (OVER) and show in the same panel; when room
  // frees up in the saved copy they move back into it (QA round 2: no set may ever be out of reach).
  function readOver() {
    try {
      var a = JSON.parse(localStorage.getItem(OVER) || '[]');
      return (Array.isArray(a) ? a : []).filter(function (k) { return k && typeof k.text === 'string'; })
        .map(function (k) { return { text: k.text, at: typeof k.at === 'string' ? k.at : '', from: typeof k.from === 'string' && k.from ? k.from : 'other' }; });
    } catch (e) { return []; }
  }
  function writeOver(list) {
    try { if (list.length) localStorage.setItem(OVER, JSON.stringify(list)); else localStorage.removeItem(OVER); return true; } catch (e) { return false; }
  }
  function sameKept(a, b) { return a.from === b.from && a.text === b.text; }
  function pruneKept(s) {
    var here = [s.draft];
    s.memories.concat(s.bin).forEach(function (m) {
      here.push(m.text);
      (m.versions || []).forEach(function (v) { here.push(v.text); });
      if (typeof m.editDraft === 'string') here.push(m.editDraft);
    });
    here = here.join('\u0000');
    var over = readOver();
    var kept = s.keptDrafts.concat(over.filter(function (o) { return !s.keptDrafts.some(function (k) { return sameKept(k, o); }); }));
    kept = kept.filter(function (k, i) {
      var t = k.text.trim();
      if (!t || here.indexOf(t) >= 0) return false;
      return !kept.some(function (o, j) {
        if (j === i) return false;
        if (o.from === k.from && (String(o.at) > String(k.at) || (o.at === k.at && j < i))) return true;   // newer words from that screen
        if (o.text.indexOf(t) < 0) return false;
        var ot = o.text.trim();
        return ot.length > t.length || (ot === t && (String(o.at) > String(k.at) || (o.at === k.at && j < i)));
      });
    });
    // the newest pieces go in the saved copy while there is room; the rest stay on this device, never thrown away
    var size = 0, keep = [], spill = [];
    kept.slice().sort(function (a, b) { return String(a.at) < String(b.at) ? 1 : -1; }).forEach(function (k) {
      size += k.text.length;
      (size > KEPT_MAX ? spill : keep).push(k);
    });
    if (!spill.length && !over.length) { s.keptDrafts = kept; return; }
    if (!writeOver(spill)) { s.keptDrafts = kept; return; }   // cannot keep them on the device: all stay in the saved copy
    s.keptDrafts = kept.filter(function (k) { return keep.indexOf(k) >= 0; });
  }
  // a piece taken out of the panel (put in the box or the bin), wherever it was kept
  function removeKept(k) {
    var i = state.keptDrafts.indexOf(k);
    if (i >= 0) { state.keptDrafts.splice(i, 1); return; }
    writeOver(readOver().filter(function (o) { return !sameKept(o, k); }));
  }
  // an edit left open by another screen (or by this one before a reload) is not opened here (QA round 2): words typed in
  // it that differ from the memory go to the kept-aside panel
  function claimEdits(s) {
    s.memories.concat(s.bin).forEach(function (m) {
      if (typeof m.editDraft !== 'string' || m.editBy === TAB) return;
      if (undecided[m.editBy]) return;   // not yet known whether that was this tab before a reload
      if (adopted[m.editBy]) { m.editBy = TAB; return; }   // this tab's own edit, from before its reload: it reopens
      if (m.editDraft.trim() && m.editDraft !== m.text) keepAside(s, m.editDraft, s.updatedAt, (m.editBy || 'other') + '#' + keyOf(m));
      delete m.editDraft; delete m.editBy;
    });
    pruneKept(s);
  }
  // after a join, show the joined copy on whichever screen is open, keeping the cursor where it was
  var refreshTimer = null;
  var lastFocus = null;   // what she was last in on this page (it may have lost focus to another window meanwhile)
  document.addEventListener('focusin', function (e) { lastFocus = e.target; });
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      if (lastDeleted && state.bin.indexOf(lastDeleted.memory) < 0) lastDeleted = null;   // put back in the other tab
      var a = document.activeElement, away = false;
      if ((!a || a === document.body) && lastFocus && document.body.contains(lastFocus)) { a = lastFocus; away = true; }   // focus is in another window
      var id = a && a.id, s0 = a && a.selectionStart, s1 = a && a.selectionEnd;
      refresh();
      var b = id && $(id);
      if (b && !away && document.activeElement !== b) { b.focus(); try { if (typeof s0 === 'number') b.setSelectionRange(s0, s1); } catch (e) {} }
      else if (!b && a && a !== document.body && !document.body.contains(a)) {
        // what she was in has gone (QA round 3: an edit closed by a delete on another screen): the screen's first button
        var f = !$('preview-screen').hidden ? $('back-btn') : !$('bin-screen').hidden ? $('bin-back-btn') : $('answer');
        if (f) f.focus();
      }
    }, 0);
  }

  // Every change goes through save(): the device copy at once, the database after a pause (typing) or at once (buttons).
  function save(now) {
    if (!document.defaultView) return;   // a page already closed (its last callbacks may still run) writes nothing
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
  var KEPT_HERE = 'Your memories are kept only on this phone or computer, in this browser. Export your book now and then to keep them safe.';
  var NOT_KEPT = 'Your memories are not being kept here. Export your book before you close this page.';
  var NOT_SAVED = 'Not saved online yet. Your words are kept on this device.';
  // stand-in for the UX writer: shown when the saved memories take more than 10 seconds to arrive
  var NOT_REACHED = 'Your saved memories cannot be reached yet. Your words are kept on this device.';

  function scheduleRemote(ms) {
    if (!ref) return;
    clearTimeout(timer);
    timer = setTimeout(function () { if (loaded) writeRemote(); else loadRemote(); }, ms);
  }

  var lastOnline = cache.online || null;   // the online copy's updatedAt as this tab (or this device) last read or wrote it
  var cacheOnline = lastOnline;   // the same, as this device's copy recorded it when this tab opened
  function writeRemote() {
    if (!ref || !loaded) return;
    if (writing) { again = true; return; }        // one write at a time per document
    writing = true;
    var sent = null;
    // TWO TABS / TWO DEVICES (3 Dec): read the online copy first; if another tab or device has saved since, join its copy
    // in (as on load) so its memories, deletions and edits are not written over
    Promise.resolve().then(function () { return ref.get(); }).then(function (snap) {
      var remote = (snap && snap.exists) ? tidy(snap.data()) : null;
      if (remote && remote.updatedAt !== lastOnline) { joinOther(remote, false); writeCache(); }
      sent = plain(state);
      return ref.set(sent);
    }).then(function () {
      lastOnline = sent.updatedAt;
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
  function merge(remote, local, localDirty, keepLoser) {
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
      // TWO TABS (3 Dec): a memory moved to the bin, or put back, in one copy: the later move stands, whichever copy is newer
      var wInBin = win.bin.indexOf(w) >= 0;
      if (wInBin !== toBin && String((toBin ? m.deletedAt : m.restoredAt) || '') > String((wInBin ? w.deletedAt : w.restoredAt) || '')) {
        var from = wInBin ? win.bin : win.memories;
        from.splice(from.indexOf(w), 1);
        if (toBin) { w.deletedAt = m.deletedAt; win.bin.push(w); }
        else { delete w.deletedAt; w.restoredAt = m.restoredAt; insertInOrder(win.memories, w); }
      }
      // TWO TABS (3 Dec): the copy edited last gives the memory's words; the other wording is kept as an earlier one
      if (m.text !== w.text && String(m.editedAt || '') > String(w.editedAt || '')) {
        var was = w.text;
        w.text = m.text; w.editedAt = m.editedAt;
        w.versions = w.versions || [];
        if (!w.versions.some(function (v) { return v.text === was; })) w.versions.push({ text: was, until: m.editedAt });
      }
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
    } else if (keepLoser && lose.draft !== win.draft) keepAside(win, lose.draft, lose.updatedAt, lose.from && lose.from !== TAB ? lose.from : 'before-' + (lose.updatedAt || 'load'));   // TWO DEVICES (3 Dec): on load, the older box's words are kept aside, not dropped
    lose.keptDrafts.forEach(function (k) { keepAside(win, k.text, k.at, k.from); });
    pruneKept(win);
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
      lastOnline = remote ? remote.updatedAt : null;
      var had = JSON.stringify(remote);
      // QA round 4: when this device's copy is the newer one, the online copy's words in the box are kept aside only if
      // another device saved them since this device last saw the online copy; words she rubbed out here are not "kept safe"
      // QA round 5: with no record of the online copy this device last saw (a copy saved before that record existed), the
      // online words are kept aside, never treated as rubbed out
      var keepOld = !(remote && dirty && state.updatedAt > remote.updatedAt) || !cacheOnline || remote.updatedAt !== cacheOnline;
      if (remote && keepOld && remote.from && remote.from !== TAB && !pending[remote.from]) pending[remote.from] = { text: remote.draft, at: remote.updatedAt, edits: [] };
      var next = merge(remote, state, dirty, keepOld);
      claimEdits(next);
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
  // CARE RULE (UX writer, 4 Dec): after a care line (care-lines.js), the next line is never another care line
  var care = {};
  (window.CARE_LINES || []).forEach(function (t) { care[t] = true; });
  function pickPrompt(notThis, s) {
    s = s || state;
    var used = {};
    s.memories.forEach(function (m) { used[m.prompt] = true; });
    var afterCare = care[notThis];
    var fits = function (p) { return p.text !== notThis && !(afterCare && care[p.text]); };
    var left = all.filter(function (p) { return !used[p.text] && fits(p); });
    if (!left.length) left = all.filter(fits);
    if (!left.length) left = all;
    return left[Math.floor(Math.random() * left.length)] || null;
  }

  // The newer lines (prompts-more.js, 2,949 of them) arrive quietly once the page has opened, so the first line waits only
  // for the 900 in prompts.js. They join the same list, so pickPrompt offers them from the next press on. Nothing saved
  // needs them: a memory keeps its line's own words, and the line on screen is saved whole. If the fetch fails, the 900
  // stay. A line the list already has (an older, cached prompts.js held all 3,849) is not added twice.
  function addMoreLines() {
    var s = document.createElement('script');
    s.src = 'prompts-more.js';
    s.onload = function () {
      var have = {};
      all.forEach(function (p) { have[p.text] = true; });
      (window.MORE_PROMPTS || []).forEach(function (p) { if (!have[p.text]) all.push(p); });
    };
    document.head.appendChild(s);
  }
  function whenOpened(fn) {
    if (document.readyState === 'complete') fn();
    else window.addEventListener('load', fn);
  }
  whenOpened(addMoreLines);

  function show() {
    var p = state.current;
    $('age').textContent = p ? p.age : '';
    showLine(p ? p.text : 'Something went wrong. Reload the page to get a line.');
    var n = state.memories.length;
    $('count').textContent = n === 0 ? '' : (n === 1 ? '1 memory written' : n + ' memories written');
    showKept();
  }

  // Words kept aside from another screen show at the top of the writing page, oldest first, one set at a time, until she
  // puts them in the box or the bin. Words kept aside from a screen still open on this device are not shown: they are
  // still in that screen's own box (each open screen notes itself in TABS every 10 seconds; 30 seconds silent = closed).
  function beat(gone) {
    try {
      var t = JSON.parse(localStorage.getItem(TABS) || '{}') || {}, now = Date.now();
      Object.keys(t).forEach(function (k) { if (now - t[k] > 600000) delete t[k]; });
      if (gone) delete t[TAB]; else t[TAB] = now;
      localStorage.setItem(TABS, JSON.stringify(t));
    } catch (e) {}
  }
  function openScreens() {
    var t = {}, live = {}, now = Date.now();
    try { t = JSON.parse(localStorage.getItem(TABS) || '{}') || {}; } catch (e) {}
    Object.keys(t).forEach(function (k) { if (now - t[k] < 30000) live[k] = true; });
    return live;
  }
  beat();
  setInterval(function () { beat(); showKept(); }, 10000);
  window.addEventListener('pagehide', function () {
    beat(true);
    if (chan) { try { chan.postMessage({ gone: TAB }); } catch (e) {} }
    else { try { localStorage.setItem(KEY + '-gone', JSON.stringify({ gone: TAB, n: Math.random() })); } catch (e) {} }
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { beat(); showKept(); } });
  window.addEventListener('storage', function (e) {
    if (e.key === TABS) showKept();   // a screen opened or closed
    var d = null;
    try { d = e.newValue ? JSON.parse(e.newValue) : null; } catch (x) {}
    if (!d) return;
    // the same questions and answers as on the BroadcastChannel, for browsers without one
    if (e.key === KEY + '-ask' && d.ids && d.ids.indexOf(TAB) >= 0) { try { localStorage.setItem(KEY + '-have', JSON.stringify({ have: TAB, to: d.by, n: Math.random() })); } catch (x) {} }
    if (e.key === KEY + '-have' && d.to === TAB && undecided[d.have]) delete undecided[d.have];
    if (e.key === KEY + '-gone' && d.gone) screenClosed(d.gone);
  });
  function shownKept() {
    var live = openScreens();
    // the saved copy's pieces and this device's own (past the limit), each once
    var all = state.keptDrafts.concat(readOver().filter(function (o) { return !state.keptDrafts.some(function (k) { return sameKept(k, o); }); }));
    return all.filter(function (k) { var src = k.from.split('#')[0]; return src !== TAB && !live[src]; });
  }
  function oldestKept() { return shownKept().sort(function (a, b) { return String(a.at) < String(b.at) ? -1 : 1; })[0] || null; }
  var keptShown = -1;   // how many sets were showing last time (-1: not drawn yet)
  function showKept() {
    var k = oldestKept(), n = shownKept().length;
    $('kept').hidden = !k;
    if (k) {
      $('kept-head').textContent = n > 1 ? 'Words kept safe for you (1 of ' + n + ')' : 'Words kept safe for you';
      var box = $('kept-text'); box.textContent = '';
      k.text.split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean)
        .forEach(function (t) { var p = document.createElement('p'); p.textContent = t; box.appendChild(p); });
    }
    if (keptShown >= 0 && n > keptShown && !$('write-screen').hidden) say('Some words from another screen were kept safe for you. They are at the top of the page.');
    keptShown = n;
  }
  function say(t) { $('sr-note').textContent = ''; setTimeout(function () { $('sr-note').textContent = t; }, 50); }
  // QA round 3: words kept from an edit of a memory (from "<screen>#<memory>") belong to that memory
  function editTarget(k) {
    var at = k.from.indexOf('#'); if (at < 0) return null;
    var key = k.from.slice(at + 1);
    return state.memories.concat(state.bin).filter(function (m) { return keyOf(m) === key; })[0] || null;
  }
  function inBinNote() {
    $('kept-note').textContent = 'In the bin. To get them back, tap View memories, then Bin.';
    showKept();
    if (shownKept().length) { $('kept').focus(); say('In the bin. There are more words kept safe at the top of the page.'); }
    else $('kept-note').focus();   // read aloud because it has focus
  }
  $('kept-box-btn').addEventListener('click', function () {
    var k = oldestKept(); if (!k) return;
    var target = editTarget(k), words = k.text.trim();
    if (target && state.memories.indexOf(target) >= 0) {
      // back into the edit box of that memory, on the PDF screen; Save there keeps the earlier wording, as Edit does
      var open = typeof target.editDraft === 'string' && target.editDraft.trim() && target.editDraft !== target.text;
      target.editDraft = open ? target.editDraft.replace(/\s+$/, '') + '\n\n' + words : words;
      target.editBy = TAB;
      removeKept(k);   // same tick as the edit: one save holds both
      save(true);
      $('kept-note').textContent = '';
      var i = state.memories.indexOf(target);
      go('preview', 'back-btn');
      var e = $('edit-' + i); if (e) { e.focus(); e.setSelectionRange(e.value.length, e.value.length); }
      return;
    }
    if (target) {   // that memory is in the bin: the words become its newest wording there (Put back brings both)
      addTo(target, words);
      removeKept(k);
      save(true);
      updateBinButton();
      inBinNote();
      return;
    }
    var ta = $('answer'), v = ta.value.replace(/\s+$/, '');
    ta.value = v + (v ? '\n\n' : '') + k.text.trim();
    state.draft = ta.value;
    removeKept(k);   // same tick as the draft: one save holds both
    save(true);
    grow(ta);
    if (!$('nudge').hidden) setNudge(false);   // the same as typing on after a short save (Save memory returns)
    $('kept-note').textContent = '';
    showKept();
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    say('The words are in the box.' + (shownKept().length ? ' There are more words kept safe at the top of the page.' : ''));
  });
  $('kept-bin-btn').addEventListener('click', function () {
    var k = oldestKept(); if (!k) return;
    var now = new Date().toISOString(), target = editTarget(k);
    var entry = { age: target ? target.age : '', prompt: target ? target.prompt : '', text: k.text.trim(), at: now, deletedAt: now };
    if (target) entry.editOf = keyOf(target);   // Put back makes these words that memory's newest wording, not a second memory
    state.bin.push(entry);
    removeKept(k);   // same tick as the bin entry: one save holds both
    save(true);
    updateBinButton();
    inBinNote();
  });
  // the line, with its opening words "I remember" in italic (direction A); the words themselves are not changed
  function showLine(text) {
    var el = $('prompt'), m = /^I remember\b/.exec(text);
    el.textContent = '';
    if (!m) { el.textContent = text; return; }
    var lab = document.createElement('span'); lab.className = 'line-label'; lab.textContent = 'To help you remember:';
    el.appendChild(lab); el.appendChild(document.createTextNode(' '));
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
    $('kept-note').textContent = '';   // KEPT ASIDE: the quiet line goes on Save memory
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
    $('kept-note').textContent = '';   // KEPT ASIDE: the quiet line goes on Choose another line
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
    var target = m.editOf ? state.memories.concat(state.bin).filter(function (x) { return x !== m && keyOf(x) === m.editOf; })[0] : null;
    if (target) {   // words kept from an edit of a memory: they become its newest wording, its earlier wording kept
      state.bin.splice(b, 1);
      addTo(target, m.text);
      if (state.bin.indexOf(target) >= 0) return putBack(target);
      save(true);
      show();
      return state.memories.indexOf(target);
    }
    var i = 0;
    while (i < state.memories.length && !(String(state.memories[i].at) > String(m.at))) i++;
    state.memories.splice(i, 0, m);
    state.bin.splice(b, 1);
    delete m.deletedAt;   // back in the book, so no longer deleted (its words and every other field are untouched)
    m.restoredAt = new Date().toISOString();   // TWO TABS (3 Dec): so a tab that still has it in the bin learns it was put back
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
    m.editBy = TAB;   // the open edit belongs to this tab only (QA round 2)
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
    delete m.editDraft; delete m.editBy;
    save(true);
    buildBook();
    var b = $('editbtn-' + i); if (b) b.focus();
  }
  function cancelEdit(m, i) {
    delete m.editDraft; delete m.editBy;   // the saved words were never changed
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
      var m = it.m, editing = typeof m.editDraft === 'string' && m.editBy === TAB;   // only an edit opened in this tab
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
        ta.addEventListener('input', function () { m.editDraft = ta.value; m.editBy = TAB; save(false); });   // the edit is saved as it is typed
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

  // The PDF maker (364 KB) is not part of the page's opening, so it no longer slows the first screen. It is fetched
  // quietly a moment after the page has opened, so the PDF still works if the signal goes later (a train, a tunnel),
  // and on a press if that failed. One fetch at a time; after a failure the next press tries again.
  var pdfLibLoading = null;
  function loadJsPdf() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve();
    return pdfLibLoading = pdfLibLoading || new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = 'lib/jspdf.umd.min.js';   // ITCH: the copy in the zip (was the cdnjs address)
      // "loaded" is not enough: a wifi sign-in page can answer in its place, so check the maker is really there
      s.onload = s.onerror = function () {
        if (window.jspdf && window.jspdf.jsPDF) return ok();
        s.remove(); pdfLibLoading = null; fail(new Error('pdf maker not loaded'));
      };
      document.head.appendChild(s);
    });
  }
  whenOpened(function () { setTimeout(function () { loadJsPdf().catch(function () {}); }, 1000); });

  $('pdf-btn').addEventListener('click', function () {
    var pn = $('pdf-note'), btn = this;
    if (btn.getAttribute('aria-busy')) return;   // a second press while the PDF maker is still arriving makes no second PDF
    pn.textContent = '';
    if (!downloads) return;
    if (!state.author.trim()) { $('author-error').hidden = false; $('author').focus(); return; }
    btn.setAttribute('aria-busy', 'true');
    loadJsPdf().then(makePdf).catch(function () { return null; }).then(function (blob) {
      btn.removeAttribute('aria-busy');
      if (!blob) { pn.textContent = 'The PDF is not ready yet. Please try again in a moment.'; return; }   // stand-in for the UX writer
      C.track('pdf-made', { memories: state.memories.length });   // ITCH
      // the person may say no to the download, which is fine; it may follow the press by the time the maker took to arrive
      return Promise.resolve().then(function () { return downloads.save({ filename: fileName(), data: blob }); }).then(function (url) {
        if (typeof url === 'string') showOpenLink(pn, url);   // ITCH: in case the itch.io frame stops the download
      }).catch(function () {
        pn.textContent = 'The PDF was not saved. Press Download PDF to try again.';   // stand-in for the UX writer
      });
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
    out.push('Your book from I Remember, exported on ' + today + '. Keep this file somewhere safe. To get your memories back, open I Remember, press Open saved book, then choose this file.');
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
  var NOT_A_BOOK = 'That file is not an exported book. Nothing has changed. Choose the file with “exported book” in its name.';
  var EXPORTED = 'Book exported to your downloads. To carry on later, press Open saved book. To print, use Download PDF.';
  function copyName() { return 'I Remember - exported book ' + longDate(new Date()) + '.txt'; }
  function saidOnBottom(text) { var n = $('copy-note'); n.textContent = ''; setTimeout(function () { n.textContent = text; }, 50); }
  $('copy-btn').addEventListener('click', function () {
    try { localDownloads.save({ filename: copyName(), data: new Blob([copyText()], { type: 'text/plain;charset=utf-8' }) }); saidOnBottom(EXPORTED); } catch (e) {}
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
    if (!imp || !(imp.memories.length || imp.bin.length)) { saidOnBottom(NOT_A_BOOK); return false; }
    // MERGE (3 Dec): the copy is joined in as another screen's copy is (TWO TABS, joinOther): every memory of both is kept,
    // what is on this screen (the box, the short memory, the line, an open edit) stays as it is, and the copy's own unsaved
    // box words or open edits go to the kept-aside panel instead of being dropped.
    imp.from = 'copy' + Date.now().toString(36);
    var copyDraft = imp.draft;
    joinOther(imp, true);
    // an empty box here takes the copy's half-written words, as before the two-tabs fix (unless they are a memory already);
    // they are then this box's own words, so they are not also kept aside when she types on
    if (!state.draft.trim() && copyDraft.trim()) {
      if (!state.memories.concat(state.bin).some(function (m) { return m.text === copyDraft.trim(); })) { state.draft = copyDraft; state.adding = ''; state.addingBase = ''; }
      delete pending[imp.from];
    }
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
    r.onerror = function () { saidOnBottom(NOT_A_BOOK); };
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
    $('kept-note').textContent = '';   // KEPT ASIDE: the quiet line goes on leaving the writing screen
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
  function showIntroFirst() { return !state.memories.length && !state.bin.length && !String(state.draft || '').trim() && !(state.keptDrafts || []).length && !readOver().length; }   // MERGE: kept-aside words past the limit count too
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
