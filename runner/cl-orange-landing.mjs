import { l4CustomerMessage } from './l4-diagnostics.mjs';
import {createHash} from 'node:crypto';
import {loadL4Accounts} from './acc-set-probe-core.mjs';

const numeric = value => /^[1-9]\d*$/.test(String(value ?? ''));
const siteId = page => String(page?.landing_page_id || page?.site_id || page?.id || '');
function publicSiteId(page) {
  try {
    const url = new URL(page.site_url);
    if (url.protocol === 'https:' && ['chengzijianzhan.com','www.chengzijianzhan.com'].includes(url.hostname)) {
      const match = /^\/tetris\/page\/([1-9]\d*)\/?$/.exec(url.pathname);
      if (match) return match[1];
    }
  } catch {}
  return numeric(page.site_id) ? String(page.site_id) : siteId(page);
}
class PageReadPending extends Error {}
export function orangeScope(parts) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
}
export async function readSeedTask(post, taskId) {
  const task = await post('/Toutiao/OcTask/copy',{id:taskId});
  const config = typeof task?.commit_config === 'string' ? JSON.parse(task.commit_config) : task?.commit_config;
  const form = config?.form_config || config;
  const landing = form?.landing_page_config || form?.landingPage || config?.landing_page_config || config?.landingPage;
  const template = landing?.selected_template || landing?.selectedTemplate;
  const name = [template?.landing_page_name, template?.site_name, template?.template_name, template?.templateName, template?.name]
    .find(value => typeof value === 'string' && value.trim()) || '';
  return {goal:config?.external_action || form?.external_action, keyword:[...name.trim()].slice(0,3).join('')};
}
export async function startSeedSiteSync(post, advertiser, taskId, checkStop=()=>{}, readTask=id=>readSeedTask(post,id)) {
  if (!numeric(advertiser) || !numeric(taskId)) throw Error('首投账户或任务 ID 无效');
  // The task-detail drawer reads commit_config and passes its external_action to orange_site_sync.
  const {goal} = await readTask(taskId);
  if (typeof goal !== 'string' || !goal.trim()) throw Error('首投任务未回显优化目标，本轮仅刷新并查列表');
  checkStop();
  const data = await post('/Toutiao/Tools/syncAssetsTaskCommonByManual', {
    advertiser_ids:[advertiser],type:'orange_site_sync',params:{external_action:goal.trim(),search:''},
  });
  const result = data?.data ?? data;
  const id = data?.batch_id || data?.task_id || data?.id || result?.batch_id || result?.task_id || result?.id || result;
  if (!['number','string'].includes(typeof id) || !String(id).trim()) throw Error('同步未返回任务号');
  return id;
}
export async function listSeedSites(get, advertiser, {refresh=false,keyword=''}={}) {
  if (!numeric(advertiser)) throw Error('首投媒体账户 ID 无效');
  const sites = new Map();
  const pageSize = 100;
  for (let page = 1; page <= 20; page++) {
    const data = await get('/Toutiao/Site/getSiteListByMediaAccount', {
      page, page_size:pageSize, advertiser_ids:[advertiser], company:'', keyword, search_field:'name',
      search_type:'like', search_keyword:keyword, refresh_task:refresh && page===1 ? 1 : 0, external_action:'', landing_type:'',
      is_use_filter:0, is_need_filter_external_action:true, is_quick_select:false,
    });
    if (!Array.isArray(data?.list)) throw new PageReadPending('橙子页列表缺失');
    for (const item of data.list) {
      const id = siteId(item);
      if (!numeric(id)) throw new PageReadPending('橙子页列表有无效页面 ID');
      if (sites.has(id)) throw new PageReadPending('橙子页列表翻页出现重复 ID');
      const name = String(item.landing_page_name || item.site_name || item.name || id);
      sites.set(id, {id, landing_page_id:id, site_id:String(item.site_id || id), name, landing_page_name:name,
        site_url:item.site_url || item.url || item.external_url || 'https://www.chengzijianzhan.com/tetris/page/'+(item.site_id || id)+'/'});
    }
    const total = Number(data.total ?? data.page_info?.total_count);
    if (data.list.length < pageSize || (Number.isSafeInteger(total) && total >= sites.size && sites.size === total)) return sites;
  }
  throw new PageReadPending('橙子页查到 20 页仍未完成，无法确认唯一页面');
}
export function pageGamePaths(html) {
  const match = /window\.__data\s*=\s*JSON\.parse\(\s*("(?:\\.|[^"\\])*")\s*[,)]/.exec(html);
  if (!match) throw Error('无法读取橙子页面的微信跳转配置');
  const paths = new Set();
  JSON.parse(JSON.parse(match[1]), (key,value) => {
    if (key === 'wechatAppletData' && value?.gamePath) paths.add(value.gamePath);
    return value;
  });
  return paths;
}
export async function readGamePaths(id) {
  if (!numeric(id)) throw Error('橙子页面 ID 无效');
  const response = await fetch('https://www.chengzijianzhan.com/tetris/page/'+id+'/?tag=pc_iframe',
    {signal:AbortSignal.timeout(15000),redirect:'error'});
  if (!response.ok) throw Error('橙子页面暂不可读（HTTP '+response.status+'）');
  return pageGamePaths(await response.text());
}
// Scope the internal account ID to this seed and authenticated session, including recovery reads.
export function seedSiteReader(get, post, advertiser, readPublic = readGamePaths) {
  let mediaAccountId;
  return async function read(id) {
    let detail;
    try {
      if (!mediaAccountId) {
        const [account] = await loadL4Accounts([advertiser], post);
        if (!numeric(account.media_account_id)) throw Error('创量内部媒体账户 ID 无效');
        mediaAccountId = String(account.media_account_id);
      }
      detail = await get('/Toutiao/Site/read', {site_id:id, media_account_id:mediaAccountId});
    } catch {
      return readPublic(id);
    }
    if (detail?.id != null && String(detail.id) !== id) throw Error('创量回显的建站 ID 与候选页不一致');
    if (String(detail?.id) === id && Array.isArray(detail.bricks)) {
      const applets = detail.bricks.filter(brick => brick?.name === 'XrWechatApplet');
      if (applets.length && applets.every(brick => typeof brick.game_path === 'string' && brick.game_path.trim())) {
        return new Set(applets.map(brick => brick.game_path));
      }
    }
    return readPublic(id);
  };
}

async function readSite(page, read) {
  const id = publicSiteId(page);
  try { return await read(id); }
  catch (error) { throw new PageReadPending('橙子页 '+id+' 暂未能核验：'+error.message); }
}
export async function matchNewSite(sites, baseline, promotionLink, read = readGamePaths, onCandidate = () => {}) {
  const old = new Set(baseline), matches = [];
  let pending;
  for (const [id,page] of sites) {
    if (old.has(id)) continue;
    let paths;
    try { paths = await readSite(page,read); }
    catch (error) { onCandidate(id, 'unreadable'); pending = error; continue; }
    const matched = paths.size === 1 && paths.has(promotionLink);
    onCandidate(id, matched ? 'matched' : paths.size === 0 ? 'no-wechat-path' : 'different-path');
    if (matched) matches.push(page);
  }
  if (matches.length > 1) throw Error('多个新增橙子页面命中同一推广链接，请核对页面 '+matches.map(siteId).join('、'));
  if (pending) throw pending;
  return matches[0];
}
export function configureOrange(cfg, stage, advertisers, page) {
  const actual = (cfg.selectAccountList || []).map(a => String(a.advertiser_id)).sort();
  if (!actual.length || JSON.stringify(actual)!==JSON.stringify([...advertisers].sort())) throw Error('橙子投放账户范围变化');
  if (stage === 'seed') {
    if (actual.length !== 1 || cfg.landingPage?.source !== 'template' || !cfg.landingPage?.selectedTemplate)
      throw Error('首投须为单个媒体账户，策略模板须选用创量落地页模板');
  } else {
    if (stage !== 'target' || !numeric(siteId(page))) throw Error('缺少已核对的橙子落地页');
    cfg.landingPage = {source:'orange',configMode:'uniform',selectedPages:[page],accountPageMap:{},
      selectedTemplate:null,manualLinks:[],accountManualLinkList:[]};
  }
}
function hasSelectedSite(doc,page) {
  const id = siteId(page), lp = doc?.landing_page_config;
  if (!numeric(id)) return false;
  const configured = lp && lp.source==='orange' && lp.config_mode==='uniform' &&
    lp.selected_pages?.length===1 && siteId(lp.selected_pages[0])===id && !Object.keys(lp.account_page_map || {}).length;
  if (lp && !configured) return false;
  const materials=doc?.project_materials || {};
  const urls=[...(materials.web_url_material_list || []),...(materials.external_url_material_list || [])]
    .map(row=>typeof row==='string' ? row : row.web_url || row.external_url || row.url || row.site_url);
  if (urls.length) return urls.every(raw=>{
    try {
      const url=new URL(raw);
      return url.protocol==='https:' && ['chengzijianzhan.com','www.chengzijianzhan.com'].includes(url.hostname) &&
        url.pathname.replace(/\/$/,'')==='/tetris/page/'+publicSiteId(page);
    } catch { return false; }
  });
  return Boolean(configured);
}
export function assertOrangePreview(preview, stage, advertisers, page, advertiserMap) {
  function check(projects, accountOf, docOf) {
    if (!Array.isArray(projects) || projects.length!==advertisers.length) throw Error('橙子预览项目数量与账户数不符');
    const seen = new Set();
    for (const project of projects) {
      const account = String(advertiserMap?.[String(accountOf(project))] || ''), doc = docOf(project);
      if (seen.has(account) || !advertisers.includes(account)) throw Error('橙子预览媒体账户不符');
      seen.add(account);
      if (stage === 'seed') continue;
      if (!hasSelectedSite(doc,page))
        throw Error('媒体账户 '+account+' 未回显已核对的橙子落地页 '+siteId(page));
    }
  }
  check(preview?.preview_area?.projectsByAccount?.flatMap(group=>group.projects),p=>p.accountId,p=>p.doc);
  check(preview?.commit_ad_data?.payload?.projects,p=>Object.keys(p.native_anchor_config?.micro_game_paths || {})[0],p=>p);
}

// Serialize only the shared seed. Target runners still use their normal account leases.
const shanghaiHour = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23',
});
function orangeHourKeywords(acceptedAt, now) {
  if (!Number.isSafeInteger(acceptedAt) || acceptedAt <= 0 || acceptedAt > now) return [];
  const hour = 3600000, start = Math.floor(acceptedAt / hour) * hour;
  const times = [start];
  if (acceptedAt - start < 120000) times.push(start-hour);
  if (now >= start+hour) times.push(start+hour);
  return times.map(time => {
    const parts = Object.fromEntries(shanghaiHour.formatToParts(time).map(({type,value})=>[type,value]));
    return `${parts.month}_${parts.day}_${parts.hour}:`;
  });
}

export function orangeCoordinator(store) {
  const active = new Map();
  async function locked(id, operation) {
    while (active.has(id)) await active.get(id).catch(()=>{});
    const run = (async () => {
      const release = store.claim(id);
      try {
        let state;
        try { state = store.read(id); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        return await operation(state);
      } finally { release(); }
    })();
    active.set(id,run);
    try { return await run; } finally { if (active.get(id)===run) active.delete(id); }
  }
  return async function ensure({id,seedKey,promotionLink,needsPage,list,submit,read,onAccepted,onAttempt,startSync,syncStatus,searchKeyword,hourlySearch=false,now=Date.now,onDiagnostic=()=>{},checkStop=()=>{},wait=ms=>new Promise(r=>setTimeout(r,ms)),rounds=8}) {
    // Pinned pages are immutable. Each target can verify its link concurrently.
    // Only the creation and discovery path writes state and needs the per-book lock.
    let pinned;
    try { pinned=store.read(id); } catch (error) { if (error.code!=='ENOENT') throw error; }
    async function prepare(state) {
      if (state && state.seedKey!==seedKey) throw Error('此推广链接已有首投记录，请选回原首投 CID');
      if (!state) {
        state = {id,seedKey,baseline:[...(await list()).keys()]};
        store.write(state);
      }
      if (!state.taskId) {
        const result = await submit(state.seedAttemptKey, async key => {
          const baseline = [...(await list()).keys()];
          checkStop();
          state.baseline = baseline;
          state.seedAttemptKey = key;
          store.write(state); // Persist the lookup key before the replacement runner can submit.
        });
        const taskId = String(result.submitState?.taskId || result.taskId || '');
        if (!['accepted','verified'].includes(result.submitState?.status) || !numeric(taskId)) {
          const detail = result.customerMessage ? '' : l4CustomerMessage({ stderr: result.stderrTail, template: result.template, timeout: result.timeout });
          const note = result.note || result.error || '请核对首投记录';
          throw Error('首投未取得受理回执：' + [detail, note].filter(Boolean).join(' '));
        }
        state.taskId = taskId;
        state.acceptedAt = now();
        store.write(state);
      }
      onAccepted?.(state.taskId);
      if (needsPage) {
        let syncId, syncNote='', keyword='';
        if (!state.page && searchKeyword) {
          try { keyword = await searchKeyword(state.taskId); }
          catch { onDiagnostic('page-keyword-unavailable',{}); }
        }
        for (let round=0;round<rounds;round++) {
          checkStop();
          onAttempt?.(round+1,rounds);
          if (syncId && syncStatus) {
            try {
              const status = await syncStatus(syncId);
              onDiagnostic('sync-status', {round:round+1, syncId:String(syncId),
                processing:status?.processing?.length || 0, errors:status?.error?.length || 0,
                accounts:Array.isArray(status?.error) ? status.error.slice(0,10).map(item => ({
                  id:[item?.advertiser_id,item?.account_id,item?.media_account_id,item].find(numeric),
                  code:[item?.error_code,item?.code,item?.errorCode].find(code => /^-?\d+$/.test(String(code ?? ''))),
                })) : []});
              if (!status?.processing?.length) {
                syncNote=status?.error?.length ? '同步返回账户错误' : '';
                syncId=null;
              } else syncNote='同步任务处理中';
            } catch { syncNote='暂未取得同步结果'; }
            checkStop();
          }
          let reason = '橙子页列表尚未查到与本书推广链接匹配的新增页面';
          try {
            if (state.page) {
              const paths = await readSite(state.page,read || readGamePaths);
              if (paths.size && (paths.size!==1 || !paths.has(promotionLink)))
                throw Error('已记录的橙子页推广链接已变化，请核对页面 '+siteId(state.page));
              if (paths.size) break;
              reason = '橙子页 '+publicSiteId(state.page)+' 尚未回显微信跳转配置';
            } else {
              const hours = hourlySearch ? orangeHourKeywords(state.acceptedAt,now()) : [];
              const inspected = new Map();
              const readOnce = id => {
                checkStop();
                if (!inspected.has(id)) inspected.set(id,(read || readGamePaths)(id));
                return inspected.get(id);
              };
              const report = (id,result)=>onDiagnostic('page-candidate',{round:round+1,id,result});
              let page;
              if (hours.length) {
                const candidates = new Map();
                for (const hour of hours) {
                  checkStop();
                  const sites = await list({refresh:round>0 && hour===hours[0],keyword:hour});
                  for (const [id,site] of sites) candidates.set(id,site);
                }
                onDiagnostic('page-list-hour',{round:round+1,hours,count:candidates.size});
                page = await matchNewSite(candidates,state.baseline,promotionLink,readOnce,report);
              }
              if (!page) {
                checkStop();
                const sites = await list({refresh:round>0 && !hours.length,keyword});
                onDiagnostic('page-list', {round:round+1, count:sites.size, baselineCount:state.baseline.length, nameFiltered:!!keyword});
                page = await matchNewSite(sites,state.baseline,promotionLink,readOnce,report);
              }
              if (!page && keyword) {
                checkStop();
                const allSites = await list({refresh:false});
                onDiagnostic('page-list-fallback',{round:round+1,count:allSites.size});
                page = await matchNewSite(allSites,state.baseline,promotionLink,readOnce,report);
              }
              if (page) { state.page=page;delete state.baseline;store.write(state);break; }
            }
          } catch (error) {
            if (!(error instanceof PageReadPending) && error.name!=='TimeoutError' &&
                !/^(?:fetch failed|创量接口 HTTP (?:408|429|5\d\d))$/.test(error.message)) throw error;
            reason = error.message;
          }
          if (round+1>=rounds)
            throw Error('首投任务 '+state.taskId+' 已受理，查页 '+rounds+'/'+rounds+' 次：'+reason+(syncNote?'（'+syncNote+'）':'')+'。可从原行继续查页');
          if ((round===0 || round===3) && !state.page && !syncId && startSync) {
            checkStop();
            try {
              syncId=await startSync(state.taskId);
              onDiagnostic('sync-started',{round:round+1,syncId:String(syncId)});
            }
            catch (error) { syncNote='同步未确认：'+error.message; }
          }
          await wait(15000);
        }
      }
      return state;
    }
    return pinned?.taskId && pinned.page ? prepare(pinned) : locked(id,prepare);
  };
}
