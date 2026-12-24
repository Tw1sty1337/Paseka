(function (root) {
  'use strict';

  var DB_NAME = 'paseka-pro-local';
  var DB_VERSION = 2;
  var SNAPSHOT_ID = 'current';
  var COLLECTIONS = [
    'hives', 'inspections', 'sales', 'expenses', 'treatments',
    'tasks', 'winters', 'weighings', 'clients', 'honeyOut', 'queenEvents', 'stockItems', 'stockMoves', 'healthChecks', 'harvestBatches', 'packagingFormats', 'packagingRuns', 'packagingOuts', 'bloomRecords'
  ];
  var dbPromise = null;
  var writeQueue = Promise.resolve();
  var recoveryResetPending = false;
  var status = {
    available: false,
    ready: false,
    revision: 0,
    updatedAt: null,
    lastSavedAt: null,
    pendingOperations: 0,
    deviceId: null,
    lastError: '',
    recoveryRequired: false,
    recoverySnapshotQuarantined: false
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function validPayload(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function payloadChecksum(payload) {
    var serialized = JSON.stringify(payload);
    var first = 2166136261;
    var second = 2246822519;
    for (var i = 0; i < serialized.length; i += 1) {
      var code = serialized.charCodeAt(i);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second ^ code, 3266489917);
    }
    return 'fnv1a32-v1:' +
      ('00000000' + (first >>> 0).toString(16)).slice(-8) + ':' +
      ('00000000' + (second >>> 0).toString(16)).slice(-8) + ':' +
      serialized.length;
  }

  function validSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
        snapshot.id !== SNAPSHOT_ID || snapshot.schemaVersion !== 1 ||
        !Number.isInteger(Number(snapshot.revision)) || Number(snapshot.revision) < 1 ||
        !validPayload(snapshot.payload)) return false;
    // Snapshots written before checksum support remain readable; every new write is checked.
    if (snapshot.payloadHash !== undefined &&
        snapshot.payloadHash !== payloadChecksum(snapshot.payload)) return false;
    return true;
  }

  function quarantineSnapshot(snapshot) {
    if (!snapshot) return Promise.resolve(null);
    var safeCopy, key;
    try {
      safeCopy = clone(snapshot);
      key = 'recovery-snapshot-' + payloadChecksum(snapshot).replace(/[^a-z0-9_-]/gi, '-');
    } catch (error) { return Promise.reject(error); }
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readwrite');
          var store = tx.objectStore('meta');
          var existingRequest = store.get(key);
          existingRequest.onsuccess = function () {
            if (existingRequest.result &&
                existingRequest.result.kind === 'corrupt-snapshot-quarantine') return;
            store.put({
              key: key,
              kind: 'corrupt-snapshot-quarantine',
              quarantinedAt: new Date().toISOString(),
              snapshot: safeCopy
            });
          };
          existingRequest.onerror = function () {
            try { tx.abort(); } catch (abortError) {}
            reject(existingRequest.error || new Error('Не удалось проверить архив восстановления'));
          };
          tx.oncomplete = function () { resolve(key); };
          tx.onerror = function () { reject(tx.error || new Error('Не удалось сохранить повреждённый снимок в карантин')); };
          tx.onabort = function () { reject(tx.error || new Error('Сохранение снимка в карантин прервано')); };
        } catch (error) { reject(error); }
      });
    });
  }

function timeOf(value) {
    var n = value ? Date.parse(value) : 0;
    return isFinite(n) ? n : 0;
  }

  function makeId(prefix) {
    var random = '';
    try {
      if (root.crypto && typeof root.crypto.randomUUID === 'function') {
        random = root.crypto.randomUUID();
      }
    } catch (error) {}
    if (!random) {
      random = Date.now().toString(36) + '-' +
        Math.random().toString(36).slice(2) + '-' +
        Math.random().toString(36).slice(2);
    }
    return (prefix || '') + random;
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
        if (!db.objectStoreNames.contains('outbox')) {
          var outbox = db.createObjectStore('outbox', { keyPath: 'operationId' });
          outbox.createIndex('createdAt', 'createdAt', { unique: false });
          outbox.createIndex('deviceSequence', ['deviceId', 'sequence'], { unique: true });
        }
        if (!db.objectStoreNames.contains('tombstones')) {
          var tombstones = db.createObjectStore('tombstones', { keyPath: 'tombstoneId' });
          tombstones.createIndex('operationId', 'operationId', { unique: false });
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

  function stableRecordId(record, index) {
    if (record && record.id !== undefined && record.id !== null && String(record.id) !== '') {
      return String(record.id);
    }
    // Legacy records without ids use their array position. The operation carries
    // this flag so a future sync layer can treat such identity as provisional.
    return '__legacy_index__' + index;
  }

  function equalJson(a, b) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (error) { return false; }
  }

  function collectionMap(list) {
    var map = Object.create(null);
    (Array.isArray(list) ? list : []).forEach(function (item, index) {
      map[stableRecordId(item, index)] = { value: item, index: index, provisional: !(item && item.id !== undefined && item.id !== null && String(item.id) !== '') };
    });
    return map;
  }

  function buildChanges(previous, next) {
    var before = validPayload(previous) ? previous : {};
    var after = validPayload(next) ? next : {};
    var changes = {
      upserts: [],
      deletions: [],
      rootSet: Object.create(null),
      rootDelete: []
    };

    COLLECTIONS.forEach(function (collection) {
      var oldMap = collectionMap(before[collection]);
      var newMap = collectionMap(after[collection]);
      Object.keys(newMap).forEach(function (id) {
        var current = newMap[id];
        var old = oldMap[id];
        if (!old || !equalJson(old.value, current.value)) {
          changes.upserts.push({
            collection: collection,
            entityId: id,
            value: clone(current.value),
            provisionalIdentity: current.provisional
          });
        }
      });
      Object.keys(oldMap).forEach(function (id) {
        if (!newMap[id]) {
          changes.deletions.push({
            collection: collection,
            entityId: id,
            provisionalIdentity: oldMap[id].provisional
          });
        }
      });
    });

    var keys = Object.keys(after);
    keys.forEach(function (key) {
      if (key === 'updatedAt' || COLLECTIONS.indexOf(key) >= 0) return;
      if (!Object.prototype.hasOwnProperty.call(before, key) || !equalJson(before[key], after[key])) {
        changes.rootSet[key] = clone(after[key]);
      }
    });
    Object.keys(before).forEach(function (key) {
      if (key === 'updatedAt' || COLLECTIONS.indexOf(key) >= 0) return;
      if (!Object.prototype.hasOwnProperty.call(after, key)) changes.rootDelete.push(key);
    });

    return changes;
  }

  function hasChanges(changes) {
    return !!(
      changes.upserts.length ||
      changes.deletions.length ||
      Object.keys(changes.rootSet).length ||
      changes.rootDelete.length
    );
  }

  function readCurrent() {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        var result = { snapshot: null, meta: null, device: null, pendingCount: 0 };
        try {
          tx = db.transaction(['snapshots', 'meta', 'outbox'], 'readonly');
          var snapshotRequest = tx.objectStore('snapshots').get(SNAPSHOT_ID);
          var metaRequest = tx.objectStore('meta').get('storage');
          var deviceRequest = tx.objectStore('meta').get('device');
          var countRequest = tx.objectStore('outbox').count();
          snapshotRequest.onsuccess = function () { result.snapshot = snapshotRequest.result || null; };
          metaRequest.onsuccess = function () { result.meta = metaRequest.result || null; };
          deviceRequest.onsuccess = function () { result.device = deviceRequest.result || null; };
          countRequest.onsuccess = function () { result.pendingCount = countRequest.result || 0; };
          tx.oncomplete = function () {
            if (result.meta && result.meta.revision) status.revision = result.meta.revision;
            if (result.snapshot) {
              status.updatedAt = result.snapshot.updatedAt || null;
              status.lastSavedAt = result.snapshot.savedAt || null;
            }
            status.pendingOperations = result.pendingCount;
            if (result.device) status.deviceId = result.device.deviceId || null;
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
    var origin = source || 'application-save';
    var journalChange = !recoveryResetPending && (origin === 'application-save' || origin === 'legacy-reconcile');

    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        var envelope = null;
        var pendingCount = null;
        try {
          tx = db.transaction(['snapshots', 'meta', 'outbox', 'tombstones'], 'readwrite');
          var snapshots = tx.objectStore('snapshots');
          var meta = tx.objectStore('meta');
          var outbox = tx.objectStore('outbox');
          var tombstones = tx.objectStore('tombstones');
          var snapshotRequest = snapshots.get(SNAPSHOT_ID);
          var metaRequest = meta.get('storage');
          var deviceRequest = meta.get('device');
          var loaded = { snapshot: false, meta: false, device: false };
          var previousEnvelope = null;
          var previousMeta = null;
          var deviceMeta = null;
          var failed = false;

          function prepareWrite() {
            if (failed || !loaded.snapshot || !loaded.meta || !loaded.device) return;
            try {
              var previousPayload = previousEnvelope && validPayload(previousEnvelope.payload)
                ? previousEnvelope.payload : null;
              var revision = (Number(previousMeta && previousMeta.revision) || 0) + 1;
              var now = new Date().toISOString();
              var deviceId = deviceMeta && deviceMeta.deviceId ? deviceMeta.deviceId : makeId('device-');
              var sequence = Number(deviceMeta && deviceMeta.sequence) || 0;
              var changes = previousPayload ? buildChanges(previousPayload, safePayload) : {
                upserts: [], deletions: [], rootSet: {}, rootDelete: []
              };
              var operation = null;

              if (journalChange && previousPayload && hasChanges(changes)) {
                sequence += 1;
                operation = {
                  operationId: deviceId + ':' + sequence,
                  deviceId: deviceId,
                  sequence: sequence,
                  baseRevision: Number(previousMeta && previousMeta.revision) || 0,
                  revision: revision,
                  createdAt: now,
                  payloadUpdatedAt: updatedAt,
                  schemaVersion: 1,
                  changes: changes
                };
                outbox.put(operation);
                changes.deletions.forEach(function (item) {
                  var tombstoneId = item.collection + '::' + item.entityId;
                  tombstones.put({
                    tombstoneId: tombstoneId,
                    collection: item.collection,
                    entityId: item.entityId,
                    provisionalIdentity: item.provisionalIdentity,
                    operationId: operation.operationId,
                    deviceId: deviceId,
                    sequence: sequence,
                    deletedAt: now
                  });
                });
                changes.upserts.forEach(function (item) {
                  tombstones.delete(item.collection + '::' + item.entityId);
                });
              }

              envelope = {
                id: SNAPSHOT_ID,
                schemaVersion: 1,
                revision: revision,
                updatedAt: updatedAt,
                savedAt: now,
                source: origin,
                payloadHash: payloadChecksum(safePayload),
                payload: safePayload
              };
              snapshots.put(envelope);
              meta.put({
                key: 'storage',
                schemaVersion: 1,
                revision: revision,
                migratedFromPaseka5: !!(previousMeta && previousMeta.migratedFromPaseka5) || origin === 'legacy-migration',
                lastSavedAt: now
              });
              deviceMeta = {
                key: 'device',
                deviceId: deviceId,
                sequence: sequence,
                createdAt: deviceMeta && deviceMeta.createdAt ? deviceMeta.createdAt : now
              };
              meta.put(deviceMeta);
              var countRequest = outbox.count();
              countRequest.onsuccess = function () { pendingCount = countRequest.result || 0; };
            } catch (error) {
              failed = true;
              try { tx.abort(); } catch (abortError) {}
              reject(error);
            }
          }

          snapshotRequest.onsuccess = function () {
            previousEnvelope = snapshotRequest.result || null;
            loaded.snapshot = true;
            prepareWrite();
          };
          metaRequest.onsuccess = function () {
            previousMeta = metaRequest.result || null;
            loaded.meta = true;
            prepareWrite();
          };
          deviceRequest.onsuccess = function () {
            deviceMeta = deviceRequest.result || null;
            loaded.device = true;
            prepareWrite();
          };

          tx.oncomplete = function () {
            status.available = true;
            status.ready = true;
            status.revision = envelope ? envelope.revision : status.revision;
            status.updatedAt = updatedAt;
            status.lastSavedAt = envelope ? envelope.savedAt : new Date().toISOString();
            status.pendingOperations = pendingCount === null ? status.pendingOperations : pendingCount;
            status.lastError = '';
            if (envelope && recoveryResetPending) recoveryResetPending = false;
            resolve(envelope);
          };
          tx.onerror = function () {
            reject(tx.error || new Error('Не удалось сохранить локальную базу'));
          };
          tx.onabort = function () {
            if (!failed) reject(tx.error || new Error('Сохранение локальной базы прервано'));
          };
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
      var hasCurrent = validSnapshot(current);

      if (current && !hasCurrent) {
        var corruptionMessage = 'Локальный снимок IndexedDB повреждён или не прошёл проверку целостности.';
        status.recoveryRequired = true;
        status.recoverySnapshotQuarantined = false;
        status.lastError = corruptionMessage + ' Оригинал будет сохранён в карантин до восстановления.';
        return quarantineSnapshot(current).then(function (quarantineKey) {
          status.recoverySnapshotQuarantined = true;
          if (hasLegacy) {
            return writeCurrent(legacyPayload, 'legacy-recovery').then(function () {
              status.recoveryRequired = false;
              status.lastError = '';
              return {
                data: clone(legacyPayload),
                source: 'legacy-recovered',
                available: true,
                recoveredFromCorruption: true,
                quarantinedSnapshot: quarantineKey
              };
            });
          }
          status.available = false;
          status.ready = false;
          status.lastError = corruptionMessage + ' Исходная копия сохранена: ' + quarantineKey + '. Сделайте экспорт/восстановление перед продолжением.';
          return {
            // The JSON may still be readable even when its checksum is wrong.
            // Expose it for manual export/review, but block IndexedDB writes until recovery.
            data: validPayload(current.payload) ? clone(current.payload) : null,
            source: 'corrupt-snapshot-quarantined',
            available: false,
            recoveryRequired: true,
            error: status.lastError,
            quarantinedSnapshot: quarantineKey
          };
        });
      }

      if (!hasCurrent && hasLegacy) {
        return writeCurrent(legacyPayload, 'legacy-migration').then(function () {
          return { data: clone(legacyPayload), source: 'legacy-migration', available: true };
        });
      }

      if (!hasCurrent) {
        return { data: hasLegacy ? clone(legacyPayload) : null, source: hasLegacy ? 'legacy' : 'empty', available: true };
      }

      status.recoveryRequired = false;
      if (hasLegacy) {
        var legacyTime = timeOf(legacyPayload.updatedAt);
        var currentTime = timeOf(current.updatedAt);
        var legacyJson = '';
        var currentJson = '';
        try { legacyJson = JSON.stringify(legacyPayload); } catch (error) {}
        try { currentJson = JSON.stringify(current.payload); } catch (error) {}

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
        data: validPayload(legacyPayload) ? clone(legacyPayload) : null,
        source: 'legacy-fallback',
        available: false,
        error: status.lastError
      };
    });
  }

  function save(payload, options) {
    if (status.recoveryRequired) return Promise.reject(new Error('Сохранение в IndexedDB приостановлено до восстановления повреждённого снимка. Экспортируйте локальную копию и проверьте карантин.'));
    if (!validPayload(payload)) return Promise.reject(new Error('Некорректные данные для сохранения'));
    var snapshot;
    var source = options && options.journal === false ? 'sync-import' : 'application-save';
    try { snapshot = clone(payload); } catch (error) { return Promise.reject(error); }

    var operation = writeQueue.then(function () {
      return writeCurrent(snapshot, source);
    });
    writeQueue = operation.catch(function (error) {
      status.lastError = error && error.message ? error.message : 'Ошибка записи';
    });
    return operation;
  }

  function listPendingOperations(limit) {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('outbox', 'readonly');
          var request = tx.objectStore('outbox').getAll();
          request.onsuccess = function () {
            var items = request.result || [];
            items.sort(function (a, b) {
              if (a.createdAt !== b.createdAt) return String(a.createdAt).localeCompare(String(b.createdAt));
              if (a.deviceId !== b.deviceId) return String(a.deviceId).localeCompare(String(b.deviceId));
              return (Number(a.sequence) || 0) - (Number(b.sequence) || 0);
            });
            if (Number(limit) > 0) items = items.slice(0, Number(limit));
            resolve(items);
          };
          request.onerror = function () { reject(request.error || new Error('Не удалось прочитать очередь изменений')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function acknowledgeOperations(operationIds) {
    var ids = Array.isArray(operationIds) ? operationIds.filter(function (id) { return typeof id === 'string' && id; }) : [];
    if (!ids.length) return Promise.resolve(0);

    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var removed = 0;
        try {
          var tx = db.transaction(['outbox', 'tombstones'], 'readwrite');
          var outbox = tx.objectStore('outbox');
          var tombstones = tx.objectStore('tombstones');
          ids.forEach(function (operationId) {
            var getRequest = outbox.get(operationId);
            getRequest.onsuccess = function () {
              var operation = getRequest.result;
              if (!operation) return;
              outbox.delete(operationId);
              removed += 1;
              var deletions = operation.changes && operation.changes.deletions || [];
              deletions.forEach(function (item) {
                var id = item.collection + '::' + item.entityId;
                var tombRequest = tombstones.get(id);
                tombRequest.onsuccess = function () {
                  var tombstone = tombRequest.result;
                  if (tombstone && tombstone.operationId === operationId) tombstones.delete(id);
                };
              });
            };
          });
          tx.oncomplete = function () {
            status.pendingOperations = Math.max(0, status.pendingOperations - removed);
            resolve(removed);
          };
          tx.onerror = function () { reject(tx.error || new Error('Не удалось подтвердить отправленные изменения')); };
          tx.onabort = function () { reject(tx.error || new Error('Подтверждение отправленных изменений прервано')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function getDeviceInfo() {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readonly');
          var request = tx.objectStore('meta').get('device');
          request.onsuccess = function () {
            var value = request.result || null;
            resolve(value ? {
              deviceId: value.deviceId,
              sequence: Number(value.sequence) || 0,
              createdAt: value.createdAt || null
            } : null);
          };
          request.onerror = function () { reject(request.error || new Error('Не удалось прочитать ID устройства')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function setSyncReport(report) {
    var safeReport;
    try { safeReport = clone(report || {}); } catch (error) { return Promise.reject(error); }
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({
            key: 'last-sync-report',
            savedAt: new Date().toISOString(),
            report: safeReport
          });
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('Не удалось сохранить отчёт синхронизации')); };
          tx.onabort = function () { reject(tx.error || new Error('Сохранение отчёта синхронизации прервано')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function getSyncReport() {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readonly');
          var request = tx.objectStore('meta').get('last-sync-report');
          request.onsuccess = function () {
            resolve(request.result && request.result.report ? clone(request.result.report) : null);
          };
          request.onerror = function () { reject(request.error || new Error('Не удалось прочитать отчёт синхронизации')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function listRecoverySnapshots() {
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readonly');
          var request = tx.objectStore('meta').getAll();
          request.onsuccess = function () {
            resolve((request.result || []).filter(function (item) {
              return item && item.kind === 'corrupt-snapshot-quarantine' && typeof item.key === 'string';
            }).map(function (item) {
              var snapshot = item.snapshot || {};
              var payload = validPayload(snapshot.payload) ? snapshot.payload : {};
              var counts = {};
              COLLECTIONS.forEach(function (collection) {
                counts[collection] = Array.isArray(payload[collection]) ? payload[collection].length : 0;
              });
              return {
                key: item.key,
                quarantinedAt: item.quarantinedAt || null,
                revision: Number(snapshot.revision) || 0,
                updatedAt: snapshot.updatedAt || null,
                payloadAvailable: validPayload(snapshot.payload),
                counts: counts
              };
            }).sort(function (a, b) { return String(b.quarantinedAt).localeCompare(String(a.quarantinedAt)); }));
          };
          request.onerror = function () { reject(request.error || new Error('Не удалось прочитать архив восстановления')); };
        } catch (error) { reject(error); }
      });
    });
  }

  function getRecoverySnapshot(key) {
    if (typeof key !== 'string' || key.indexOf('recovery-snapshot-') !== 0) {
      return Promise.reject(new Error('Некорректный ключ архива восстановления'));
    }
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('meta', 'readonly');
          var request = tx.objectStore('meta').get(key);
          request.onsuccess = function () {
            var item = request.result;
            if (!item || item.kind !== 'corrupt-snapshot-quarantine' || !item.snapshot) {
              reject(new Error('Архив восстановления не найден'));
              return;
            }
            try { resolve(clone(item.snapshot)); }
            catch (error) { reject(error); }
          };
          request.onerror = function () { reject(request.error || new Error('Не удалось прочитать архив восстановления')); };
        } catch (error) { reject(error); }
      });
    });
  }

function flush() {
    return writeQueue;
  }

  function resumeAfterRecovery() {
    if (!status.recoveryRequired) return false;
    status.recoveryRequired = false;
    status.recoverySnapshotQuarantined = true;
    recoveryResetPending = true;
    status.lastError = '';
    status.available = true;
    status.ready = true;
    return true;
  }

function getStatus() {
    return {
      available: status.available,
      ready: status.ready,
      revision: status.revision,
      updatedAt: status.updatedAt,
      lastSavedAt: status.lastSavedAt,
      pendingOperations: status.pendingOperations,
      deviceId: status.deviceId,
      lastError: status.lastError,
      recoveryRequired: status.recoveryRequired,
      recoverySnapshotQuarantined: status.recoverySnapshotQuarantined
    };
  }

  root.PasekaProStorage = {
    load: load,
    save: save,
    flush: flush,
    getStatus: getStatus,
    listPendingOperations: listPendingOperations,
    acknowledgeOperations: acknowledgeOperations,
    getDeviceInfo: getDeviceInfo,
    setSyncReport: setSyncReport,
    getSyncReport: getSyncReport,
    listRecoverySnapshots: listRecoverySnapshots,
    getRecoverySnapshot: getRecoverySnapshot,
    resumeAfterRecovery: resumeAfterRecovery
  };
}(window));
