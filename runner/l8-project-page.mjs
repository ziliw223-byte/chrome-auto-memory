// Keep the returned project rows and the append dialogue in the same verified browser tab.
// This factory executes in that tab and uses the controls mounted by the project page.
export async function lookupProjectVideo(selector,entry) {
  const id=String(entry.material_id);
  const children=[...(selector.$children || [])], inputs=[];
  for (const vm of children) {
    if (vm.$options?.name==='ClSearchInput' && vm.model===selector.materialForm &&
        vm.$el?.getClientRects().length && vm.$el.offsetWidth) inputs.push(vm);
    children.push(...(vm.$children || []));
  }
  const input=inputs[0];
  const option=input?.filterList?.find(f=>f.value==='material_id' && f.type==='eq');
  if (inputs.length!==1 || !option || !/^\d+$/.test(id)) throw Error('当前项目素材页未显示唯一的精确 ID 搜索框');
  selector.$set(input.model,input.filterKey,option.value);
  input.handleSelectChange(option.value);
  input.search_keyword_input_proxy=id;
  input.handleChange();
  await selector.$nextTick();
  if (input.model[input.filterKey]!==option.value || String(input.model[input.valueKey])!==id ||
      input.model[input.typeKey]!==option.type) throw Error('可见素材搜索框未接纳该视频 ID');

  const table=selector.isListModel, key=table?'materialTableData':'materialList';
  const previous=selector[key], domain=table?'local-table':'local-grid';
  const manager=selector.materialRequestManager;
  if (!manager?.begin) throw Error('无法观察视频选择器的查询回执');
  const begin=manager.begin;
  let request, response, fields, allowed, accepted, cancelled, hasList, complete, timer;
  const finished=new Promise(resolve=>{complete=resolve;});
  // Observe a single native submit; delegate all acceptance and duplicate decisions to the page.
  manager.begin=function(name) {
    const ticket=begin.call(this,name);
    if (name!==domain || request) return ticket;
    request=ticket;
    return {...ticket,setParams(params) {
      fields={field:String(params.search_field || ''),type:String(params.search_type || ''),
        idMatches:String(params.search_keyword)===id,page:Number(params.page)};
      allowed=ticket.setParams(params);
      return allowed;
    },accepts(result) {
      cancelled=!!result?.__CANCEL__;
      hasList=Array.isArray(result?.list);
      accepted=ticket.accepts(result);
      if (accepted) response=result;
      return accepted;
    },release() {
      try {return ticket.release();} finally {complete(true);}
    }};
  };
  try {
    input.handleSubmit();
    // The page debounces searchMaterial, so begin may run after handleSubmit returns.
    const done=await Promise.race([finished,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),45000);})]);
    if (!request) throw Error('原生搜索未在时限内发起当前视图查询（'+domain+'，加载中='+!!selector.loadingMaterial+'）');
    if (!done) throw Error('原生视频 ID 查询未在时限内结束');
  } finally {clearTimeout(timer);manager.begin=begin;}
  if (!fields) throw Error('原生视频 ID 查询在生成参数前终止');
  if (fields.field!==option.value || fields.type!==option.type || !fields.idMatches || fields.page!==1) {
    throw Error('项目视频查询参数有变：字段='+fields.field+'，方式='+fields.type+'，ID相符='+fields.idMatches+'，页='+fields.page);
  }
  if (!allowed) throw Error('原生选择器未接受本次查询参数（请求已过期或同参数在途）');
  if (accepted===undefined) throw Error('视频查询已发起，但选择器没有收到供校验的响应');
  if (cancelled) throw Error('原生视频 ID 查询已取消');
  if (!hasList) throw Error('原生视频 ID 查询响应缺少列表');
  if (!accepted || !request.isCurrent()) throw Error('原生视频 ID 查询已被后续视图或请求取代');
  if (Number(response.cdw_status)===0) throw Error('原生视频 ID 查询报告数据加载失败');
  if (selector[key]===previous) throw Error('原生视频 ID 查询有回执，但当前素材列表未更新');
  const rows=selector[key], count=response.page_info?.total_count;
  if (count==null || !Array.isArray(rows) || !Number.isSafeInteger(Number(count)) ||
      rows.length!==Number(count) || rows.length!==response.list.length) throw Error('视频 ID '+id+' 查询未完整返回');
  if (!rows.length) throw Error('按项目当前可投筛选精确查询视频 ID '+id+' 返回 0 条');
  const hits=rows.filter(row=>String(row.material_id)===id);
  if (hits.length!==1 || rows.length!==1) {
    const sameName=rows.filter(row=>row.material_name===entry.material_name).map(row=>row.material_id);
    throw Error('视频 ID '+id+' 查询未唯一命中'+(sameName.length?'，同名结果 ID '+sameName.join('、'):''));
  }
  if (hits[0].material_name!==entry.material_name) throw Error('视频 ID '+id+' 的项目素材名称与 L4 不符');
  return hits[0];
}

async function projectControls(lookupVideo) {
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
    Object.assign(panel.model,{search_field:c.search_field,search_keyword:c.search_keyword,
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

  async function readProject(row) {
    const result=await query({page:1,page_size:100,conditions:JSON.stringify({search_field:'project_id',
      search_keyword:String(row.project_id),status_first:[],advertiser_ids:[String(row.advertiser_id)]})});
    const hits=result.list.filter(item=>String(item.project_id)===String(row.project_id) &&
      String(item.advertiser_id)===String(row.advertiser_id) && item.project_name===row.project_name);
    if (hits.length!==1 || Number(result.total_count)!==result.list.length) throw Error('项目身份或查询结果有变，请重新核对');
    return hits[0];
  }

  async function removeDisabled(rows) {
    const selected=[];
    for (const expected of rows) {
      const current=await readProject(expected);
      if (current.status_first!==panel.PROJECT_FIRST_STATUS.DISABLE) throw Error('项目已不处于未启用状态，已取消批量删除');
      selected.push(current);
    }
    const option=panel.operate.batchOptions.filter(item=>item.label==='批量删除');
    if (!selected.length || option.length!==1) throw Error('未找到项目批量删除菜单');
    option[0].handler(selected);
    const confirm=await wait(()=>[...document.querySelectorAll('.el-message-box')].filter(box=>box.offsetWidth).find(box=>
      box.innerText.includes('已选中 '+selected.length+' 个项目执行删除操作') && box.innerText.includes('已删除的项目无法恢复')),
      '项目删除确认摘要不符');
    const buttons=[...confirm.querySelectorAll('button')].filter(el=>el.innerText.trim()==='确定' && !el.disabled);
    if (buttons.length!==1) throw Error('无法确认项目删除按钮');
    awaitingReceipt=true;
    buttons[0].click();
    const outstanding=new Map(selected.map(row=>[String(row.project_id),row]));
    const deadline=Date.now()+45000;
    do {
      await sleep(1000);
      for (const [id,row] of outstanding) {
        if ((await readProject(row)).status_first===panel.PROJECT_FIRST_STATUS.DELETE) outstanding.delete(id);
      }
      if (!outstanding.size) {awaitingReceipt=false;return selected.length;}
    } while (Date.now()<deadline);
    throw Error('已请求批量删除，项目删除结果待核对');
  }

  async function selectMaterials(dialog,type,entries) {
    const openBatchSelector=()=>dialog.handleBatchMethodSelected({type,allocation:'same'});
    openBatchSelector();
    const carousel=type==='carousel';
    if (carousel) {
      // On first use the lazy component can mount after the dialog's next-tick open.
      await dialog.$nextTick();
      const vm=await wait(()=>dialog.carouselVisible && dialog.$refs.carouselSelector,'批量选择图文素材时选择器未加载');
      if (!vm.visible) openBatchSelector();
    }
    const selector=await wait(()=>{
      const vm=dialog.$refs[carousel?'carouselSelector':'materialSelector'];
      return vm && (carousel?vm.visible && vm.tabName==='LOCAL':vm.visible && vm.params?.material_type==='video' && vm.tabName==='material') && vm;
    },'批量选择素材未打开对应素材库');
    for (const entry of entries) {
      await wait(()=>!(carousel?selector.loading:selector.loadingMaterial),'素材选择器仍在加载');
      let hit;
      if (!carousel) {
        hit=await lookupVideo(selector,entry);
      } else {
        const form=selector.searchForm;
        form.file_name=entry.material_name;
        form.page=1;
        const seen=new Set();
        for (;;) {
          await selector.getCarouselMaterial();
          const list=selector.materialList;
          if (!Array.isArray(list)) throw Error('追加选择器没有返回图文清单');
          const matches=list.filter(r=>String(r.material_id)===String(entry.material_id) && r.material_name===entry.material_name);
          if (matches.length===1) {hit=matches[0];break;}
          const signature=list.map(r=>r.material_id).join(',');
          if (matches.length>1 || !list.length || seen.has(signature) || form.page*form.page_size>=Number(form.total_count) || list.length<form.page_size) break;
          seen.add(signature);
          if (++form.page>500) break;
        }
      }
      if (!hit) throw Error('追加选择器未找到同名同 ID 图文素材');
      if (hit.disabled || Number(hit.is_invalid) || Number(hit.is_deactivate) || [1,2].includes(Number(hit.unqualified_type)) || (carousel && selector.isInvalidMaterial(hit))) {
        throw Error('项目素材 '+entry.material_id+' 不可投：'+(hit.unable_reason || hit.disabled_reason || '选择器限制'));
      }
      selector.handleSelectMaterial(hit,false);
      if (!Object.values(selector.selectMaterial).some(r=>String(r.material_id)===String(entry.material_id))) throw Error('素材未被选择器接纳');
    }
    if (!sameIds(Object.values(selector.selectMaterial).map(r=>r.material_id),entries.map(r=>r.material_id))) throw Error('选择器实际勾选素材不符');
    await selector.handleSubmit();
    await wait(()=>!(carousel?dialog.carouselVisible:dialog.selectorVisible),'素材选择器未确认');
  }

  let awaitingReceipt=false;
  async function submit(payload,entries,previewOnly) {
    const ids=payload.groups.flatMap(g=>g.project_ids);
    const rows=[];
    for (const id of ids) {
      const row=projects.get(String(id));
      if (!row) throw Error('找不到本次核对的项目');
      rows.push(await readProject(row));
    }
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
    if (previewOnly) return {confirmation:button.closest('.oc-append-confirm-box').innerText,
      projects:ids.length,groups:dialog.groups.length,videos:video.length,carousels:carousel.length};
    const errors=()=>[...document.querySelectorAll('.el-message--error')].filter(el=>el.offsetWidth);
    const previousErrors=new Set(errors());
    awaitingReceipt=true;
    button.click();
    // A missing success dialog alone cannot establish a rejection.
    const explicitRefusal=()=>errors().find(el=>!previousErrors.has(el) &&
      /不予受理|不受理|重复素材|素材.{0,12}(已存在|重复)|请勿重复追加/.test(el.innerText));
    function checkRefusal() {
      const message=explicitRefusal();
      if (message) {awaitingReceipt=false;throw Error(message.innerText.trim());}
    }
    try {await completing;} catch (error) {checkRefusal();throw error;}
    await wait(()=>{checkRefusal();return !dialog.visible && [...document.querySelectorAll('.el-dialog.cl-tips-dialog')].some(el=>
      el.offsetWidth && el.innerText.includes('任务创建成功') && el.innerText.includes('批量操作任务') && el.innerText.includes('添加智擎项目创意'));},'补素材已请求，任务受理结果需核对',6000);
    return {};
  }
  return async (method,args)=>{
    try {return {ok:true,data:await (method==='query'?query(...args):method==='removeDisabled'?removeDisabled(...args):submit(...args))};}
    catch (e) {return {ok:false,message:e.message,rejected:!awaitingReceipt};}
  };
}

export async function withL8ProjectPage(port,action,{previewOnly=false}={}) {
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
    if (previewOnly) {
      await send('Network.enable',{});
      await send('Network.setBlockedURLs',{urls:['*/Toutiao/OcProjectMaterial/submit*']});
    }
    const factory=await send('Runtime.evaluate',{expression:'('+projectControls.toString()+')('+lookupProjectVideo.toString()+')',awaitPromise:true});
    const objectId=factory.result?.objectId;
    if (!objectId) throw Error('智擎项目页控件未就绪');
    async function call(method,...args) {
      const result=await send('Runtime.callFunctionOn',{objectId,functionDeclaration:'function(method,args){return this(method,args)}',
        arguments:[{value:method},{value:args}],awaitPromise:true,returnByValue:true});
      const value=result.result?.value;
      if (!value?.ok) throw Object.assign(Error(value?.message || '项目页无回执'),{rejected:value?.rejected===true});
      return value.data;
    }
    return await action({query:body=>call('query',body),removeDisabled:rows=>{
      if (previewOnly) throw Error('预览仅可读取项目');
      return call('removeDisabled',rows);
    },submit:(payload,entries)=>call('submit',payload,entries,previewOnly)});
  } finally {
    for (const c of calls.values()) clearTimeout(c.timer);
    ws?.close();
    await fetch(base+'/json/close/'+encodeURIComponent(tab.id),{signal:AbortSignal.timeout(5000)}).catch(()=>{});
  }
}
