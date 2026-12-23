(function (root) {
  'use strict';

  var DB_NAME = 'paseka-pro-local';
  var DB_VERSION = 1;
  var SNAPSHOT_ID = 'current';
  var dbPromise = null;
  var writeQueue = Promise.resolve();
  var status = {
    available: false,
    ready: false,
    revision: 0,
    updatedAt: null,
    lastSavedAt: null,
    lastError: ''
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function validPayload(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function timeOf(value) {
    var n = value ? Date.parse(value) : 0;
    return isFinite(n) ? n : 0;
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    if (!root.indexedDB) {
      dbPromise = Promise.reject(new Error('IndexedDB недоступен'));
      return dbPromise;
    }

    dbPromise = new Promise(function (resolve, reject) {
      var request;
      try {
        request = root.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }

      request.onupgradeneeded = function (event) {
        var db = event.target.result;
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      request.onsuccess = function () {
        var db = request.result;
        db.onversionchange = function () {
          try { db.close(); } catch (error) {}
          dbPromise = null;
        };
        status.available = true;
        status.ready = true;
        resolve(db);
      };
      request.onerror = function () {
        status.available = false;
        reject(request.error || new Error('Не удалось открыть локальную базу'));
      };
      request.onblocked = function () {
        status.lastError = 'Открытие базы заблокировано другой вкладкой';
        reject(new Error(status.lastError));
      };
    });

    dbPromise.catch(function () {
      dbPromise = null;
    });
    return dbPromise;
  }

  function readCurrent() {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        var snapshotRequest;
        var metaRequest;
        var result = { snapshot: null, meta: null };
        try {
          tx = db.transaction(['snapshots', 'meta'], 'readonly');
          snapshotRequest = tx.objectStore('snapshots').get(SNAPSHOT_ID);
          metaRequest = tx.objectStore('meta').get('storage');
          snapshotRequest.onsuccess = function () { result.snapshot = snapshotRequest.result || null; };
          metaRequest.onsuccess = function () { result.meta = metaRequest.result || null; };
          tx.oncomplete = function () {
            if (result.meta && result.meta.revision) status.revision = result.meta.revision;
            if (result.snapshot) {
              status.updatedAt = result.snapshot.updatedAt || null;
              status.lastSavedAt = result.snapshot.savedAt || null;
            }
            resolve(result);
          };
          tx.onerror = function () { reject(tx.error || new Error('Не удалось прочитать локальную базу')); };
          tx.onabort = function () { reject(tx.error || new Error('Чтение локальной базы прервано')); };
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  function writeCurrent(payload, source) {
    var safePayload = clone(payload);
    var updatedAt = safePayload.updatedAt || new Date().toISOString();

    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        var envelope = null;
        try {
          tx = db.transaction(['snapshots', 'meta'], 'readwrite');
          var snapshots = tx.objectStore('snapshots');
          var meta = tx.objectStore('meta');
          var metaRequest = meta.get('storage');

          metaRequest.onsuccess = function () {
            var previous = metaRequest.result || {};
            var revision = (Number(previous.revision) || 0) + 1;
            var now = new Date().toISOString();
            envelope = {
              id: SNAPSHOT_ID,
              schemaVersion: 1,
              revision: revision,
              updatedAt: updatedAt,
              savedAt: now,
              source: source || 'application-save',
              payload: safePayload
            };
            snapshots.put(envelope);
            meta.put({
              key: 'storage',
              schemaVersion: 1,
              revision: revision,
              migratedFromPaseka5: previous.migratedFromPaseka5 === true || source === 'legacy-migration',
              lastSavedAt: now
            });
          };

          tx.oncomplete = function () {
            status.available = true;
            status.ready = true;
            status.revision = envelope ? envelope.revision : status.revision;
            status.updatedAt = updatedAt;
            status.lastSavedAt = envelope ? envelope.savedAt : new Date().toISOString();
            status.lastError = '';
            resolve(envelope);
          };
          tx.onerror = function () { reject(tx.error || new Error('Не удалось сохранить локальную базу')); };
          tx.onabort = function () { reject(tx.error || new Error('Сохранение локальной базы прервано')); };
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  function load(legacyPayload) {
    return readCurrent().then(function (stored) {
      var current = stored.snapshot;
      var hasLegacy = validPayload(legacyPayload);
      var hasCurrent = !!(current && validPayload(current.payload));

      if (!hasCurrent && hasLegacy) {
        return writeCurrent(legacyPayload, 'legacy-migration').then(function () {
          return { data: clone(legacyPayload), source: 'legacy-migration', available: true };
        });
      }

      if (!hasCurrent) {
        return { data: hasLegacy ? clone(legacyPayload) : null, source: hasLegacy ? 'legacy' : 'empty', available: true };
      }

      if (hasLegacy) {
        var legacyTime = timeOf(legacyPayload.updatedAt);
        var currentTime = timeOf(current.updatedAt);
        var legacyJson = '';
        var currentJson = '';
        try { legacyJson = JSON.stringify(legacyPayload); } catch (error) {}
        try { currentJson = JSON.stringify(current.payload); } catch (error) {}

        // localStorage is the synchronous write-ahead fallback. On equal timestamps,
        // prefer it when content differs so a just-saved edit is never rolled back.
        if (legacyTime > currentTime || (legacyTime === currentTime && legacyJson !== currentJson)) {
          return writeCurrent(legacyPayload, 'legacy-reconcile').then(function () {
            return { data: clone(legacyPayload), source: 'legacy', available: true };
          });
        }
      }

      return {
        data: clone(current.payload),
        source: 'indexeddb',
        available: true,
        revision: current.revision || 0
      };
    }).catch(function (error) {
      status.available = false;
      status.ready = false;
      status.lastError = error && error.message ? error.message : 'Локальная база недоступна';
      return {
        data: hasLegacyPayload(legacyPayload) ? clone(legacyPayload) : null,
        source: 'legacy-fallback',
        available: false,
        error: status.lastError
      };
    });
  }

  function hasLegacyPayload(value) {
    return validPayload(value);
  }

  function save(payload) {
    if (!validPayload(payload)) return Promise.reject(new Error('Некорректные данные для сохранения'));
    var snapshot;
    try { snapshot = clone(payload); } catch (error) { return Promise.reject(error); }

    var operation = writeQueue.then(function () {
      return writeCurrent(snapshot, 'application-save');
    });
    writeQueue = operation.catch(function (error) {
      status.lastError = error && error.message ? error.message : 'Ошибка записи';
    });
    return operation;
  }

  function flush() {
    return writeQueue;
  }

  function getStatus() {
    return {
      available: status.available,
      ready: status.ready,
      revision: status.revision,
      updatedAt: status.updatedAt,
      lastSavedAt: status.lastSavedAt,
      lastError: status.lastError
    };
  }

  root.PasekaProStorage = {
    load: load,
    save: save,
    flush: flush,
    getStatus: getStatus
  };
}(window));
