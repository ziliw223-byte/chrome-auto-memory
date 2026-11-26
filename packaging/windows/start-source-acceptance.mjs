import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const panel = new URL('../../runner/panel/panel.mjs', import.meta.url);
const machine = new URL('../../runner/machine.json', import.meta.url);
const license = new URL('../../runner/weekly-license.mjs', import.meta.url);
const policy = readFileSync(new URL('./weekly-policy.json', import.meta.url));
const fingerprint = '41555239b926217ddd32dfc95fc96343ecbcac749320f46b5456bc8580416cef';
if (createHash('sha256').update(policy).digest('hex') !== fingerprint) {
  throw new Error('年度授权清单指纹与打包版本不符');
}

const anchor = 'export const packagedSchedule = null;';
const source = readFileSync(license, 'utf8');
if (source.split(anchor).length !== 2) throw new Error('找不到唯一的授权清单注入位置');
const embedded = source.replace(anchor, () =>
  'export const packagedSchedule = ' + JSON.stringify(JSON.parse(policy)) + ';');
registerHooks({
  load(url, context, nextLoad) {
    if (url === license.href) return { format: 'module', source: embedded, shortCircuit: true };
    return nextLoad(url, context);
  },
});

if (process.argv[2] === '--check') {
  const { createLicense, packagedSchedule } = await import(license.href);
  createLicense(packagedSchedule, {});
  console.log('源码验收授权清单验证通过');
} else {
  // Match the Windows launcher, preserving any existing local machine settings.
  try {
    writeFileSync(machine, JSON.stringify({
      schemaVersion: 1, role: 'customer', accounts: ['A'], panelBind: '127.0.0.1', pages: ['jz1', 'l4'],
    }) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  process.env.YIFEN_EDITION = 'windows-customer';
  process.env.YIFEN_DESKTOP = '1';
  process.env.PANEL_BIND = '127.0.0.1';
  process.env.L1_REDIS_PORT ??= '16379';
  process.env.L1_PROBE_ALLOW = '1';
  await import(panel.href);
}
