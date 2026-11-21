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
  function summary({id, platform, label, username}) {
    return {id, platform, label, hint: username.slice(0,1) + '•••' + username.slice(-1)};
  }
  return {
    list() {
      if (!fs.existsSync(directory)) return [];
      return fs.readdirSync(directory).filter(name => /^[a-f0-9-]{36}$/.test(name)).map(id => summary(read(id)));
    },
    save({platform, label, username, password}) {
      if (!passwordPlatforms.includes(platform) || ![label,username,password].every(v => typeof v === 'string' && v.trim() && v.length <= 1024)) throw Error('请填写平台、备注、账号和密码');
      fs.mkdirSync(directory, {recursive:true, mode:0o700});
      const id = randomUUID(), entry = {id, platform, label:label.trim(), username:username.trim(), password};
      const temp = path.join(directory, id + '.tmp');
      try {
        fs.writeFileSync(temp, JSON.stringify(entry), {flag:'wx', mode:0o600});
        fs.renameSync(temp, path.join(directory,id));
      } finally { fs.rmSync(temp, {force:true}); }
      return summary(entry);
    },
    forLogin(id, platform) {
      const entry = read(id);
      if (entry.platform !== platform) throw Error('账号所属平台不匹配');
      return entry;
    }
  };
}
