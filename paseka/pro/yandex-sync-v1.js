(function (root) {
  'use strict';

  var API = 'https://cloud-api.yandex.net/v1/disk/';
  var ROOT_FOLDER = 'app:/paseka-pro-sync';
  var BASELINES_FOLDER = ROOT_FOLDER + '/baselines';
  var OPERATIONS_FOLDER = ROOT_FOLDER + '/operations';
  var PAGE_SIZE = 1000;
  var MAX_REMOTE_FILES = 12000;

  function apiUrl(endpoint, params) {
    var query = Object.keys(params || {}).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
    }).join('&');
    return API + endpoint + (query ? '?' + query : '');
  }

  function headers() {
    var token = typeof root.syncToken === 'function' ? root.syncToken() : '';
    if (!token) throw new Error('Не настроен токен Яндекс.Диска');
    return { Authorization: 'OAuth ' + token };
  }

  function responseError(response) {
    var error = new Error('Yandex Disk HTTP ' + (response && response.status || 0));
    error.status = response && response.status || 0;
    error.code = error.status === 401 || error.status === 403 ? 'auth' : 'http';
    return error;
  }

  async function ensureFolder(path) {
    var response = await fetch(apiUrl('resources', { path: path }), {
      method: 'PUT',
      headers: headers()
    });
    if (response.status === 201 || response.status === 200 || response.status === 409) return true;
    throw responseError(response);
  }

  async function ensureFolders() {
    await ensureFolder(ROOT_FOLDER);
    await ensureFolder(BASELINES_FOLDER);
    await ensureFolder(OPERATIONS_FOLDER);
  }

  async function downloadJson(path) {
    var response = await fetch(apiUrl('resources/download', { path: path }), {
      method: 'GET',
      headers: headers()
    });
    if (response.status === 404) return null;
    if (!response.ok) throw responseError(response);
    var link = await response.json();
    if (!link || !link.href) throw new Error('Яндекс.Диск не вернул ссылку для скачивания');
    var fileResponse = await fetch(link.href, { method: 'GET' });
    if (!fileResponse.ok) throw responseError(fileResponse);
    return fileResponse.json();
  }

  async function uploadJsonUnique(path, payload, expectedType, expectedId) {
    var response = await fetch(apiUrl('resources/upload', {
      path: path,
      overwrite: 'false'
    }), {
      method: 'GET',
      headers: headers()
    });

    if (response.status === 409) {
      var existing = await downloadJson(path);
      if (!existing || existing.type !== expectedType) {
        throw new Error('Файл синхронизации уже существует, но имеет неизвестный формат: ' + path);
      }
      if (expectedType === 'operation' &&
          (existing.operationId !== expectedId || JSON.stringify(existing) !== JSON.stringify(payload))) {
        throw new Error('Коллизия operationId в облачной папке: содержимое операции отличается');
      }
      if (expectedType === 'baseline' && existing.deviceId !== expectedId) {
        throw new Error('Коллизия идентификатора устройства в облачной папке');
      }
      return { created: false, existing: existing };
    }
    if (!response.ok) throw responseError(response);

    var link = await response.json();
    if (!link || !link.href) throw new Error('Яндекс.Диск не вернул ссылку для загрузки');
    var uploadResponse = await fetch(link.href, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!uploadResponse.ok && uploadResponse.status !== 202) throw responseError(uploadResponse);
    return { created: true, existing: payload };
  }

  async function listFolder(path) {
    var all = [];
    var offset = 0;
    for (var page = 0; page < 100; page += 1) {
      var response = await fetch(apiUrl('resources', {
        path: path,
        limit: PAGE_SIZE,
        offset: offset
      }), {
        method: 'GET',
        headers: headers()
      });
      if (response.status === 404) return all;
      if (!response.ok) throw responseError(response);
      var result = await response.json();
      var embedded = result && result._embedded;
      var items = embedded && Array.isArray(embedded.items) ? embedded.items : [];
      items.forEach(function (item) {
        if (item && item.type === 'file' && String(item.name || '').toLowerCase().endsWith('.json')) {
          all.push({
            name: item.name,
            // Keep the app:/ namespace even if Yandex returns a disk:/ absolute path.
            path: path + '/' + item.name
          });
        }
      });
      if (all.length > MAX_REMOTE_FILES) throw new Error('В облачной папке слишком много файлов синхронизации; требуется архивирование журнала');
      if (items.length < PAGE_SIZE || (typeof embedded.total === 'number' && offset + items.length >= embedded.total)) break;
      offset += items.length;
    }
    return all;
  }

  async function mapLimit(items, limit, worker) {
    var output = new Array(items.length);
    var cursor = 0;
    var workers = [];
    for (var i = 0; i < Math.min(limit, items.length); i += 1) {
      workers.push((async function () {
        while (true) {
          var index = cursor;
          cursor += 1;
          if (index >= items.length) return;
          output[index] = await worker(items[index], index);
        }
      }()));
    }
    await Promise.all(workers);
    return output;
  }

  function stripLocalPhotos(payload) {
    var copy = JSON.parse(JSON.stringify(payload || {}));
    if (Array.isArray(copy.inspections)) {
      copy.inspections.forEach(function (inspection) {
        if (inspection && inspection.photos !== undefined) delete inspection.photos;
      });
    }
    return copy;
  }

  function deviceFileName(deviceId) {
    return String(deviceId).replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  function status(message, cls) {
    if (typeof root.renderSyncStatus === 'function') root.renderSyncStatus(message, cls || '');
  }

  async function saveReport(storage, report) {
    if (storage && typeof storage.setSyncReport === 'function') {
      try { await storage.setSyncReport(report); } catch (error) {}
    }
    if (typeof root.renderSyncReport === 'function') root.renderSyncReport();
  }

  async function run(options) {
    options = options || {};
    var storage = root.PasekaProStorage;
    var engine = root.PasekaProSyncEngine;
    if (!storage || !engine || typeof options.getLocalData !== 'function' || typeof options.applyData !== 'function') {
      status('Новый движок синхронизации недоступен', 'err');
      return false;
    }
    if (!root.navigator || root.navigator.onLine === false) {
      status('Нет интернета. Изменения сохранены на этом устройстве и ждут синхронизации.', 'err');
      return false;
    }

    var startedAt = new Date().toISOString();
    status('Подготовка локальных изменений к синхронизации…');
    await storage.flush();
    var device = await storage.getDeviceInfo();
    if (!device || !device.deviceId) throw new Error('Не удалось получить идентификатор устройства');

    // Capture the operation watermark before the data snapshot. Any edit made
    // afterwards receives a larger sequence and remains pending for the next run.
    var sequenceAtStart = Number(device.sequence) || 0;
    var localSnapshot = stripLocalPhotos(options.getLocalData());
    var localSnapshotJson = JSON.stringify(localSnapshot);
    var localPending = await storage.listPendingOperations();
    var safeDeviceId = deviceFileName(device.deviceId);
    var baselinePath = BASELINES_FOLDER + '/baseline-' + safeDeviceId + '.json';
    var baselinePayload = {
      type: 'baseline',
      schemaVersion: 1,
      deviceId: device.deviceId,
      createdAt: startedAt,
      sequenceAtCreation: sequenceAtStart,
      payload: localSnapshot
    };

    status('Проверка облачной папки…');
    await ensureFolders();

    var baselineUpload = await uploadJsonUnique(
      baselinePath,
      baselinePayload,
      'baseline',
      device.deviceId
    );
    var ownBaseline = baselineUpload.existing;
    var baselineWatermark = Number(ownBaseline.sequenceAtCreation) || 0;
    if (sequenceAtStart < baselineWatermark) {
      var sequenceReport = {
        generatedAt: new Date().toISOString(),
        deviceId: device.deviceId,
        baselineCount: 1,
        operationFileCount: 0,
        uploadedOperationCount: 0,
        conflictCount: 0,
        conflicts: [],
        rejectedOperations: [],
        duplicateOperationIds: [],
        blocked: true,
        reason: 'device-sequence-behind-baseline'
      };
      await saveReport(storage, sequenceReport);
      status('Синхронизация остановлена: локальная копия устройства старее облачного baseline. Данные не перезаписаны.', 'err');
      return false;
    }

    // One-time import of the previous single-file Yandex sync format.
    // The old file is never overwritten or deleted.
    var legacyBaselinePath = BASELINES_FOLDER + '/baseline-legacy-yandex.json';
    var legacyBaseline = await downloadJson(legacyBaselinePath);
    if (!legacyBaseline) {
      var legacyCloud = await downloadJson('app:/paseka-sync.json');
      if (legacyCloud) {
        if (!legacyCloud.data || !Array.isArray(legacyCloud.data.hives) ||
            !Array.isArray(legacyCloud.data.inspections)) {
          throw new Error('Старый файл синхронизации Яндекс.Диска повреждён. Он оставлен без изменений.');
        }
        legacyBaseline = {
          type: 'baseline',
          schemaVersion: 1,
          deviceId: 'legacy-yandex-disk',
          createdAt: legacyCloud.updatedAt || legacyCloud.data.updatedAt || startedAt,
          sequenceAtCreation: 0,
          payload: stripLocalPhotos(legacyCloud.data)
        };
        await uploadJsonUnique(
          legacyBaselinePath,
          legacyBaseline,
          'baseline',
          'legacy-yandex-disk'
        );
      }
    }

    var pendingToUpload = localPending.filter(function (operation) {
      return Number(operation.sequence) > baselineWatermark;
    });
    status('Отправка изменений: ' + pendingToUpload.length + '…');
    for (var i = 0; i < pendingToUpload.length; i += 1) {
      var operation = pendingToUpload[i];
      var operationPath = OPERATIONS_FOLDER + '/op-' + safeDeviceId + '-' + operation.sequence + '.json';
      await uploadJsonUnique(operationPath, operation, 'operation', operation.operationId);
    }

    status('Получение изменений других устройств…');
    var baselineFiles = await listFolder(BASELINES_FOLDER);
    var operationFiles = await listFolder(OPERATIONS_FOLDER);
    var baselines = await mapLimit(baselineFiles, 6, function (file) { return downloadJson(file.path); });
    var remoteOperations = await mapLimit(operationFiles, 8, function (file) { return downloadJson(file.path); });
    baselines = baselines.filter(Boolean);
    remoteOperations = remoteOperations.filter(Boolean);

    var baselineMerge = engine.mergeSnapshots(baselines);
    var report = {
      generatedAt: new Date().toISOString(),
      deviceId: device.deviceId,
      baselineCount: baselines.length,
      operationFileCount: remoteOperations.length,
      uploadedOperationCount: pendingToUpload.length,
      conflictCount: 0,
      conflicts: [],
      rejectedOperations: [],
      duplicateOperationIds: [],
      rejectedBaselines: baselineMerge.rejected || [],
      blocked: !!baselineMerge.blocked
    };

    if (baselineMerge.blocked || report.rejectedBaselines.length) {
      report.blocked = true;
      report.reason = baselineMerge.reason || 'invalid-remote-baseline';
      await saveReport(storage, report);
      status(
        baselineMerge.reason === 'provisional-identities-across-devices'
          ? 'Синхронизация остановлена: у старых записей нет стабильных ID. Данные не перезаписаны.'
          : 'Синхронизация остановлена: облачный baseline повреждён или имеет неизвестную версию. Локальные данные и очередь сохранены.',
        'err'
      );
      return false;
    }

    var applied = engine.apply(baselineMerge.data, remoteOperations, baselineMerge.writers);
    report.conflicts = (baselineMerge.conflicts || []).concat(applied.conflicts || []);
    report.conflictCount = report.conflicts.length;
    report.rejectedOperations = applied.rejected || [];
    report.duplicateOperationIds = applied.duplicateOperationIds || [];
    if (report.rejectedOperations.length) {
      report.blocked = true;
      report.reason = 'invalid-remote-operations';
      await saveReport(storage, report);
      status('Синхронизация остановлена: найдены повреждённые облачные операции. Локальная очередь не очищена.', 'err');
      return false;
    }

    // Never replace edits that were made while the network exchange was running.
    var currentNow = stripLocalPhotos(options.getLocalData());
    if (JSON.stringify(currentNow) !== localSnapshotJson) {
      report.blocked = true;
      report.reason = 'local-data-changed-during-sync';
      await saveReport(storage, report);
      status('Во время синхронизации данные изменились. Ничего не перезаписано — запусти синхронизацию ещё раз.', 'err');
      return false;
    }

    status('Сохранение объединённых данных…');
    await options.applyData(applied.data);
    await storage.acknowledgeOperations(localPending.map(function (operation) { return operation.operationId; }));
    await saveReport(storage, report);

    var pendingAfter = await storage.listPendingOperations();
    if (report.conflictCount) {
      status('Синхронизировано. Обнаружено конфликтов: ' + report.conflictCount + '. Скачай отчёт и проверь обе версии.', 'err');
    } else {
      status('Синхронизировано: ' + baselines.length + ' устройств, ' + applied.appliedOperationIds.length + ' изменений.', 'ok');
    }
    if (pendingAfter.length && !report.conflictCount) {
      status('Синхронизация завершена; осталось локальных изменений: ' + pendingAfter.length + '.', 'ok');
    }
    if (typeof root.renderStorageInfo === 'function') root.renderStorageInfo();
    return true;
  }

  root.PasekaProYandexSync = {
    run: run
  };
}(window));
