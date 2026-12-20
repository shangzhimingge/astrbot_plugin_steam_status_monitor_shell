// Steam Monitor Admin
const bridge = window.AstrBotPluginPage;

function parsePluginEndpoint(url) {
  const [rawPath, rawQuery = ""] = String(url).split("?", 2);
  const endpoint = rawPath
    .replace(/^\/?api\/?/, "")
    .replace(/^\/+|\/+$/g, "");
  const params = {};
  for (const [key, value] of new URLSearchParams(rawQuery)) {
    params[key] = value;
  }
  return {endpoint, params};
}

const API = {
  async get(url) {
    const {endpoint, params} = parsePluginEndpoint(url);
    return bridge.apiGet(endpoint, Object.keys(params).length ? params : undefined);
  },
  async post(url, data) {
    const {endpoint} = parsePluginEndpoint(url);
    return bridge.apiPost(endpoint, data || {});
  },
};
document.querySelectorAll(".nav-item").forEach(it=>{it.addEventListener("click",()=>{const p=it.dataset.page;if(p)navigateTo(p)})});

async function navigateTo(page,params){
  if(groupCommit.busy||pageDialogResolve){
    toast("请先完成当前操作。","error");
    return;
  }
  const panel=document.getElementById("monitored-panel");
  if(panel){
    if(document.querySelector("#content .modal-overlay.show")){
      toast("请先处理或关闭当前弹窗。","error");
      return;
    }
    const input=quickInput();
    if(hasDraft()||groupCommit.readRequired||input||mappingEdit){
      const message="群聊管理还有未提交的内容或待核对的结果。继续切换页面？"+
        "草稿仅在本页内存中保留，刷新或关闭会丢失。"+
        (input?"输入内容会保留，返回后请重新核对目标群。":"");
      if(!await pageConfirm(message)||!panel.isConnected||groupCommit.busy)return;
      pendingInput=input;
    }
  }
  const t=document.getElementById("hplayer-tooltip");if(t)t.style.display="none"
  document.querySelectorAll(".nav-item").forEach(i=>i.classList.toggle("active",i.dataset.page===page));
  const c=document.getElementById("content");
  c.innerHTML='<div class="page-loading"><span class="mdi mdi-loading mdi-spin"></span><p>加载中...</p></div>';
  try{const pages={dashboard:renderDashboard,gantt:renderGantt,heatmap:()=>renderHeatmap(params),groups:renderGroups,push:renderPush,qqofficial:renderQQOfficial,settings:renderSettings,test:renderTest};await(pages[page]||renderDashboard)()}
  catch(e){c.innerHTML=`<div class="empty-state"><span class="mdi mdi-alert-circle"></span><p>加载失败: ${escapeHtml(e.message)}</p><button class="btn btn-primary mt-8" onclick="navigateTo(${jsArg(page)})">重试</button></div>`}
}

function toast(msg,t){const e=document.createElement("div");e.className=`toast toast-${t||"success"}`;e.textContent=msg;document.body.appendChild(e);setTimeout(()=>e.remove(),3000)}
let pageDialogResolve=null;
let pageDialogMode="confirm";
function showPageDialog({title,label="",mode="confirm",value=""}){
  const overlay=document.getElementById("page-dialog");
  const inputWrap=document.getElementById("page-dialog-input-wrap");
  const input=document.getElementById("page-dialog-input");
  document.getElementById("page-dialog-title").textContent=title;
  document.getElementById("page-dialog-label").textContent=label;
  inputWrap.style.display=mode==="prompt"?"block":"none";
  input.value=value;
  pageDialogMode=mode;
  overlay.classList.add("show");
  if(mode==="prompt")setTimeout(()=>input.focus(),0);
  return new Promise(resolve=>{pageDialogResolve=resolve})
}
function pagePrompt(title,label){return showPageDialog({title,label,mode:"prompt"})}
function pageConfirm(title){return showPageDialog({title,mode:"confirm"})}
window.resolvePageDialog=confirmed=>{
  const overlay=document.getElementById("page-dialog");
  const input=document.getElementById("page-dialog-input");
  overlay.classList.remove("show");
  if(!pageDialogResolve)return;
  const resolve=pageDialogResolve;
  pageDialogResolve=null;
  resolve(confirmed?(pageDialogMode==="prompt"?input.value.trim():true):(pageDialogMode==="prompt"?null:false))
};
function steamTheme(){return{backgroundColor:"transparent",textStyle:{color:"#e1e8ed"},legend:{textStyle:{color:"#aeb9c2"}},tooltip:{backgroundColor:"#2a475e",borderColor:"#355066",textStyle:{color:"#e1e8ed"}}}}
function disposeChart(id){const el=document.getElementById(id);if(el){const inst=echarts.getInstanceByDom(el);if(inst)inst.dispose()}}
function initChart(id){disposeChart(id);const el=document.getElementById(id);return el?echarts.init(el):null}
const coverCache=new Map();
async function loadCover(gameid){
  if(!gameid)return"";
  if(coverCache.has(gameid))return coverCache.get(gameid);
  try{
    const data=await API.get(`/api/games/cover/${gameid}`);
    const url=data.data_url||"";
    coverCache.set(gameid,url);
    return url
  }catch(_){
    coverCache.set(gameid,"");
    return""
  }
}

// ====== Dashboard ======
let dashPeriod="week";
async function renderDashboard(){
  const data=await API.get("/api/dashboard/stats");
  const c=document.getElementById("content");
  c.innerHTML=`<div class="flex-between mb-20"><h2 class="page-title">仪表盘</h2>
    <div class="tab-bar" id="dash-tabs">
      <button class="tab-btn" data-p="today">今天</button><button class="tab-btn" data-p="yesterday">昨天</button>
      <button class="tab-btn active" data-p="week">一周</button><button class="tab-btn" data-p="month">一个月</button>
    </div></div>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-value">${data.total_groups}</div><div class="stat-label">监控群聊</div></div>
      <div class="stat-card"><div class="stat-value">${data.total_players}</div><div class="stat-label">监控玩家</div></div>
      <div class="stat-card"><div class="stat-value">${data.today_active_players}</div><div class="stat-label">今日活跃</div></div>
      <div class="stat-card"><div class="stat-value">${data.total_bindings}</div><div class="stat-label">账号绑定</div></div>
    </div>
    <div class="charts-row">
      <div class="card"><div class="card-title">玩家排行</div><div class="rank-img-wrapper"><img id="rank-image" style="max-width:100%;border-radius:var(--border-radius-lg)" onclick="document.getElementById('img-overlay').classList.add('show');document.getElementById('overlay-img').src=this.src"></div></div>
      <div class="card"><div class="card-title">热门游戏</div><div id="chart-top-games" class="chart-box" style="height:480px"></div></div>
    </div>
    <div class="card"><div class="card-title">在线玩家 (${data.players?.length||0}人)</div><div id="dash-player-cards" class="flex flex-wrap gap-8"></div></div>`;
  renderDashPlayerCards(data.players||[]);
  document.querySelectorAll("#dash-tabs .tab-btn").forEach(btn=>{btn.addEventListener("click",async()=>{document.querySelectorAll("#dash-tabs .tab-btn").forEach(b=>b.classList.remove("active"));btn.classList.add("active");dashPeriod=btn.dataset.p;await loadDashboardCharts()})});
  await loadDashboardCharts();
}

function renderDashPlayerCards(players){
  const container=document.getElementById("dash-player-cards");if(!container)return;
  if(!players.length){container.innerHTML='<span style="color:var(--text-muted)">暂无玩家</span>';return}
  players.sort((a,b)=>{const sA=a.gameid?0:a.personastate>0?1:5;const sB=b.gameid?0:b.personastate>0?1:5;return sA-sB});
  container.innerHTML=players.map(p=>{
    const playing=!!p.gameid;const online=p.personastate>0;
    const border=playing?"var(--accent-green)":online?"var(--accent)":"var(--border-color)";
    const stxt=playing?`🎮 ${escapeHtml(p.game||"游戏中")}`:online?"● 在线":"○ 离线";
    const sc=playing?"var(--accent-green)":online?"var(--accent)":"var(--text-muted)";
    return `<div class="dash-pcard" data-sid="${escapeAttr(p.sid)}" style="border-color:${border}" onclick="navigateTo('heatmap',{player:${jsArg(p.sid)}})">
      <div class="dash-pav"><span class="mdi mdi-loading mdi-spin"></span></div>
      <div><div style="font-size:13px;font-weight:500;color:var(--text-bright)">${escapeHtml(p.name)}</div><div style="font-size:11px;color:${sc}">${stxt}</div></div></div>`
  }).join("");
  Promise.all(players.map(p=>loadAvatar(p.sid).then(av=>{const c=document.querySelector(`.dash-pcard[data-sid="${CSS.escape(String(p.sid))}"]`);if(!c)return;const a=c.querySelector(".dash-pav");if(a&&av)a.innerHTML=`<img src="${safeImageUrl(av)}">`})));
}

async function loadDashboardCharts(){
  const pm={today:{d:1,o:0},yesterday:{d:1,o:-1},week:{d:7,o:0},month:{d:30,o:0}};
  const {d:days,o:offset}=pm[dashPeriod]||pm.week;
  const img=document.getElementById("rank-image");
  if(img){
    try{
      const rank=await API.get(`/api/dashboard/rank-image?days=${days}&offset=${offset}`);
      const rankUrl=safeImageUrl(rank.data_url);
      img.src=rankUrl;
      img.style.display=rankUrl?"block":"none"
    }catch(_){
      img.removeAttribute("src");
      img.style.display="none"
    }
  }
  const gd=await API.get(`/api/gantt/data?days=${days}&offset=${offset}`);
  const players=gd.players||[];const details=gd.game_details||{};const gameColors=gd.game_colors||{};
  const gm={};
  players.forEach(p=>(p.sessions||[]).forEach(s=>{gm[s.gameid]=gm[s.gameid]||{name:s.game_name,minutes:0,gameid:s.gameid};gm[s.gameid].minutes+=s.duration_min||0}));
  const tg=Object.values(gm).sort((a,b)=>b.minutes-a.minutes);const top9=tg.slice(0,9);const restMins=tg.slice(9).reduce((s,g)=>s+g.minutes,0);if(restMins>0)top9.push({name:"其他",minutes:restMins,gameid:""});
  const covers={};
  await Promise.all(top9.filter(g=>g.gameid).map(async g=>{covers[g.gameid]=await loadCover(g.gameid)}));
  const gc=initChart("chart-top-games");if(!gc)return;
  const cols=["#5aa9d6","#b2d430","#e8a030","#b37cd4","#e05050","#50c8c8","#ff8c60","#60b0e0","#e0a0c0","#80d080"];
  gc.setOption({...steamTheme(),tooltip:{trigger:"item",backgroundColor:"#1e2c38",borderColor:"#2e4254",borderWidth:1,extraCssText:"border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.5)",formatter:p=>{
    const det=details[p.data.gameid];if(!det||!det.players)return`<b>${escapeHtml(p.name)}</b><br/>${formatDuration(p.value)}`;
    const cover=covers[p.data.gameid]||"";
    let h=`<div style="min-width:200px;max-width:260px"><b style="font-size:14px">${escapeHtml(det.name)}</b>${cover?`<img src="${safeImageUrl(cover)}" style="width:100%;max-width:240px;border-radius:6px;margin:8px 0;display:block">`:""}`;
    det.players.slice(0,5).forEach(pl=>{h+=`<div style="display:flex;justify-content:space-between;font-size:12px;margin:3px 0"><span>${escapeHtml(pl.name)}</span><span style="color:var(--accent)">${(pl.minutes/60).toFixed(1)}h</span></div>`});
    if(det.players.length>5){const om=det.players.slice(5).reduce((s,pl)=>s+pl.minutes,0);h+=`<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted)"><span>其他${det.players.length-5}位</span><span>${(om/60).toFixed(1)}h</span></div>`}
    h+="</div>";return h}},legend:{bottom:0,textStyle:{color:"#aeb9c2"}},series:[{type:"pie",radius:["35%","60%"],center:["50%","32%"],data:top9.map((g,i)=>({name:g.name,value:g.minutes,gameid:g.gameid,itemStyle:{color:g.name==="其他"?"#555":cols[i%cols.length]}})),label:{color:"#e1e8ed",formatter:"{d}%",fontSize:12},emphasis:{label:{fontSize:16,fontWeight:"bold"}}}]});
}

// ====== Gantt ======
const GC=["#5aa9d6","#b2d430","#e8a030","#b37cd4","#e05050","#50c8c8","#ff8c60","#60b0e0","#e0a0c0","#80d080","#d0b060","#90c0f0"];
function gch(gid){let h=0;for(let i=0;i<gid.length;i++)h=((h<<5)-h)+gid.charCodeAt(i);return GC[Math.abs(h)%GC.length]}
let ganttState={days:1,offset:0,activeGames:new Set(),sessions:[],players:[],timeRange:{}};
function ganttWeekday(d){return["周日","周一","周二","周三","周四","周五","周六"][d.getDay()]}
function ganttDateText(d){return`${d.getMonth()+1}/${d.getDate()}`}
function ganttClock(ts){const d=new Date(ts);return`${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`}
function ganttParse(value){if(!value)return null;const d=new Date(String(value).replace(" ","T"));return isNaN(d.getTime())?null:d}
async function renderGantt(){
  const c=document.getElementById("content");
  c.innerHTML=`<div class="flex-between mb-20"><h2 class="page-title">甘特图</h2>
    <div class="tab-bar" id="gantt-tabs">
      <button class="tab-btn active" data-d="1" data-o="0">今天</button><button class="tab-btn" data-d="1" data-o="-1">昨天</button>
      <button class="tab-btn" data-d="7" data-o="0">近7天</button><button class="tab-btn" data-d="30" data-o="0">近30天</button>
    </div></div>
    <div class="card gantt-card"><div class="gantt-meta" id="gantt-meta">正在统计…</div><div id="gantt-chart" class="gantt-container"></div></div>
    <div id="gantt-legend" class="gantt-legend"></div>`;
  ganttState={days:1,offset:0,activeGames:new Set(),sessions:[],players:[],timeRange:{}};
  await loadGantt(1,0);
  document.querySelectorAll("#gantt-tabs .tab-btn").forEach(btn=>{btn.addEventListener("click",async()=>{document.querySelectorAll("#gantt-tabs .tab-btn").forEach(b=>b.classList.remove("active"));btn.classList.add("active");ganttState.activeGames=new Set();await loadGantt(parseInt(btn.dataset.d),parseInt(btn.dataset.o))})});
}
async function loadGantt(days,offset){
  ganttState.days=days;ganttState.offset=offset;
  const data=await API.get(`/api/gantt/data?days=${days}&offset=${offset}`);
  const players=data.players||[];const sessions=[];
  players.forEach((p,pi)=>(p.sessions||[]).forEach(s=>{if(s.start>0&&s.end>0)sessions.push({pi,player:p.name,start:Number(s.start),end:Number(s.end),gameid:String(s.gameid||""),game_name:s.game_name||s.gameid||"未知游戏",duration_min:Number(s.duration_min||0)})}));
  ganttState.players=players;ganttState.sessions=sessions;ganttState.timeRange=data.time_range||{};
  const totalMinutes=sessions.reduce((sum,s)=>sum+s.duration_min,0);
  const meta=document.getElementById("gantt-meta");const tr=ganttState.timeRange;
  if(meta)meta.textContent=sessions.length?`${tr.start||""} – ${tr.end||""} · ${players.length} 位玩家 · ${sessions.length} 段会话 · 合计 ${formatDuration(totalMinutes)}`:"暂无会话记录";
  ganttBuildLegend();
  const chart=initChart("gantt-chart");if(!chart)return;
  if(!sessions.length){chart.clear();return}
  ganttDraw(chart);
}
function ganttBuildLegend(){
  const leg=document.getElementById("gantt-legend");if(!leg)return;
  const totals={};
  ganttState.sessions.forEach(s=>{if(!s.gameid)return;if(!totals[s.gameid])totals[s.gameid]={name:s.game_name,minutes:0};totals[s.gameid].minutes+=s.duration_min});
  const list=Object.entries(totals).sort((a,b)=>b[1].minutes-a[1].minutes);
  const top=list.slice(0,10),rest=list.slice(10);
  const chips=top.map(([gid,item])=>`<button class="gantt-chip" data-gids="${escapeAttr(gid)}" type="button"><i style="background:${gch(gid)}"></i><span>${escapeHtml(item.name)}</span><em>${formatDuration(item.minutes)}</em></button>`);
  if(rest.length){const gids=rest.map(([gid])=>gid).join(",");const minutes=rest.reduce((sum,[,item])=>sum+item.minutes,0);chips.push(`<button class="gantt-chip is-other" data-gids="${escapeAttr(gids)}" type="button"><i style="background:#6b7683"></i><span>其他 ${rest.length} 款</span><em>${formatDuration(minutes)}</em></button>`)}
  leg.innerHTML=chips.length?chips.join(""):'<span style="color:var(--text-muted);font-size:12px">暂无记录</span>';
  leg.querySelectorAll(".gantt-chip").forEach(chip=>chip.addEventListener("click",()=>{
    const gids=(chip.dataset.gids||"").split(",").filter(Boolean);
    const active=gids.length&&gids.every(gid=>ganttState.activeGames.has(gid));
    gids.forEach(gid=>{if(active)ganttState.activeGames.delete(gid);else ganttState.activeGames.add(gid)});
    ganttApplyFilter();
  }));
}
function ganttApplyFilter(){
  const leg=document.getElementById("gantt-legend");
  if(leg)leg.querySelectorAll(".gantt-chip").forEach(chip=>{
    const gids=(chip.dataset.gids||"").split(",").filter(Boolean);
    const active=gids.length&&gids.every(gid=>ganttState.activeGames.has(gid));
    chip.classList.toggle("is-active",active);
    chip.classList.toggle("is-dim",ganttState.activeGames.size>0&&!active);
  });
  const chart=echarts.getInstanceByDom(document.getElementById("gantt-chart"));
  if(chart)ganttDraw(chart);
}
function ganttDraw(chart){
  const sessions=ganttState.sessions||[],players=ganttState.players||[];
  if(!sessions.length){chart.clear();return}
  const tr=ganttState.timeRange||{};
  let start=ganttParse(tr.start),end=ganttParse(tr.end);
  if(!start)start=new Date(Math.min(...sessions.map(s=>s.start))*1000);
  if(!end)end=new Date(Math.max(...sessions.map(s=>s.end))*1000);
  const axisStart=new Date(start.getFullYear(),start.getMonth(),start.getDate());
  const axisStartMs=axisStart.getTime(),axisEndMs=end.getTime();
  const spanMs=Math.max(axisEndMs-axisStartMs,3600000);
  const shortSpan=spanMs<=8*86400000;
  const active=ganttState.activeGames;const todayKey=new Date().toDateString();
  const dayStarts=[];
  for(let cursor=new Date(axisStart);cursor<end;cursor=new Date(cursor.getFullYear(),cursor.getMonth(),cursor.getDate()+1))dayStarts.push(new Date(cursor));
  const bands=dayStarts.map((d,i)=>{
    const next=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1);
    const isToday=d.toDateString()===todayKey;
    const color=isToday?"rgba(102,217,139,0.06)":(i%2===0?"rgba(255,255,255,0.018)":"rgba(255,255,255,0)");
    return[{xAxis:d.getTime(),itemStyle:{color}},{xAxis:Math.min(next.getTime(),axisEndMs)}];
  });
  const marks=dayStarts.slice(1).map(d=>{
    const isToday=d.toDateString()===todayKey;
    return{xAxis:d.getTime(),lineStyle:{color:isToday?"rgba(102,217,139,0.16)":"rgba(255,255,255,0.06)",width:0.5}};
  });
  const labelStep=shortSpan?1:Math.max(2,Math.ceil((spanMs/86400000)/8));
  const tickStep=spanMs<=2*86400000?21600000:86400000;
  const zoomStart=shortSpan?0:Math.max(0,100-(3/(spanMs/86400000))*100);
  const labelColor=v=>{const d=new Date(v);return d.getMinutes()===0&&d.getHours()===0?(d.toDateString()===todayKey?"#8be9a8":"#aeb9c2"):"#7f8c99"};
  chart.setOption({...steamTheme(),animationDuration:200,
    grid:{left:112,right:26,top:22,bottom:70},
    tooltip:{trigger:"item",backgroundColor:"#111a23",borderColor:"#2e4254",borderWidth:1,textStyle:{color:"#e1e8ed",fontSize:12},extraCssText:"border-radius:8px",formatter:p=>{const s=new Date(p.data.value[1]),e=new Date(p.data.value[2]);const same=s.toDateString()===e.toDateString();const date=`${ganttDateText(s)}${same?"":` – ${ganttDateText(e)}`}`;return`<b>${escapeHtml(p.name)}</b> · ${escapeHtml(p.data.game_name)}<br/>${date} ${ganttClock(s.getTime())} → ${ganttClock(e.getTime())}<br/>时长 ${formatDuration(p.data.duration_min)}`}},
    xAxis:{type:"time",min:axisStartMs,max:axisEndMs,minInterval:tickStep,maxInterval:tickStep,axisLine:{lineStyle:{color:"#2a475e"}},axisTick:{show:false},
      axisLabel:{show:true,color:labelColor,fontSize:10,lineHeight:13,hideOverlap:true,formatter:v=>{
        const d=new Date(v);
        if(d.getMinutes()!==0)return"";
        if(d.getHours()===0){
          const dayIndex=Math.round((new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()-axisStartMs)/86400000);
          if(dayIndex%labelStep!==0)return"";
          const isToday=d.toDateString()===todayKey;
          return shortSpan?`${ganttDateText(d)}\n${isToday?"今天":ganttWeekday(d)}`:`${ganttDateText(d)}`;
        }
        if(shortSpan&&d.getHours()%6===0)return`${String(d.getHours()).padStart(2,"0")}:00`;
        return"";
      }},
      splitLine:{show:false}},
    yAxis:{type:"category",data:players.map(p=>p.name),axisLabel:{color:"#dfe7ee",fontSize:12,width:96,overflow:"truncate",formatter:v=>String(v).length>8?`${String(v).slice(0,8)}…`:v},axisTick:{show:false},axisLine:{show:false},splitArea:{show:true,areaStyle:{color:["rgba(255,255,255,0.012)","rgba(255,255,255,0)"]}}},
    dataZoom:[{type:"inside",start:zoomStart,end:100},{type:"slider",height:18,bottom:10,start:zoomStart,end:100,borderColor:"#223140",backgroundColor:"#111a23",fillerColor:"rgba(90,169,214,0.16)",handleStyle:{color:"#5aa9d6",borderColor:"#5aa9d6"},moveHandleStyle:{color:"#2a475e"},dataBackground:{lineStyle:{color:"#2a475e"},areaStyle:{color:"rgba(90,169,214,0.10)"}},selectedDataBackground:{lineStyle:{color:"#5aa9d6"},areaStyle:{color:"rgba(90,169,214,0.22)"}},textStyle:{color:"#7f8c99",fontSize:10}}],
    series:[{type:"custom",renderItem:(params,api)=>{const row=api.value(0);const s=api.coord([api.value(1),row]);const e=api.coord([api.value(2),row]);const h=Math.min(20,Math.max(10,api.size([0,1])[1]*0.42));const w=Math.max(e[0]-s[0],6);return{type:"rect",shape:{x:s[0],y:s[1]-h/2,width:w,height:h,r:3},style:api.style()}},encode:{x:[1,2],y:0},
      data:sessions.map(s=>({name:s.player,value:[s.pi,new Date(s.start*1000),new Date(s.end*1000)],gameid:s.gameid,game_name:s.game_name,duration_min:s.duration_min,itemStyle:{color:gch(s.gameid||"0"),opacity:active.size&&!active.has(s.gameid)?0.12:0.95}})),
      markArea:{silent:true,data:bands},
      markLine:{silent:true,symbol:"none",animation:false,label:{show:false},data:marks}}]});
}

// ====== Heatmap ======
let heatmapState={period:90,group:"",selectedDate:"",activityOpen:false};
function toWholeMinutes(value){
  let minutes;
  try{minutes=Number(value)}catch(_){return 0}
  if(!Number.isFinite(minutes)||minutes<=0)return 0;
  return Math.round(minutes);
}
function formatDuration(value){
  const total=toWholeMinutes(value);
  if(total<60)return`${total} 分钟`;
  const hours=Math.floor(total/60);
  const rest=total%60;
  return rest?`${hours} 小时 ${rest} 分钟`:`${hours} 小时`;
}
function heatmapDateLabel(date){const d=new Date(`${date}T00:00:00`);return`${d.getMonth()+1}月${d.getDate()}日`}
async function renderHeatmap(params){
  if(params&&params.player){await renderPlayerHeatmap(params.player);return}
  if(params&&params.period)heatmapState.period=Number(params.period)||90;
  if(params&&Object.prototype.hasOwnProperty.call(params,"group"))heatmapState.group=String(params.group||"");
  const query=new URLSearchParams({period:String(heatmapState.period)});if(heatmapState.group)query.set("group_id",heatmapState.group);
  const data=await API.get(`/api/heatmap/data?${query.toString()}`);
  const c=document.getElementById("content");const groups=data.groups||[];
  c.innerHTML=`<section class="heatmap-page">
    <div class="heatmap-hero"><div><div class="heatmap-eyebrow">STEAM MONITOR</div><h2 class="page-title">团队贡献热力图</h2><p>查看群组每日游戏活跃度，点击日期可展开主要贡献玩家。</p></div>
      <div class="heatmap-controls"><label>数据范围<select id="heatmap-period"><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="180">近 180 天</option><option value="366">近一年</option></select></label><label>群组<select id="heatmap-group"><option value="">全部群组</option>${groups.map(g=>`<option value="${escapeAttr(g.id)}">群 ${escapeHtml(g.id)} · ${g.player_count} 人</option>`).join("")}</select></label><button class="btn btn-sm heatmap-activity-toggle" id="heatmap-activity-toggle" type="button">${heatmapState.activityOpen?"收起活跃热度":"用户平均活跃热度图"}</button></div></div>
    <div class="heatmap-summary"><div><span>累计活跃</span><strong>${formatDuration(Object.values(data.heatmap_data||{}).reduce((a,b)=>a+b,0))}</strong></div><div><span>活跃玩家</span><strong>${(data.players||[]).length}</strong></div><div><span>活跃日期</span><strong>${Object.values(data.heatmap_data||{}).filter(v=>v>0).length}</strong></div></div>
    <div class="heatmap-layout"><div class="card heatmap-calendar-card"><div class="heatmap-card-head"><div><div class="card-title">每日活跃日历</div><p>圆环越明亮代表当日累计游玩时长越高，点击日期查看贡献玩家</p></div><div class="heatmap-legend"><span>少</span><i></i><i></i><i></i><i></i><i></i><span>多</span></div></div><div id="heatmap-cal" class="heatmap-calendar"></div></div>
      <aside class="card heatmap-detail"><div id="heatmap-detail"></div></aside></div>
    <div class="card heatmap-ranking"><div class="heatmap-card-head"><div><div class="card-title">周期贡献排行</div><p>当前范围内累计游玩时长</p></div></div><div id="heatmap-players" class="heatmap-player-grid"></div></div>
    <div class="card heatmap-activity-card" id="heatmap-activity-card"${heatmapState.activityOpen?"":' style="display:none"'}>
      <div class="heatmap-card-head"><div><div class="card-title">用户平均活跃热度图</div><p id="heatmap-activity-note">每 10 分钟一个时段 · 平均同时游戏人数与峰值</p></div></div>
      <div id="heatmap-activity" class="chart-box-lg heatmap-activity-chart"></div>
    </div>
  </section>`;
  const periodSelect=document.getElementById("heatmap-period"),groupSelect=document.getElementById("heatmap-group");periodSelect.value=String(heatmapState.period);groupSelect.value=data.selected_group||"";
  periodSelect.addEventListener("change",()=>renderHeatmap({period:periodSelect.value,group:groupSelect.value}));groupSelect.addEventListener("change",()=>renderHeatmap({period:periodSelect.value,group:groupSelect.value}));
  const activityToggle=document.getElementById("heatmap-activity-toggle");
  if(activityToggle)activityToggle.addEventListener("click",()=>{
    heatmapState.activityOpen=!heatmapState.activityOpen;
    const card=document.getElementById("heatmap-activity-card");
    if(card)card.style.display=heatmapState.activityOpen?"":"none";
    activityToggle.textContent=heatmapState.activityOpen?"收起活跃热度":"用户平均活跃热度图";
    if(heatmapState.activityOpen)loadHeatmapActivity(true);else disposeChart("heatmap-activity");
  });
  if(heatmapState.activityOpen)loadHeatmapActivity();
  const hd=data.heatmap_data||{},dates=Object.keys(hd).sort(),activeDates=dates.filter(d=>hd[d]>0);if(!heatmapState.selectedDate||!Object.prototype.hasOwnProperty.call(hd,heatmapState.selectedDate))heatmapState.selectedDate=activeDates[activeDates.length-1]||dates[dates.length-1]||"";
  const showDay=date=>{heatmapState.selectedDate=date;document.querySelectorAll(".heatmap-day-contributor").forEach(el=>el.remove());const detail=document.getElementById("heatmap-detail"),players=(data.daily_contributors||{})[date]||[],total=hd[date]||0;detail.innerHTML=`<div class="heatmap-detail-date"><span>${date?heatmapDateLabel(date):"选择日期"}</span><small>${date||"点击日历中的方块"}</small></div><div class="heatmap-detail-total"><span>当日累计</span><strong>${formatDuration(total)}</strong></div><div class="heatmap-contributors">${players.length?players.map((p,i)=>{const top=(p.games||[])[0];const pct=total?Math.round(p.total_minutes/total*100):0;return`<button class="heatmap-contributor" onclick="navigateTo('heatmap',{player:${jsArg(p.sid)}})"><span class="heatmap-rank">${i+1}</span><span class="heatmap-contributor-avatar" data-day-sid="${escapeAttr(p.sid)}"><span class="mdi mdi-account"></span></span><span class="heatmap-contributor-main"><b>${escapeHtml(p.name)}</b><small>${top?escapeHtml(top.name):"游戏记录"} · ${pct}%</small><i><em style="width:${pct}%"></em></i></span><strong>${formatDuration(p.total_minutes)}</strong></button>`}).join(""):'<div class="heatmap-empty"><span class="mdi mdi-calendar-blank"></span><p>当日暂无游玩记录</p></div>'}</div>`;Promise.all(players.map(p=>loadAvatar(p.sid).then(av=>{const el=document.querySelector(`[data-day-sid="${CSS.escape(String(p.sid))}"]`);if(el&&av)el.innerHTML=`<img src="${safeImageUrl(av)}">`})))};
  if(dates.length){const calendar=document.getElementById("heatmap-cal"),maxV=Math.max(...Object.values(hd),60),start=new Date(`${dates[0]}T00:00:00`),end=new Date(`${dates[dates.length-1]}T00:00:00`),today=new Date().toLocaleDateString("en-CA"),months=[];for(let cursor=new Date(start.getFullYear(),start.getMonth(),1);cursor<=end;cursor.setMonth(cursor.getMonth()+1))months.push([cursor.getFullYear(),cursor.getMonth()+1]);calendar.innerHTML=months.map(([year,month])=>{const monthKey=`${year}-${String(month).padStart(2,"0")}`,days=new Date(year,month,0).getDate(),cells=[];for(let day=1;day<=days;day++){const date=`${monthKey}-${String(day).padStart(2,"0")}`;if(date<dates[0]||date>dates[dates.length-1])continue;const minutes=toWholeMinutes(hd[date]),level=minutes<=0?0:Math.max(1,Math.min(5,Math.ceil(minutes/maxV*5))),selected=date===heatmapState.selectedDate?" is-selected":"",todayBadge=date===today?'<span class="heatmap-today">今天</span>':"";cells.push(`<button class="heatmap-day-circle level-${level}${selected}" data-date="${date}" type="button" title="${date} · ${formatDuration(minutes)}"><strong>${day}</strong><span>${minutes?`+${minutes<60?`${minutes}m`:`${(minutes/60).toFixed(1)}h`}`:"0h"}</span>${todayBadge}</button>`)}return`<section class="heatmap-month"><h3>${year} 年 ${month} 月</h3><div class="heatmap-circle-grid">${cells.join("")}</div></section>`}).join("");calendar.querySelectorAll(".heatmap-day-circle").forEach(el=>el.addEventListener("click",()=>{calendar.querySelectorAll(".heatmap-day-circle").forEach(day=>day.classList.remove("is-selected"));el.classList.add("is-selected");showDay(el.dataset.date)}))}
  showDay(heatmapState.selectedDate);
  const pd=document.getElementById("heatmap-players"),players=data.players||[];pd.innerHTML=players.length?players.map((p,i)=>`<button class="heatmap-player-card" data-sid="${escapeAttr(p.sid)}" onclick="navigateTo('heatmap',{player:${jsArg(p.sid)}})"><span class="heatmap-player-position">${String(i+1).padStart(2,"0")}</span><span class="player-avatar"><span class="mdi mdi-account"></span></span><span><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.sid)}</small></span><strong>${formatDuration(p.total_minutes)}</strong></button>`).join(""):'<div class="empty-state"><span class="mdi mdi-calendar-blank"></span><p>当前范围暂无记录</p></div>';
  Promise.all(players.map(p=>loadAvatar(p.sid).then(av=>{const card=document.querySelector(`.heatmap-player-card[data-sid="${CSS.escape(String(p.sid))}"]`);if(card&&av)card.querySelector(".player-avatar").innerHTML=`<img src="${safeImageUrl(av)}">`})));
}
async function loadHeatmapActivity(force=false){
  const el=document.getElementById("heatmap-activity");if(!el)return;
  const key=`${heatmapState.period}|${heatmapState.group}`;
  if(!force&&el.dataset.key===key)return;
  el.innerHTML='<div class="page-loading">正在统计活跃时段…</div>';
  try{
    const query=new URLSearchParams({period:String(heatmapState.period)});if(heatmapState.group)query.set("group_id",heatmapState.group);
    const data=await API.get(`/api/heatmap/activity?${query.toString()}`);
    const buckets=data.buckets||[];const summary=data.summary||{};
    const noteEl=document.getElementById("heatmap-activity-note");
    if(noteEl)noteEl.textContent=`每 10 分钟一个时段 · 最近 ${data.days} 天（有效 ${data.days_with_data} 天）· 平均同时在线 ${summary.avg_online??0} 人 · 峰值 ${summary.peak??0} 人${data.note?` · ${data.note}`:""}`;
    if(!buckets.length||!summary.sessions){el.innerHTML='<div class="empty-state"><p>当前范围没有可用于统计的会话记录</p></div>';return}
    const step=Number(data.bucket_minutes||10);
    const labels=buckets.map(b=>b.label);
    const chart=initChart("heatmap-activity");if(!chart)return;
    chart.setOption({...steamTheme(),
      grid:{left:52,right:52,top:38,bottom:62},
      tooltip:{trigger:"axis",backgroundColor:"#1e2c38",borderColor:"#2e4254",borderWidth:1,extraCssText:"border-radius:8px",formatter:items=>{const i=(items&&items[0])?items[0].dataIndex:0;const b=buckets[i]||{};const endMinute=(b.start_minute??0)+step;const endLabel=`${String(Math.floor(endMinute/60)%24).padStart(2,"0")}:${String(endMinute%60).padStart(2,"0")}`;return`<b>${b.label} - ${endLabel}</b><br/>平均 ${b.avg} 人 · 峰值 ${b.peak} 人`}},
      legend:{data:["平均同时在线","峰值"],textStyle:{color:"#aeb9c2"},top:2},
      xAxis:{type:"category",data:labels,axisTick:{show:false},axisLine:{lineStyle:{color:"#2a475e"}},axisLabel:{color:"#aeb9c2",interval:(index)=>index%6===0}},
      yAxis:[{type:"value",name:"平均",nameTextStyle:{color:"#aeb9c2"},axisLabel:{color:"#aeb9c2"},splitLine:{lineStyle:{color:"rgba(255,255,255,0.06)"}}},{type:"value",name:"峰值",nameTextStyle:{color:"#aeb9c2"},axisLabel:{color:"#aeb9c2"},splitLine:{show:false}}],
      dataZoom:[{type:"inside",start:0,end:100},{type:"slider",height:16,bottom:16,borderColor:"#243343",fillerColor:"rgba(90,169,214,0.15)",textStyle:{color:"#aeb9c2"}}],
      series:[
        {name:"平均同时在线",type:"bar",data:buckets.map(b=>b.avg),barMaxWidth:6,itemStyle:{color:"#5aa9d6",borderRadius:[2,2,0,0]}},
        {name:"峰值",type:"line",yAxisIndex:1,data:buckets.map(b=>b.peak),smooth:true,symbol:"none",lineStyle:{width:1.5,color:"#b2d430"}}
      ]});
    el.dataset.key=key;
  }catch(e){el.innerHTML='<div class="empty-state"><p>活跃热度统计失败，请稍后重试</p></div>'}
}
async function loadAvatar(sid){try{const r=await API.get(`/api/players/avatar/${sid}`);return r.avatar_url||""}catch(e){return""}}
async function showTooltip(e,sid){
  const t=document.getElementById("hplayer-tooltip");try{
    const info=await API.get(`/api/players/info/${sid}`);const av=await loadAvatar(sid);
    t.innerHTML=`<div style="display:flex;gap:12px;align-items:flex-start"><img src="${safeImageUrl(av)}" style="width:48px;height:48px;border-radius:8px;background:var(--bg-tertiary)" onerror="this.style.display='none'"><div><div style="font-size:15px;font-weight:500;color:var(--text-bright)">${escapeHtml(info.name)}</div><div style="font-size:11px;color:var(--text-muted)">SteamID:${escapeHtml(info.steamid)}</div>${info.current_game?`<div style="font-size:12px;color:var(--accent-green);margin-top:2px">🎮 ${escapeHtml(info.current_game)}</div>`:""}<div style="font-size:12px;color:var(--text-secondary);margin-top:6px">总计${(info.total_minutes/60).toFixed(1)}h·${info.total_sessions}次</div></div></div>`;
    t.style.display="block";t.style.left=(e.clientX+16)+"px";t.style.top=(e.clientY+16)+"px"}catch(ex){t.style.display="none"}
}
async function renderPlayerHeatmap(sid){
  const data=await API.get(`/api/heatmap/player/${sid}?period=90`);const av=await loadAvatar(sid);
  const c=document.getElementById("content");
  c.innerHTML=`<div class="flex-between mb-20"><h2 class="page-title"><img src="${safeImageUrl(av)}" style="width:28px;height:28px;border-radius:6px;vertical-align:middle;margin-right:8px;background:var(--bg-tertiary)" onerror="this.style.display='none'">${escapeHtml(data.name)}的贡献日历</h2><button class="btn btn-primary" onclick="navigateTo('heatmap')">←返回</button></div>
    <div class="stats-grid mb-20"><div class="stat-card"><div class="stat-value">${(data.total_minutes/60).toFixed(1)}h</div><div class="stat-label">总时长</div></div><div class="stat-card"><div class="stat-value">${data.avg_daily_minutes}min</div><div class="stat-label">日均</div></div><div class="stat-card"><div class="stat-value">${data.days_played}</div><div class="stat-label">活跃天数</div></div></div>
    <div class="charts-row"><div class="card"><div class="card-title">日历热力图</div><div id="heatmap-player-cal" class="chart-box"></div></div><div class="card"><div class="card-title">游戏占比</div><div id="heatmap-player-pie" class="chart-box-lg" style="height:480px"></div></div></div>`;
  if(typeof echarts!=="undefined"){
    const hd=data.heatmap_daily||{};const dates=Object.keys(hd).sort();const cd=dates.map(d=>[d,hd[d]]);const maxV=Math.max(...Object.values(hd),60);
    const hm=initChart("heatmap-player-cal");if(hm)hm.setOption({...steamTheme(),tooltip:{formatter:p=>{const total=toWholeMinutes(p.data[1]);const hrs=(total/60).toFixed(1);return`${p.data[0]}<br/><b>${formatDuration(total)}</b>（${hrs}h）`}},visualMap:{min:0,max:maxV,orient:"horizontal",left:"center",bottom:0,inRange:{color:["rgb(17,22,28)","rgb(2,46,18)","#006d32","#26a641","#39d353","#6ae07a"]},textStyle:{color:"#aeb9c2"}},calendar:{range:dates.length?[dates[0],dates[dates.length-1]]:"2026-07",cellSize:[20,20],dayLabel:{color:"#aeb9c2"},monthLabel:{color:"#aeb9c2"},itemStyle:{borderColor:"#0a0e12",borderWidth:3,borderRadius:2}},series:[{type:"heatmap",coordinateSystem:"calendar",data:cd}]});
    const cols=["#5aa9d6","#b2d430","#e8a030","#b37cd4","#e05050","#50c8c8","#ff8c60","#60b0e0"];
    const pc=initChart("heatmap-player-pie");
    if(pc){
      const pg=(data.top_games||[]).sort((a,b)=>b.minutes-a.minutes);
      const pt9=pg.slice(0,9);
      const pr=pg.slice(9).reduce((s,g)=>s+g.minutes,0);
      if(pr>0)pt9.push({name:"其他",minutes:pr,gameid:""});
      const covers={};
      await Promise.all(pt9.filter(g=>g.gameid).map(async g=>{covers[g.gameid]=await loadCover(g.gameid)}));
      pc.setOption({
        ...steamTheme(),
        tooltip:{
          backgroundColor:"#1e2c38",
          borderColor:"#2e4254",
          borderWidth:1,
          extraCssText:"border-radius:8px",
          trigger:"item",
          formatter:p=>{
            const gi=p.data.gameid;
            const cover=covers[gi]||"";
            return`<div style="min-width:160px"><b>${escapeHtml(p.name)}</b>${cover?`<br><img src="${safeImageUrl(cover)}" style="width:100%;max-width:220px;border-radius:6px;margin:8px 0">`:""}<br>${formatDuration(p.value)}</div>`
          },
        },
        legend:{bottom:0,textStyle:{color:"#aeb9c2"}},
        series:[{
          type:"pie",
          radius:["35%","60%"],
          center:["50%","32%"],
          data:pt9.map((g,i)=>({
            name:g.name,
            value:g.minutes,
            gameid:g.gameid,
            itemStyle:{color:g.name==="其他"?"#555":cols[i%cols.length]},
          })),
          label:{color:"#e1e8ed",formatter:"{d}%",fontSize:12},
          emphasis:{label:{fontSize:16,fontWeight:"bold"}},
        }],
      });
    }
  }
}

// ====== Groups ======

function monitorPlayerIndex(groups){
  const players=new Map();
  for(const [gid,rows] of Object.entries(groups)){
    for(const row of rows){
      const sid=String(row.sid);
      if(!players.has(sid))players.set(sid,{sid,name:row.name||sid,steam:"",primary:"",routes:new Set()});
      const player=players.get(sid);
      if(row.is_push_group)player.routes.add(gid);
      else player.primary=gid;
      if(row.steam_name)player.steam=row.steam_name;
    }
  }
  return players;
}

function monitorCoverage(player,selected){
  // Count each group once, independently of the role filter.
  const primary=selected.has(player.primary);
  let pushCount=0;
  for(const gid of player.routes)if(gid!==player.primary&&selected.has(gid))pushCount++;
  return {primary,push:pushCount>0,count:Number(primary)+pushCount};
}

// Relationship edits outlive renderGroups, filter changes and directory refreshes.
let groupDraft=GroupDraft.create();
// Text input may contain unresolved players; deleting a group also cleans up
// group-level state. Neither operation can be mixed into a relationship request.
let groupBatch=null;
const hasDraft=()=>!!groupBatch||groupDraft.rows.size>0;
// Shared across page rebuilds so a second view cannot submit the same snapshot.
const groupCommit={busy:false,readRequired:"",message:"",result:"",mappingCheck:null};

// Only retain typed input in this document. Never persist account/session data.
let pendingInput=null;
let mappingEdit=null;
function quickInput(){
  const ids=document.getElementById("quick-ids")?.value||"";
  const manual=document.getElementById("quick-group")?.value||"";
  const mode=document.getElementById("quick-mode")?.value||"ids";
  return ids.trim()||manual.trim()?{ids,manual,mode}:null;
}

window.addEventListener("beforeunload",event=>{
  const modal=document.querySelector("#content .modal-overlay.show");
  const typed=modal&&Array.from(modal.querySelectorAll("input,textarea")).some(field=>field.value.trim());
  if(!hasDraft()&&!groupCommit.busy&&groupCommit.readRequired!=="unknown"&&
     !pendingInput&&!quickInput()&&!mappingEdit&&!typed)return;
  event.preventDefault();
  event.returnValue=true;
});

function allowIndependentAction(){
  let reason="";
  if(groupCommit.busy||pageDialogResolve)reason="请先完成当前操作。";
  else if(groupCommit.readRequired)reason="请先在群聊管理中重新读取关系并核对结果。";
  else if(hasDraft())reason="此操作需单独执行，请先在群聊管理中提交或撤销现有草稿。";
  if(reason)toast(reason,"error");
  return !reason;
}

async function postGroupChange(request,rejected){
  let response,transportError;
  try{
    response=await API.post(request.path,request.payload);
  }catch(error){
    const body=error?.response?.data??error;
    const status=error?.response?.status??error?.statusCode??error?.status;
    if(body?.ok===false||body?.status==="error"||[400,403,404,409,422].includes(Number(status))){
      rejected(body,status);
      return;
    }
    // Losing the bridge response is not proof that the server rolled back.
    transportError=error?.message;
  }
  if(response?.ok===false||response?.status==="error"||response?.error){
    rejected(response);
    return;
  }
  if(response?.ok!==true){
    groupCommit.readRequired="unknown";
    const retained=hasDraft()?"草稿已保留，":"";
    groupCommit.message="提交结果未知："+(transportError||"未收到有效响应")+"。"+retained+"请重新读取关系并核对，勿重复提交。";
    return;
  }
  return response;
}

async function readMapping(){
  const settings=await API.get("/api/settings");
  const rows=settings?.steam_group_mapping??[];
  if(!settings||typeof settings!=="object"||Array.isArray(settings)||settings.error||
     settings.ok===false||settings.status==="error"||!Array.isArray(rows)||rows.some(row=>typeof row!=="string"))
    throw new Error(settings?.error||settings?.message||"监控映射格式异常，请检查插件配置");
  return rows.slice();
}

const sameRows=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

async function readGroupSnapshot(){
  const [data,bindings]=await Promise.all([API.get("/api/groups"),API.get("/api/bindings")]);
  const groups=data?.groups;
  if(!groups||typeof groups!=="object"||Array.isArray(groups)||
     !Object.values(groups).every(Array.isArray)||!Array.isArray(bindings?.bindings)){
    throw new Error(data?.error||bindings?.error||"群聊或绑定数据不完整");
  }
  const binds=Object.create(null);
  for(const b of bindings.bindings){
    if(b.steamid)binds[b.steamid]={qq:b.qq,nickname:b.nickname};
  }
  return {groups,binds,gids:Object.keys(groups),players:monitorPlayerIndex(groups)};
}

async function renderGroups(restored=[],restorePlayers=[],filters={}){
  let {groups,binds,gids,players}=await readGroupSnapshot();
  const c=document.getElementById("content");
  c.innerHTML=`<div class="flex-between mb-20"><h2 class="page-title">群聊管理</h2><div class="flex gap-8"><span id="monitor-group-count" style="color:var(--text-muted)">${gids.length}个监控群</span><button class="btn btn-sm" onclick="refreshGroupNames()">🔄 刷新群列表</button><button class="btn btn-primary btn-sm" onclick="addGroup()">手动添加空监控组</button></div></div>
    <section class="card mb-20" id="group-filters">
      <div class="relation-tools">
        <h3 class="card-title">筛选监控范围</h3>
        <button class="btn btn-sm" id="all-monitors">查看全部监控玩家</button>
      </div>
      <div class="settings-grid">
        <div>
          <label class="form-label" for="group-search">群聊 · 不选时显示全部玩家</label>
          <input type="search" class="form-input" id="group-search" placeholder="搜索群名或群号" autocomplete="off">
          <div class="relation-tools mt-8">
            <button class="btn btn-sm" id="select-matches">全选搜索结果</button>
            <button class="btn btn-sm" id="clear-groups">清空已选</button>
          </div>
          <div id="joined-groups" class="mt-8" role="group" aria-label="匹配的群聊"></div>
          <div id="selected-groups" class="relation-tools mt-8"></div>
          <p class="form-help" role="status" id="joined-status">正在获取机器人群列表…</p>
        </div>
        <div>
          <label class="form-label" for="monitor-search">玩家</label>
          <input class="form-input" type="search" id="monitor-search" placeholder="搜索 Steam 昵称、SteamID 或备注">
          <label class="form-label mt-8" for="monitor-coverage">监控范围</label>
          <select class="form-input" id="monitor-coverage" disabled>
            <option value="any">任一所选群监控</option>
            <option value="common">所有所选群共同监控</option>
            <option value="partial">仅部分所选群监控</option>
          </select>
          <label class="form-label mt-8" for="monitor-role">所选群的监控角色</label>
          <select class="form-input" id="monitor-role" disabled>
            <option value="all">全部关系（主监控或分发）</option>
            <option value="primary">仅主监控群</option>
            <option value="push">仅分发群</option>
          </select>
          <p class="form-help" id="role-help"></p>
        </div>
      </div>
    </section>
    <section class="card mb-20" id="monitored-panel">
      <div class="relation-tools">
        <h3 class="card-title">玩家关系</h3>
      </div>
      <div class="settings-grid">
        <div>
          <strong id="monitor-scope"></strong>
          <p id="player-count" role="status"></p>
          <div class="relation-tools mt-8">
            <button class="btn btn-sm" id="check-players">全选匹配玩家</button>
            <button class="btn btn-sm" id="clear-players">清空勾选</button>
          </div>
          <div id="monitor-players" class="mt-8" role="group" aria-label="监控玩家"></div>
        </div>
        <div id="relation-editor">
          <div class="relation-tools">
            <strong id="edit-scope"></strong>
            <button class="btn btn-sm" id="edit-selection">结束单人编辑</button>
          </div>
          <p id="edit-hint" class="form-help"></p>
          <div id="route-panel" hidden>
            <div class="relation-tools mt-8">
              <button class="btn btn-sm" id="fill-missing">补齐所选群</button>
              <button class="btn btn-sm btn-danger" id="remove-players"></button>
            </div>
            <label class="relation-tools mt-8" id="keep-policy">
              <input type="checkbox" id="keep-old" checked> 切主时保留原主群作为分发
            </label>
            <div class="relation-tools mt-8">
              <input type="search" class="form-input" id="route-search" aria-label="搜索目标群" placeholder="搜索目标群名或群号">
              <button class="btn btn-sm" id="fill-matches">补齐匹配群</button>
            </div>
            <div id="route-list" role="group" aria-label="分发与主监控群"></div>
            <button class="btn btn-sm mt-8" id="automatic">取消指定主群</button>
          </div>
        </div>
      </div>
    </section>
    <div class="card mb-20">
      <details id="quick-input">
        <summary>输入玩家 · 添加、批量导入或移除</summary>
        <p class="form-help">使用筛选区勾选的群聊，或手动指定一个目标。输入操作单独成批，核对后才会提交。</p>
        <details id="manual-target"><summary>手动指定群号或完整会话</summary>
          <input class="form-input" id="quick-group" list="monitor-targets" placeholder="群号 / 平台:GroupMessage:会话ID">
          <datalist id="monitor-targets">${gids.map(g=>`<option value="${escapeAttr(g)}"></option>`).join("")}</datalist>
        </details>
        <label class="relation-tools mt-8">输入格式
          <select id="quick-mode" class="form-input">
            <option value="ids">玩家列表 · 空格、逗号、分号或换行分隔</option>
            <option value="lines">逐行导入 · 玩家 [QQ 或用户 OpenID] [备注]</option>
          </select>
        </label>
        <label for="quick-ids" class="form-label">SteamID、好友码或主页链接</label>
        <textarea class="form-input" id="quick-ids" rows="4" aria-describedby="quick-help"></textarea>
        <p class="form-help" id="quick-help"></p>
        <div class="relation-tools mt-8">
          <button class="btn btn-primary" id="add-monitors">暂存添加</button>
          <button class="btn btn-danger" id="delete-monitors">暂存移除</button>
        </div>
      </details>
    </div>
    <details class="card mb-20" id="advanced-import">
      <summary>高级导入 · 监控映射</summary>
      <p class="form-help">这是配置中的增量导入清单，不是实时监控列表。删行只移出清单，不会停止监控。要重新导入已处理的行，请先删行并保存，再添加。</p>
      <label class="form-label" for="cfg-mapping">每行 SteamID64|群号 或 SteamID64|平台:GroupMessage:会话ID</label>
      <textarea id="cfg-mapping" class="form-input" rows="5" spellcheck="false" disabled></textarea>
      <div class="relation-tools mt-8">
        <button class="btn btn-primary" id="mapping-stage" disabled>暂存映射变更</button>
        <button class="btn btn-sm" id="mapping-reload">重新读取映射</button>
        <span role="status" id="mapping-status"></span>
      </div>
    </details>
    <section class="card mb-20" id="draft-panel" aria-label="监控关系待提交">
      <div class="relation-tools">
        <strong id="draft-count" role="status"></strong>
        <button class="btn btn-sm" id="draft-undo">撤销上次操作</button>
        <button class="btn btn-sm" id="draft-clear">清空草稿</button>
        <button class="btn btn-primary" id="draft-submit">核对并提交</button>
      </div>
      <details class="mt-8" id="draft-review">
        <summary id="draft-summary">查看变更明细</summary>
        <div id="draft-items"></div>
      </details>
      <div class="relation-tools">
        <span id="draft-status" role="status"></span>
        <button class="btn btn-sm" id="draft-read" hidden>重新读取关系</button>
      </div>
      <div id="quick-result" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere"></div>
    </section>
    <div class="groups-layout"><div class="card" id="group-list"></div><div class="card" id="group-detail"><div class="empty-state">选择一个群</div></div></div>
    <div class="modal-overlay" id="bind-modal"><div class="modal" style="max-width:360px"><div class="modal-title">绑定账号</div>
      <div class="form-group"><label class="form-label">QQ号 / 用户 OpenID</label><input id="bind-qq" class="form-input"></div>
      <div class="form-group"><label class="form-label">备注名（可选）</label><input id="bind-nick" class="form-input"></div>
      <div class="modal-actions"><button class="btn" onclick="document.getElementById('bind-modal').classList.remove('show')">取消</button><button class="btn btn-primary" id="bind-confirm">确认</button></div></div></div>`;
  let sel=gids[0]||null;
  let groupNames=Object.create(null);
  function renderList(){const l=document.getElementById("group-list");l.innerHTML=gids.map(gid=>{const gname=groupNames[gid]||`群${gid}`;const displayName=gname===gid?gname:`<div style="font-weight:500">${escapeHtml(gname)}</div><div style="font-size:11px;color:var(--text-muted)">${escapeHtml(gid)}</div>`;return`<div class="group-list-item${gid===sel?" active":""}" style="display:flex;justify-content:space-between;align-items:center" onclick="selG(${jsArg(gid)})"><div style="flex:1">${displayName}<span style="color:var(--text-muted);margin-left:8px">(${groups[gid].length}人)</span></div><button class="btn btn-danger btn-sm" style="padding:2px 6px;font-size:11px" onclick="event.stopPropagation();delGroup(${jsArg(gid)})" title="暂存整群删除">删除群</button></div>`}).join("")}
  window.selG=g=>{sel=g;renderList();renderDetail(g)};
  async function renderDetail(gid){
    const ps=groups[gid]||[];const d=document.getElementById("group-detail");
    const gname=groupNames[gid]||`群${gid}`;
    let h=`<div class="flex-between mb-16"><div><span class="card-title" style="margin-bottom:0">${escapeHtml(gname)}</span>${gname!==`群${gid}`&&gname!==gid?`<div style="font-size:12px;color:var(--text-muted);margin-top:4px">ID: ${escapeHtml(gid)}</div>`:``}</div><div class="flex gap-8"><button class="btn btn-primary btn-sm" onclick="prepareGroupInput(${jsArg(gid)})">添加或导入</button></div></div>`;
    if(!ps.length){h+='<div class="empty-state"><span class="mdi mdi-account-off"></span><p>暂无玩家</p></div>';d.innerHTML=h;return}
    h+='<table class="table"><thead><tr><th></th><th>玩家</th><th style="width:140px">绑定账号</th><th>备注</th><th>状态</th><th>操作</th></tr></thead><tbody>';
    ps.forEach(p=>{const bg=p.gameid?'<span class="badge badge-playing">游戏中</span>':p.personastate>0?'<span class="badge badge-online">在线</span>':'<span class="badge badge-offline">离线</span>';const b=binds[p.sid];const qqCell=b?`<span class="monospace" onclick="editBindNick(${jsArg(p.sid)},${jsArg(b.qq)},${jsArg(b.nickname)})" style="cursor:pointer" title="点击修改备注">${escapeHtml(b.qq)}</span><button class="btn btn-danger btn-sm" style="padding:0 5px;margin-left:6px;font-size:10px" onclick="event.stopPropagation();unbindQQ(${jsArg(p.sid)},${jsArg(b.qq)})" title="解绑">✕</button>`:`<button class="btn btn-sm" onclick="showBindModal(${jsArg(p.sid)})" title="绑定QQ">绑定</button>`;const nickCell=b?`<span onclick="editBindNick(${jsArg(p.sid)},${jsArg(b.qq)},${jsArg(b.nickname)})" style="cursor:pointer;color:var(--accent)" title="点击修改备注">${escapeHtml(b.nickname&&b.nickname!=="*"?b.nickname:"-")}</span>`:"-";h+=`<tr><td><div data-avatar-sid="${escapeAttr(p.sid)}" style="width:28px;height:28px;border-radius:6px;background:var(--bg-tertiary);display:flex;align-items:center;justify-content:center"><span class="mdi mdi-loading mdi-spin" style="font-size:14px;color:var(--text-muted)"></span></div></td><td>${escapeHtml(p.name)}</td><td>${qqCell}</td><td>${nickCell}</td><td>${bg}</td><td><button class="btn btn-danger btn-sm" onclick="stageGroupRemoval(${jsArg(gid)},${jsArg(p.sid)})">暂存移除</button></td></tr>`});
    h+='</tbody></table>';d.innerHTML=h;
    Promise.all(ps.map(p=>loadAvatar(p.sid).then(av=>{const el=document.querySelector(`[data-avatar-sid="${CSS.escape(String(p.sid))}"]`);if(el&&av)el.innerHTML=`<img src="${safeImageUrl(av)}" style="width:28px;height:28px;border-radius:6px;background:var(--bg-tertiary)">`})));
  }
  const list=document.getElementById("group-list");
  const search=document.getElementById("group-search");
  const picker=document.getElementById("joined-groups");
  const manual=document.getElementById("quick-group");
  const inputMode=document.getElementById("quick-mode");
  const inputIds=document.getElementById("quick-ids");
  const restoredInput=groupBatch?.input||pendingInput;
  inputMode.value=restoredInput?.mode||"ids";
  if(restoredInput){
    inputIds.value=restoredInput.ids;
    manual.value=restoredInput.manual;
    document.getElementById("quick-input").open=true;
    document.getElementById("manual-target").open=!!manual.value;
    pendingInput=null;
  }
  const status=document.getElementById("joined-status");
  let directory=[],notice="";
  const selected=new Map();
  const platformCounts=new Map();
  const checked=new Set();
  const panel=document.getElementById("monitored-panel");
  const playerList=document.getElementById("monitor-players");
  const playerSearch=document.getElementById("monitor-search");
  const roleFilter=document.getElementById("monitor-role");
  const coverageFilter=document.getElementById("monitor-coverage");
  const byId=id=>document.getElementById(id);
  const routeSearch=byId("route-search"), routeList=byId("route-list");
  const keepOld=byId("keep-old");
  roleFilter.value=filters.role||"all";
  coverageFilter.value=filters.coverage||"any";
  playerSearch.value=filters.query||"";
  let scopeKey="", focusSid="", matching=[], pending=new Map();
  let editKey="", policyOverride;

  function groupLabel(id){
    const name=groupNames[id]||selected.get(id)?.name;
    return name && name!==id ? name+" ("+id+")" : id;
  }

  function playerLabel(p){
    const nick=binds[p.sid]?.nickname;
    const alias=nick && nick!=="*" ? nick : p.name;
    const note=alias && alias!==p.sid && alias!==p.steam ? " · 备注 "+alias : "";
    return (p.steam||"昵称待同步")+" · "+p.sid+note;
  }

  function element(tag,text,className){
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(className)el.className=className;
    return el;
  }

  function stage(actions){
    if(groupCommit.busy||!panel.isConnected||groupCommit.readRequired==="saved")return;
    if(groupBatch){toast("请先提交或撤销当前独立批次。","error");return}
    try{
      groupDraft=GroupDraft.apply(groupDraft,players,actions);
      if(!groupCommit.readRequired)groupCommit.message="";
      policyOverride=undefined;
    }catch(error){
      toast(error.message,"error");
    }
    renderPlayers();
  }

  function summary(item){
    const changes=[];
    const extra=item.added.filter(g=>g.id!==item.preferred);
    const removed=item.removed.filter(id=>id!==item.primary);
    if(extra.length)changes.push("新增分发 "+extra.map(g=>groupLabel(g.id)+" · "+g.platform).join("、"));
    if(removed.length)changes.push("移除分发 "+removed.map(groupLabel).join("、"));
    if(item.effect==="stop")changes.push("停止监控并清理绑定");
    if(item.keepOld!==null){
      const platform=item.preferredSession?.split(":")[0];
      changes.push(item.preferred?"切主至 "+groupLabel(item.preferred)+(platform?" · "+platform:"")+
        (item.autoAdded?"（自动补齐）":""):"自动晋升剩余分发群");
      changes.push(item.keepOld?"原主群转分发":"移除原主群");
    }
    return changes.join(" · ");
  }

  function playerRow(p){
    const row=element("div","","monitor-player");
    row.dataset.sid=p.sid;
    const label=element("label");
    const box=element("input");
    box.type="checkbox";
    box.value=p.sid;
    box.checked=checked.has(p.sid);
    box.onchange=()=>{
      if(box.checked)checked.add(p.sid);else checked.delete(p.sid);
      focusSid="";
      renderPlayers();
    };
    const body=element("span");
    body.append(element("strong",playerLabel(p)),
      element("span","主群："+(p.primary?groupLabel(p.primary):"未知")),
      element("span","分发："+(Array.from(p.routes,groupLabel).join("、")||"无")));
    if(selected.size>1){
      const missing=[...selected.keys()].filter(id=>id!==p.primary&&!p.routes.has(id));
      body.append(element("span","已覆盖 "+(selected.size-missing.length)+"/"+selected.size+
        (missing.length?" · 缺少 "+missing.map(groupLabel).join("、"):"")));
    }
    if(pending.has(p.sid))body.append(element("span","待提交："+summary(pending.get(p.sid)),"pending-change"));
    label.append(box,body);
    const edit=element("button",focusSid===p.sid?"编辑中":"单独编辑","btn btn-sm");
    edit.setAttribute("aria-pressed",String(focusSid===p.sid));
    edit.onclick=()=>{
      focusSid=focusSid===p.sid?"":p.sid;
      renderPlayers();
      if(focusSid)byId("relation-editor").scrollIntoView({block:"nearest"});
    };
    row.append(label,edit);
    return row;
  }

  function renderPlayers(){
    roleFilter.disabled=!selected.size;
    coverageFilter.disabled=selected.size<2;
    if(roleFilter.disabled)roleFilter.value="all";
    if(coverageFilter.disabled)coverageFilter.value="any";
    const role=roleFilter.value, coverage=coverageFilter.value;
    const key=JSON.stringify([role,coverage,...targets().sort()]);
    if(scopeKey!==key){
      checked.clear();
      focusSid="";
      scopeKey=key;
    }
    byId("role-help").textContent=(selected.size>1?
      "主群和分发均计入覆盖范围，任一所选群符合角色即可。":
      "选择两个以上群聊可筛选共同或部分监控。")+"切换范围只重置勾选，保留待提交变更。";
    byId("monitor-scope").textContent=selected.size?"所选 "+selected.size+" 个群的玩家":"全部监控玩家";
    const visible=[...players.values()].filter(p=>{
      if(!selected.size)return true;
      const {primary,push,count}=monitorCoverage(p,selected);
      if(!count || (coverage==="common"&&count!==selected.size) ||
          (coverage==="partial"&&count===selected.size))return false;
      return role==="all"||(role==="primary"?primary:push);
    });
    if(restorePlayers.length){
      const previous=new Set(restorePlayers);
      for(const p of visible)if(previous.has(p.sid))checked.add(p.sid);
      restorePlayers=[];
    }
    const query=playerSearch.value.trim().toLowerCase();
    matching=visible.filter(p=>[p.sid,p.name,p.steam,binds[p.sid]?.nickname]
      .some(value=>String(value||"").toLowerCase().includes(query)));
    pending=new Map(GroupDraft.details(groupDraft).map(item=>[item.sid,item]));
    const hidden=checked.size-matching.filter(p=>checked.has(p.sid)).length;
    byId("player-count").textContent="匹配 "+matching.length+" / "+visible.length+" · 已选 "+checked.size+
      (hidden?"（搜索隐藏 "+hidden+"）":"");
    renderDraft();
    const scroll=playerList.scrollTop;
    playerList.replaceChildren(...matching.map(playerRow));
    if(!matching.length)playerList.textContent=visible.length?"没有匹配的玩家":"当前范围暂无玩家";
    playerList.scrollTop=scroll;
    renderEditor();
  }

  function routeRow(group,ids,fallback){
    const {id}=group;
    const row=element("div","","relation-row");
    const label=element("label");
    const box=element("input");
    box.type="checkbox";
    box.value=group.session||id;
    const eligible=ids.filter(sid=>players.get(sid).primary!==id&&pending.get(sid)?.preferred!==id);
    const hasRoute=sid=>players.get(sid).routes.has(id)?
      !pending.get(sid)?.removed.includes(id):pending.get(sid)?.added.some(g=>g.id===id&&g.session===group.session);
    const active=group.blocked?[]:eligible.filter(hasRoute);
    const edited=eligible.filter(sid=>Boolean(hasRoute(sid))!==players.get(sid).routes.has(id));
    const locked=ids.length-eligible.length;
    box.checked=active.length>0&&active.length===eligible.length;
    box.indeterminate=active.length>0&&active.length<eligible.length;
    box.disabled=fallback||!eligible.length||group.blocked||(group.offline&&!active.length);
    box.onchange=()=>{
      const add=box.checked&&!group.offline;
      const affected=add?eligible.filter(sid=>!hasRoute(sid)):active;
      stage(affected.map(sid=>({sid,type:add?"add":"unshare",group})));
    };
    const body=element("span");
    body.append(element("strong",[group.name||"未命名群",id,group.platform].filter(Boolean).join(" · ")),
      element("span","分发 "+active.length+"/"+eligible.length+(locked?" · 主群保护 "+locked+" 人":"")+
        (group.blocked?" · 同号会话冲突":group.offline?" · 目录外，仅可操作已有关系":"")));
    label.append(box,body);
    row.append(label);
    if(!fallback&&!group.blocked&&edited.length){
      const restore=element("button","恢复","btn btn-sm");
      restore.onclick=()=>stage(edited.map(sid=>({sid,type:"restore",group:id})));
      row.append(restore);
    }
    const canPromote=!group.offline||ids.every(sid=>{
      const p=players.get(sid);
      return p.primary===id||p.routes.has(id);
    });
    const original=ids.length===1&&players.get(ids[0]).primary===id;
    const removing=original&&pending.get(ids[0])?.removed.includes(id);
    if(original&&!pending.get(ids[0])?.preferred){
      if(fallback||group.blocked)return row;
      const remove=element("button",removing?"恢复主群":"移除主群","btn btn-sm");
      remove.onclick=()=>stage([{sid:ids[0],type:removing?"restore":"remove",group:id}]);
      row.append(remove);
    }else if(canPromote){
      const promote=element("button",original?"恢复主群":"设为主群","btn btn-sm");
      promote.disabled=group.blocked;
      promote.onclick=()=>stage(ids.map(sid=>({
        sid,type:"promote",group:group.offline?id:group,keepOld:policyOverride,
      })));
      row.append(promote);
    }
    return row;
  }

  function renderEditor(){
    // Freeze each action's exact scope. Searching never narrows checked players.
    const fallback=!focusSid&&!checked.size;
    const ids=focusSid?[focusSid]:checked.size?[...checked]:
      [...pending.values()].filter(item=>players.has(item.sid)&&(item.added.length||item.removed.length))
        .map(item=>item.sid);
    const key=JSON.stringify([focusSid,fallback,...ids]);
    if(key!==editKey){
      editKey=key;
      policyOverride=undefined;
      routeSearch.value="";
      routeList.scrollTop=0;
    }
    byId("edit-selection").hidden=!focusSid;
    byId("edit-scope").textContent=focusSid?"单独编辑 · "+playerLabel(players.get(focusSid)):
      !ids.length?"编辑关系":(fallback?"待增删玩家":"已勾选玩家")+" · "+ids.length+" 人";
    byId("route-panel").hidden=!ids.length;
    byId("edit-hint").textContent=!ids.length?"勾选玩家进行批量编辑，或在玩家旁选择单独编辑。":
      fallback?"未勾选玩家，可统一为待增删玩家切主。":"勾选分发群，半选时点击补齐，再点移除。切主自动补齐缺失关系。";
    if(!ids.length)return;
    const policies=ids.map(sid=>pending.get(sid)?.keepOld??!pending.get(sid)?.removed.includes(players.get(sid).primary));
    keepOld.checked=policyOverride??policies.every(Boolean);
    keepOld.indeterminate=policyOverride===undefined&&policies.some(Boolean)&&!policies.every(Boolean);
    keepOld.onchange=()=>{
      const value=keepOld.checked;
      const actions=ids.filter(sid=>pending.get(sid)?.keepOld!=null)
        .map(sid=>({sid,type:"keep",keepOld:value}));
      if(actions.length)stage(actions);
      policyOverride=value;
      renderEditor();
    };
    const automatic=byId("automatic");
    const specified=ids.filter(sid=>pending.get(sid)?.preferred);
    automatic.hidden=!specified.length;
    automatic.onclick=()=>stage(specified.map(sid=>({sid,type:"automatic"})));

    const remove=byId("remove-players");
    const role=roleFilter.value;
    remove.hidden=fallback;
    remove.textContent=!selected.size?"停止编辑对象在所有群的监控":
      {primary:"移除所选主群",push:"移除所选分发",all:"从所选群移除"}[role];
    remove.onclick=()=>{
      if(!selected.size)return stage(ids.map(sid=>({sid,type:"stop"})));
      const actions=[];
      for(const sid of ids){
        const p=players.get(sid);
        for(const id of selected.keys()){
          if((role!=="push"&&p.primary===id)||(role!=="primary"&&p.routes.has(id)))
            actions.push({sid,type:"remove",group:id});
        }
      }
      stage(actions);
    };

    const available=directory.filter(g=>!g.conflict);
    const listed=new Set(available.map(g=>g.id));
    const pinned=new Map();
    for(const item of pending.values()){
      for(const g of item.added)pinned.set(g.id,g.session);
      if(item.preferredSession)pinned.set(item.preferred,item.preferredSession);
    }
    const groups=available.map(g=>({...g,blocked:
      (selected.has(g.id)&&selected.get(g.id).session!==g.session)||
      (pinned.has(g.id)&&pinned.get(g.id)!==g.session)}));
    for(const sid of ids){
      const p=players.get(sid);
      for(const id of [p.primary,...p.routes]){
        if(!id||listed.has(id))continue;
        listed.add(id);
        groups.push({id,name:groupNames[id],offline:true});
      }
    }
    const query=routeSearch.value.trim().toLowerCase();
    const matches=groups.filter(g=>[g.id,g.name].some(v=>String(v||"").toLowerCase().includes(query)));
    const fill=(button,targets)=>{
      const actions=[];
      for(const group of targets){
        if(pinned.has(group.id)&&pinned.get(group.id)!==group.session)continue;
        for(const sid of ids){
          const p=players.get(sid), change=pending.get(sid);
          if(p.primary!==group.id&&!p.routes.has(group.id)&&!change?.added.some(g=>g.id===group.id))
            actions.push({sid,type:"fill",group});
        }
      }
      button.hidden=fallback;
      button.disabled=!actions.length;
      button.onclick=()=>stage(actions);
      return actions.length;
    };
    const fillSelected=byId("fill-missing");
    const count=fill(fillSelected,selected.values());
    fillSelected.hidden=fallback||!selected.size;
    fillSelected.textContent="补齐所选群 ("+count+")";
    fill(byId("fill-matches"),matches.filter(g=>!g.offline&&!g.blocked&&
      (platformCounts.get(g.id)===1||selected.has(g.id))));
    const scroll=routeList.scrollTop;
    routeList.replaceChildren(...matches.map(group=>routeRow(group,ids,fallback)));
    if(!matches.length)routeList.textContent="没有匹配的群聊";
    routeList.scrollTop=scroll;
  }

  function reviewLine(item){
    const player=players.get(item.sid);
    const name=player?playerLabel(player):item.sid+"（已不在当前监控中）";
    const base="原主群 "+groupLabel(item.primary);
    const stale=player&&(player.primary!==item.primary||player.routes.size!==item.routes.length||
      item.routes.some(id=>!player.routes.has(id)));
    const current=stale?"（关系已变化：当前主群 "+groupLabel(player.primary)+"，分发 "+
      ([...player.routes].map(groupLabel).join("、")||"无")+"）":"";
    return name+"｜"+base+current+" → "+summary(item);
  }

  function reviewRow(item,visible){
    const {sid}=item;
    const row=element("div","","draft-item");
    row.dataset.sid=sid;
    row.append(element("div",(visible?"":"[筛选外] ")+reviewLine(item),
      item.effect==="stop"?"draft-warning":""));
    const tools=element("div","","relation-tools");
    function undoChoice(label,type,group){
      const button=element("button",label,"btn btn-sm");
      button.disabled=groupCommit.busy;
      button.onclick=()=>stage([{sid,type,group}]);
      tools.append(button);
    }
    for(const g of item.added){
      if(g.id!==item.autoAdded)undoChoice("撤销新增 "+groupLabel(g.id),"restore",g.id);
    }
    for(const id of item.removed)undoChoice("撤销移除 "+groupLabel(id),"restore",id);
    if(item.preferred)undoChoice("取消指定主群","automatic");
    undoChoice("撤销该玩家全部变更","reset");
    row.append(tools);
    return row;
  }

  function renderDraft(){
    const {busy,readRequired,message}=groupCommit;
    const visible=new Set(matching.map(p=>p.sid));
    const entries=[...pending.values()];
    const hidden=entries.filter(item=>!visible.has(item.sid)).length;
    const stops=entries.filter(item=>item.effect==="stop").length;
    const switches=entries.filter(item=>item.keepOld!==null).length;
    if(groupBatch){
      byId("draft-count").textContent=groupBatch.label+" · 1 批待提交";
      byId("draft-summary").textContent="查看独立批次明细 · 目标已固定，修改前请撤销";
      const item=element("div",groupBatch.lines.join("\n"),"draft-item");
      item.style.whiteSpace="pre-wrap";
      byId("draft-items").replaceChildren(item);
    }else{
      byId("draft-count").textContent=entries.length+" 位玩家待提交"+(hidden?"（含筛选外 "+hidden+" 位）":"");
      byId("draft-summary").textContent="查看变更明细 · 切主 "+switches+" 人 · 停止监控 "+stops+" 人";
      byId("draft-items").replaceChildren(...entries.map(item=>reviewRow(item,visible.has(item.sid))));
    }
    byId("draft-review").hidden=!hasDraft();
    byId("draft-undo").disabled=busy||(!groupBatch&&!groupDraft.history.length);
    byId("draft-clear").disabled=busy||!hasDraft();
    byId("draft-submit").disabled=busy||!!readRequired||!hasDraft();
    byId("draft-read").hidden=!readRequired;
    byId("draft-read").disabled=busy;
    byId("draft-status").textContent=message;
    byId("quick-result").textContent=groupCommit.result;
    panel.inert=busy||!!groupBatch||readRequired==="saved";
    byId("quick-input").inert=busy||!!groupBatch?.input;
    byId("advanced-import").inert=busy||groupBatch?.kind==="mapping"||groupCommit.mappingCheck!==null;
    byId("draft-read").textContent=groupCommit.mappingCheck!==null?"重新读取映射和关系":"重新读取关系";
    byId("bind-modal").inert=busy;
  }

  // Keep the old view intact until both reads succeed. Never turn a failed
  // refresh into a second write or revive a batch the server already accepted.
  async function readBack(){
    const reason=groupCommit.readRequired;
    try{
      const [snapshot,mapping]=await Promise.all([
        readGroupSnapshot(),groupCommit.mappingCheck!==null?readMapping():null,
      ]);
      if(!panel.isConnected)return;
      ({groups,binds,gids,players}=snapshot);
      byId("monitor-group-count").textContent=gids.length+"个监控群";
      restorePlayers=[...checked];
      scopeKey="";
      if(!gids.includes(sel))sel=gids[0]||null;
      renderList();
      if(sel)await renderDetail(sel);
      else byId("group-detail").textContent="暂无监控群";
      byId("monitor-targets").replaceChildren(...gids.map(id=>{
        const option=element("option");
        option.value=id;
        option.label=groupNames[id]||id;
        return option;
      }));
      groupCommit.readRequired="";
      groupCommit.message=reason==="saved"?"已保存，监控关系已刷新。":"已重新读取关系，请核对当前状态与草稿。";
      if(mapping!==null){
        const matched=sameRows(mapping,groupCommit.mappingCheck);
        groupCommit.mappingCheck=null;
        if(reason==="saved"||matched){
          if(groupBatch?.kind==="mapping")groupBatch=null;
          showMapping(mapping);
          groupCommit.message=matched?"映射清单与提交内容一致，已刷新监控关系。":"已保存，但当前映射与提交内容不同，请核对回读清单。";
        }else{
          groupCommit.message="当前映射与提交内容不同，已保留输入，请核对后再操作。";
        }
      }
    }catch(error){
      const prefix=reason==="saved"?"已保存，待刷新":"回读失败，草稿仍保留";
      groupCommit.message=prefix+"："+error.message;
    }
  }

  function rejected(error,status=error?.statusCode??error?.status){
    const message=error?.error||error?.message||"提交失败";
    if(Number(status)===409||/已变化|冲突|刷新后/.test(message))groupCommit.readRequired="conflict";
    groupCommit.message=message+"。已保留草稿，请核对后再提交。";
  }

  function checkBatch(batch){
    for(const target of batch.targets||[]){
      if(!directory.some(g=>!g.conflict&&g.id===target.id&&g.session===target.session))
        throw new Error("目标群会话已变化，请撤销后重新选择");
    }
    if(batch.kind==="group"){
      const {group_id,snapshot}=batch.request.payload;
      if(!gids.includes(group_id)||JSON.stringify(snapshot)!==JSON.stringify(groupSnapshot(group_id)))
        throw new Error("待删除群的监控关系已变化，请撤销后重新核对");
    }
    return batch.request;
  }

  async function submitDraft(snapshot,batch){
    const confirmedDirectory=directory;
    const build=()=>batch?checkBatch(batch):GroupDraft.request(snapshot,players,directory);
    const request=build();
    if(!request)return;
    const lines=batch?batch.lines:GroupDraft.details(snapshot).map(reviewLine);
    const title=batch?"确认提交此独立批次："+batch.label+"？":"确认提交以下 "+lines.length+" 位玩家的全部变更？含筛选外的草稿。";
    if(!await pageConfirm([title,...lines].join("\n\n")))return;
    if(!panel.isConnected||snapshot!==groupDraft||batch!==groupBatch)return;
    // A directory refresh may have completed while the confirmation was open.
    if(confirmedDirectory!==directory)build();
    if(batch?.kind==="mapping"){
      // The settings endpoint replaces this list. Do not send a stale editor
      // snapshot over changes made in another view while the dialog was open.
      const current=await readMapping();
      if(!panel.isConnected||batch!==groupBatch)return;
      if(!sameRows(current,batch.base)){
        groupCommit.message="服务器上的映射清单已变化，本批未提交。请先复制要保留的内容，撤销后重新读取映射。";
        return;
      }
    }
    groupCommit.message="正在提交监控关系…";
    renderDraft();
    const response=await postGroupChange(request,rejected);
    if(batch?.kind==="mapping"&&(response||groupCommit.readRequired==="unknown")){
      groupCommit.mappingCheck=request.payload.steam_group_mapping;
      if(response)mappingEdit=null;
    }
    if(!response)return;
    if(batch?.kind==="import"&&!response.imported&&response.errors?.length){
      groupCommit.result=batchResult(batch,response);
      groupCommit.message="本批未新增监控，已保留草稿。请撤销后修正输入。";
      return;
    }
    groupDraft=GroupDraft.create();
    groupBatch=null;
    groupCommit.readRequired="saved";
    groupCommit.message="已保存，待刷新。";
    groupCommit.result=batch?batchResult(batch,response):"";
    if(batch?.input){
      // This also clears a replacement view created while the write was in flight.
      const current=byId("quick-ids");
      if(current&&current.value===batch.input.ids){
        current.value="";
        byId("quick-group").value="";
      }
    }
    if(panel.isConnected)await readBack();
  }

  async function draftAction(action){
    if(groupCommit.busy||pageDialogResolve||!panel.isConnected)return;
    const snapshot=groupDraft,batch=groupBatch;
    if(action==="submit"&&(!hasDraft()||groupCommit.readRequired))return;
    groupCommit.busy=true;
    try{
      renderDraft();
      if(action==="read"){
        await readBack();
      }else if(action==="clear"){
        const question=batch?"撤销待提交的"+batch.label+"？保留输入内容。":"清空全部待提交变更？包含筛选外的玩家，清空后不可撤销。";
        if(hasDraft()&&await pageConfirm(question)
            &&panel.isConnected&&snapshot===groupDraft&&batch===groupBatch){
          groupDraft=GroupDraft.create();
          groupBatch=null;
          policyOverride=undefined;
          if(!groupCommit.readRequired)groupCommit.message="草稿已清空。";
        }
      }else{
        await submitDraft(snapshot,batch);
      }
    }catch(error){
      rejected(error);
    }finally{
      groupCommit.busy=false;
      byId("monitored-panel")?.repaintDraft?.();
    }
  }

  panel.repaintDraft=renderPlayers;
  panel.readBack=readBack;
  byId("draft-submit").onclick=()=>draftAction("submit");
  byId("draft-clear").onclick=()=>draftAction("clear");
  byId("draft-read").onclick=()=>draftAction("read");

  byId("draft-undo").onclick=()=>{
    if(groupCommit.busy||!panel.isConnected)return;
    if(!groupCommit.readRequired)groupCommit.message="";
    if(groupBatch)groupBatch=null;
    else groupDraft=GroupDraft.undo(groupDraft);
    policyOverride=undefined;
    renderPlayers();
  };
  byId("edit-selection").onclick=()=>{focusSid="";renderPlayers()};
  byId("check-players").onclick=()=>{
    focusSid="";
    for(const p of matching)checked.add(p.sid);
    renderPlayers();
  };
  byId("clear-players").onclick=()=>{focusSid="";checked.clear();renderPlayers()};
  routeSearch.oninput=()=>{routeList.scrollTop=0;renderEditor()};
  playerSearch.oninput=()=>{playerList.scrollTop=0;renderPlayers()};
  roleFilter.onchange=coverageFilter.onchange=renderPlayers;
  const chips=document.getElementById("selected-groups");
  function choose(g,checked){
    if(!checked){selected.delete(g.id);return}
    if(!groupBatch?.input){
      manual.value="";
      document.getElementById("manual-target").open=false;
    }
    selected.set(g.id,g);
  }
  function filterGroups(){
    const query=search.value.trim().toLowerCase();
    const matches=directory.filter(g=>g.id.includes(query)||g.name.toLowerCase().includes(query));
    const scroll=picker.scrollTop;
    picker.replaceChildren(...matches.map(g=>{
      const row=document.createElement("label");
      row.className="flex gap-8";
      row.style.cssText="padding:6px 0;align-items:center;cursor:pointer";
      const box=document.createElement("input");
      box.type="checkbox";
      box.value=g.session;
      box.checked=selected.get(g.id)?.session===g.session;
      box.disabled=g.conflict||(selected.has(g.id)&&!box.checked);
      box.onchange=()=>{choose(g,box.checked);filterGroups()};
      row.append(box,[g.name||"未命名群",g.id,g.platform].join(" · ")+(box.disabled?"（其他平台已绑定或已选）":""));
      return row;
    }));
    picker.scrollTop=scroll;
    chips.replaceChildren(...Array.from(selected.values(),g=>{
      const chip=document.createElement("button");
      chip.type="button";chip.className="btn btn-sm";
      chip.textContent=(g.name||"群")+" · "+g.id+" ×";
      chip.onclick=()=>{choose(g,false);filterGroups()};
      return chip;
    }));
    renderPlayers();
    status.textContent=directory.length?"已选 "+selected.size+" 个群 · 匹配 "+matches.length+" / "+directory.length+notice:
      notice||"未发现已加入的群，可刷新或手动指定目标。";
    document.getElementById("select-matches").onclick=()=>{
      for(const g of matches)if(!g.conflict&&!selected.has(g.id)&&platformCounts.get(g.id)===1)choose(g,true);
      filterGroups();
    };
  }
  document.getElementById("clear-groups").onclick=()=>{selected.clear();filterGroups()};
  document.getElementById("all-monitors").onclick=()=>{
    selected.clear();
    playerSearch.value="";
    filterGroups();
    panel.scrollIntoView({block:"start"});
    playerSearch.focus({preventScroll:true});
  };
  search.oninput=filterGroups;
  manual.oninput=()=>{selected.clear();filterGroups()};
  const targets=()=>Array.from(selected.values(),g=>g.session);
  function revealDraft(){
    byId("draft-review").open=true;
    byId("draft-panel").scrollIntoView({block:"nearest"});
  }

  function queueBatch(batch){
    groupBatch=batch;
    groupCommit.result="";
    groupCommit.message="请核对明细后提交，或撤销此批次继续编辑。";
    renderPlayers();
    revealDraft();
  }

  // Loading settings is optional: a failed settings read must not disable
  // ordinary relationship edits or create a writable empty mapping list.
  const advanced=byId("advanced-import"),mappingField=byId("cfg-mapping");
  const mappingStatus=byId("mapping-status"),reloadMapping=byId("mapping-reload");
  const stageMapping=byId("mapping-stage");
  let mappingBase=null,loadingMapping=false;

  function showMapping(base,text=base.join("\n")){
    mappingBase=base;
    mappingField.value=text;
    mappingField.disabled=false;
    stageMapping.disabled=false;
    mappingField.oninput();
  }
  mappingField.oninput=()=>{
    if(mappingBase===null)return;
    const text=mappingField.value;
    mappingEdit=text===mappingBase.join("\n")?null:{base:mappingBase,text};
    mappingStatus.textContent=mappingEdit?"有未保存的映射输入。":"已读取 "+mappingBase.length+" 行配置。";
  };

  async function loadMapping(){
    if(!panel.isConnected||loadingMapping||groupCommit.busy||pageDialogResolve||
       groupBatch?.kind==="mapping"||groupCommit.mappingCheck!==null)return;
    if(mappingEdit&&!await pageConfirm("重新读取将替换尚未暂存的映射输入，继续吗？"))return;
    if(!panel.isConnected)return;
    loadingMapping=true;
    mappingField.disabled=stageMapping.disabled=reloadMapping.disabled=true;
    mappingStatus.textContent="正在读取监控映射…";
    try{
      const rows=await readMapping();
      if(panel.isConnected)showMapping(rows);
    }catch(error){
      mappingStatus.textContent="读取失败："+error.message+"。请重试，已有内容已保留。";
    }finally{
      loadingMapping=false;
      reloadMapping.disabled=false;
      mappingField.disabled=stageMapping.disabled=mappingBase===null;
    }
  }
  reloadMapping.onclick=loadMapping;
  advanced.ontoggle=()=>{
    if(advanced.open&&mappingBase===null)return loadMapping();
  };
  if(mappingEdit){
    showMapping(mappingEdit.base,mappingEdit.text);
    advanced.open=true;
  }

  stageMapping.onclick=()=>{
    if(!panel.isConnected||loadingMapping||mappingBase===null||!allowIndependentAction())return;
    // Import progress is keyed by the exact saved string. Preserve existing
    // rows verbatim so editing a different row cannot re-import old players.
    const previous=new Set(mappingBase);
    const rows=[...new Set(mappingField.value.split(/\r?\n/).map(line=>
      previous.has(line)?line:line.trim()).filter(line=>line.trim()))];
    if(sameRows(rows,mappingBase)){
      mappingStatus.textContent="映射清单没有变更。";
      return;
    }
    mappingField.oninput();
    const next=new Set(rows);
    const added=rows.filter(row=>!previous.has(row));
    const removed=mappingBase.filter(row=>!next.has(row));
    const lines=["清单 "+mappingBase.length+" → "+rows.length+" 行。仅增量导入，移出清单不会停止监控。"];
    if(added.length)lines.push("新增 "+added.length+" 行：\n"+added.join("\n"));
    if(removed.length)lines.push("移出清单 "+removed.length+" 行：\n"+removed.join("\n"));
    if(!added.length&&!removed.length)lines.push("调整顺序或去重后的清单：\n"+rows.join("\n"));
    queueBatch({kind:"mapping",label:"高级导入 · 监控映射",base:mappingBase,lines,
      request:{path:"/api/settings/update",payload:{steam_group_mapping:rows}}});
  };

  function updateInputHelp(){
    byId("quick-help").textContent=inputMode.value==="lines"?
      "每行一位玩家，空格分隔；账号和备注选填，# 开头的行忽略。新增关系时写入绑定，重复玩家以第一条为准。":
      "仅填写玩家，多个用空格、逗号、分号或换行分隔。需要绑定账号和备注时请选择逐行导入。";
    byId("delete-monitors").hidden=inputMode.value==="lines";
  }
  inputMode.onchange=updateInputHelp;
  updateInputHelp();

  function stageInput(remove){
    if(!panel.isConnected||!allowIndependentAction())return;
    const input=quickInput();
    const rows=inputMode.value==="lines";
    if(rows&&remove)return;
    const selectedTargets=Array.from(selected.values(),g=>({id:g.id,session:g.session}));
    const group_ids=selectedTargets.map(g=>g.session);
    if(manual.value.trim()){
      if(group_ids.length){toast("手动目标和已选群同时存在，请重新确定目标。","error");return}
      group_ids.push(manual.value.trim());
    }
    // Keep original row positions for the API's line-numbered error messages.
    const ids=rows?inputIds.value.split(/\r?\n/).filter(s=>s.trim()&&!s.trimStart().startsWith("#")):
      [...new Set(inputIds.value.split(/[\s,，;；]+/).filter(Boolean))];
    if(!group_ids.length||!ids.length){toast("请选择目标群并填写玩家。","error");return}
    const text=rows?inputIds.value:ids.join("\n");
    const label=remove?"按输入移除":rows?"逐行导入":"添加监控";
    const lines=["目标群（按顺序）："+group_ids.join("、"),
      remove?"删除主监控后由剩余分发群接管；无剩余群时停止监控并清理对应绑定。":
        "按容量和现有监控分配主群与分发，已有关系跳过。"+(rows?"请核对每行的绑定账号与备注。":""),
      (rows?"有效输入行":"玩家")+" "+ids.length+"：\n"+text];
    const request=remove?{path:"/api/groups/delete-batch",payload:{group_ids,steamids:ids}}:
      {path:"/api/groups/import-batch",payload:{group_ids,text}};
    queueBatch({kind:remove?"remove":"import",label,input,targets:selectedTargets,lines,request});
  }
  byId("add-monitors").onclick=()=>stageInput(false);
  byId("delete-monitors").onclick=()=>stageInput(true);

  window.prepareGroupInput=async gid=>{
    if(!panel.isConnected||!allowIndependentAction())return;
    if(quickInput()&&manual.value.trim()!==gid){
      if(!await pageConfirm("将输入目标切换为群 "+gid+"？已填写的玩家会保留。")||
         !panel.isConnected||!allowIndependentAction())return;
    }
    manual.value=gid;
    manual.oninput();
    byId("quick-input").open=byId("manual-target").open=true;
    byId("quick-input").scrollIntoView({block:"nearest"});
    inputIds.focus();
  };

  window.stageGroupRemoval=(gid,sid)=>{
    if(!panel.isConnected||!groups[gid]?.some(p=>String(p.sid)===sid))return;
    stage([{sid,type:"remove",group:gid}]);
    if(!groupBatch&&groupDraft.rows.has(sid))revealDraft();
  };

  function groupSnapshot(gid){
    return Object.fromEntries(groups[gid].map(row=>String(row.sid)).sort().map(sid=>{
      const p=players.get(sid);
      return [sid,{primary:p.primary,routes:[...p.routes].sort()}];
    }));
  }
  window.delGroup=gid=>{
    if(!panel.isConnected||!allowIndependentAction()||!gids.includes(gid))return;
    const snapshot=groupSnapshot(gid);
    const lines=["整群删除 "+groupLabel(gid)+"，清理该群的会话、监控及分发设置，保留其他群订阅。",
      "影响 "+Object.keys(snapshot).length+" 位玩家；有分发但无可用接替群时整批取消。"];
    for(const [sid,{primary,routes}] of Object.entries(snapshot)){
      const effect=primary!==gid?"移除此群分发":routes.length?"自动晋升，候选："+routes.join("、"):"停止监控";
      lines.push(playerLabel(players.get(sid))+" → "+effect);
    }
    queueBatch({kind:"group",label:"整群删除",lines,
      request:{path:"/api/groups/delete-group",payload:{group_id:gid,snapshot}}});
  };
  let version=0;
  async function loadNames(refresh){
    const current=++version;
    try{
      const r=await API.get(refresh?"/api/groups/names?refresh=1":"/api/groups/names");
      if(!list.isConnected||version!==current)return;
      groupNames=Object.assign(Object.create(null),r.group_names||{});
      directory=(r.joined_groups||[]).sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
      for(const session of restored){
        const g=directory.find(x=>x.session===session&&!x.conflict);
        if(g)selected.set(g.id,g);
      }
      restored=[];
      platformCounts.clear();
      for(const g of directory)if(!g.conflict)platformCounts.set(g.id,(platformCounts.get(g.id)||0)+1);
      for(const [id,g] of selected){
        const current=directory.find(x=>!x.conflict&&x.session===g.session);
        if(current)selected.set(id,current);else selected.delete(id);
      }
      notice=!r.available_count?"未能获取群列表，请检查机器人连接和平台支持，或手动指定目标。":
        r.available_count<r.platform_count?"，部分平台未返回群列表。":"";
      filterGroups();
      const targets=document.getElementById("monitor-targets");
      for(const option of targets.options)option.label=groupNames[option.value]||option.value;
      renderList();
      if(sel)await renderDetail(sel);
      if(refresh)toast(status.textContent,r.available_count?"success":"error");
    }catch(e){
      if(!list.isConnected||version!==current)return;
      status.textContent="群列表加载失败，请刷新或手动指定目标。";
      if(refresh)toast("刷新失败: "+e.message,"error");
    }
  }
  window.refreshGroupNames=()=>loadNames(true);
  // All players are already in the local monitor index; don't wait for the bot directory.
  if(!restored.length)renderPlayers();
  renderList();if(sel)await renderDetail(sel);
  void loadNames(false);
}

function batchResult(batch,r){
  if(batch.kind==="mapping")return r.warning||"已保存增量导入清单，移出清单的行不会删除现有监控。";
  const lines=[];
  if(batch.kind==="import"){
    lines.push("目标群 "+batch.request.payload.group_ids.length+" 个 · 新增主监控 "+r.primary+
      " 条 · 新增分发 "+r.push+" 条 · 已有跳过 "+r.skipped+" 条");
    for(const [gid,c] of Object.entries(r.groups||{}))
      lines.push("群 "+gid+"：主监控 +"+c.primary+"，分发 +"+c.push+"，跳过 "+c.skipped);
    if(r.inactive?.length)lines.push("主监控未启动，请确认 API Key 或在群内执行 /steam on："+r.inactive.join("、"));
    if(r.errors?.length){
      if(r.imported)lines.push("部分成功。请只修正并重新输入失败项，不要重放整批。");
      lines.push(...r.errors);
    }
  }else if(batch.kind==="remove"){
    lines.push("删除 "+r.removed+" 条 · 跳过 "+r.skipped+" 条");
    for(const [gid,c] of Object.entries(r.groups||{}))
      lines.push("群 "+gid+"：删除 "+c.removed+"，跳过 "+c.skipped);
  }else{
    lines.push("已清理群 "+batch.request.payload.group_id);
  }
  for(const [sid,gid] of Object.entries(r.promoted||{}))lines.push(sid+" → 新主监控群 "+gid);
  return lines.join("\n");
}

// Reserve the same lock as the draft from the first prompt through read-back.
// A dialog opened before a draft was staged is checked again on its submit path.
async function independentGroupAction(prepare,onSaved){
  const panel=document.getElementById("monitored-panel");
  if(!panel||!allowIndependentAction())return;
  groupCommit.busy=true;
  try{
    panel.repaintDraft();
    const request=await prepare();
    if(!request||!panel.isConnected)return;
    const response=await postGroupChange(request,(error,status)=>{
      if(Number(status??error?.status)===409)groupCommit.readRequired="conflict";
      groupCommit.message=error?.error||error?.message||"操作失败";
      toast(groupCommit.message,"error");
    });
    if(!response){
      if(groupCommit.readRequired==="unknown")toast(groupCommit.message,"error");
      return;
    }
    groupCommit.readRequired="saved";
    groupCommit.message="已保存，待刷新。";
    if(!panel.isConnected)return;
    onSaved(response);
    await panel.readBack();
  }catch(error){
    toast(error.message,"error");
  }finally{
    groupCommit.busy=false;
    document.getElementById("monitored-panel")?.repaintDraft?.();
  }
}

window.addGroup=()=>independentGroupAction(async()=>{
  const group_id=await pagePrompt("添加群聊","群号或官方群 OpenID");
  if(group_id)return {path:"/api/groups/add-group",payload:{group_id}};
},()=>toast("已添加"));

window.showBindModal=sid=>{
  if(!allowIndependentAction())return;
  const modal=document.getElementById("bind-modal");
  const qq=document.getElementById("bind-qq"),nick=document.getElementById("bind-nick");
  qq.value=nick.value="";
  document.getElementById("bind-confirm").onclick=()=>independentGroupAction(()=>{
    if(!modal.isConnected)return;
    if(!qq.value){toast("请输入QQ号或用户 OpenID","error");return}
    return {path:"/api/bindings/add",payload:{qq:qq.value,steamid:sid,nickname:nick.value}};
  },()=>{toast("绑定成功");modal.classList.remove("show")});
  modal.classList.add("show");
};
window.unbindQQ=(sid,qq)=>independentGroupAction(async()=>{
  if(await pageConfirm(`解除 ${qq} 的绑定？`))
    return {path:"/api/bindings/delete",payload:{qq}};
},()=>toast("已解绑"));
window.editBindNick=(sid,qq,oldNick)=>independentGroupAction(async()=>{
  const nickname=await pagePrompt("修改备注",oldNick||"");
  if(nickname!==null)return {path:"/api/bindings/update",payload:{qq,nickname}};
},()=>toast("已更新"));

// ====== Push & Settings ======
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
    <div class="card"><div class="card-title">接收每日榜单的群聊</div><div id="push-group-list"></div></div>`;
  const allG=d.all_groups||[],pushG=d.rank_push_groups||[];
  document.getElementById("push-group-list").innerHTML=allG.map(gid=>`<div class="form-group" style="margin-bottom:8px"><label class="flex gap-8" style="align-items:center;cursor:pointer"><label class="toggle"><input type="checkbox" ${pushG.includes(gid)?"checked":""} onchange="togGroup(${jsArg(gid)},this.checked)"><span class="slider"></span></label><span>群${escapeHtml(gid)}</span></label></div>`).join("");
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
  window.togGroup=async(gid,on)=>{await API.post(on?"/api/push/groups/add":"/api/push/groups/remove",{group_id:gid})};
  window.setRankScope=async scope=>{await API.post("/api/push/rank-scope",{scope});toast(scope==="group"?"已切换为每群独立榜单":"已切换为共享全局榜单")};
}
// ====== Command Permissions ======
async function loadPermissionSettings(){
  const body=document.getElementById("permission-settings-body");if(!body)return;
  body.innerHTML='<div class="page-loading permission-loading"><span class="mdi mdi-loading mdi-spin"></span><p>正在读取 AstrBot 指令权限...</p></div>';
  try{
    const data=await API.get("/api/permissions");const commands=data.commands||[];
    if(!commands.length){body.innerHTML='<div class="empty-state">未发现本插件指令</div>';return}
    body.innerHTML=`<p class="permission-help">这里直接读取和修改 AstrBot 框架的实际权限。member 表示所有成员可用，admin 表示仅管理员可用。</p>
      <div class="permission-table-wrap"><table class="table"><thead><tr><th>有效指令</th><th>描述</th><th>权限</th><th>状态</th></tr></thead><tbody id="permission-tbody"></tbody></table></div>`;
    const tbody=document.getElementById("permission-tbody");
    tbody.innerHTML=commands.map((command,index)=>`<tr><td class="monospace">${escapeHtml(command.effective_command||command.original_command||command.handler_name||"-")}</td><td>${escapeHtml(command.description||"-")}</td><td><select class="form-input permission-select" data-permission-index="${index}"><option value="admin" ${command.permission==="admin"?"selected":""}>admin</option><option value="member" ${command.permission==="member"?"selected":""}>member</option></select></td><td><span class="badge ${command.enabled?"badge-online":"badge-offline"}">${command.enabled?"已启用":"已停用"}</span></td></tr>`).join("");
    document.querySelectorAll("[data-permission-index]").forEach(select=>select.addEventListener("change",async()=>{
      const command=commands[Number(select.dataset.permissionIndex)];const previous=command.permission;select.disabled=true;
      try{const result=await API.post("/api/permissions/update",{handler_full_name:command.handler_full_name,permission:select.value});command.permission=result.command.permission;select.value=command.permission;toast("指令权限已同步")}
      catch(error){select.value=previous;toast(error.message,"error")}
      finally{select.disabled=false}
    }));
  }catch(error){body.innerHTML=`<div class="empty-state"><span class="mdi mdi-alert-circle"></span><p>权限加载失败：${escapeHtml(error.message)}</p><button class="btn btn-primary mt-8" onclick="loadPermissionSettings()">重试</button></div>`}
}
function escapeHtml(value){const div=document.createElement("div");div.textContent=String(value??"");return div.innerHTML}
function escapeAttr(value){return escapeHtml(value).replace(/"/g,"&quot;").replace(/'/g,"&#39;").replace(/`/g,"&#96;")}
function jsArg(value){return escapeAttr(JSON.stringify(String(value??"")))}
function safeImageUrl(value){
  const url=String(value||"").trim();
  if(/^data:image\/[a-z0-9.+-]+;base64,/i.test(url))return escapeAttr(url);
  try{
    const parsed=new URL(url);
    if(parsed.protocol==="https:"||parsed.protocol==="http:")return escapeAttr(url)
  }catch(_){}
  return""
}

const SL={
  itad_api_key:"IsThereAnyDeal API Key",
  itad_api_base:"ITAD API 地址",
  price_currency:"价格主货币",
  price_region:"价格对比区1",
  price_compare_regions:"价格对比区2",
  font_download_enabled:"启动后自动下载 CJK 字体包",
  font_pack_url:"自定义字体包下载地址",
  font_download_timeout_sec:"字体包下载超时（秒）",
  ssl_ca_file:"自定义 CA 证书文件",
  cache_cover_vertical_hours:"SGDB竖版封面缓存时间（小时）-修改后重启AstrBot生效",
  cache_cover_horizontal_hours:"横版封面缓存时间（小时）-修改后重启AstrBot生效",
  owned_games_poll_interval:"游戏库轮询间隔（秒）-修改后重启AstrBot生效",
  owned_games_include_free:"游戏库包含免费游戏",
  owned_games_daily_budget:"游戏库每日API预算",
  owned_games_grace_days:"游戏库抖动抑制窗口（天）",
enable_failure_blacklist:"成就连续失败自动拉黑",steam_api_key:"Steam Web API 密钥（多个逗号分隔，留空保留）",sgdb_api_key:"SteamGridDB API密钥",steam_api_base:"Steam Web API代理地址",steam_store_base:"Steam商店代理地址",sgdb_api_base:"SteamGridDB代理地址",fixed_poll_interval:"固定轮询间隔(秒)",smart_poll_intervals:"智能轮询间隔(分)",retry_times:"API重试次数",max_group_size:"单群最大监控人数",detailed_poll_log:"详细轮询日志",enable_achievement_poll:"成就轮询推送",enable_steam_style:"列表新版渲染风格",enable_game_start_notify:"游戏开始通知",enable_game_end_notify:"游戏结束通知",enable_network_fluctuation_notify:"网络波动通知",enable_user_online_notify:"用户上线通知",enable_user_offline_notify:"用户下线通知",notify_send_image:"通知发送图片",notify_send_text:"通知发送文本",notify_quiet_hours:"静默时段(起始,结束)",game_filter_mode:"游戏过滤模式",game_filter_ids:"游戏过滤游戏ID",enable_proxy:"启用网络代理",proxy_url:"代理链接",cache_avatar_hours:"头像缓存时间(小时)",cache_avatar_frame_hours:"头像框缓存时间(小时)",enable_owned_games_notify:"游戏库新入库播报",owned_games_notify_style:"新入库播报样式",owned_games_auto_compact_threshold:"自动切换合并图的款数阈值",owned_games_compact_page_size:"简洁图片每页游戏数",owned_games_compact_max_pages:"简洁模式单轮最多页数",owned_games_compact_cover_concurrency:"简洁图片封面并发数",owned_games_max_per_notify:"单轮最多渲染卡片数(详细模式)",owned_games_ignore_appids:"游戏库忽略的AppID"};
const SO=["itad_api_key","itad_api_base","price_currency","price_region","price_compare_regions","font_download_enabled","font_pack_url","font_download_timeout_sec","ssl_ca_file","cache_cover_vertical_hours","cache_cover_horizontal_hours","owned_games_poll_interval","owned_games_include_free","owned_games_daily_budget","owned_games_grace_days","enable_failure_blacklist","steam_api_key","sgdb_api_key","steam_api_base","steam_store_base","sgdb_api_base","fixed_poll_interval","smart_poll_intervals","retry_times","max_group_size","enable_game_start_notify","enable_game_end_notify","enable_network_fluctuation_notify","enable_user_online_notify","enable_user_offline_notify","enable_achievement_poll","enable_steam_style","notify_send_text","notify_send_image","notify_quiet_hours","detailed_poll_log","game_filter_mode","game_filter_ids","enable_proxy","proxy_url","cache_avatar_hours","cache_avatar_frame_hours","enable_owned_games_notify","owned_games_notify_style","owned_games_auto_compact_threshold","owned_games_compact_page_size","owned_games_compact_max_pages","owned_games_compact_cover_concurrency","owned_games_max_per_notify","owned_games_ignore_appids"];
const BK=["enable_proxy","font_download_enabled","owned_games_include_free","enable_failure_blacklist","detailed_poll_log","enable_achievement_poll","enable_steam_style","enable_game_start_notify","enable_game_end_notify","enable_network_fluctuation_notify","enable_user_online_notify","enable_user_offline_notify","notify_send_image","notify_send_text","enable_owned_games_notify"];
const SELV={
  price_currency:["CNY", "JPY", "USD", "EUR", "GBP", "KRW", "RUB", "UAH", "TRY", "PLN", "BRL", "INR", "HKD", "TWD"].map(v=>({v,t:v})),
  price_region:["CN", "US", "JP", "KR", "RU", "UA", "TR", "HK", "TW"].map(v=>({v,t:v})),
  price_compare_regions:["NONE", "UA", "US", "JP", "KR", "RU", "CN", "TR", "HK", "TW"].map(v=>({v,t:v})),

  game_filter_mode:[{v:"全部游戏",t:"全部游戏"},{v:"白名单",t:"白名单"},{v:"黑名单",t:"黑名单"}],
  owned_games_notify_style:[
    {v:"auto",t:"自动（按数量决定）"},
    {v:"detailed",t:"详细卡片（每款一张）"},
    {v:"compact",t:"合并图片（多款一张）"}
  ]
};

async function renderQQOfficial(){
  const data=await API.get("/api/qq-official/settings");const c=document.getElementById("content");
  c.innerHTML=`<h2 class="page-title">QQ 官方机器人</h2>
    <div class="card qq-config-card">
      <div class="flex-between mb-20"><div><div class="card-title">基础接入配置</div><p class="form-help">配置仅保存在当前插件中；密钥读取时自动脱敏。修改后建议重载插件。</p></div><label class="toggle"><input type="checkbox" id="qq-official-enabled" ${data.qq_official_enabled?"checked":""}><span class="slider"></span></label></div>
      <div class="settings-grid">
        <div class="form-group"><label class="form-label" for="qq-appid">机器人 AppID</label><input id="qq-appid" class="form-input" inputmode="numeric" maxlength="20" value="${escapeAttr(data.qq_official_appid||"")}" placeholder="QQ 开放平台 AppID"><p class="form-help">5 至 20 位数字。</p></div>
        <div class="form-group"><label class="form-label" for="qq-secret">机器人密钥</label><div class="secret-input"><input id="qq-secret" class="form-input" type="password" maxlength="256" value="${escapeAttr(data.qq_official_secret||"")}" placeholder="QQ 开放平台机器人密钥"><button class="btn btn-sm" type="button" onclick="toggleQQSecret()">显示/隐藏</button></div><p class="form-help">保留脱敏值不会覆盖现有密钥。</p></div>
        <div class="form-group settings-span"><label class="form-label" for="qq-callback">回调地址</label><input id="qq-callback" class="form-input" type="url" value="${escapeAttr(data.qq_official_callback_url||"")}" placeholder="https://example.com/qq/webhook"><p class="form-help">仅 Webhook 接入需要，必须是完整 HTTP/HTTPS 地址。</p></div>
        <div class="form-group"><label class="form-label" for="qq-format">消息格式</label><select id="qq-format" class="form-input"><option value="plain" ${data.qq_official_message_format==="plain"?"selected":""}>纯文本（plain）</option><option value="markdown" ${data.qq_official_message_format==="markdown"?"selected":""}>Markdown</option></select></div>
      </div>
    </div>
    <div class="card qq-config-card">
      <div class="card-title mb-20">指令面板</div>
      <div class="settings-grid">
        <div class="form-group"><label class="flex gap-8 qq-toggle-row"><label class="toggle"><input type="checkbox" id="qq-menu-enabled" ${data.qq_menu_enabled?"checked":""}><span class="slider"></span></label><span>启用 QQ 指令面板</span></label></div>
        <div class="form-group"><label class="form-label" for="qq-menu-scope">使用场景</label><select id="qq-menu-scope" class="form-input"><option value="group" ${data.qq_menu_scope==="group"?"selected":""}>群聊（group）</option><option value="c2c" ${data.qq_menu_scope==="c2c"?"selected":""}>单聊（c2c）</option></select></div>
        <div class="form-group settings-span"><label class="form-label" for="qq-openids">目标群 OpenID</label><textarea id="qq-openids" class="form-input" rows="4" placeholder="每行一个群 OpenID，也可使用逗号分隔">${escapeHtml((data.qq_menu_group_openids||[]).join("\n"))}</textarea><p class="form-help">普通 QQ 群号无效；也可留空后在目标官方群中执行 /steam qq菜单同步 自动获取。</p></div>
        <div class="form-group settings-span"><div class="flex-between mb-8"><label class="form-label">群指令菜单项</label><button class="btn btn-sm" type="button" onclick="addQQMenuCommand()">添加指令</button></div><div id="qq-menu-commands" class="qq-menu-commands">${(data.qq_menu_commands||[]).map((item,index)=>qqMenuCommandRow(item,index)).join("")}</div><p class="form-help">仅控制菜单显示内容，不会自动实现新指令。可用上下按钮调整顺序，保存后执行 /steam qq菜单同步。</p></div>
      </div>
      <div class="settings-actions"><button class="btn btn-primary" type="button" onclick="saveQQOfficial()">保存配置</button><button class="btn btn-danger" type="button" onclick="resetQQOfficial()">恢复默认</button></div>
    </div>`;
}
function qqMenuCommandRow(item,index){return `<div class="qq-menu-command" data-index="${index}"><input class="form-input qq-menu-command-name" maxlength="100" value="${escapeAttr(item.command||"")}" placeholder="/steam help"><input class="form-input qq-menu-command-desc" maxlength="100" value="${escapeAttr(item.description||"")}" placeholder="菜单中显示的说明"><div class="qq-menu-command-actions"><button class="btn btn-sm" type="button" title="上移" onclick="moveQQMenuCommand(this,-1)">↑</button><button class="btn btn-sm" type="button" title="下移" onclick="moveQQMenuCommand(this,1)">↓</button><button class="btn btn-sm btn-danger" type="button" onclick="removeQQMenuCommand(this)">删除</button></div></div>`}
window.addQQMenuCommand=()=>{const list=document.getElementById("qq-menu-commands");if(list.children.length>=20){toast("菜单指令最多 20 项","error");return}list.insertAdjacentHTML("beforeend",qqMenuCommandRow({},list.children.length))};
window.removeQQMenuCommand=button=>button.closest(".qq-menu-command").remove();
window.moveQQMenuCommand=(button,direction)=>{const row=button.closest(".qq-menu-command");const target=direction<0?row.previousElementSibling:row.nextElementSibling;if(target)row.parentNode.insertBefore(direction<0?row:target,direction<0?target:row)};
function collectQQMenuCommands(){return [...document.querySelectorAll(".qq-menu-command")].map(row=>({command:row.querySelector(".qq-menu-command-name").value.trim(),description:row.querySelector(".qq-menu-command-desc").value.trim()})).filter(item=>item.command||item.description)}
window.toggleQQSecret=()=>{const input=document.getElementById("qq-secret");input.type=input.type==="password"?"text":"password"};
window.saveQQOfficial=async()=>{
  const appid=document.getElementById("qq-appid").value.trim();
  const callback=document.getElementById("qq-callback").value.trim();
  if(appid&&!/^\d{5,20}$/.test(appid)){toast("AppID 必须为 5 至 20 位数字","error");return}
  if(callback&&!/^https?:\/\//i.test(callback)){toast("回调地址必须以 http:// 或 https:// 开头","error");return}
  const menuCommands=collectQQMenuCommands();
  if(menuCommands.some(item=>!item.command.startsWith("/")||!item.description)){toast("每个菜单项都需要以 / 开头的指令和说明","error");return}
  const payload={qq_official_enabled:document.getElementById("qq-official-enabled").checked,qq_official_appid:appid,qq_official_secret:document.getElementById("qq-secret").value.trim(),qq_official_callback_url:callback,qq_official_message_format:document.getElementById("qq-format").value,qq_menu_enabled:document.getElementById("qq-menu-enabled").checked,qq_menu_scope:document.getElementById("qq-menu-scope").value,qq_menu_group_openids:document.getElementById("qq-openids").value,qq_menu_commands:menuCommands};
  try{const result=await API.post("/api/qq-official/settings",payload);if(result.ok){toast("QQ 官方机器人配置已保存");await renderQQOfficial()}else toast(result.error||"保存失败","error")}catch(error){toast(error.message||"保存失败","error")}
};
window.resetQQOfficial=async()=>{if(!await pageConfirm("确认恢复 QQ 官方机器人默认配置？AppID、密钥和面板 ID 将被清空。"))return;try{const result=await API.post("/api/qq-official/settings/reset",{});if(result.ok){toast("已恢复默认配置");await renderQQOfficial()}else toast(result.error||"重置失败","error")}catch(error){toast(error.message||"重置失败","error")}};
const IK=["font_download_timeout_sec","cache_cover_vertical_hours","cache_cover_horizontal_hours","owned_games_poll_interval","owned_games_daily_budget","owned_games_grace_days","fixed_poll_interval","retry_times","max_group_size","cache_avatar_hours","cache_avatar_frame_hours","owned_games_auto_compact_threshold","owned_games_compact_page_size","owned_games_compact_max_pages","owned_games_compact_cover_concurrency","owned_games_max_per_notify"];
const SEK=["itad_api_key","steam_api_key","sgdb_api_key"];
async function renderSettings(){
  const data=await API.get("/api/settings");const c=document.getElementById("content");
  let h='<h2 class="page-title">插件设置</h2><div class="card">';
  h+='<button class="btn mb-12" onclick="renderSettings()">重新读取插件配置</button>';
  h+='<p class="form-help">排行榜推送时间请在「每日推送」中设置。</p>';
  for(const k of SO){const l=SL[k]||k;
    if(SEK.includes(k))h+=`<div class="form-group"><label class="form-label">${l}</label><input id="cfg-${k}" class="form-input" type="password"></div>`;
    else if(SELV[k]){h+=`<div class="form-group"><label class="form-label">${l}</label><select id="cfg-${k}" class="form-input">${SELV[k].map(o=>`<option value="${escapeAttr(o.v)}" ${String(data[k])===String(o.v)?"selected":""}>${escapeHtml(o.t)}</option>`).join("")}</select></div>`}
    else if(BK.includes(k))h+=`<div class="form-group"><label class="flex gap-8" style="align-items:center;cursor:pointer"><label class="toggle"><input type="checkbox" id="cfg-${k}" ${data[k]?"checked":""}><span class="slider"></span></label><span>${l}</span></label></div>`;
    else if(IK.includes(k))h+=`<div class="form-group"><label class="form-label">${l}</label><input id="cfg-${k}" class="form-input" type="number" value="${escapeAttr(data[k]??"")}"></div>`;
    else h+=`<div class="form-group"><label class="form-label">${l}</label><input id="cfg-${k}" class="form-input" value="${escapeAttr(data[k]??"")}"></div>`}
  h+='<button class="btn btn-primary mt-8" onclick="saveSet()">保存全部设置</button></div>';
  h+=`<details class="card settings-collapsible" id="permission-settings"><summary><span><span class="mdi mdi-shield-account"></span> 指令权限</span><span class="summary-hint">按指令设置 admin / member</span></summary><div id="permission-settings-body" class="collapsible-body"><p class="permission-help">展开后读取 AstrBot 当前权限配置。</p></div></details>`;
  c.innerHTML=h;
  const permissionDetails=document.getElementById("permission-settings");permissionDetails.addEventListener("toggle",()=>{if(permissionDetails.open&&!permissionDetails.dataset.loaded){permissionDetails.dataset.loaded="1";loadPermissionSettings()}});
  window.saveSet=async()=>{
    const patch={};
    for(const key of SO){
      if(SELV[key])continue;
      const field=document.getElementById("cfg-"+key);
      if(SEK.includes(key)){
        if(field.value.trim())patch[key]=field.value.trim();
        continue;
      }
      if(IK.includes(key)&&(!field.value||!Number.isInteger(Number(field.value)))){
        toast((SL[key]||key)+"需要整数","error");return;
      }
      const value=BK.includes(key)?field.checked:IK.includes(key)?Number(field.value):field.value;
      if(value!==data[key])patch[key]=value;
    }
    Object.keys(SELV).forEach(key=>{
      const value=document.getElementById("cfg-"+key).value;
      if(value!==data[key])patch[key]=value;
    });
    if(!Object.keys(patch).length){toast("没有改动");return}
    try{
      const result=await API.post("/api/settings/update",patch);
      if(!result.ok)throw new Error(result.error||"保存失败");
      toast(result.warning||"已同步插件配置，部分需重载生效");
      await renderSettings();
    }catch(error){toast(error.message,"error")}
  };
}

// ====== Test ======
async function renderTest(){
  const c=document.getElementById("content");
  c.innerHTML=`<h2 class="page-title">连接测试</h2>
    <div class="card mb-20"><div class="flex-between mb-12"><div class="card-title">Steam API</div><button class="btn btn-sm btn-primary" onclick="runSteamTest()">开始测试</button></div>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">Steam Web API · Steam Store · 横版封面获取</p><div id="test-steam-result" class="test-grid" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr))"></div></div>
    <div class="card mb-20"><div class="flex-between mb-12"><div class="card-title">SteamGridDB</div><button class="btn btn-sm btn-primary" onclick="runSteamTest()">开始测试</button></div>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">API连通性 · 竖版封面获取</p><div id="test-sgdb-result" class="test-grid" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr))"></div></div>
    <div class="card"><div class="card-title" style="margin-bottom:12px">SteamID查询</div>
      <div class="flex gap-8"><input id="test-sid-input" class="form-input" placeholder="7656119..." style="max-width:280px"><button class="btn btn-primary" onclick="runSidTest()">查询</button></div>
      <div id="test-sid-result" style="margin-top:12px"></div></div>`;
}
window.runSteamTest=async()=>{
  document.getElementById("test-steam-result").innerHTML='<div style="grid-column:1/-1;text-align:center;padding:16px;color:var(--text-muted)"><span class="mdi mdi-loading mdi-spin" style="font-size:24px"></span><p style="margin-top:8px">测试中...</p></div>';
  document.getElementById("test-sgdb-result").innerHTML='<div style="grid-column:1/-1;text-align:center;padding:16px;color:var(--text-muted)"><span class="mdi mdi-loading mdi-spin" style="font-size:24px"></span><p style="margin-top:8px">测试中...</p></div>';
  try{
    const r=await API.get("/api/test/steam");
    document.getElementById("test-steam-result").innerHTML=["steam_api","steam_store","cover_horizontal"].map(k=>`<div class="test-stat"><div class="test-stat-val" style="color:${r[k]==="ok"?"var(--accent-green)":"var(--accent-red)"}">${escapeHtml(r[k])}</div><div class="test-stat-lbl">${k}</div></div>`).join("");
    document.getElementById("test-sgdb-result").innerHTML=["sgdb","sgdb_cover"].map(k=>`<div class="test-stat"><div class="test-stat-val" style="color:${r[k]==="ok"?"var(--accent-green)":"var(--accent-red)"}">${escapeHtml(r[k])}</div><div class="test-stat-lbl">${k}</div></div>`).join("");
  }catch(e){document.getElementById("test-steam-result").innerHTML=`<span style="color:var(--accent-red)">${escapeHtml(e.message)}</span>`}
};
window.runSidTest=async()=>{
  const sid=document.getElementById("test-sid-input").value.trim();
  if(!/^\d{17}$/.test(sid)){toast("输入17位SteamID","error");return}
  const rs=document.getElementById("test-sid-result");
  rs.innerHTML='<span style="color:var(--text-muted)">查询中...</span>';
  try{
    const r=await API.get(`/api/test/steamid/${sid}`);
    if(r.from_cache||r.from_api){
      const pl=r.player||r;
      const avatar=safeImageUrl(pl.avatar||r.avatar);
      const name=escapeHtml(pl.name||r.name||sid);
      const game=pl.gameextrainfo||r.game;
      rs.innerHTML=`<div style="display:flex;gap:12px;padding:16px;background:var(--bg-primary);border-radius:var(--border-radius-lg);border:1px solid var(--border-color)"><img src="${avatar}" style="width:56px;height:56px;border-radius:8px;background:var(--bg-tertiary)" onerror="this.style.display='none'"><div><div style="font-size:15px;font-weight:500;color:var(--text-bright)">${name}</div><div style="font-size:12px;color:var(--text-muted)">${escapeHtml(sid)}</div>${game?`<div style="font-size:12px;color:var(--accent-green);margin-top:4px">🎮${escapeHtml(game)}</div>`:""}<div style="font-size:11px;color:var(--text-muted);margin-top:4px">来源:${r.from_cache?"本地缓存":"Steam API"}</div></div></div>`
    }else{
      rs.innerHTML=`<span style="color:var(--accent-red)">${escapeHtml(r.error||"查询失败")}</span>`
    }
  }catch(e){
    rs.innerHTML=`<span style="color:var(--accent-red)">${escapeHtml(e.message)}</span>`
  }
};

function applyBridgeContext(context) {
  document.documentElement.dataset.theme = context?.isDark ? "dark" : "light";
}

async function initPluginPage() {
  if (!bridge) {
    throw new Error("AstrBot Plugin Page bridge is unavailable");
  }
  const context = await bridge.ready();
  applyBridgeContext(context);
  bridge.onContext?.(applyBridgeContext);
  await navigateTo("dashboard");
}

initPluginPage().catch((error) => {
  const content = document.getElementById("content");
  if (content) {
    content.innerHTML = `<div class="empty-state"><span class="mdi mdi-alert-circle"></span><p>页面初始化失败: ${escapeHtml(error.message)}</p></div>`;
  }
});
