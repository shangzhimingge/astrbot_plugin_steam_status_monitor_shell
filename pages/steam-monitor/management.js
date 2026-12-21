"use strict";

// Bind per-render controls; keep the page's original draft and submission lock.
function bindMaintenance({byId,panel,queueBatch,renderDraft,playerLabel,groupLabel,prefs}){
  const maintenance="/api/groups/maintenance";
  async function downloadFile(payload,name){
    try{
      const result=await API.post(maintenance,payload);
      if(!result?.file)throw new Error();
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([JSON.stringify(result.file)],{type:"application/json"}));
      a.download=name+".json";
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),15000);
    }catch{toast("导出失败，请检查文件和管理权限。","error")}
  }
  async function planMaintenance(payload,label){
    if(!panel.isConnected||!allowIndependentAction()||mappingEdit||quickInput())return;
    groupCommit.busy=true;
    try{
      const data=await API.post(maintenance,payload);
      if(!panel.isConnected)return;
      if(data.error||data.status==="error")throw new Error();
      if(payload.kind==="upload"){
        if(!data.backup?.id)throw new Error();
        toast("快照已导入，请刷新备份列表再预览恢复。");
        return;
      }
      if(!Array.isArray(data.lines)||(data.lines.length&&!data.token))throw new Error();
      if(!data.lines.length){toast("没有可自动处理的变更");return}
      if(hasDraft()||quickInput()||mappingEdit)return;
      queueBatch({kind:"maintenance",expected:data.expected,label,lines:data.lines,
        request:{path:maintenance,payload:{...payload,token:data.token,confirmed:true}}},"请在 3 分钟内核对并提交。");
    }catch{toast("检查失败，请确认文件格式、完整性和管理权限。","error")}
    finally{groupCommit.busy=false;if(panel.isConnected)renderDraft()}
  }
  byId("repair-plan").onclick=()=>planMaintenance({kind:"repair"},"清理重复、孤立分发及补齐唯一会话");
  byId("export-settings").onclick=()=>downloadFile({kind:"export"},"steam-settings");
  byId("backup-upload").onclick=async()=>{
    const file=byId("backup-file").files?.[0],kind=byId("upload-kind").value;
    if(!file||file.size>8*1024*1024){toast("请选择 8 MB 以内的 JSON 文件","error");return}
    try{
      await planMaintenance({kind,raw:await file.text()},kind==="settings"?"恢复常规配置":"替换通知及榜单订阅");
    }catch{toast("读取文件失败","error")}
  };
  byId("monitor-history").onclick=async()=>{
    const out=byId("history-output");
    if(!out.hidden){out.hidden=true;return}
    try{
      const {history,backup}=await API.post(maintenance,{kind:"history"});
      const states={damaged:"核验异常",disabled:"已关闭",waiting:"等待调度",retry:"快照或清理失败，下分钟重试",failed:"多次失败，请检查健康、权限与磁盘",ok:"完成"};
      const status="自动备份："+(states[backup?.state]||"未知")+" "+(backup?.day||"")+(backup?.attempts?" · 尝试 "+backup.attempts+" 次":"");
      out.textContent=status+(backup?.latest?" · 快照 "+backup.latest:"")+(backup?.reason?" · "+backup.reason:"")+"\n"+(history.map(item=>new Date(item.at*1000).toLocaleString()+" · "+item.action).join("\n")||"本次运行暂无变更");
      out.hidden=false;
    }catch{toast("读取操作记录失败","error")}
  };

  async function inspectPlayer(p,button){
    button.disabled=true;
    const stamp=t=>t?new Date(t*1000).toLocaleString():"—";
    try{
      const info=await API.get("/api/poll/player?steamid="+encodeURIComponent(p.sid));
      if(!button.isConnected)return;
      const s=info.stats;
      const lines=[playerLabel(p)+" · 主群 "+groupLabel(info.primary)+(info.running?"":"（未运行）"),
        "最近成功 "+stamp(s.success)+" · 下次到期 "+stamp(info.due),
        (s.schedule||"暂无间隔记录")+" · 连续失败 "+(s.failures||0)+" "+(s.reason||""),
        "游戏会话 "+(info.game||"无")+" · 退出确认期限 "+stamp(info.exit_deadline)];
      for(const [gid,policies] of Object.entries(info.policies)){
        const names={global:"全局",group:"群",player:"玩家"};
        const rules=Object.entries(policies).map(([kind,item])=>prefs.kinds[kind]+"："+(item.eligible===false?"群停用或会话无效":!item.enabled?"关":item.allowed?"开":"静默")+"（"+names[item.source]+"）");
        lines.push(groupLabel(gid)+" · "+rules.join(" "));
      }
      const ready=info.running&&!info.wait;
      if(!ready){toast(info.wait?"刷新冷却 "+info.wait+" 秒":"未运行","error");await pageConfirm(lines.join("\n"));return}
      if(await pageConfirm([...lines,"立即仅刷新该玩家？与全局手动刷新共享 60 秒冷却。"].join("\n"))&&button.isConnected){
        const result=await API.post("/api/poll/player",{steamid:p.sid});
        toast(result.ok?"已刷新":result.error||"请核对轮询诊断",result.ok?"success":"error");
      }
    }catch{toast("请核对监控范围、Key 状态和冷却时间","error")}
    finally{button.disabled=false}
  }

  return {downloadFile,inspectPlayer};
}

async function renderPush(){
  const d=await API.get("/api/push/settings");const c=document.getElementById("content");
  c.innerHTML=`<h2 class="page-title">每日推送设置</h2>
    <div class="card mb-20">
      <div class="card-title">排行榜推送时间</div>
      <div class="flex gap-8" style="align-items:center">
        <input id="push-hour" aria-label="排行榜推送小时" class="form-input" type="number" min="0" max="23" step="1" value="${escapeAttr(d.rank_push_hour)}" style="width:80px"><span>时</span>
        <input id="push-min" aria-label="排行榜推送分钟" class="form-input" type="number" min="0" max="59" step="1" value="${escapeAttr(d.rank_push_minute)}" style="width:80px"><span>分</span>
        <button class="btn btn-primary" onclick="updPush()">保存</button>
      </div>
    </div>
    <div class="card mb-20"><div class="card-title">榜单内容范围</div><select id="push-rank-scope" class="form-input" onchange="setRankScope(this.value)" style="max-width:360px"><option value="group" ${d.rank_push_all?"":"selected"}>每个群独立统计本群玩家</option><option value="global" ${d.rank_push_all?"selected":""}>所有目标群共享全局榜单</option></select><p class="permission-help" style="margin-top:8px">默认使用分群榜单；只有显式选择全局模式时，目标群才会收到同一张总榜。</p></div>
    <div class="card"><div class="card-title">接收每日榜单的群聊</div><div class="relation-tools">
      <input class="form-input" id="push-search" placeholder="搜索群名或群号" aria-label="搜索订阅群">
      <button class="btn btn-sm" id="push-enable">订阅匹配群</button>
      <button class="btn btn-sm" id="push-disable">取消匹配群订阅</button>
    </div>${listPager("push")}<div id="push-group-list"></div></div>`;
  const allG=d.all_groups||[],pushG=new Set(d.rank_push_groups||[]),stale=new Set(d.orphan_groups||[]);
  const subscriptions=document.getElementById("push-group-list"),search=document.getElementById("push-search");
  let names={},matched=[],saving=false;
  const scopeField=document.getElementById("push-rank-scope");
  function showSubscriptions(){
    const q=search.value.trim().toLowerCase();
    matched=allG.filter(gid=>[gid,names[gid]].some(v=>String(v||"").toLowerCase().includes(q)));
    subscriptions.innerHTML=pushWindow.rows(matched).map(gid=>`<div class="form-group"><label class="flex gap-8"><input type="checkbox" ${pushG.has(gid)?"checked":""} ${saving?"disabled":""} onchange="togGroup(${jsArg(gid)},this.checked)"><span>群${escapeHtml(gid)} ${escapeHtml(names[gid]||"")}${stale.has(gid)?" · 仅剩订阅，建议核对":""}</span></label></div>`).join("");
    scopeField.disabled=saving;
  }
  const pushWindow=listWindow(id=>document.getElementById(id),"push",subscriptions,showSubscriptions);
  search.oninput=()=>{pushWindow.reset();showSubscriptions()};
  showSubscriptions();
  API.get("/api/groups/names").then(result=>{
    if(!subscriptions.isConnected)return;
    names=result.group_names||{};
    showSubscriptions();
  }).catch(()=>{});
  async function saveSubscription(path,payload){
    if(saving)return;
    saving=true;
    showSubscriptions();
    try{
      const result=await API.post("/api/push/"+path,payload);
      if(!result?.ok)throw new Error(result?.error||"保存失败");
      const current=await API.get("/api/push/settings");
      if(!Array.isArray(current.rank_push_groups))throw new Error("请刷新核对");
      pushG.clear();
      for(const id of current.rank_push_groups)pushG.add(id);
      d.rank_push_all=current.rank_push_all;
      if(payload.scope?d.rank_push_all!==(payload.scope==="global"):
        payload.group_ids.some(id=>pushG.has(id)!==path.endsWith("/add")))throw new Error("回读不一致");
      toast("已保存并核对每日榜单设置");
    }catch(error){toast(error.message+"，请刷新核对","error")}
    finally{saving=false;scopeField.value=d.rank_push_all?"global":"group";showSubscriptions()}
  }
  async function batchSubscribe(on){
    const ids=matched.filter(gid=>pushG.has(gid)!==on&&(!on||!stale.has(gid)));
    if(saving||!ids.length)return;
    if(await pageConfirm((on?"订阅":"取消订阅")+"以下 "+ids.length+" 个群？\n"+ids.join("、"))&&subscriptions.isConnected)
      await saveSubscription(on?"groups/add":"groups/remove",{group_ids:ids});
  }
  document.getElementById("push-enable").onclick=()=>batchSubscribe(true);
  document.getElementById("push-disable").onclick=()=>batchSubscribe(false);
  const hour=document.getElementById("push-hour"),minute=document.getElementById("push-min");
  let savingTime=false;
  window.updPush=async()=>{
    if(savingTime)return;
    const h=hour.valueAsNumber,m=minute.valueAsNumber;
    if(!Number.isInteger(h)||!Number.isInteger(m)||!hour.checkValidity()||!minute.checkValidity()){
      toast("小时应为 0–23 的整数，分钟应为 0–59 的整数","error");return;
    }
    const patch={};
    if(h!==d.rank_push_hour)patch.rank_push_hour=h;
    if(m!==d.rank_push_minute)patch.rank_push_minute=m;
    if(!Object.keys(patch).length){toast("没有改动");return}
    savingTime=true;
    try{
      const result=await API.post("/api/push/update",patch);
      if(!result.ok)throw new Error(result.error||"推送时间保存失败");
      d.rank_push_hour=result.rank_push_hour??h;
      d.rank_push_minute=result.rank_push_minute??m;
      if(hour.valueAsNumber===h)hour.value=d.rank_push_hour;
      if(minute.valueAsNumber===m)minute.value=d.rank_push_minute;
      toast("已更新");
    }catch(error){toast(error.message,"error")}
    finally{savingTime=false}
  };
  window.togGroup=(gid,on)=>saveSubscription(on?"groups/add":"groups/remove",{group_ids:[gid]});
  window.setRankScope=scope=>saveSubscription("rank-scope",{scope});
}

// Only rows on screen are windowed. Batch actions always receive the entire filtered list.
// Display order only: never sort the selection Map, draft or succession list.
const groupCollator=new Intl.Collator("zh-CN",{numeric:true,sensitivity:"base"});
function orderedDirectory(directory,groups,mode){
  const compare=groupCollator.compare;
  function priority(g){
    const monitored=Boolean(groups[g.id]?.length);
    if(mode==="active")return Number(!monitored);
    if(mode==="new")return Number(monitored);
    return 0;
  }
  return directory.slice().sort((a,b)=>
    Number(!!a.conflict)-Number(!!b.conflict)||priority(a)-priority(b)||
    (mode==="id"?0:compare(a.name||a.id,b.name||b.id))||
    compare(a.id,b.id)||compare(a.platform||"",b.platform||""));
}

// Stable partition: a complete ID or exact name should not hide on a later page.
function searchMatches(rows,query,fields){
  const term=query.trim().toLowerCase();
  if(!term)return rows;
  const exact=[],partial=[];
  for(const row of rows){
    const values=fields(row).map(value=>String(value??"").toLowerCase());
    if(values.includes(term))exact.push(row);
    else if(values.some(value=>value.includes(term)))partial.push(row);
  }
  return exact.concat(partial);
}

function listPager(prefix){
  return `<div id="${prefix}-pager" class="relation-tools" hidden>
  <button id="${prefix}-prev" class="btn btn-sm">上一页</button><span id="${prefix}-page"></span>
  <button id="${prefix}-next" class="btn btn-sm">下一页</button>
</div>`;
}

function listWindow(byId,prefix,list,render,size=150){
  const node=id=>byId(prefix+"-"+id);
  let page=0;
  function move(step){
    page+=step;
    list.scrollTop=0;
    render();
  }
  node("prev").onclick=()=>move(-1);
  node("next").onclick=()=>move(1);
  return {
    reset(){page=0;list.scrollTop=0},
    rows(items){
      const pages=Math.max(1,Math.ceil(items.length/size));
      page=Math.max(0,Math.min(pages-1,page));
      node("pager").hidden=pages===1;
      node("prev").disabled=!page;
      node("next").disabled=page+1>=pages;
      node("page").textContent=(page+1)+" / "+pages+(["monitor","joined","routes","push"].includes(prefix)?" · 全选覆盖所有匹配页":"");
      return items.slice(page*size,(page+1)*size);
    }
  };
}

// 只索引编辑范围内已有的关系与草稿，不枚举所有玩家和群的组合。
function indexCandidates(ids,groups,players,pending){
  const index=new Map();
  const sessions=new Map(groups.filter(g=>!g.blocked).map(g=>[g.id,g.session]));
  function entry(id){
    if(!index.has(id))index.set(id,{
      existing:0,covered:new Set(),locked:new Set(),active:new Set(),edited:new Set(),
    });
    return index.get(id);
  }
  for(const sid of ids){
    const p=players.get(sid), change=pending.get(sid);
    const removed=change&&new Set(change.removed);
    for(const id of [p.primary,...p.routes]){
      if(!id)continue;
      const item=entry(id);
      if(item.covered.has(sid))continue;
      item.existing++;
      // 明确移除的原分发仍计为已覆盖，批量补齐不覆盖移除意图。
      item.covered.add(sid);
      if(id===p.primary||id===change?.preferred)item.locked.add(sid);
      else if(removed?.has(id))item.edited.add(sid);
      else item.active.add(sid);
    }
  }
  for(const sid of ids){
    const change=pending.get(sid);
    if(!change)continue;
    if(change.preferred)entry(change.preferred).locked.add(sid);
    for(const g of change.added){
      const item=entry(g.id);
      if(item.covered.has(sid))continue;
      item.covered.add(sid);
      // 同号群只在草稿锁定的会话上显示新增，目录外不推断会话。
      if(item.locked.has(sid)||sessions.get(g.id)!==g.session)continue;
      item.active.add(sid);
      item.edited.add(sid);
    }
  }
  return index;
}


// Keep the old response shape for SDKs/servers without compact snapshots.
// Dense fan-out needs at most two display objects per SteamID.
function expandGroupSnapshot(data){
  if(!data?.format)return data?.groups;
  if(data.format!=="groups-v1"||!data.groups||Array.isArray(data.groups)||typeof data.groups!=="object"||
     !data.players||Array.isArray(data.players)||typeof data.players!=="object")throw new Error("监控快照格式异常");
  const groups=Object.create(null),primary=new Map(),routes=new Map();
  for(const [gid,rows] of Object.entries(data.groups)){
    if(!Array.isArray(rows))throw new Error("监控群数据不完整");
    groups[gid]=rows.map(row=>{
      if(!Array.isArray(row)||row.length!==2)throw new Error("监控关系不完整");
      const [sid,pushed]=row, profile=data.players[sid];
      if(typeof sid!=="string"||typeof pushed!=="boolean"||profile?.sid!==sid)throw new Error("玩家数据不完整");
      const cache=pushed?routes:primary;
      if(!cache.has(sid))cache.set(sid,{...profile,is_push_group:pushed});
      return cache.get(sid);
    });
  }
  return groups;
}

async function verifyMaintenance({kind,raw,expected}){
  const result=await API.post("/api/groups/maintenance",{kind,raw,target_digest:expected,verify_only:true});
  if(typeof result?.matches!=="boolean")throw new Error("维护结果未确认，请重新读取，勿重复提交");
  return result.matches;
}
