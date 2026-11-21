import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const passwordPlatforms = ['点众','七猫','知乎','番茄','边锋','掌阅','宜阅','凤凰网','巨量','创量'];
export function accountStore(directory = path.join(os.homedir(), '.chrome-auto-memory', 'flow-accounts')) {
  function read(id) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('账号引用无效');
    return JSON.parse(fs.readFileSync(path.join(directory, id), 'utf8'));
  }
  function summary({id, platform, label, username, revision = 0}) {
    return {id, platform, label, revision, hint: username.slice(0,1) + '•••' + username.slice(-1)};
  }
  function checked(id, revision) {
    const entry = read(id);
    if ((entry.revision ?? 0) !== revision) throw Object.assign(Error('账号已更新，请重新打开'), {status:409});
    return entry;
  }
  function write(entry) {
    const {platform, label, username, password} = entry;
    if (!passwordPlatforms.includes(platform) || ![label,username,password].every(v => typeof v === 'string' && v.trim() && v.length <= 1024)) throw Error('请填写平台、备注、账号和密码');
    entry.label = label.trim();
    entry.username = username.trim();
    fs.mkdirSync(directory, {recursive:true, mode:0o700});
    const temp = path.join(directory, randomUUID() + '.tmp');
    try {
      fs.writeFileSync(temp, JSON.stringify(entry), {flag:'wx', mode:0o600});
      fs.renameSync(temp, path.join(directory,entry.id));
    } finally { fs.rmSync(temp, {force:true}); }
    return summary(entry);
  }
  return {
    list() {
      if (!fs.existsSync(directory)) return [];
      return fs.readdirSync(directory).filter(name => /^[a-f0-9-]{36}$/.test(name)).map(id => summary(read(id)));
    },
    save({platform, label, username, password}) {
      return write({id:randomUUID(), platform,label,username,password,revision:1});
    },
    details(id) {
      const entry = read(id);
      return {...summary(entry), username:entry.username};
    },
    update({id,revision,label,username,password}) {
      const old = checked(id,revision);
      const entry = {...old,label,username,password:password === '' ? old.password : password,revision:revision+1};
      const account = write(entry);
      return {account, credentialsChanged:entry.username !== old.username || entry.password !== old.password};
    },
    remove({id,revision}) {
      checked(id,revision);
      fs.unlinkSync(path.join(directory,id));
    },
    forLogin(id, platform) {
      const entry = read(id);
      if (entry.platform !== platform) throw Error('账号所属平台不匹配');
      return entry;
    }
  };
}
