// Keep the returned project rows and the append dialogue in the same verified browser tab.
// This factory executes in that tab and uses the controls mounted by the project page.
async function projectControls() {
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  async function wait(read, label, timeout=20000) {
    const deadline=Date.now()+timeout;
    do {
      const result=read();
      if (result) return result;
      await sleep(100);
    } while (Date.now()<deadline);
    throw Error(label);
  }
  function component(name) {
    const root=document.querySelector('.oc-project-panel')?.__vue__ || document.querySelector('#app')?.__vue__;
    if (!root) return null;
    let parent=root;
    while (parent && parent.$options?.name!=='OcProjectPanel') parent=parent.$parent;
    const queue=[parent || root.$root || root];
    for (const vm of queue) {
      if (vm.$options?.name===name) return vm;
      queue.push(...vm.$children);
    }
    return null;
  }
  const panel=await wait(()=>component('OcProjectPanel'),'未打开已登录的智擎项目页');
  await wait(()=>!panel.indicator.loading && (panel.indicator.list?.length || panel.indicator.getParams().base_infos?.length),
    '项目页指标尚未就绪');
  const projects=new Map();
  function sameIds(actual,expected) {
    const norm=ids=>ids.map(String).sort();
    return JSON.stringify(norm(actual))===JSON.stringify(norm(expected));
  }
  async function query(body) {
    const c=JSON.parse(body.conditions);
    // Use the table's cross-page selection query. It loads the fields required by the append dialog.
    Object.assign(panel.model,{search_field:'project_name',search_keyword:c.search_keyword,
      status_first:c.status_first,advertiser_id:c.advertiser_ids,created:[]});
    await panel.$nextTick();
    const result=await panel.query({pagination:{pageSize:body.page_size,currentPage:body.page},
      sort:{prop:'stat_cost',order:'descending'},isSelectPages:true});
    if (!Array.isArray(result?.data) || result.total==null) throw Error('项目页未返回完整列表');
    for (const row of result.data) {
      if (typeof row.project_id==='number' && !Number.isSafeInteger(row.project_id)) throw Error('项目 ID 精度不足');
      projects.set(String(row.project_id),row);
    }
    return {list:result.data,total_count:result.total};
  }

  async function selectMaterials(dialog,type,entries) {
    dialog.handleBatchMethodSelected({type,allocation:'same'});
    const carousel=type==='carousel';
    const selector=await wait(()=>{
      const vm=dialog.$refs[carousel?'carouselSelector':'materialSelector'];
      return vm && (carousel?vm.visible && vm.tabName==='LOCAL':vm.visible && vm.tabName==='material') && vm;
    },'批量选择素材未打开对应素材库');
    for (const entry of entries) {
      await wait(()=>!(carousel?selector.loading:selector.loadingMaterial),'素材选择器仍在加载');
      const form=carousel?selector.searchForm:selector.materialForm;
      if (carousel) form.file_name=entry.material_name;
      else {
        form.search_type='name';
        form.search_keyword=entry.material_name;
      }
      form.page=1;
      let hit;
      const seen=new Set();
      for (;;) {
        if (carousel) await selector.getCarouselMaterial();
        else await selector.searchMaterial();
        const list=!carousel && selector.isListModel?selector.materialTableData:selector.materialList;
        if (!Array.isArray(list)) throw Error('追加选择器没有返回素材清单');
        const matches=list.filter(r=>String(r.material_id)===String(entry.material_id) && r.material_name===entry.material_name);
        if (matches.length===1) {hit=matches[0];break;}
        const signature=list.map(r=>r.material_id).join(',');
        if (matches.length>1 || !list.length || seen.has(signature) || form.page*form.page_size>=Number(form.total_count) || list.length<form.page_size) break;
        seen.add(signature);
        if (++form.page>500) break;
      }
      if (!hit || hit.disabled || Number(hit.is_invalid) || Number(hit.is_deactivate) || [1,2].includes(Number(hit.unqualified_type)) || (carousel && selector.isInvalidMaterial(hit))) throw Error('追加选择器未找到可用的同名同 ID 素材');
      selector.handleSelectMaterial(hit,false);
      if (!Object.values(selector.selectMaterial).some(r=>String(r.material_id)===String(entry.material_id))) throw Error('素材未被选择器接纳');
    }
    if (!sameIds(Object.values(selector.selectMaterial).map(r=>r.material_id),entries.map(r=>r.material_id))) throw Error('选择器实际勾选素材不符');
    await selector.handleSubmit();
    await wait(()=>!(carousel?dialog.carouselVisible:dialog.selectorVisible),'素材选择器未确认');
  }

  let awaitingReceipt=false;
  async function submit(payload,entries) {
    const ids=payload.groups.flatMap(g=>g.project_ids);
    const rows=ids.map(id=>projects.get(String(id)));
    if (!rows.length || rows.some(r=>!r || r.status_first!==panel.PROJECT_FIRST_STATUS.ENABLE)) throw Error('项目查询结果已变化');
    panel.operate.openAppendMaterial(rows);
    const dialog=await wait(()=>component('OcAppendMaterialDialog'),'批量追加素材面板未就绪');
    const upload=await wait(()=>component('UploadTargetField'),'追加面板未提供组织账户');
    const org=String(payload.ebp_advertiser_id);
    const opts=await upload.queryEbpAccounts({keyword:org,page:1,pageSize:50});
    const matches=opts.data.filter(r=>String(r.advertiser_id)===org);
    if (matches.length!==1 || dialog.uploadTarget!=='ebp') throw Error('L4 组织账户未在追加面板精确命中');
    upload.handleEbpAdvertiserChange(matches[0].advertiser_id);
    await dialog.$nextTick();
    if (String(dialog.ebpAdvertiserId)!==org) throw Error('追加面板组织账户选择未生效');
    const video=entries.filter(m=>m.material_type==='video'), carousel=entries.filter(m=>m.material_type==='carousel');
    if (!entries.length || video.length+carousel.length!==entries.length) throw Error('追加素材类型不符');
    if (video.length) await selectMaterials(dialog,'video',video);
    if (carousel.length) await selectMaterials(dialog,'carousel',carousel);
    if (!sameIds(dialog.groups.flatMap(g=>g.project_ids),ids) || dialog.groups.some(g=>
      !sameIds(g.videoMaterials.map(m=>m.material_id),video.map(m=>m.material_id)) ||
      !sameIds(g.carouselMaterials.map(m=>m.material_id),carousel.map(m=>m.material_id)) || g.imageMaterials.length)) throw Error('分组素材与全部相同分配结果不符');
    if (dialog.submitDisabled || dialog.riskInfo?.hasRisk) throw Error('追加面板要求人工检查素材');
    // This opens the platform's own summary before the actual submission.
    const completing=dialog.handleSubmit();
    const button=await wait(()=>[...document.querySelectorAll('.oc-append-confirm-box button')].find(el=>el.offsetWidth && el.innerText.trim()==='确认提交'),'未出现确认追加素材摘要');
    if (button.disabled) throw Error('追加确认按钮不可用');
    awaitingReceipt=true;
    button.click();
    await completing;
    await wait(()=>!dialog.visible && [...document.querySelectorAll('.el-dialog.cl-tips-dialog')].some(el=>
      el.offsetWidth && el.innerText.includes('任务创建成功') && el.innerText.includes('批量操作任务') && el.innerText.includes('添加智擎项目创意')),'补素材已请求，任务受理结果需核对',6000);
    return {};
  }
  return async (method,args)=>{
    try {return {ok:true,data:await (method==='query'?query(...args):submit(...args))};}
    catch (e) {return {ok:false,message:e.message,rejected:!awaitingReceipt};}
  };
}

export async function withL8ProjectPage(port,action) {
  const base='http://127.0.0.1:'+Number(port);
  const url='https://cl.mobgi.com/promotion/ad/toutiao-oc/project';
  const tab=await (await fetch(base+'/json/new?'+encodeURIComponent(url),{method:'PUT',signal:AbortSignal.timeout(10000)})).json();
  if (!tab.id || !tab.webSocketDebuggerUrl) throw Error('智擎项目标签创建失败');
  let ws;
  const calls=new Map();
  let serial=0;
  function send(method,params) {
    return new Promise((resolve,reject)=>{
      const id=++serial;
      const timer=setTimeout(()=>{calls.delete(id);reject(Error('智擎页面操作超时'));},120000);
      calls.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({id,method,params}));
    });
  }
  try {
    ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('智擎项目页连接超时')),10000);
      ws.onopen=()=>{clearTimeout(timer);resolve();};
      ws.onerror=()=>{clearTimeout(timer);reject(Error('智擎项目页连接失败'));};
    });
    ws.onmessage=event=>{
      const message=JSON.parse(event.data), call=calls.get(message.id);
      if (!call) return;
      calls.delete(message.id);
      clearTimeout(call.timer);
      if (message.error || message.result?.exceptionDetails) {
        call.reject(Error(message.result?.exceptionDetails?.exception?.description || message.error?.message || '智擎项目页面异常'));
      } else call.resolve(message.result);
    };
    // The target may initially be about:blank; wait for its own document before retaining a VM reference.
    const deadline=Date.now()+20000;
    let loaded=false;
    while (Date.now()<deadline) {
      const r=await send('Runtime.evaluate',{expression:'location.origin + location.pathname',returnByValue:true});
      if (r.result.value===url) { loaded=true;break; }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    if (!loaded) throw Error('智擎项目页未就绪，请核对本档登录');
    const factory=await send('Runtime.evaluate',{expression:'('+projectControls.toString()+')()',awaitPromise:true});
    const objectId=factory.result?.objectId;
    if (!objectId) throw Error('智擎项目页控件未就绪');
    async function call(method,...args) {
      const result=await send('Runtime.callFunctionOn',{objectId,functionDeclaration:'function(method,args){return this(method,args)}',
        arguments:[{value:method},{value:args}],awaitPromise:true,returnByValue:true});
      const value=result.result?.value;
      if (!value?.ok) throw Object.assign(Error(value?.message || '项目页无回执'),{rejected:value?.rejected===true});
      return value.data;
    }
    return await action({query:body=>call('query',body),submit:(payload,entries)=>call('submit',payload,entries)});
  } finally {
    for (const c of calls.values()) clearTimeout(c.timer);
    ws?.close();
    await fetch(base+'/json/close/'+encodeURIComponent(tab.id),{signal:AbortSignal.timeout(5000)}).catch(()=>{});
  }
}
