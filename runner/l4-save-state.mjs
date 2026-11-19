// Machine-readable write facts survive immediate exit; never infer them from an exit code.
import fs from 'node:fs';
const rank = { 'not-sent': 0, unknown: 1, saved: 2, verified: 3 };
export function createSaveState(write = line => fs.writeSync(1, line + '\n')) {
  let fact = { saveState: 'not-sent', strategyId: '', stage: 'init' };
  return (saveState, strategyId = '', stage = '') => {
    if (!(saveState in rank)) throw new Error('invalid-save-state');
    if (rank[saveState] < rank[fact.saveState]) throw new Error('save-state-regression');
    fact = { saveState, strategyId: String(strategyId || fact.strategyId || ''), stage: String(stage || fact.stage) };
    write('[save-state] ' + JSON.stringify(fact));
    return { ...fact };
  };
}
export function parseSaveState(output) {
  let fact = { saveState: 'unknown', strategyId: '', stage: 'legacy-unmarked' }, seen = false;
  for (const line of String(output || '').split('\n')) {
    const at = line.indexOf('[save-state] '); if (at < 0) continue;
    let row; try { row = JSON.parse(line.slice(at + 13)); } catch { continue; }
    if (!row || !(row.saveState in rank)) continue;
    if (seen && rank[row.saveState] < rank[fact.saveState]) continue;
    fact = { saveState: row.saveState, strategyId: String(row.strategyId || fact.strategyId || ''), stage: String(row.stage || '') }; seen = true;
  }
  return { ...fact, canRelease: seen && fact.saveState === 'not-sent' };
}
