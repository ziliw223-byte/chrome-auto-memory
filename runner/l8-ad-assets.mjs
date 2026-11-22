import { appendPayload, submitAppend } from './l8-project-material.mjs';

export function appendFollowMaterials({projects,entries,org,history,journal,record,submit,stage}) {
  const payload=appendPayload(projects,entries,org);
  const projectsToUpdate=new Set(projects.map(project=>project.project_id));
  const assetKeys=entries.map(entry=>entry.material_type+'|'+entry.material_id);
  const unresolved=history.some(row=>row.status==='review' && row.org===String(org) &&
    row.projectIds?.some(id=>projectsToUpdate.has(id)) && row.assetKeys?.some(key=>assetKeys.includes(key)));
  if (unresolved) return {status:'skipped',reason:'该项目上次追加的结果仍待核对'};
  return submitAppend(body=>submit(body,entries),journal,{
    ...record,org:String(org),names:entries.map(entry=>entry.material_name),assetKeys,
  },payload,stage);
}
