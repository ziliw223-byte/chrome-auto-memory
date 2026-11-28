/* Durable browser handoff. IndexedDB transactions serialize consumers across tabs. */
(function (scope) {
  'use strict';
  const keyOf = row => row._queueKey || JSON.stringify([row.deliveryId || '', row.acc || 'A', row.book, row.plat, row.chain, row.accSet || '', row.accSetContext?.digest || '', row.accSetContext?.executionDigest || '', row.nc]);
  const runId = () => scope.crypto?.randomUUID?.() || `run-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let database;
  function open() {
    if (!database) database = new Promise((resolve, reject) => {
      if (!scope.indexedDB) return reject(new Error('浏览器不支持持久队列，未接收或派发'));
      const request = scope.indexedDB.open('yifen-l4-handoff', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('queue', { keyPath: 'key' }); request.result.createObjectStore('history', { keyPath: 'runId' }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('队列升级被其他窗口阻挡'));
    });
    return database;
  }
  async function transaction(stores, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite'); let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('队列事务未提交，未派发'));
      try { action(tx, value => { result = value; }); } catch (error) { tx.abort(); reject(error); }
    });
  }
  let lastBatchAt = 0;
  async function enqueue(rows) {
    return transaction(['queue'], tx => {
      const store = tx.objectStore('queue');
      const at = Math.max(Date.now(), lastBatchAt + 1);
      lastBatchAt = at;
      for (const [batchIndex,row] of rows.entries()) {
        if (!row || !row.book || !row.nc || !(row.promoteLink || row.page)) throw new Error('队列行缺少 L1 契约');
        const key = keyOf(row), request = store.get(key);
        request.onsuccess = () => { if (!request.result) store.put({ key, row, state: 'pending', at, batchIndex }); };
      }
    });
  }
  async function read(storeName) { return transaction([storeName], (tx, result) => { tx.objectStore(storeName).getAll().onsuccess = event => result(event.target.result); }); }
  // Only material selection changes; preserve the delivery identity and L1 contract.
  async function updateMaterials(row, ids, names, matchingRows = [], options = {}, extraOptions = {}) {
    const groups = options?.ids ? options : null;
    const { onlyUnselected = false, matKind = 'ordinary' } = {...options,...extraOptions};
    if (!Array.isArray(ids) || ids.length > 20 || ids.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) throw new Error('素材ID须为最多20个正整数');
    const matIds = ids.map(Number), matNames = Array.isArray(names) ? names.map(String).slice(0, ids.length) : [];
    let matGroupIds = [], matGroupNames = [];
    if (groups && Array.isArray(groups.ids) && groups.ids.length) {
      if (groups.ids.length > 10 || groups.ids.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) throw new Error('图文组ID须为最多10个正整数');
      matGroupIds = groups.ids.map(Number);
      matGroupNames = Array.isArray(groups.names) ? groups.names.map(String).slice(0, matGroupIds.length) : [];
      if (matGroupNames.length !== matGroupIds.length) throw new Error('图文组名须与组ID等长');
    }
    return transaction(['queue'], (tx, result) => {
      const store = tx.objectStore('queue');
      const keys = new Set([row, ...matchingRows].map(keyOf));
      for (const key of keys) {
        const request = store.get(key);
        request.onsuccess = () => {
          const current = request.result;
          if (!current || current.state !== 'pending') { tx.abort(); return; }
          // 并集：onlyUnselected 判空须同时看图文组——否则 L8 自动选材路（groups=null）会把已勾的组清空
          if (onlyUnselected && (current.row.matIds?.length || current.row.matGroupIds?.length)) { tx.abort(); return; }
          current.row = { ...current.row, matIds, matNames, matKind, matGroupIds, matGroupNames };
          store.put(current);
        };
      }
      result({ matIds, matNames, matKind, matGroupIds, matGroupNames });
    });
  }
  async function revalidate(row, context) {
    return transaction(['queue'], (tx, result) => {
      const store = tx.objectStore('queue'), request = store.get(keyOf(row));
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.recoveryRunId || current.runId !== row._clientRunId ||
            current.row.accSetContext?.executionDigest !== row.accSetContext?.executionDigest ||
            (current.state !== 'pending' && !(current.state === 'blocked' &&
              current.receipt?.error === 'acc-set-context-changed' && current.receipt.saveState === 'not-sent'))) return result(false);
        Object.assign(current.row, {accSetContext:context});
        current.state = 'pending';
        delete current.runId;
        delete current.startedAt;
        delete current.receipt;
        delete current.recovery;
        store.put(current);
        result(true);
      };
    });
  }
  async function claim(row) {
    return transaction(['queue'], (tx, result) => {
      const store = tx.objectStore('queue'), key = keyOf(row), request = store.get(key);
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.state !== 'pending' ||
            current.row.accSetContext?.executionDigest !== row.accSetContext?.executionDigest) return result(null);
        current.state = 'running'; current.runId = runId(); current.startedAt = Date.now(); store.put(current); result(current.runId);
      };
    });
  }
  async function complete(row, id, receipt) {
    return transaction(['queue', 'history'], tx => {
      const store = tx.objectStore('queue'), request = store.get(keyOf(row));
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.runId !== id) { tx.abort(); return; }
        current.state = receipt.status === 'ok' ? 'done' : 'blocked'; current.receipt = { ...receipt, runId: id };
        if (receipt.recovery) current.recovery = receipt.recovery;
        store.put(current);
        tx.objectStore('history').put({ ...receipt, runId: id });
      };
    });
  }
  // Recovery never resets a delivery to pending. The server owns write eligibility.
  async function claimRecovery(row) {
    return transaction(['queue'], (tx, result) => {
      const store = tx.objectStore('queue'), request = store.get(keyOf(row));
      request.onsuccess = () => {
        const current = request.result;
        if (!current || ['pending', 'done', 'discarded'].includes(current.state)) return result(null);
        if (current.recoveryLeaseUntil > Date.now()) return result(null);
        const stale = !!current.recoveryRunId;
        const recovery = current.recovery || current.receipt?.recovery || {};
        const action = stale || current.state === 'running' ? 'reconcile' :
          ['create-retry', 'submit-resume', 'reconcile'].includes(recovery.action) ? recovery.action : 'reconcile';
        current.recoveryRunId = runId(); current.recoveryLeaseUntil = Date.now() + 11 * 60e3;
        store.put(current);
        result({ id: current.recoveryRunId, recoveryId: recovery.id || '', clientRunId: current.runId || '', action });
      };
    });
  }
  async function completeRecovery(row, id, receipt) {
    return transaction(['queue', 'history'], (tx, result) => {
      const store = tx.objectStore('queue'), request = store.get(keyOf(row));
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.recoveryRunId !== id) { tx.abort(); return; }
        delete current.recoveryRunId; delete current.recoveryLeaseUntil;
        // A read-only reconciliation may race the original request completing.
        if (current.state === 'done') { store.put(current); result(current); return; }
        current.state = receipt.status === 'ok' ? 'done' : receipt.error === 'recovery-running' ? 'running' : 'blocked';
        current.receipt = { ...receipt, runId: id };
        if (receipt.recovery) current.recovery = receipt.recovery;
        store.put(current); tx.objectStore('history').put(current.receipt); result(current);
      };
    });
  }
  // Retain only the delivery identity after cleanup: replay must not create a second run.
  const tombstone = (current, state = current.state) => ({ key: current.key, row: { acc: current.row.acc || 'A' }, state, runId: current.runId, at: current.at });
  async function discardMany(rows) {
    return transaction(['queue'], (tx, result) => {
      const store = tx.objectStore('queue'), removed = [], busy = [];
      result({ removed, busy });
      for (const key of new Set(rows.map(keyOf))) {
        const request = store.get(key);
        request.onsuccess = () => {
          const current = request.result;
          if (current?.state === 'running' || current?.recoveryLeaseUntil > Date.now()) { busy.push(key); return; }
          if (current) store.put(tombstone(current, 'discarded'));
          removed.push(key);
        };
      }
    });
  }
  async function removeHistory(runIds) {
    const ids = new Set(runIds.filter(Boolean));
    return transaction(['queue', 'history'], tx => {
      const history = tx.objectStore('history');
      for (const id of ids) history.delete(id);
      const cursor = tx.objectStore('queue').openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        const current = entry.value;
        if (ids.has(current.runId) && current.state !== 'running') {
          if (['done', 'discarded'].includes(current.state)) entry.update(tombstone(current));
          else { delete current.receipt; entry.update(current); } // Failed rows remain independently clearable.
        }
        entry.continue();
      };
    });
  }
  scope.L4Queue = { keyOf, enqueue, updateMaterials, revalidate, claim, complete, claimRecovery, completeRecovery, discard: row => discardMany([row]), discardMany, removeHistory, rows: () => read('queue'), history: () => read('history') };
})(globalThis);
