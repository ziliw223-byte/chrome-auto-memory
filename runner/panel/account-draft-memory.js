// Each record is independent: another tab cannot replace the entire draft collection.
// Browser storage is isolated by this panel's origin, then by the served account.
(function (global) {
  'use strict';
  const prefix = 'jz1-account-draft:v1:';
  const clone = value => JSON.parse(JSON.stringify(value));
  const uuid = () => global.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  function create(storage, account) {
    if (!['A', 'B', 'C'].includes(account)) throw new Error('未确认本机账号，未暂存');
    const scope = prefix + account + ':';
    const key = id => { if (!/^[\w-]{1,100}$/.test(id)) throw new Error('草稿编号无效'); return scope + id; };
    const decode = raw => {
      const value = JSON.parse(raw);
      if (value.version !== 1 || value.acc !== account || !value.entry || value.entry.acc !== account || !['std', 'nb'].includes(value.entry.chain) || !value.id || !value.revision) throw new Error('草稿内容无法识别，原记录已保留');
      return value;
    };
    function read(id) { const raw = storage.getItem(key(id)); return raw === null ? null : decode(raw); }
    function list() {
      const rows = [];
      for (let i = 0; i < storage.length; i++) {
        const name = storage.key(i);
        if (name?.startsWith(scope)) rows.push(decode(storage.getItem(name)));
      }
      return rows.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    function write(record) {
      const next = clone(record);
      if (next.entry?.acc !== account) throw new Error('账号已变化，未覆盖草稿');
      let forked = false;
      if (next.id) {
        const current = read(next.id);
        if (!current || current.revision !== next.revision) { next.id = uuid(); forked = true; }
      } else next.id = uuid();
      next.version = 1; next.acc = account; next.revision = uuid(); next.updatedAt = Date.now();
      const raw = JSON.stringify(next);
      storage.setItem(key(next.id), raw);
      if (storage.getItem(key(next.id)) !== raw) throw new Error('草稿写入未确认，请勿关闭页面');
      return { record: next, forked };
    }
    function remove(id, revision) {
      const current = read(id);
      if (!current) return;
      if (current.revision !== revision) throw new Error('另一窗口已更新此草稿，已保留最新内容');
      storage.removeItem(key(id));
    }
    return { list, read, write, remove };
  }
  global.AccountDraftMemory = { create };
})(globalThis);
