(function (root) {
  'use strict';

  var COLLECTIONS = [
    'hives', 'inspections', 'sales', 'expenses', 'treatments',
    'tasks', 'winters', 'weighings', 'clients', 'honeyOut'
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

  function apply(basePayload, inputOperations) {
    var normalized = normalizeOperations(inputOperations);
    var data = isObject(basePayload) ? clone(basePayload) : {};
    var lastWriters = Object.create(null);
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
        if (previousWriter && previousWriter.deviceId !== operation.deviceId &&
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
      duplicateOperationIds: normalized.duplicates
    };
  }

  root.PasekaProSyncEngine = {
    isValidOperation: isValidOperation,
    normalizeOperations: normalizeOperations,
    apply: apply
  };
}(window));
