"use strict";
/* ============================================================
   STORAGE LAYER — Dec 20, 2026.
   localStorage caps out around 5 MB per origin (counted in
   UTF-16 in Chrome, so ~2.5M characters of JSON), and the
   workspace autosave alone reached 2,480,175 bytes with 459
   runs of history: autosave started failing with
   QuotaExceededError and there is no way to raise that cap.
   The large records (workspace autosave, library, workspaces
   registry, shares, sync state) therefore live in IndexedDB,
   whose quota is orders of magnitude larger, behind a
   synchronous in-memory cache: get() answers immediately from
   cache, set() updates the cache at once and queues the
   durable write in order. Small preferences stay in
   localStorage where they already are.

   Migration: on first load with existing localStorage data,
   the cache is seeded from localStorage (so init is instant
   and unchanged), then copied to IndexedDB, read back and
   verified byte-for-byte, and only then are the large
   localStorage copies removed to free the quota. The local
   copies are the backup until verification passes; if
   IndexedDB is unavailable or verification fails, everything
   stays on localStorage exactly as before (with history
   pruning as the pressure valve). A small marker key records
   the backend so later loads know to wait for IndexedDB
   before init instead of starting from starter defaults.
   ============================================================ */
var TLRMStore = (function () {
  var BIG_KEYS = [
    "app.workspace.autosave.v1",
    "app.library.v1",
    "app.workspaces.v1",
    "app.shares.v1",
    "app.sync.v1"
  ];
  var MARKER_KEY = "app.storage.v2";
  var DB_NAME = "tlrm-storage";
  var DB_STORE = "kv";

  var cache = {};          /* key -> string value (authoritative in-session) */
  var cacheSavedAt = {};   /* key -> ISO time of last durable write we know of */
  var backend = "local";   /* "local" until IndexedDB proves itself, then "idb" */
  var idb = null;
  var idbReady = false;
  var idbFailed = false;
  var writeQueue = Promise.resolve();
  var pendingWrites = 0;
  var lastError = "";
  var migratedAt = null;
  var usageEstimate = null; /* {usage, quota} from navigator.storage, when available */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsRemove(k) { try { localStorage.removeItem(k); } catch (e) { /* gone either way */ } }

  var marker = null;
  try { marker = JSON.parse(lsGet(MARKER_KEY) || "null"); } catch (e) { marker = null; }
  if (!marker || typeof marker !== "object") marker = null;

  /* Seed the cache synchronously from localStorage: pre-migration
     profiles (and the fallback path) init exactly as before. */
  var localSeeded = false;
  BIG_KEYS.forEach(function (k) {
    var v = lsGet(k);
    if (v !== null) { cache[k] = v; localSeeded = true; }
  });
  /* Backup keys from corrupt-copy preservation also count as
     large; they stay in localStorage (rare, user-visible) but
     are counted in usage. */

  /* Init must wait for IndexedDB only when a previous session
     migrated (marker says idb) and the large records are no
     longer in localStorage to seed from. */
  var needsAsyncLoad = !!(marker && marker.backend === "idb" && !localSeeded &&
    typeof indexedDB !== "undefined");

  function saveMarker() {
    marker = marker || {};
    marker.backend = backend;
    if (migratedAt) marker.migratedAt = migratedAt;
    lsSet(MARKER_KEY, JSON.stringify(marker));
  }

  function idbRequest(fn) {
    return new Promise(function (resolve, reject) {
      var tx, req;
      try {
        tx = idb.transaction(DB_STORE, fn.readOnly ? "readonly" : "readwrite");
        req = fn(tx.objectStore(DB_STORE));
      } catch (e) { reject(e); return; }
      tx.oncomplete = function () { resolve(req && req.result); };
      tx.onerror = function () { reject(tx.error || new Error("IndexedDB transaction failed")); };
      tx.onabort = function () { reject(tx.error || new Error("IndexedDB transaction aborted")); };
      if (req) req.onerror = function () { reject(req.error || new Error("IndexedDB request failed")); };
    });
  }
  function idbGetAll() {
    var read = function (store) { return store.getAll(); };
    read.readOnly = true;
    var keysRead = function (store) { return store.getAllKeys(); };
    keysRead.readOnly = true;
    return Promise.all([idbRequest(keysRead), idbRequest(read)]).then(function (parts) {
      var out = {};
      (parts[0] || []).forEach(function (k, i) { out[k] = parts[1][i]; });
      return out;
    });
  }
  function idbPut(key, value, savedAt) {
    return idbRequest(function (store) {
      return store.put({ v: 1, savedAt: savedAt, value: value }, key);
    });
  }
  function idbDelete(key) {
    return idbRequest(function (store) { return store.delete(key); });
  }

  /* Pure migration decision, exported for tests: given the
     localStorage-seeded cache, the IndexedDB contents
     (key -> {savedAt, value} envelope) and the marker, decide
     per key which copy wins and what must be written where.
     Rules: an emergency local copy (written on pagehide when
     a durable write was still queued) wins over an older
     IndexedDB envelope; otherwise, once migrated, IndexedDB
     wins; before migration, local wins and is copied over. */
  function planMigration(localCache, idbEntries, mk) {
    var plan = { use: {}, writeIdb: [], removeLocal: [], migrated: !!(mk && mk.backend === "idb") };
    var emergencyAt = mk && mk.emergencyAt ? mk.emergencyAt : null;
    BIG_KEYS.forEach(function (k) {
      var local = Object.prototype.hasOwnProperty.call(localCache, k) ? localCache[k] : null;
      var env = idbEntries && idbEntries[k] && typeof idbEntries[k].value === "string" ? idbEntries[k] : null;
      if (env && local !== null && emergencyAt && emergencyAt > (env.savedAt || "")) {
        plan.use[k] = local;
        plan.writeIdb.push(k);
      } else if (env && plan.migrated) {
        plan.use[k] = env.value;
        if (local !== null) plan.removeLocal.push(k);
      } else if (env && local === null) {
        plan.use[k] = env.value;
      } else if (local !== null) {
        plan.use[k] = local;
        if (!env || env.value !== local) plan.writeIdb.push(k);
        else plan.removeLocal.push(k);
      }
    });
    return plan;
  }

  function refreshUsageEstimate() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then(function (est) {
          usageEstimate = { usage: est.usage || 0, quota: est.quota || 0 };
          if (typeof renderStorageSettings === "function") renderStorageSettings();
        }).catch(function () { /* estimate is advisory only */ });
      }
    } catch (e) { /* advisory only */ }
  }

  var readyResolve;
  var ready = new Promise(function (resolve) { readyResolve = resolve; });
  var readyDone = false;
  function finishReady() {
    if (readyDone) return;
    readyDone = true;
    refreshUsageEstimate();
    readyResolve(backend);
    try { document.dispatchEvent(new CustomEvent("tlrm-storage-ready")); } catch (e) { /* older engines */ }
  }

  function openIdb() {
    if (typeof indexedDB === "undefined") { idbFailed = true; finishReady(); return; }
    var req;
    try { req = indexedDB.open(DB_NAME, 1); }
    catch (e) { idbFailed = true; finishReady(); return; }
    req.onupgradeneeded = function () {
      try { req.result.createObjectStore(DB_STORE); } catch (e) { /* exists */ }
    };
    req.onerror = function () { idbFailed = true; finishReady(); };
    req.onblocked = function () { /* another tab holds it; onsuccess may still fire */ };
    req.onsuccess = function () {
      idb = req.result;
      idbGetAll().then(function (entries) {
        var plan = planMigration(cache, entries, marker);
        Object.keys(plan.use).forEach(function (k) {
          cache[k] = plan.use[k];
          if (entries[k] && entries[k].savedAt) cacheSavedAt[k] = entries[k].savedAt;
        });
        backend = "idb";
        idbReady = true;
        /* Copy local winners over, verify by reading back, and
           only then drop the local copies (they are the backup
           until verification passes). */
        var nowIso = new Date().toISOString();
        var writtenVals = {};
        var writes = plan.writeIdb.map(function (k) {
          writtenVals[k] = cache[k];
          return idbPut(k, writtenVals[k], nowIso).then(function () { cacheSavedAt[k] = nowIso; });
        });
        return Promise.all(writes).then(function () {
          if (!plan.writeIdb.length) return null;
          return idbGetAll().then(function (after) {
            plan.writeIdb.forEach(function (k) {
              if (!after[k] || after[k].value !== writtenVals[k])
                throw new Error("migration verification failed for " + k);
            });
          });
        }).then(function () {
          if (plan.writeIdb.length || plan.removeLocal.length) {
            if (!migratedAt) migratedAt = nowIso;
            plan.writeIdb.concat(plan.removeLocal).forEach(function (k) { lsRemove(k); });
            if (marker && marker.emergencyAt) delete marker.emergencyAt;
          }
          saveMarker();
          finishReady();
        });
      }).catch(function (err) {
        /* IndexedDB misbehaving: stay on localStorage with the
           cache as seeded. Nothing was removed locally unless
           verification had already passed for that key. */
        lastError = err && err.message ? err.message : String(err);
        if (!idbReady) { backend = "local"; idbFailed = true; }
        finishReady();
      });
    };
  }
  openIdb();
  /* Never let a hung IndexedDB block init forever. */
  setTimeout(function () { if (!readyDone) { idbFailed = true; finishReady(); } }, 3000);

  function queueWrite(fn) {
    pendingWrites++;
    var p = writeQueue.then(fn, fn);
    writeQueue = p.then(function () { pendingWrites--; }, function () { pendingWrites--; });
    return p;
  }

  function get(key) {
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
    return lsGet(key);
  }
  /* Returns a Promise<boolean>: true once durably written.
     The cache updates synchronously either way, so readers in
     this session always see the newest value; a false result
     means the durable copy is stale and the caller must say
     so (and may prune + retry). */
  function set(key, value) {
    cache[key] = value;
    if (backend === "idb" || (!idbFailed && typeof indexedDB !== "undefined")) {
      var savedAt = new Date().toISOString();
      return queueWrite(function () {
        return ready.then(function () {
          if (backend !== "idb") throw new Error("indexeddb-unavailable");
          return idbPut(key, value, savedAt);
        }).then(function () {
          cacheSavedAt[key] = savedAt;
          lastError = "";
          return true;
        }).catch(function (err) {
          if (err && err.message === "indexeddb-unavailable") {
            /* Fell back to localStorage: write there instead. */
            if (lsSet(key, value)) { lastError = ""; return true; }
            lastError = "local storage is full";
            return false;
          }
          lastError = err && err.message ? err.message : String(err);
          return false;
        });
      });
    }
    if (lsSet(key, value)) { lastError = ""; return Promise.resolve(true); }
    lastError = "local storage is full";
    return Promise.resolve(false);
  }
  function remove(key) {
    delete cache[key];
    delete cacheSavedAt[key];
    lsRemove(key);
    if (backend === "idb" || (!idbFailed && typeof indexedDB !== "undefined")) {
      return queueWrite(function () {
        return ready.then(function () {
          if (backend !== "idb") return true;
          return idbDelete(key).then(function () { return true; });
        }).catch(function () { return false; });
      });
    }
    return Promise.resolve(true);
  }
  /* Page is going away with durable writes still queued: leave
     an emergency localStorage copy (compact values usually fit
     once history is pruned) stamped so the next load prefers
     it over the older IndexedDB envelope. */
  function emergencyFlush() {
    if (backend !== "idb" || pendingWrites === 0) return;
    var wrote = false;
    BIG_KEYS.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(cache, k) && lsSet(k, cache[k])) wrote = true;
    });
    if (wrote) {
      marker = marker || {};
      marker.backend = "idb";
      marker.emergencyAt = new Date().toISOString();
      lsSet(MARKER_KEY, JSON.stringify(marker));
    }
  }
  try {
    window.addEventListener("pagehide", emergencyFlush);
    window.addEventListener("beforeunload", emergencyFlush);
  } catch (e) { /* non-browser harness */ }

  function byteLen(s) {
    if (typeof s !== "string") return 0;
    if (window.TextEncoder) return new TextEncoder().encode(s).length;
    return s.length;
  }
  function usage() {
    var perKey = {}, total = 0;
    BIG_KEYS.forEach(function (k) {
      var v = get(k);
      perKey[k] = v ? byteLen(v) : 0;
      total += perKey[k];
    });
    var localTotal = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k !== null) localTotal += byteLen(k) + byteLen(localStorage.getItem(k) || "");
      }
    } catch (e) { /* unavailable */ }
    return {
      backend: backend, perKey: perKey, bigBytes: total,
      localBytes: localTotal, estimate: usageEstimate,
      pendingWrites: pendingWrites, lastError: lastError,
      migratedAt: migratedAt || (marker && marker.migratedAt) || null
    };
  }
  /* Test support: snapshot/restore the cache exactly (golden
     suite isolation) and force the local backend to simulate
     quota failure. Restore writes through the normal queue. */
  function snapshotCache() {
    var copy = {};
    Object.keys(cache).forEach(function (k) { copy[k] = cache[k]; });
    return copy;
  }
  function restoreCache(snap) {
    BIG_KEYS.forEach(function (k) {
      var inSnap = snap && Object.prototype.hasOwnProperty.call(snap, k);
      var inCache = Object.prototype.hasOwnProperty.call(cache, k);
      if (inSnap && (!inCache || cache[k] !== snap[k])) set(k, snap[k]);
      else if (!inSnap && inCache) remove(k);
    });
  }
  var forcedBackend = null;
  function _forceBackendForTest(b) {
    if (b === null) { if (forcedBackend !== null) backend = forcedBackend; forcedBackend = null; }
    else { if (forcedBackend === null) forcedBackend = backend; backend = b; }
  }

  return {
    BIG_KEYS: BIG_KEYS.slice(),
    get: get, set: set, remove: remove,
    ready: ready,
    needsAsyncLoad: needsAsyncLoad,
    isReady: function () { return readyDone; },
    backend: function () { return backend; },
    flush: function () { return writeQueue; },
    usage: usage,
    snapshotCache: snapshotCache,
    restoreCache: restoreCache,
    planMigration: planMigration,
    _forceBackendForTest: _forceBackendForTest
  };
})();
