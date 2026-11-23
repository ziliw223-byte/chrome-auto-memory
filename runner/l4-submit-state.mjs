// Closed submission facts only; never persist raw output or config values.
// Shanghai wall time is the value selected in the scheduling drawer.
export function scheduleError(value, now = Date.now()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return '请选择有效的北京时间';
  const at = Date.parse(value + '+08:00');
  const offset = 8 * 3600000;
  if (!Number.isFinite(at) || new Date(at + offset).toISOString().slice(0,19) !== value) return '请选择有效的北京时间';
  if (at < now + 15 * 60000) return '预约时间已不足提前 15 分钟，请重新选择';
  if (Math.floor((at + offset) / 86400000) > Math.floor((now + offset) / 86400000) + 13) return '预约日期须在含今天的 14 天内';
  return '';
}
const STATUSES = new Set(['not-requested', 'pending', 'dry', 'accepted', 'verified', 'failed', 'unknown']);
const REASONS = new Set(['not-requested', 'awaiting-submit', 'dry-verified', 'accepted', 'verified', 'materials-required', 'dependency-missing', 'schedule-invalid', 'preview-word-package-50000', 'preview-rejected', 'unique-rejected', 'duplicate-blocked', 'config-invalid', 'submit-response-unknown', 'verification-failed', 'submit-failed', 'receipt-missing', 'receipt-invalid']);
export function submitState(status, { requested = true, taskId = '', reason = '', projectConflicts } = {}) {
  const id = /^[1-9][0-9]{0,31}$/.test(String(taskId)) ? String(taskId) : '';
  const valid = STATUSES.has(status) ? status : 'unknown';
  const invalidReceipt = ['accepted', 'verified'].includes(valid) && !id;
  const conflicts = valid === 'failed' && reason === 'unique-rejected' && Array.isArray(projectConflicts)
    ? projectConflicts.flatMap(row => {
      const advertiserId = String(row?.advertiserId ?? '');
      const uniqueKey = typeof row?.uniqueKey === 'string' ? row.uniqueKey : '';
      const projectIds = Array.isArray(row?.projectIds)
        ? [...new Set(row.projectIds.map(String).filter(id => /^[1-9][0-9]{0,31}$/.test(id)))] : [];
      return /^[1-9][0-9]{0,31}$/.test(advertiserId) && uniqueKey.trim() && projectIds.length
        ? [{ advertiserId, uniqueKey, projectIds }] : [];
    }) : [];
  return { ...(conflicts.length ? { projectConflicts: conflicts } : {}), requested: requested === true, status: invalidReceipt ? 'unknown' : valid, taskId: id,
    reason: invalidReceipt ? 'receipt-invalid' : REASONS.has(reason) ? reason : 'submit-failed' };
}
export function submitFailure(error = {}) {
  const raw = String(error?.message || error || '');
  let reason = 'submit-failed';
  if (/缺素材|CL_MAT_IDS|materials-required/.test(raw)) reason = 'materials-required';
  else if (/ERR_MODULE_NOT_FOUND|Cannot find module/.test(raw)) reason = 'dependency-missing';
  else if (/12h 内同书同链|submit-duplicate-blocked/.test(raw)) reason = 'duplicate-blocked';
  else if (/项目名冲突/.test(raw)) reason = 'unique-rejected';
  else if (error.code === 'schedule-invalid') reason = 'schedule-invalid';
  else if (error.code === 'preview-word-package-50000') reason = error.code;
  else if (/preview/.test(raw)) reason = 'preview-rejected';
  else if (/submit-config-invalid|fixture 缺失|真发缺/.test(raw)) reason = 'config-invalid';
  else if (error.exit === 7) reason = 'verification-failed';
  else if (error.exit === 6) reason = 'submit-response-unknown';
  if (error.submitAttempted && reason !== 'verification-failed') reason = 'submit-response-unknown';
  return submitState(['submit-response-unknown', 'verification-failed'].includes(reason) ? 'unknown' : 'failed', { reason, taskId: error.taskId, projectConflicts: error.projectConflicts });
}
export function parseSubmitState(child = {}, { requested = false } = {}) {
  if (!requested) return submitState('not-requested', { requested: false, reason: 'not-requested' });
  let last = null;
  for (const line of String(child.stdout || '').split('\n')) {
    if (!line.startsWith('[submit-state] ')) continue;
    try { const value = JSON.parse(line.slice(15)); last = submitState(value.status, value); } catch {}
  }
  if (!last || !last.requested) return submitState('unknown', { reason: 'receipt-missing' });
  if (['accepted', 'verified'].includes(last.status) && child.exitCode !== 0) return submitState('unknown', { taskId: last.taskId, reason: 'verification-failed' });
  return last;
}
