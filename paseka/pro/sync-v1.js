(function (root) {
  'use strict';

  var COLLECTIONS = [
    'hives', 'inspections', 'sales', 'expenses', 'treatments',
    'tasks', 'winters', 'weighings', 'clients', 'honeyOut', 'queenEvents', 'stockItems', 'stockMoves', 'healthChecks', 'harvestBatches', 'packagingFormats', 'packagingRuns', 'packagingOuts', 'bloomRecords'
  ];

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function isValidOperation(operation) {
    if (!isObject(operation) || operation.schemaVersion !== 1) return false;
    if (typeof operation.operationId !== 'string' || !operation.operationId) return false;
    if (typeof operation.deviceId !== 'string' || !operation.deviceId) return false;
    if (!Number.isInteger(Number(operation.sequence)) || Number(operation.sequence) < 1) return false;
    if (typeof operation.createdAt !== 'string' || !isFinite(Date.parse(operation.createdAt))) return false;
    if (!isObject(operation.changes)) return false;
    return Array.isArray(operation.changes.upserts) &&
      Array.isArray(operation.changes.deletions) &&
      isObject(operation.changes.rootSet) &&
      Array.isArray(operation.changes.rootDelete);
  }

  function compareOperations(a, b) {
    var byDate = String(a.createdAt).localeCompare(String(b.createdAt));
    if (byDate) return byDate;
    var byDevice = String(a.deviceId).localeCompare(String(b.deviceId));
    if (byDevice) return byDevice;
    return (Number(a.sequence) || 0) - (Number(b.sequence) || 0);
  }

  function normalizeOperations(input) {
    var seen = Object.create(null);
    var operations = [];
    var rejected = [];
    var duplicates = [];
    (Array.isArray(input) ? input : []).forEach(function (operation) {
      if (!isValidOperation(operation)) {
        rejected.push({ operationId: operation && operation.operationId || null, reason: 'invalid-operation' });
        return;
      }
      var previous = seen[operation.operationId];
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(operation)) {
          rejected.push({ operationId: operation.operationId, reason: 'operation-id-collision' });
        } else {
          duplicates.push(operation.operationId);
        }
        return;
      }
      seen[operation.operationId] = operation;
      operations.push(operation);
    });
    operations.sort(compareOperations);
    return { operations: operations, rejected: rejected, duplicates: duplicates };
  }

  function recordId(record, index) {
    if (record && record.id !== undefined && record.id !== null && String(record.id) !== '') {
      return String(record.id);
    }
    return '__legacy_index__' + index;
  }

  function findRecordIndex(list, entityId, provisional) {
    if (provisional && String(entityId).indexOf('__legacy_index__') === 0) {
      var index = Number(String(entityId).slice('__legacy_index__'.length));
      return Number.isInteger(index) && index >= 0 ? index : -1;
    }
    for (var i = 0; i < list.length; i += 1) {
      if (recordId(list[i], i) === String(entityId)) return i;
    }
    return -1;
  }

  function mergeSnapshots(input) {
    var accepted = [];
    var rejected = [];
    var conflicts = [];
    var data = {};
    var writers = Object.create(null);
    var baselineConflictedKeys = Object.create(null);
    var baselines = Array.isArray(input) ? input.slice() : [];

    baselines.forEach(function (baseline) {
      if (!isObject(baseline) || baseline.type !== 'baseline' ||
          baseline.schemaVersion !== 1 || typeof baseline.deviceId !== 'string' ||
          !baseline.deviceId || !isObject(baseline.payload) ||
          typeof baseline.createdAt !== 'string' || !isFinite(Date.parse(baseline.createdAt))) {
        rejected.push({ deviceId: baseline && baseline.deviceId || null, reason: 'invalid-baseline' });
        return;
      }
      accepted.push(baseline);
    });

    accepted.sort(function (a, b) {
      var aTime = Date.parse(a.payload.updatedAt || a.createdAt) || Date.parse(a.createdAt) || 0;
      var bTime = Date.parse(b.payload.updatedAt || b.createdAt) || Date.parse(b.createdAt) || 0;
      if (aTime !== bTime) return aTime - bTime;
      var byCreated = String(a.createdAt).localeCompare(String(b.createdAt));
      return byCreated || String(a.deviceId).localeCompare(String(b.deviceId));
    });

    var hasProvisionalRecords = false;
    accepted.forEach(function (baseline) {
      COLLECTIONS.forEach(function (collection) {
        (Array.isArray(baseline.payload[collection]) ? baseline.payload[collection] : []).forEach(function (record) {
          if (!record || record.id === undefined || record.id === null || String(record.id) === '') {
            hasProvisionalRecords = true;
          }
        });
      });
    });
    if (accepted.length > 1 && hasProvisionalRecords) {
      return {
        data: {},
        writers: {},
        conflicts: [],
        rejected: rejected,
        blocked: true,
        reason: 'provisional-identities-across-devices'
      };
    }

    accepted.forEach(function (baseline) {
      var payload = baseline.payload;
      COLLECTIONS.forEach(function (collection) {
        if (!Array.isArray(data[collection])) data[collection] = [];
        var sourceList = Array.isArray(payload[collection]) ? payload[collection] : [];
        sourceList.forEach(function (record, index) {
          var entityId = recordId(record, index);
          var key = collection + '::' + entityId;
          var list = data[collection];
          var currentIndex = findRecordIndex(list, entityId, entityId.indexOf('__legacy_index__') === 0);
          var currentValue = currentIndex >= 0 ? clone(list[currentIndex]) : null;
          var writer = writers[key];
          if (writer && JSON.stringify(currentValue) !== JSON.stringify(record)) {
            baselineConflictedKeys[key] = true;
            conflicts.push({
              key: key,
              kind: 'baseline-conflict',
              winnerOperationId: 'baseline:' + baseline.deviceId,
              previousOperationId: writer.operationId,
              winnerDeviceId: baseline.deviceId,
              previousDeviceId: writer.deviceId,
              chosenValue: clone(record),
              preservedValue: currentValue
            });
            if (currentIndex >= 0) list[currentIndex] = clone(record);
            else list.push(clone(record));
            writers[key] = {
              operationId: 'baseline:' + baseline.deviceId,
              deviceId: baseline.deviceId,
              sequence: Number(baseline.sequenceAtCreation) || 0
            };
          } else if (!writer) {
            if (currentIndex >= 0) list[currentIndex] = clone(record);
            else list.push(clone(record));
            writers[key] = {
              operationId: 'baseline:' + baseline.deviceId,
              deviceId: baseline.deviceId,
              sequence: Number(baseline.sequenceAtCreation) || 0
            };
          } else if (!baselineConflictedKeys[key] && writer.deviceId && writer.deviceId !== baseline.deviceId) {
            writers[key] = {
              operationId: 'baseline:shared',
              deviceId: null,
              shared: true,
              sequence: Number(baseline.sequenceAtCreation) || 0
            };
          }
        });
      });

      Object.keys(payload).forEach(function (key) {
        if (key === 'updatedAt' || COLLECTIONS.indexOf(key) >= 0 ||
            key === '__proto__' || key === 'prototype' || key === 'constructor') return;
        var writerKey = 'root::' + key;
        var previousWriter = writers[writerKey];
        if (previousWriter && JSON.stringify(data[key]) !== JSON.stringify(payload[key])) {
          baselineConflictedKeys[writerKey] = true;
          conflicts.push({
            key: writerKey,
            kind: 'baseline-root-conflict',
            winnerOperationId: 'baseline:' + baseline.deviceId,
            previousOperationId: previousWriter.operationId,
            winnerDeviceId: baseline.deviceId,
            previousDeviceId: previousWriter.deviceId,
            chosenValue: clone(payload[key]),
            preservedValue: Object.prototype.hasOwnProperty.call(data, key) ? clone(data[key]) : null
          });
          data[key] = clone(payload[key]);
          writers[writerKey] = { operationId: 'baseline:' + baseline.deviceId, deviceId: baseline.deviceId };
        } else if (!previousWriter) {
          data[key] = clone(payload[key]);
          writers[writerKey] = { operationId: 'baseline:' + baseline.deviceId, deviceId: baseline.deviceId };
        } else if (!baselineConflictedKeys[writerKey] && previousWriter.deviceId && previousWriter.deviceId !== baseline.deviceId) {
          writers[writerKey] = { operationId: 'baseline:shared', deviceId: null, shared: true };
        }
      });

      var sourceTime = Date.parse(payload.updatedAt || baseline.createdAt);
      var currentTime = Date.parse(data.updatedAt || '');
      if (isFinite(sourceTime) && (!isFinite(currentTime) || sourceTime > currentTime)) {
        data.updatedAt = payload.updatedAt || baseline.createdAt;
      }
    });

    return {
      data: data,
      writers: writers,
      conflicts: conflicts,
      rejected: rejected,
      blocked: accepted.length === 0,
      reason: accepted.length === 0 ? 'no-valid-baselines' : ''
    };
  }

  function apply(basePayload, inputOperations, baseWriters) {
    var normalized = normalizeOperations(inputOperations);
    var data = isObject(basePayload) ? clone(basePayload) : {};
    var lastWriters = isObject(baseWriters) ? clone(baseWriters) : Object.create(null);
    var conflicts = [];
    var applied = [];

    normalized.operations.forEach(function (operation) {
      var changes = operation.changes;
      changes.upserts.forEach(function (item) {
        if (!item || COLLECTIONS.indexOf(item.collection) < 0 || typeof item.entityId !== 'string' || !isObject(item.value) && !Array.isArray(item.value)) {
          normalized.rejected.push({ operationId: operation.operationId, reason: 'invalid-upsert' });
          return;
        }
        if (!Array.isArray(data[item.collection])) data[item.collection] = [];
        var list = data[item.collection];
        var key = item.collection + '::' + item.entityId;
        var previousWriter = lastWriters[key];
        var index = findRecordIndex(list, item.entityId, item.provisionalIdentity === true);
        var previousValue = index >= 0 ? clone(list[index]) : null;
        if (previousWriter && previousWriter.deviceId && previousWriter.deviceId !== operation.deviceId &&
            JSON.stringify(previousValue) !== JSON.stringify(item.value)) {
          conflicts.push({
            key: key,
            kind: 'concurrent-edit',
            winnerOperationId: operation.operationId,
            previousOperationId: previousWriter.operationId,
            winnerDeviceId: operation.deviceId,
            previousDeviceId: previousWriter.deviceId,
            chosenValue: clone(item.value),
            preservedValue: previousValue
          });
        }
        if (index >= 0) {
          list[index] = clone(item.value);
        } else if (item.provisionalIdentity === true && String(item.entityId).indexOf('__legacy_index__') === 0) {
          var wantedIndex = Number(String(item.entityId).slice('__legacy_index__'.length));
          while (list.length < wantedIndex) list.push(null);
          list[wantedIndex] = clone(item.value);
        } else {
          list.push(clone(item.value));
        }
        lastWriters[key] = {
          operationId: operation.operationId,
          deviceId: operation.deviceId,
          sequence: Number(operation.sequence) || 0
        };
      });

      var orderedDeletions = changes.deletions.slice().sort(function (a, b) {
        var aProvisional = a && a.provisionalIdentity === true && String(a.entityId).indexOf('__legacy_index__') === 0;
        var bProvisional = b && b.provisionalIdentity === true && String(b.entityId).indexOf('__legacy_index__') === 0;
        if (aProvisional && bProvisional) {
          return Number(String(b.entityId).slice('__legacy_index__'.length)) -
            Number(String(a.entityId).slice('__legacy_index__'.length));
        }
        if (aProvisional && !bProvisional) return -1;
        if (!aProvisional && bProvisional) return 1;
        return 0;
      });
      orderedDeletions.forEach(function (item) {
        if (!item || COLLECTIONS.indexOf(item.collection) < 0 || typeof item.entityId !== 'string') {
          normalized.rejected.push({ operationId: operation.operationId, reason: 'invalid-deletion' });
          return;
        }
        if (!Array.isArray(data[item.collection])) data[item.collection] = [];
        var list = data[item.collection];
        var key = item.collection + '::' + item.entityId;
        var index = findRecordIndex(list, item.entityId, item.provisionalIdentity === true);
        var previousValue = index >= 0 ? clone(list[index]) : null;
        var previousWriter = lastWriters[key];
        if (previousWriter && previousWriter.deviceId !== operation.deviceId && previousValue !== null) {
          conflicts.push({
            key: key,
            kind: 'edit-vs-delete',
            winnerOperationId: operation.operationId,
            previousOperationId: previousWriter.operationId,
            winnerDeviceId: operation.deviceId,
            previousDeviceId: previousWriter.deviceId,
            chosenValue: null,
            preservedValue: previousValue
          });
        }
        if (index >= 0) list.splice(index, 1);
        lastWriters[key] = {
          operationId: operation.operationId,
          deviceId: operation.deviceId,
          sequence: Number(operation.sequence) || 0,
          deleted: true
        };
      });

      Object.keys(changes.rootSet).forEach(function (key) {
        if (key === 'updatedAt' || COLLECTIONS.indexOf(key) >= 0 ||
            key === '__proto__' || key === 'prototype' || key === 'constructor') return;
        var writerKey = 'root::' + key;
        var previousWriter = lastWriters[writerKey];
        if (previousWriter && previousWriter.deviceId !== operation.deviceId &&
            JSON.stringify(data[key]) !== JSON.stringify(changes.rootSet[key])) {
          conflicts.push({
            key: writerKey,
            kind: 'root-field-conflict',
            winnerOperationId: operation.operationId,
            previousOperationId: previousWriter.operationId,
            winnerDeviceId: operation.deviceId,
            previousDeviceId: previousWriter.deviceId,
            chosenValue: clone(changes.rootSet[key]),
            preservedValue: Object.prototype.hasOwnProperty.call(data, key) ? clone(data[key]) : null
          });
        }
        data[key] = clone(changes.rootSet[key]);
        lastWriters[writerKey] = { operationId: operation.operationId, deviceId: operation.deviceId };
      });

      changes.rootDelete.forEach(function (key) {
        if (typeof key !== 'string' || key === 'updatedAt' ||
            key === '__proto__' || key === 'prototype' || key === 'constructor') return;
        var writerKey = 'root::' + key;
        var previousWriter = lastWriters[writerKey];
        var previousValue = Object.prototype.hasOwnProperty.call(data, key) ? clone(data[key]) : null;
        if (previousWriter && previousWriter.deviceId !== operation.deviceId && previousValue !== null) {
          conflicts.push({
            key: writerKey,
            kind: 'root-field-delete-conflict',
            winnerOperationId: operation.operationId,
            previousOperationId: previousWriter.operationId,
            winnerDeviceId: operation.deviceId,
            previousDeviceId: previousWriter.deviceId,
            chosenValue: null,
            preservedValue: previousValue
          });
        }
        delete data[key];
        lastWriters[writerKey] = { operationId: operation.operationId, deviceId: operation.deviceId, deleted: true };
      });

      var operationTime = Date.parse(operation.payloadUpdatedAt || operation.createdAt);
      var currentTime = Date.parse(data.updatedAt || '');
      if (isFinite(operationTime) && (!isFinite(currentTime) || operationTime > currentTime)) {
        data.updatedAt = operation.payloadUpdatedAt || operation.createdAt;
      }
      applied.push(operation.operationId);
    });

    return {
      data: data,
      appliedOperationIds: applied,
      conflicts: conflicts,
      rejected: normalized.rejected,
      duplicateOperationIds: normalized.duplicates,
      writers: lastWriters
    };
  }

  root.PasekaProSyncEngine = {
    isValidOperation: isValidOperation,
    normalizeOperations: normalizeOperations,
    mergeSnapshots: mergeSnapshots,
    apply: apply
  };
}(window));
