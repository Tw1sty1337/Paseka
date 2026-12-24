(function (root) {
  'use strict';

  var COLLECTIONS = [
    'hives', 'inspections', 'sales', 'expenses', 'treatments',
    'tasks', 'winters', 'weighings', 'clients', 'honeyOut',
    'queenEvents', 'stockItems', 'stockMoves', 'healthChecks',
    'harvestBatches', 'packagingFormats', 'packagingRuns', 'packagingOuts', 'bloomRecords'
  ];

  function canonical(value, isRoot) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map(function (item) {
        return canonical(item, false);
      }).join(',') + ']';
    }
    var keys = Object.keys(value).filter(function (key) {
      if (isRoot && key === 'id') return false;
      // Photos live in a separate local database and must not affect record identity.
      if (key === 'photos' || key === 'photoCount') return false;
      return true;
    }).sort();
    return '{' + keys.map(function (key) {
      return JSON.stringify(key) + ':' + canonical(value[key], false);
    }).join(',') + '}';
  }

  function hash(text) {
    var value = 2166136261;
    for (var i = 0; i < text.length; i += 1) {
      value ^= text.charCodeAt(i);
      value = Math.imul(value, 16777619);
    }
    return (value >>> 0).toString(36);
  }

  function ensureStableIds(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { changed: 0, byCollection: {} };
    }
    var changed = 0;
    var byCollection = {};
    COLLECTIONS.forEach(function (collection) {
      if (!Array.isArray(payload[collection])) return;
      var used = Object.create(null);
      payload[collection].forEach(function (record) {
        if (record && typeof record === 'object' && record.id !== undefined &&
            record.id !== null && String(record.id).trim() !== '') {
          used[String(record.id)] = true;
        }
      });
      payload[collection].forEach(function (record, index) {
        if (!record || typeof record !== 'object' || Array.isArray(record) ||
            (record.id !== undefined && record.id !== null && String(record.id).trim() !== '')) return;
        var fingerprint = hash(collection + '|' + index + '|' + canonical(record, true));
        var candidate = 'legacy-' + fingerprint + '-' + index.toString(36);
        var suffix = 0;
        while (used[candidate]) {
          suffix += 1;
          candidate = 'legacy-' + fingerprint + '-' + index.toString(36) + '-' + suffix.toString(36);
        }
        record.id = candidate;
        used[candidate] = true;
        changed += 1;
        byCollection[collection] = (byCollection[collection] || 0) + 1;
      });
    });
    return { changed: changed, byCollection: byCollection, version: 1 };
  }

  root.PasekaProIdentity = {
    version: 1,
    collections: COLLECTIONS.slice(),
    ensureStableIds: ensureStableIds
  };
}(window));
