// runner/l1-redis-conf.mjs —— L1 认证状态服务（lite）配置唯一真源
//
// 2026-11-19 作者令「统一 boot 的 node/端口/目录路径」：boot-services.sh 的 shell 变量、
// l1-redis-lite.mjs / l1-redis-keepalive.mjs 的 argv、redis-client.mjs 的连接参数，全部对齐本文件默认值。
//
// 优先级：CLI(--port/--dir) > env(L1_REDIS_PORT / L1_REDIS_DIR / L1_REDIS_LOG) > 本文件缺省
// 数据目录按端口分目录 → 6399 冒烟实例与 6379 常驻实例的 AOF/物理隔离，杜绝双写同一份 AOF。
// runner/tmp/ 不在同步面 → 各机数据、pid、密钥天然隔离（mac-source-local-data 边界）。
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, '..');
export const DEFAULT_PORT = 6379;

const argOf = (argv, key) => {
  const i = argv.indexOf(key);
  return i >= 0 && argv[i + 1] !== undefined && !String(argv[i + 1]).startsWith('--') ? String(argv[i + 1]) : '';
};

export function resolveConf(env = process.env, argv = []) {
  const port = +(argOf(argv, '--port') || env.L1_REDIS_PORT || DEFAULT_PORT);
  const dir = argOf(argv, '--dir') || env.L1_REDIS_DIR || path.join(PROJECT_ROOT, 'runner', 'tmp', `l1-redis-lite-${port}`);
  return {
    port,
    dir,
    pidfile: path.join(dir, 'lite.pid'),
    aof: path.join(dir, 'auth.aof'),
    log: env.L1_REDIS_LOG || path.join(os.homedir(), `l1-redis-lite-${port}.log`),
    host: '127.0.0.1',          // 信任边界：只绑回环，无 AUTH 无 TLS（见 docs/L1认证缓存-架构.md 风险边界节）
  };
}
