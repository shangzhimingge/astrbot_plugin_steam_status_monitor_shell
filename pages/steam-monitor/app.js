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

async function navigateTo(page,params){const t=document.getElementById("hplayer-tooltip");if(t)t.style.display="none"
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

async function renderGroups(restored=[],restorePlayers=[],filters={}){
  const [gData,bData]=await Promise.all([API.get("/api/groups"),API.get("/api/bindings")]);
  const groups=gData.groups||{};const gids=Object.keys(groups);const binds={}; (bData.bindings||[]).forEach(b=>{if(b.steamid)binds[b.steamid]={qq:b.qq,nickname:b.nickname}});
  const c=document.getElementById("content");
  c.innerHTML=`<div class="flex-between mb-20"><h2 class="page-title">群聊管理</h2><div class="flex gap-8"><span style="color:var(--text-muted)">${gids.length}个监控群</span><button class="btn btn-sm" onclick="refreshGroupNames()">🔄 刷新群列表</button><button class="btn btn-primary btn-sm" onclick="addGroup()">手动添加空监控组</button></div></div>
    <div class="card mb-20">
      <div class="flex-between mb-12">
        <div class="card-title">批量管理监控</div>
        <button class="btn btn-sm" id="all-monitors">查看全部监控玩家</button>
      </div>
      <div class="settings-grid">
        <div>
          <label class="form-label" for="group-search">选择群聊（不选时显示全部玩家）</label>
          <input type="search" class="form-input" id="group-search" placeholder="搜索群名或群号" autocomplete="off">
          <div class="flex-between mt-8">
            <button type="button" class="btn btn-sm" id="select-matches">全选搜索结果</button>
            <button type="button" class="btn btn-sm" id="clear-groups">清空已选</button>
          </div>
          <div class="form-input mt-8" id="joined-groups" role="group" aria-label="匹配的群聊" style="max-height:190px;overflow:auto"></div>
          <div id="selected-groups" class="flex gap-8 mt-8" style="flex-wrap:wrap"></div>
          <p class="form-help" role="status" id="joined-status">正在获取机器人群列表…</p>
          <details id="manual-target"><summary>手动指定群号或完整会话</summary>
            <input class="form-input" id="quick-group" list="monitor-targets" placeholder="群号 / 平台:GroupMessage:会话ID">
            <datalist id="monitor-targets">${gids.map(g=>`<option value="${escapeAttr(g)}"></option>`).join("")}</datalist>
          </details>
        </div>
        <label>SteamID、好友码或主页链接<textarea class="form-input" id="quick-ids" rows="2" placeholder="多个用空格、逗号或换行分隔"></textarea></label>
      </div>
      <button class="btn btn-primary mt-8" onclick="quickMonitor(this)">添加监控</button>
      <button class="btn btn-danger mt-8" id="delete-monitors">按输入删除</button>
      <section id="monitored-panel" hidden>
        <div class="flex-between">
          <strong id="monitor-scope">全部已监控玩家</strong>
          <span id="player-count" role="status"></span>
        </div>
        <div class="settings-grid mt-8">
          <label class="form-label">监控范围
            <select class="form-input" id="monitor-coverage" disabled>
              <option value="any">任一所选群监控</option>
              <option value="common">所有所选群共同监控</option>
              <option value="partial">仅部分所选群监控</option>
            </select>
          </label>
          <label class="form-label" for="monitor-role">所选群的监控角色
            <select class="form-input" id="monitor-role" disabled>
              <option value="all">全部关系（主监控或分发）</option>
              <option value="primary">仅主监控群</option>
              <option value="push">仅分发群</option>
            </select>
          </label>
        </div>
        <p class="form-help" id="role-help"></p>
        <input class="form-input mt-8" type="search" id="monitor-search" aria-label="搜索监控玩家" placeholder="搜索 Steam 昵称、SteamID 或备注">
        <div class="flex gap-8 mt-8">
          <button class="btn btn-sm" id="check-players">全选匹配玩家</button>
          <button class="btn btn-sm" id="clear-players">清空勾选</button>
        </div>
        <div class="mt-8" id="fill-coverage" hidden>
          <button class="btn btn-primary" id="fill-missing" disabled>一键补齐所选群</button>
          <span class="form-help" id="fill-preview" role="status"></span>
        </div>
        <div class="mt-8" id="gap-batch" hidden>
          <button class="btn btn-primary" id="gap-submit" disabled>一键补齐勾选关系</button>
          <button class="btn btn-sm" id="gap-reset" disabled>清空缺失群勾选</button>
          <span class="form-help" id="gap-summary" role="status"></span>
        </div>
        <div class="mt-8" id="unlink-bar">
          <button class="btn btn-danger" id="unlink-submit" disabled>批量移除勾选关系</button>
          <button class="btn btn-sm" id="unlink-reset" disabled>清空移除勾选</button>
          <span class="form-help" id="unlink-summary" role="status"></span>
        </div>
        <div id="bulk-successor-panel" class="mt-8" hidden>
          <label for="bulk-successor">统一设置新主监控群</label>
          <input id="bulk-search" type="search" class="form-input" placeholder="搜索群名或群号" aria-label="搜索统一主监控群">
          <select id="bulk-successor" class="form-input"></select>
          <label><input type="checkbox" id="bulk-keep-old" checked> 保留原主监控群作为分发群</label>
          <button class="btn btn-sm" id="bulk-apply">应用到勾选玩家</button>
          <span id="bulk-help" class="form-help" role="status"></span>
        </div>
        <div id="mixed-bar" class="mt-8" hidden>
          <button class="btn btn-primary" id="mixed-submit">一键提交全部增删</button>
          <span id="mixed-summary" class="form-help" role="status"></span>
        </div>
        <div id="monitor-players" class="mt-8" role="group" aria-label="监控玩家"></div>
        <section id="route-panel" hidden>
          <strong>批量编辑分发群</strong>
          <p class="form-help">半选表示仅部分玩家已分发。点击补齐，再点全部移除；未改动的群保持原样。主监控关系不参与编辑。</p>
          <input class="form-input" type="search" id="route-search" placeholder="搜索分发群名或群号" aria-label="搜索分发群">
          <div class="mt-8" id="route-list" role="group" aria-label="分发群"></div>
          <div class="flex-between mt-8">
            <span id="route-summary" role="status"></span>
            <div class="flex gap-8">
              <button class="btn btn-sm" id="route-reset">撤销修改</button>
              <button class="btn btn-primary" id="route-save" disabled>保存分发关系</button>
            </div>
          </div>
        </section>
        <section id="promote-panel" hidden>
          <label class="form-label" for="promote-target">切换主监控群</label>
          <input class="form-input mt-8" id="promote-search" type="search" aria-label="搜索新主监控群" placeholder="搜索机器人已加入的群名或群号">
          <select class="form-input mt-8" id="promote-target"></select>
          <label class="flex gap-8 mt-8" style="align-items:center;cursor:pointer">
            <input id="promote-keep-old" type="checkbox" checked>保留原主监控群作为分发群
          </label>
          <p class="form-help" id="promote-policy" role="status"></p>
          <p class="form-help" id="promote-help" role="status"></p>
          <button class="btn btn-primary mt-8" id="promote-submit" disabled>提升为主监控群</button>
        </section>
        <section id="share-panel" hidden>
          <strong>将勾选玩家添加到其他群</strong>
          <p class="form-help">下方只选择接收分发的目标群。保留原主监控，不重复轮询。</p>
          <input class="form-input" type="search" id="share-search" aria-label="搜索分发目标群" placeholder="搜索目标群名或群号">
          <div class="flex gap-8 mt-8">
            <button class="btn btn-sm" id="share-all">全选匹配目标</button>
            <button class="btn btn-sm" id="share-clear">清空目标</button>
          </div>
          <div id="share-groups" class="mt-8" role="group" aria-label="分发目标群"></div>
          <div class="flex gap-8 mt-8" id="share-picked" style="flex-wrap:wrap"></div>
          <button class="btn btn-primary mt-8" id="share-submit" disabled>添加到其他群</button>
        </section>
        <p class="form-help" id="delete-scope"></p>
        <button class="btn btn-danger mt-8" id="remove-players" disabled>删除勾选玩家</button>
      </section>
      <p id="quick-result" role="status" style="white-space:pre-line"></p>
    </div>
    <div class="groups-layout"><div class="card" id="group-list"></div><div class="card" id="group-detail"><div class="empty-state">选择一个群</div></div></div>
    <div class="modal-overlay" id="batch-modal"><div class="modal" style="max-width:560px"><div class="modal-title">批量导入</div>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:8px">每行一条：SteamID/链接  QQ号或用户 OpenID  备注名（后两项可选，支持 # 注释）</p>
      <textarea id="batch-text" class="form-input" style="height:200px;font-family:monospace;font-size:12px" placeholder="76561198123456789 123456789 小明&#10;https://steamcommunity.com/id/MaoerMaster/ 987654321&#10;123456789&#10;# 这是注释行"></textarea>
      <div id="batch-result" style="margin-top:8px;font-size:12px"></div>
      <div class="modal-actions"><button class="btn" onclick="document.getElementById('batch-modal').classList.remove('show')">取消</button><button class="btn btn-primary" onclick="runBatch(this)">导入</button></div></div></div>
    <div class="modal-overlay" id="addsid-modal"><div class="modal" style="max-width:400px"><div class="modal-title" id="addsid-title"></div>
      <div class="form-group"><label class="form-label">SteamID</label><input id="addsid-sid" class="form-input" placeholder="17位SteamID / 链接 / 好友码"></div>
      <div class="form-group"><label class="form-label">QQ号 / 用户 OpenID（可选）</label><input id="addsid-qq" class="form-input"></div>
      <div class="form-group"><label class="form-label">备注名（可选）</label><input id="addsid-nick" class="form-input"></div>
      <div class="modal-actions"><button class="btn" onclick="document.getElementById('addsid-modal').classList.remove('show')">取消</button><button class="btn btn-primary" id="addsid-confirm">添加</button></div></div></div>
    <div class="modal-overlay" id="bind-modal"><div class="modal" style="max-width:360px"><div class="modal-title">绑定账号</div>
      <div class="form-group"><label class="form-label">QQ号 / 用户 OpenID</label><input id="bind-qq" class="form-input"></div>
      <div class="form-group"><label class="form-label">备注名（可选）</label><input id="bind-nick" class="form-input"></div>
      <div class="modal-actions"><button class="btn" onclick="document.getElementById('bind-modal').classList.remove('show')">取消</button><button class="btn btn-primary" id="bind-confirm">确认</button></div></div></div>`;
  let sel=gids[0]||null;
  let groupNames=Object.create(null);
  function renderList(){const l=document.getElementById("group-list");l.innerHTML=gids.map(gid=>{const gname=groupNames[gid]||`群${gid}`;const displayName=gname===gid?gname:`<div style="font-weight:500">${escapeHtml(gname)}</div><div style="font-size:11px;color:var(--text-muted)">${escapeHtml(gid)}</div>`;return`<div class="group-list-item${gid===sel?" active":""}" style="display:flex;justify-content:space-between;align-items:center" onclick="selG(${jsArg(gid)})"><div style="flex:1">${displayName}<span style="color:var(--text-muted);margin-left:8px">(${groups[gid].length}人)</span></div><button class="btn btn-danger btn-sm" style="padding:2px 6px;font-size:11px" onclick="event.stopPropagation();delGroup(${jsArg(gid)})">✕</button></div>`}).join("")}
  window.selG=g=>{sel=g;renderList();renderDetail(g)};
  async function renderDetail(gid){
    const ps=groups[gid]||[];const d=document.getElementById("group-detail");
    const gname=groupNames[gid]||`群${gid}`;
    let h=`<div class="flex-between mb-16"><div><span class="card-title" style="margin-bottom:0">${escapeHtml(gname)}</span>${gname!==`群${gid}`&&gname!==gid?`<div style="font-size:12px;color:var(--text-muted);margin-top:4px">ID: ${escapeHtml(gid)}</div>`:``}</div><div class="flex gap-8"><button class="btn btn-primary btn-sm" onclick="showAddSIDModal(${jsArg(gid)})">+添加</button><button class="btn btn-sm" onclick="showBatchModal(${jsArg(gid)})">📋批量导入</button></div></div>`;
    if(!ps.length){h+='<div class="empty-state"><span class="mdi mdi-account-off"></span><p>暂无玩家</p></div>';d.innerHTML=h;return}
    h+='<table class="table"><thead><tr><th></th><th>玩家</th><th style="width:140px">绑定账号</th><th>备注</th><th>状态</th><th>操作</th></tr></thead><tbody>';
    ps.forEach(p=>{const bg=p.gameid?'<span class="badge badge-playing">游戏中</span>':p.personastate>0?'<span class="badge badge-online">在线</span>':'<span class="badge badge-offline">离线</span>';const b=binds[p.sid];const qqCell=b?`<span class="monospace" onclick="editBindNick(${jsArg(p.sid)},${jsArg(b.qq)},${jsArg(b.nickname)})" style="cursor:pointer" title="点击修改备注">${escapeHtml(b.qq)}</span><button class="btn btn-danger btn-sm" style="padding:0 5px;margin-left:6px;font-size:10px" onclick="event.stopPropagation();unbindQQ(${jsArg(p.sid)},${jsArg(b.qq)})" title="解绑">✕</button>`:`<button class="btn btn-sm" onclick="showBindModal(${jsArg(p.sid)})" title="绑定QQ">绑定</button>`;const nickCell=b?`<span onclick="editBindNick(${jsArg(p.sid)},${jsArg(b.qq)},${jsArg(b.nickname)})" style="cursor:pointer;color:var(--accent)" title="点击修改备注">${escapeHtml(b.nickname&&b.nickname!=="*"?b.nickname:"-")}</span>`:"-";h+=`<tr><td><div data-avatar-sid="${escapeAttr(p.sid)}" style="width:28px;height:28px;border-radius:6px;background:var(--bg-tertiary);display:flex;align-items:center;justify-content:center"><span class="mdi mdi-loading mdi-spin" style="font-size:14px;color:var(--text-muted)"></span></div></td><td>${escapeHtml(p.name)}</td><td>${qqCell}</td><td>${nickCell}</td><td>${bg}</td><td><button class="btn btn-danger btn-sm" onclick="removeSteamID(${jsArg(gid)},${jsArg(p.sid)},${jsArg(p.name)})">删除</button></td></tr>`});
    h+='</tbody></table>';d.innerHTML=h;
    Promise.all(ps.map(p=>loadAvatar(p.sid).then(av=>{const el=document.querySelector(`[data-avatar-sid="${CSS.escape(String(p.sid))}"]`);if(el&&av)el.innerHTML=`<img src="${safeImageUrl(av)}" style="width:28px;height:28px;border-radius:6px;background:var(--bg-tertiary)">`})));
  }
  const list=document.getElementById("group-list");
  const search=document.getElementById("group-search");
  const picker=document.getElementById("joined-groups");
  const manual=document.getElementById("quick-group");
  const status=document.getElementById("joined-status");
  let directory=[],notice="";
  const selected=new Map();
  const platformCounts=new Map();
  const players=monitorPlayerIndex(groups);
  const checked=new Set();
  const panel=document.getElementById("monitored-panel");
  const playerList=document.getElementById("monitor-players");
  const playerSearch=document.getElementById("monitor-search");
  const roleFilter=document.getElementById("monitor-role");
  const coverageFilter=document.getElementById("monitor-coverage");
  const coverageCounts=new Map();
  roleFilter.value=filters.role||"all";
  coverageFilter.value=filters.coverage||"any";
  playerSearch.value=filters.query||"";
  const currentFilters=()=>({role:roleFilter.value,coverage:coverageFilter.value,query:playerSearch.value});
  roleFilter.onchange=coverageFilter.onchange=renderPlayers;
  const removePlayers=document.getElementById("remove-players");
  let selectionKey="",visiblePlayers=[],matching=[];
  function groupLabel(gid){
    const name=groupNames[gid]||selected.get(gid)?.name;
    return (name?name+" ("+gid+")":gid)+(selected.has(gid)?" [已选]":"");
  }
  const destinations=new Map();
  const sharePanel=document.getElementById("share-panel");
  const shareSearch=document.getElementById("share-search");
  const shareList=document.getElementById("share-groups");
  const shareSubmit=document.getElementById("share-submit");
  function renderDestinations(){
    sharePanel.hidden=!checked.size;
    if(!checked.size){
      destinations.clear();
      shareSearch.value="";
      return;
    }
    const query=shareSearch.value.trim().toLowerCase();
    const candidates=directory.filter(g=>!selected.has(g.id)&&!g.conflict);
    const valid=new Set(candidates.map(g=>g.session));
    for(const [gid,g] of destinations)if(!valid.has(g.session))destinations.delete(gid);
    const matches=candidates.filter(g=>g.id.includes(query)||g.name.toLowerCase().includes(query));
    const scroll=shareList.scrollTop;
    shareList.replaceChildren(...matches.map(g=>{
      const row=document.createElement("label");
      row.className="monitor-player";
      const box=document.createElement("input");
      box.type="checkbox";box.value=g.session;
      box.checked=destinations.get(g.id)?.session===g.session;
      box.disabled=destinations.has(g.id)&&!box.checked;
      box.onchange=()=>{
        if(box.checked)destinations.set(g.id,g);else destinations.delete(g.id);
        renderDestinations();
      };
      const existing=(groups[g.id]||[]).filter(p=>checked.has(String(p.sid))).length;
      row.append(box,[g.name||"未命名群",g.id,g.platform].join(" · ")+" · 已有 "+existing+"/"+checked.size+" 人，将自动跳过");
      return row;
    }));
    if(!matches.length)shareList.textContent=query?"没有匹配的目标群":"暂无其他可选群，请检查来源群选择或刷新群列表。";
    shareList.scrollTop=scroll;
    document.getElementById("share-picked").replaceChildren(...Array.from(destinations.values(),g=>{
      const chip=document.createElement("button");
      chip.className="btn btn-sm";
      chip.textContent=(g.name||"群")+" · "+g.id+" ×";
      chip.onclick=()=>{destinations.delete(g.id);renderDestinations()};
      return chip;
    }));
    document.getElementById("share-all").onclick=()=>{
      for(const g of matches)if(platformCounts.get(g.id)===1)destinations.set(g.id,g);
      renderDestinations();
    };
    shareSubmit.disabled=!destinations.size;
    shareSubmit.textContent="将 "+checked.size+" 位玩家添加到 "+destinations.size+" 个群";
  }
  shareSearch.oninput=renderDestinations;
  document.getElementById("share-clear").onclick=()=>{destinations.clear();renderDestinations()};
  shareSubmit.onclick=async()=>{
    const recipients=Array.from(destinations.values());
    const ids=Array.from(checked);
    if(!recipients.length||!ids.length)return;
    const labels=recipients.map(g=>[g.name,g.id,g.platform].join(" · "));
    const names=ids.map(sid=>players.get(sid).steam||players.get(sid).name||sid);
    if(!await pageConfirm("确认将 "+names.join("、")+" 添加到 "+labels.join("、")+"？已有关系自动跳过，原主监控不变。")||!shareSubmit.isConnected)return;
    await submitMonitors(shareSubmit,recipients.map(g=>g.session),false,ids,targets(),null,currentFilters());
  };
  const routePanel=document.getElementById("route-panel");
  const routeList=document.getElementById("route-list");
  const routeSearch=document.getElementById("route-search");
  const routeSave=document.getElementById("route-save");
  const routeReset=document.getElementById("route-reset");
  const routeEdits=new Map();
  const gapChoices=filters.gapChoices||new Map();
  const gapSubmit=document.getElementById("gap-submit");
  const gapReset=document.getElementById("gap-reset");
  function availableSessions(){
    return new Map(successorTargets("").map(g=>[g.session,g]));
  }
  function updateGapBatch(){
    const partial=selected.size>1&&visiblePlayers.some(p=>coverageCounts.get(p.sid)<selected.size);
    document.getElementById("gap-batch").hidden=!partial&&!gapChoices.size;
    const count=Array.from(gapChoices.values()).reduce((sum,s)=>sum+s.size,0);
    gapSubmit.disabled=!count||!!routeEdits.size;
    gapReset.disabled=!count;
    document.getElementById("gap-summary").textContent=count?
      "已勾选 "+gapChoices.size+" 位玩家、"+count+" 条关系（含搜索隐藏项）":
      "在各玩家下方分别勾选缺失群，无需勾选玩家。";
  }
  gapReset.onclick=()=>{gapChoices.clear();renderPlayers()};
  gapSubmit.onclick=async()=>{
    if(!gapChoices.size||routeEdits.size)return;
    const owners=Object.create(null),edits=Object.create(null);
    const bySession=availableSessions();
    let count=0;
    for(const [sid,sessions] of gapChoices){
      const player=players.get(sid);
      if(!player?.primary)return toast("玩家主监控已变更，请刷新后重选","error");
      for(const session of sessions){
        const g=bySession.get(session);
        if(!g)return toast("群聊选择已变化，请刷新后重选","error");
        if(edits[g.id]&&edits[g.id].platform!==g.platform)
          return toast("同一群号选择了不同平台，请统一目标平台后提交","error");
        owners[sid]=player.primary;
        edits[g.id]??={enabled:true,platform:g.platform,add_only:[]};
        edits[g.id].add_only.push(sid);
        count++;
      }
    }
    await saveRouteEdits(gapSubmit,owners,edits,Array.from(checked),count);
  };
  const unlinkChoices=new Map();
  const unlinkSubmit=document.getElementById("unlink-submit");
  const unlinkReset=document.getElementById("unlink-reset");
  const mixedSubmit=document.getElementById("mixed-submit");
  const preferred=new Map();
  const keepByPlayer=new Map();
  const bulkTarget=document.getElementById("bulk-successor");
  const bulkKeep=document.getElementById("bulk-keep-old");
  const bulkApply=document.getElementById("bulk-apply");
  const relationIds=()=>new Set([...gapChoices.keys(),...unlinkChoices.keys()]);
  const pendingIds=()=>new Set([...relationIds(),...preferred.keys()]);
  const bulkSearch=document.getElementById("bulk-search");
  // Only additions implied by a promotion; never erase manually checked gaps.
  const autoAdds=new Map();
  function joinedTargets(query){
    return directory.filter(g=>!g.conflict&&(g.id.includes(query)||g.name.toLowerCase().includes(query)));
  }
  const targetKey=g=>platformCounts.get(g.id)>1?g.session:g.id;
  function successorTargets(query){
    return joinedTargets(query).filter(g=>!selected.has(g.id)||selected.get(g.id).session===g.session);
  }
  function stageSuccessor(sid,g){
    const p=players.get(sid);
    const removed=unlinkChoices.get(sid);
    if(removed?.delete(g.id)&&!removed.size)unlinkChoices.delete(sid);
    autoAdds.delete(sid);
    if(p.primary===g.id){
      preferred.delete(sid);
      keepByPlayer.delete(sid);
      return;
    }
    if(!p.routes.has(g.id)&&!gapChoices.get(sid)?.has(g.session))autoAdds.set(sid,g);
    preferred.set(sid,g.id);
  }
  bulkSearch.oninput=()=>updateSuccessors();
  function renderBulkSuccessor(candidates){
    const scope=checked.size?[...checked]:[...relationIds()];
    document.getElementById("bulk-successor-panel").hidden=!scope.length;
    if(!scope.length){
      bulkSearch.value=bulkTarget.value="";
      bulkKeep.checked=true;
      return;
    }
    const query=bulkSearch.value.trim().toLowerCase();
    const options=successorTargets(query);
    if(!directory.length){
      for(const id of candidates.get(scope[0]).keys()){
        if(scope.every(sid=>candidates.get(sid).has(id))&&groupLabel(id).toLowerCase().includes(query))
          options.push({id,name:groupNames[id]});
      }
    }
    const previous=bulkTarget.value;
    bulkTarget.replaceChildren(new Option(options.length?"选择机器人已加入的群":"暂无匹配群聊",""),
      ...options.map(g=>new Option([g.name||"未命名群",g.id,g.platform||"已有分发"].join(" · "),targetKey(g))));
    if(options.some(g=>targetKey(g)===previous))bulkTarget.value=previous;
    bulkTarget.disabled=!options.length;
    bulkApply.textContent="应用到 "+scope.length+(checked.size?" 位勾选玩家":" 位待增删玩家");
    bulkTarget.onchange=()=>{
      const id=options.find(g=>targetKey(g)===bulkTarget.value)?.id;
      bulkApply.disabled=!id||!!routeEdits.size;
      const count=fn=>scope.filter(sid=>fn(players.get(sid))).length;
      const add=count(p=>p.primary!==id&&!p.routes.has(id)&&!candidates.get(p.sid).has(id));
      const cancel=count(p=>unlinkChoices.get(p.sid)?.has(id));
      document.getElementById("bulk-help").textContent=id?
        "自动补齐 "+add+" 人 · 已是主群 "+count(p=>p.primary===id)+" 人"+
        (cancel?" · 将取消该群的 "+cancel+" 条移除勾选":"")+"。应用后可逐人调整，确认提交才生效。":
        "可直接选择机器人已加入的群，包含搜索隐藏的玩家。";
    };
    bulkTarget.onchange();
    bulkApply.onclick=()=>{
      const g=options.find(item=>targetKey(item)===bulkTarget.value);
      if(!g||routeEdits.size)return;
      for(const sid of scope){
        stageSuccessor(sid,g);
        if(preferred.has(sid))keepByPlayer.set(sid,bulkKeep.checked);
      }
      renderPlayers();
    };
  }
  function renderPlayerTargets(select,options,fallback){
    const sid=select.dataset.sid;
    const search=select.previousElementSibling;
    const query=search.value.trim().toLowerCase();
    const current=preferred.get(sid)||"";
    const choices=[new Option(fallback,"")];
    const joined=successorTargets(query);
    const matches=new Set(joined.map(g=>g.id));
    for(const [gid,label] of options){
      if(gid===current||matches.has(gid)||label.toLowerCase().includes(query))
        choices.push(new Option(label,gid));
    }
    const targets=new Map();
    const auto=autoAdds.get(sid);
    for(const g of joined){
      const otherPlatform=auto?.id===g.id&&auto.session!==g.session;
      if(options.has(g.id)&&!otherPlatform)continue;
      const removing=unlinkChoices.get(sid)?.has(g.id);
      if(!removing&&players.get(sid).primary===g.id)continue;
      const action=removing?"取消移除":"自动补齐";
      targets.set(targetKey(g),g);
      choices.push(new Option([g.name||"未命名群",g.id,g.platform,action].join(" · "),targetKey(g)));
    }
    if(query&&choices.length===1){
      const empty=new Option("没有匹配的群聊","none");
      empty.disabled=true;
      choices.push(empty);
    }
    select.replaceChildren(...choices);
    select.value=current;
    select.disabled=choices.length===1;
    search.oninput=()=>renderPlayerTargets(select,options,fallback);
    select.onchange=()=>{
      const group=targets.get(select.value);
      search.value="";
      if(group){
        const cancel=unlinkChoices.get(sid)?.has(group.id);
        stageSuccessor(sid,group);
        if(cancel)renderPlayers();else updateMixed();
        return;
      }
      if(select.value)preferred.set(sid,select.value);else preferred.delete(sid);
      updateMixed();
    };
  }
  function updateSuccessors(){
    const candidates=new Map();
    const active=new Set([...relationIds(),...checked]);
    const bySession=availableSessions();
    for(const [sid,g] of autoAdds){
      if(!active.has(sid)||preferred.get(sid)!==g.id||gapChoices.get(sid)?.has(g.session)||
         !directory.some(item=>!item.conflict&&item.session===g.session))autoAdds.delete(sid);
    }
    for(const sid of active){
      const p=players.get(sid);
      const removed=unlinkChoices.get(sid)||new Set();
      const options=new Map();
      for(const gid of p.routes){
        if(!removed.has(gid)&&gid!==p.primary)options.set(gid,groupLabel(gid)+" · 剩余分发");
      }
      for(const session of gapChoices.get(sid)||[]){
        const group=bySession.get(session);
        if(group)options.set(group.id,groupLabel(group.id)+" · 本次新增");
      }
      const auto=autoAdds.get(sid);
      if(auto)options.set(auto.id,groupLabel(auto.id)+" · 自动补齐");
      candidates.set(sid,options);
    }
    renderBulkSuccessor(candidates);
    for(const [sid,gid] of preferred)if(!candidates.get(sid)?.has(gid))preferred.delete(sid);
    for(const sid of keepByPlayer.keys()){
      if(!candidates.get(sid)?.size||(!preferred.has(sid)&&!unlinkChoices.get(sid)?.has(players.get(sid).primary)))
        keepByPlayer.delete(sid);
    }
    for(const select of playerList.querySelectorAll(".successor-choice")){
      const sid=select.dataset.sid;
      const options=candidates.get(sid);
      const keep=select.parentElement.nextElementSibling;
      const losing=unlinkChoices.get(sid)?.has(players.get(sid).primary);
      keep.hidden=!options?.size||(!losing&&!preferred.has(sid));
      keep.querySelector("input").checked=keepByPlayer.get(sid)??!losing;
      select.parentElement.hidden=!options;
      if(!options)continue;
      const fallback=losing?(options.size?"自动晋升剩余分发群":"无剩余群，将停止监控"):"保留当前主监控群";
      renderPlayerTargets(select,options,fallback);
    }
  }
  function updateMixed(){
    updateSuccessors();
    const mixed=!!preferred.size||!!keepByPlayer.size||(gapChoices.size>0&&unlinkChoices.size>0);
    mixedSubmit.textContent=preferred.size||keepByPlayer.size?"提交增删与主群切换":"一键提交全部增删";
    document.getElementById("mixed-bar").hidden=!mixed;
    gapSubmit.hidden=unlinkSubmit.hidden=mixed;
    mixedSubmit.disabled=!!routeEdits.size;
    document.getElementById("unlink-summary").hidden=mixed&&!routeEdits.size;
    if(mixed){
      const ids=pendingIds();
      let removed=0;
      for(const sid of ids){
        const set=unlinkChoices.get(sid)||new Set();
        const primarySelected=set.has(players.get(sid).primary);
        const keep=keepByPlayer.get(sid)??!primarySelected;
        removed+=set.size-Number(primarySelected)+Number(!keep);
      }
      const size=map=>Array.from(map.values()).reduce((n,set)=>n+set.size,0);
      document.getElementById("mixed-summary").textContent=ids.size+" 位玩家 · 新增 "+(size(gapChoices)+autoAdds.size)+" 条 · 移除 "+removed+" 条 · 指定新主群 "+preferred.size+" 人（含搜索隐藏项）";
    }
    for(const btn of playerList.querySelectorAll(".fill-player"))btn.hidden=mixed;
    document.getElementById("fill-coverage").hidden=selected.size<2||mixed;
  }
  function updateUnlink(){
    const count=Array.from(unlinkChoices.values()).reduce((n,set)=>n+set.size,0);
    unlinkSubmit.disabled=!count||!!routeEdits.size;
    unlinkReset.disabled=!count;
    updateMixed();
    removePlayers.disabled=!checked.size||!!count;
    document.getElementById("unlink-summary").textContent=routeEdits.size?
      "请先保存或撤销分发群修改。":count?
      "待移除 "+unlinkChoices.size+" 位玩家、"+count+" 条关系（含搜索隐藏项）":
      "在每位玩家下方勾选要移除的群，无需勾选玩家。";
  }
  function removalChoices(p){
    const area=document.createElement("div");
    area.className="coverage-known unlink-options";
    area.append("已监控（勾选移除）：");
    for(const gid of new Set([p.primary,...p.routes])){
      if(!gid||(selected.size&&!selected.has(gid)))continue;
      const primary=p.primary===gid;
      const label=document.createElement("label");
      const box=document.createElement("input");
      box.type="checkbox";box.value=gid;
      box.disabled=roleFilter.value===(primary?"push":"primary");
      box.checked=unlinkChoices.get(p.sid)?.has(gid)||false;
      box.onchange=()=>{
        const set=unlinkChoices.get(p.sid)||new Set();
        if(box.checked)set.add(gid);else set.delete(gid);
        if(set.size)unlinkChoices.set(p.sid,set);else unlinkChoices.delete(p.sid);
        if(primary)keepByPlayer.delete(p.sid);
        updateUnlink();
      };
      label.append(box,groupLabel(gid)+(primary?" · 主监控":" · 分发"));
      area.append(label);
    }
    return area;
  }
  unlinkReset.onclick=()=>{unlinkChoices.clear();renderPlayers()};
  unlinkSubmit.onclick=mixedSubmit.onclick=async()=>{
    if((!unlinkChoices.size&&!preferred.size)||routeEdits.size)return;
    const mixed=gapChoices.size>0||autoAdds.size>0;
    const submit=mixed||preferred.size||keepByPlayer.size?mixedSubmit:unlinkSubmit;
    const per_player={},snapshot={},groups=new Set(),lines=[],policies={};
    const additions=Object.create(null);
    const bySession=availableSessions();
    for(const sid of pendingIds()){
      const p=players.get(sid);
      const set=unlinkChoices.get(sid)||new Set();
      per_player[sid]=Array.from(set);
      snapshot[sid]={primary:p.primary,routes:Array.from(p.routes)};
      for(const gid of set)groups.add(gid);
      const add=[];
      const pending=Array.from(gapChoices.get(sid)||[],session=>bySession.get(session));
      if(autoAdds.has(sid))pending.push(autoAdds.get(sid));
      for(const g of pending){
        if(!g)return toast("目标群已变化，请刷新后重选","error");
        if(additions[g.id]&&additions[g.id].platform!==g.platform)
          return toast("同一群号选择了不同平台，请统一目标平台后提交","error");
        additions[g.id]??={platform:g.platform,players:[]};
        additions[g.id].players.push(sid);
        add.push(groupLabel(g.id));
      }
      const survives=add.length||Array.from(p.routes).some(gid=>!set.has(gid));
      const switching=preferred.has(sid)||(set.has(p.primary)&&survives);
      const keep=keepByPlayer.get(sid)??!set.has(p.primary);
      if(switching)policies[sid]=keep;
      const effect=switching?
        (preferred.has(sid)?"新主群 "+groupLabel(preferred.get(sid)):"自动晋升剩余分发群")+
          (keep?"，原主群转为分发：":"，移除原主群：")+groupLabel(p.primary):
        set.has(p.primary)?"停止监控并清理绑定":"主监控不变";
      const actions=[];
      if(add.length)actions.push("新增 "+add.join("、"));
      const removed=Array.from(set).filter(gid=>!switching||gid!==p.primary);
      if(removed.length)actions.push("移除 "+removed.map(groupLabel).join("、"));
      lines.push((p.steam||p.name)+" ("+sid+")："+actions.join("，")+" → "+effect);
    }
    const group_ids=Array.from(groups,gid=>selected.get(gid)?.session||gid);
    const payload={group_ids,steamids:Object.keys(per_player),per_player,snapshot,role:roleFilter.value};
    if(mixed)payload.additions=additions;
    if(preferred.size)payload.preferred=Object.fromEntries(preferred);
    if(Object.keys(policies).length)payload.keep_old_by_player=policies;
    const title=Object.keys(policies).length?"确认以下监控关系与主群变更？":mixed?"确认一次提交以下新增和移除关系？":"确认仅移除以下监控关系？";
    if(!await pageConfirm(title+lines.join("；"))||!submit.isConnected)return;
    const enabled=submit.closest(".card").querySelectorAll("button:enabled,input:enabled,select:enabled,textarea:enabled");
    enabled.forEach(el=>el.disabled=true);
    try{
      const r=await API.post(mixed?"/api/groups/change-batch":"/api/groups/delete-batch",payload);
      if(!r.ok)throw new Error(r.error||"提交失败");
      if(!submit.isConnected)return;
      const summary=(mixed?"新增 "+r.added+" 条，":"")+"已移除 "+r.removed+" 条监控关系";
      const changes=Object.entries(r.promoted).map(([sid,gid])=>sid+" → 新主监控群 "+groupLabel(gid));
      await renderGroups(targets(),[],currentFilters());
      document.getElementById("quick-result").textContent=[summary,...changes].join("\n");
      toast(summary);
    }catch(e){toast(e.message,"error")}
    finally{enabled.forEach(el=>el.disabled=false)}
  };
  function playerRelationsRow(player,playerLabel,partial){
    // Keep group inputs outside the player label: each action has a separate scope.
    const card=document.createElement("div");
    card.className="coverage-row";
    const label=document.createElement("div");
    label.className="successor-label";
    label.hidden=true;
    const select=document.createElement("select");
    select.className="form-input successor-choice";
    select.dataset.sid=player.sid;
    const search=document.createElement("input");
    search.type="search";
    search.className="form-input successor-search";
    search.placeholder="搜索群名或群号";
    search.setAttribute("aria-label",player.sid+" 搜索主监控群");
    select.setAttribute("aria-label",player.sid+" 新主监控群");
    label.append("新主监控群（可选）",search,select);
    const keepLabel=document.createElement("label");
    keepLabel.className="successor-label";
    keepLabel.hidden=true;
    const keep=document.createElement("input");
    keep.type="checkbox";
    keep.className="successor-keep-old";
    keep.checked=true;
    keep.onchange=()=>{
      keepByPlayer.set(player.sid,keep.checked);
      updateMixed();
    };
    keepLabel.append(keep,"保留原主监控群作为分发群 · "+groupLabel(player.primary));
    card.append(playerLabel,removalChoices(player),label,keepLabel);
    const sessions=gapChoices.get(player.sid)||new Set();
    const picker=document.createElement("details");
    picker.className="player-additions";
    const summary=document.createElement("summary");
    const filter=document.createElement("input");
    filter.type="search";
    filter.className="form-input";
    filter.placeholder="搜索群名或群号";
    filter.setAttribute("aria-label",player.sid+" 搜索新增分发群");
    const list=document.createElement("div");
    list.className="addition-options";
    picker.append(summary,filter,list);
    card.insertBefore(picker,label);
    const missing=document.createElement("div");
    missing.className="coverage-gaps";
    missing.append("未监控：");
    const button=document.createElement("button");
    button.className="btn btn-primary btn-sm fill-player";
    button.dataset.sid=player.sid;
    button.type="button";
    const update=()=>{
      summary.textContent="新增分发群"+(sessions.size?" · 已选 "+sessions.size+" 个":"");
      button.disabled=!sessions.size||!!routeEdits.size;
      button.textContent="补齐勾选群 ("+sessions.size+")";
      for(const input of card.querySelectorAll(".coverage-gaps input,.addition-options input"))
        input.checked=sessions.has(input.value);
    };
    function option(group,name){
      const row=document.createElement("label");
      const input=document.createElement("input");
      input.type="checkbox";
      input.value=group.session;
      input.checked=sessions.has(group.session);
      input.onchange=()=>{
        if(input.checked){
          for(const g of directory)if(g.id===group.id)sessions.delete(g.session);
          sessions.add(group.session);
        }else sessions.delete(group.session);
        if(sessions.size)gapChoices.set(player.sid,sessions);
        else gapChoices.delete(player.sid);
        update();
        updateGapBatch();
        updateMixed();
      };
      row.append(input,name);
      return row;
    }
    const missingForPlayer=g=>player.primary!==g.id&&!player.routes.has(g.id);
    function renderOptions(){
      const rows=successorTargets(filter.value.trim().toLowerCase()).filter(missingForPlayer);
      list.replaceChildren(...rows.map(g=>option(g,[g.name||"未命名群",g.id,g.platform].join(" · "))));
      if(!rows.length)list.textContent="没有匹配的可新增群聊，已监控的群已跳过。";
    }
    picker.ontoggle=()=>{if(picker.open)renderOptions()};
    filter.oninput=renderOptions;
    update();
    if(!partial)return card;
    for(const group of selected.values()){
      if(missingForPlayer(group))missing.append(option(group,groupLabel(group.id)));
    }
    button.onclick=()=>{
      if(!sessions.size||routeEdits.size)return;
      const restore={...currentFilters(),gapChoices,playerChecks:Array.from(checked)};
      return submitMonitors(button,Array.from(sessions),false,[player.sid],targets(),null,restore);
    };
    missing.append(button);
    card.insertBefore(missing,label);
    return card;
  }
  const fillButton=document.getElementById("fill-missing");
  const fillPreview=document.getElementById("fill-preview");
  function missingPlayers(){
    return Array.from(checked).filter(sid=>{
      const count=coverageCounts.get(sid);
      return count>0&&count<selected.size;
    });
  }
  function updateFill(){
    updateGapBatch();
    updateUnlink();
    const ids=missingPlayers();
    const missing=ids.reduce((sum,sid)=>sum+selected.size-coverageCounts.get(sid),0);
    for(const button of playerList.querySelectorAll(".fill-player")){
      button.disabled=!!routeEdits.size||!gapChoices.has(button.dataset.sid);
    }
    fillButton.disabled=!missing||!!routeEdits.size;
    fillPreview.textContent=routeEdits.size?"请先保存或撤销分发群修改。":
      !checked.size?"勾选部分群监控的玩家，可一次补齐缺失的分发关系。":
      !missing?"勾选玩家已覆盖所有所选群。":
      ids.length+" 位玩家 · 待补齐 "+missing+" 条分发关系，已有关系自动跳过。";
  }
  fillButton.onclick=async()=>{
    const ids=missingPlayers();
    if(!ids.length||routeEdits.size)return;
    const sessions=targets();
    await submitMonitors(fillButton,sessions,false,ids,sessions,null,currentFilters());
  };
  let routeKey="";
  function renderRoutes(){
    routePanel.hidden=!checked.size;
    const key=JSON.stringify(Array.from(checked).sort());
    if(routeKey!==key){
      routeKey=key;
      routeEdits.clear();
      routeSearch.value="";
    }
    updateFill();
    if(!checked.size)return;
    const rows=Array.from(checked,sid=>players.get(sid));
    const options=directory.filter(g=>!g.conflict);
    const listed=new Set(options.map(g=>g.id));
    for(const p of rows)for(const id of p.routes){
      if(!listed.has(id)){
        options.push({id,name:groupNames[id],platform:"",offline:true});
        listed.add(id);
      }
    }
    const query=routeSearch.value.trim().toLowerCase();
    const scroll=routeList.scrollTop;
    const items=[];
    for(const g of options){
      if(!g.id.includes(query)&&!(g.name||"").toLowerCase().includes(query))continue;
      const eligible=rows.filter(p=>p.primary!==g.id);
      const previous=eligible.filter(p=>p.routes.has(g.id)).map(p=>p.sid);
      const edit=routeEdits.get(g.id);
      const mixed=previous.length>0&&previous.length<eligible.length;
      const row=document.createElement("label");
      row.className="monitor-player";
      const box=document.createElement("input");
      box.type="checkbox";
      box.value=g.id;
      box.disabled=!eligible.length||!!(edit&&edit.platform!==g.platform);
      box.indeterminate=!edit&&mixed;
      box.checked=edit?edit.enabled:previous.length>0&&!mixed;
      const body=document.createElement("span");
      const label=[g.name||"未命名群",g.id,g.platform||"未连接，仅可移除"].join(" · ");
      body.append(label);
      const detail=document.createElement("span");
      const locked=rows.length-eligible.length;
      detail.textContent="已分发 "+previous.length+"/"+eligible.length+(locked?" · 主监控 "+locked+" 人已保护":"")+
        (edit&&!box.disabled?(edit.enabled?" · 将补齐":" · 将移除"):"");
      body.append(detail);
      box.onchange=()=>{
        const enabled=g.offline?false:box.checked;
        if((edit&&g.offline)||(!mixed&&enabled===(previous.length>0)))routeEdits.delete(g.id);
        else routeEdits.set(g.id,{enabled,previous,platform:g.platform,label,
          count:enabled?eligible.length-previous.length:previous.length});
        renderRoutes();
      };
      row.append(box,body);
      if(mixed&&edit){
        const undo=document.createElement("button");
        undo.className="btn btn-sm";undo.textContent="恢复半选";
        undo.onclick=e=>{e.preventDefault();routeEdits.delete(g.id);renderRoutes()};
        row.append(undo);
      }
      items.push(row);
    }
    routeList.replaceChildren(...items);
    if(!items.length)routeList.textContent="没有匹配的分发群";
    routeList.scrollTop=scroll;
    let added=0,removed=0;
    for(const change of routeEdits.values()){
      if(change.enabled)added+=change.count;else removed+=change.count;
    }
    document.getElementById("route-summary").textContent="待新增 "+added+" 条 · 待移除 "+removed+" 条";
    routeSave.disabled=routeReset.disabled=!routeEdits.size;
  }
  routeSearch.oninput=renderRoutes;
  routeReset.onclick=()=>{routeEdits.clear();renderRoutes()};
  routeSave.onclick=async()=>{
    const ids=Array.from(checked);
    const owners=Object.fromEntries(ids.map(sid=>[sid,players.get(sid).primary]));
    const edits=Object.fromEntries(Array.from(routeEdits,([gid,{enabled,previous,platform}])=>[gid,{enabled,previous,platform}]));
    const lines=Array.from(routeEdits.values(),e=>e.label+(e.enabled?" 新增 ":" 移除 ")+e.count+" 条");
    if(!lines.length||!await pageConfirm("确认修改 "+ids.length+" 位玩家的分发关系？"+lines.join("；")+"。主监控群不变。")||!routeSave.isConnected)return;
    await saveRouteEdits(routeSave,owners,edits,ids);
  };
  async function saveRouteEdits(button,owners,edits,ids,fillCount=0){
    const enabled=button.closest(".card").querySelectorAll("button:enabled,input:enabled,select:enabled,textarea:enabled");
    enabled.forEach(el=>el.disabled=true);
    try{
      const r=await API.post("/api/groups/edit-routes",{owners,edits});
      if(!r.ok)throw new Error(r.error||"保存失败");
      if(!button.isConnected)return;
      await renderGroups(targets(),ids,currentFilters());
      const summary=fillCount?"已补齐 "+r.added+" 条分发关系，已有跳过 "+(fillCount-r.added)+" 条":
        "分发关系已保存：新增 "+r.added+" 条，移除 "+r.removed+" 条";
      document.getElementById("quick-result").textContent=summary;
      toast(summary);
    }catch(e){toast(e.message,"error")}
    finally{enabled.forEach(el=>el.disabled=false)}
  }
  const promotePanel=document.getElementById("promote-panel");
  const promoteTarget=document.getElementById("promote-target");
  const promoteHelp=document.getElementById("promote-help");
  const promoteButton=document.getElementById("promote-submit");
  const promoteSearch=document.getElementById("promote-search");
  const keepOld=document.getElementById("promote-keep-old");
  const policy=document.getElementById("promote-policy");
  keepOld.onchange=()=>{
    policy.textContent=keepOld.checked?"原主群继续接收所选玩家的通知。":"原主群将不再接收本次切换玩家的通知，其他分发群不变。";
  };
  keepOld.onchange();
  let promotionOptions=[];
  function renderPromotion(){
    promotePanel.hidden=!checked.size;
    if(!checked.size)promoteSearch.value="";
    const query=promoteSearch.value.trim().toLowerCase();
    const rows=Array.from(checked,sid=>players.get(sid));
    promotionOptions=joinedTargets(query);
    // Retain legacy promotion for already-bound routes when a platform has no directory.
    if(!directory.length&&rows.length){
      for(const id of rows[0].routes){
        if(rows.every(p=>p.primary===id||p.routes.has(id))&&groupLabel(id).toLowerCase().includes(query))
          promotionOptions.push({id,name:groupNames[id],platform:null});
      }
    }
    promoteTarget.replaceChildren(new Option("选择新主监控群",""),...promotionOptions.map((g,i)=>
      new Option([g.name||"未命名群",g.id,g.platform||"已有分发"].join(" · "),String(i))));
    promoteTarget.disabled=!promotionOptions.length;
    promoteButton.disabled=true;
    promoteHelp.textContent=promotionOptions.length?"可直接选择尚未监控这些玩家的群。":"没有匹配的可用群，请调整搜索或刷新群列表。";
  }
  promoteSearch.oninput=renderPromotion;
  promoteTarget.onchange=()=>{
    const g=promotionOptions[promoteTarget.value];
    const rows=Array.from(checked,sid=>players.get(sid));
    const count=g?rows.filter(p=>p.primary!==g.id).length:0;
    const add=g?rows.filter(p=>p.primary!==g.id&&!p.routes.has(g.id)).length:0;
    promoteButton.disabled=!count;
    promoteHelp.textContent=g?"自动添加并提升 "+add+" 人 · 已有分发提升 "+(count-add)+" 人 · 已是主群跳过 "+(rows.length-count)+" 人":"请选择目标群。";
  };
  promoteButton.onclick=async()=>{
    const g=promotionOptions[promoteTarget.value];
    if(!g||!checked.size)return;
    const target=g.id;
    const label=[g.name||"未命名群",target,g.platform||"已有分发"].join(" · ");
    const rows=Array.from(checked,sid=>players.get(sid));
    const owners=Object.fromEntries(rows.map(p=>[p.sid,p.primary]));
    const changes=rows.filter(p=>p.primary!==target).map(p=>(p.steam||p.name)+" ("+p.sid+")："+groupLabel(p.primary));
    const keep_old=keepOld.checked;
    const action=keep_old?"以下玩家的原主群将转为分发群：":"将移除以下玩家在原主群的监控关系，其他分发群不变：";
    if(!await pageConfirm("确认将 "+label+" 设为主监控群？"+promoteHelp.textContent+" "+action+changes.join("；"))||!promoteButton.isConnected)return;
    promoteButton.disabled=true;
    const result=document.getElementById("quick-result");
    try{
      const r=await API.post("/api/groups/promote",{target,owners,keep_old,...(g.platform?{platform:g.platform}:{})});
      if(!r.ok)throw new Error(r.error||"切换失败");
      const summary="新主监控群："+label+" · 已切换 "+Object.keys(r.changed).length+" 人（含新增 "+r.added+" 人） · 跳过 "+r.skipped+" 人 · "+(keep_old?"原主群已转为分发群":"已移除原主群监控关系");
      if(!promoteButton.isConnected)return;
      await renderGroups(targets(),[],currentFilters());
      document.getElementById("quick-result").textContent=summary;
      toast(summary);
    }catch(e){result.textContent=e.message;toast(e.message,"error")}
    finally{promoteButton.disabled=!promoteTarget.value}
  };
  function updatePlayerCount(){
    renderRoutes();
    renderPromotion();
    renderDestinations();
    document.getElementById("player-count").textContent="匹配 "+matching.length+" / "+visiblePlayers.length+" · 已选 "+checked.size;
    const action={all:"从所选群移除",primary:"移除所选群的主监控",push:"移除所选群的分发"};
    removePlayers.textContent=(selected.size?action[roleFilter.value]:"停止所有群监控")+" ("+checked.size+" 人)";
  }
  function renderPlayers(){
    panel.hidden=false;
    document.getElementById("monitor-scope").textContent=selected.size?"所选 "+selected.size+" 个群的监控玩家":"全部已监控玩家";
    roleFilter.disabled=!selected.size;
    if(!selected.size)roleFilter.value="all";
    const role=roleFilter.value;
    coverageFilter.disabled=selected.size<2;
    if(coverageFilter.disabled)coverageFilter.value="any";
    const coverage=coverageFilter.value;
    document.getElementById("role-help").textContent=selected.size>1?
      "主监控和分发都计入监控范围；任一所选群符合角色即可。切换范围或角色会清空勾选。":
      "选择两个或更多群聊后，可筛选共同监控或仅部分群监控的玩家。";
    document.getElementById("delete-scope").textContent=role==="push"?
      "仅移除所选群的分发关系，不影响主监控。":role==="primary"?
      "仅移除所选群的主监控，保留分发群并自动晋升；没有分发群时将停止监控。":selected.size?
      "只移除所选群的关系。删除主监控时由剩余分发群接管。":
      "全部玩家视图：将停止勾选玩家在所有群的监控，并清理其绑定。仅移除部分群，请先在上方勾选群聊。";
    const key=JSON.stringify([coverage,role,...targets().sort()]);
    if(selectionKey!==key){
      if(selectionKey)gapChoices.clear();
      unlinkChoices.clear();
      preferred.clear();
      keepByPlayer.clear();
      selectionKey=key;
      checked.clear();
      coverageCounts.clear();
      visiblePlayers=Array.from(players.values()).filter(p=>{
        if(!selected.size)return true;
        const {primary,push,count}=monitorCoverage(p,selected);
        if(!count||coverage==="common"&&count!==selected.size||coverage==="partial"&&count===selected.size)return false;
        coverageCounts.set(p.sid,count);
        return role==="all"||(role==="primary"?primary:push);
      });
      for(const [sid,sessions] of gapChoices){
        const player=players.get(sid);
        for(const g of directory){
          if(player?.primary===g.id||player?.routes.has(g.id))sessions.delete(g.session);
        }
        if(!sessions.size||!player||(selected.size&&!coverageCounts.has(sid)))gapChoices.delete(sid);
      }
      if(restorePlayers.length){
        const restoreSet=new Set(restorePlayers);
        for(const p of visiblePlayers)if(restoreSet.has(p.sid))checked.add(p.sid);
        restorePlayers=[];
      }
    }
    const query=playerSearch.value.trim().toLowerCase();
    matching=visiblePlayers.filter(p=>[p.steam,p.name,p.sid].some(v=>String(v).toLowerCase().includes(query)));
    playerList.replaceChildren(...matching.map(p=>{
      const row=document.createElement("label");
      row.className="monitor-player";
      const box=document.createElement("input");
      box.type="checkbox";box.value=p.sid;box.checked=checked.has(p.sid);
      box.onchange=()=>{if(box.checked)checked.add(p.sid);else checked.delete(p.sid);updatePlayerCount()};
      const body=document.createElement("span");
      const title=document.createElement("strong");
      const note=p.name!==p.sid&&p.name!==p.steam?" · 备注 "+p.name:"";
      const scope=selected.size>1?" · 已覆盖 "+coverageCounts.get(p.sid)+"/"+selected.size+" 群":"";
      title.textContent=(p.steam||"昵称待同步")+" · "+p.sid+note+scope;
      body.append(title);
      for(const text of ["主监控群："+(p.primary?groupLabel(p.primary):"未知"),
                         "分发群："+(Array.from(p.routes,groupLabel).join("、")||"无")]){
        const line=document.createElement("span");
        line.textContent=text;body.append(line);
      }
      row.append(box,body);
      return playerRelationsRow(p,row,selected.size>1&&coverageCounts.get(p.sid)<selected.size);
    }));
    if(!matching.length)playerList.textContent=visiblePlayers.length?"没有匹配的玩家":selected.size?"当前范围和角色下没有玩家":"暂无已监控玩家";
    updatePlayerCount();
  }
  playerSearch.oninput=renderPlayers;
  document.getElementById("check-players").onclick=()=>{matching.forEach(p=>checked.add(p.sid));renderPlayers()};
  document.getElementById("clear-players").onclick=()=>{checked.clear();renderPlayers()};
  removePlayers.onclick=()=>{
    const ids=Array.from(checked);
    if(selected.size&&roleFilter.value==="all")return submitMonitors(removePlayers,targets(),true,ids,[],null,currentFilters());
    const snapshot=Object.fromEntries(ids.map(sid=>{
      const p=players.get(sid);
      return [sid,{primary:p.primary,routes:Array.from(p.routes)}];
    }));
    if(selected.size)return submitMonitors(removePlayers,targets(),true,ids,[],snapshot,currentFilters());
    const groups=Array.from(new Set(Object.values(snapshot).flatMap(p=>[p.primary,...p.routes]).filter(Boolean)));
    return submitMonitors(removePlayers,groups,true,ids,[],snapshot);
  };
  const chips=document.getElementById("selected-groups");
  function choose(g,checked){
    if(!checked){selected.delete(g.id);return}
    manual.value="";
    document.getElementById("manual-target").open=false;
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
  window.quickMonitor=button=>submitMonitors(button,targets());
  document.getElementById("delete-monitors").onclick=event=>submitMonitors(event.currentTarget,targets(),true);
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
async function submitMonitors(button,group_ids,remove=false,chosen=null,restore=[],snapshot=null,filters={}){
  const role=filters.role||"all";
  const manual=document.getElementById("quick-group").value.trim();
  if(!chosen&&!group_ids.length&&manual)group_ids.push(manual);
  const input=document.getElementById("quick-ids");
  const ids=chosen||[...new Set(input.value.split(/[\s,，;；]+/).filter(Boolean))];
  const result=document.getElementById("quick-result");
  if(!group_ids.length||!ids.length){result.textContent="请选择目标群并填写玩家";return}
  const globalRemoval=snapshot&&role==="all";
  if(remove){
    const title=role!=="all"?
      (role==="push"?"仅移除分发关系，主监控不变。":"仅移除主监控，剩余分发群将接管；无分发时停止监控并清理绑定。")+"确认操作？所选群："+group_ids.join("、")+"。玩家："+ids.join("、"):
      globalRemoval?
      "确认停止以下 "+ids.length+" 位玩家在所有群的监控？将移除主监控、全部分发关系和对应绑定。"+ids.map(sid=>sid+"（主群 "+(snapshot[sid].primary||"无")+"，分发群 "+(snapshot[sid].routes.join("、")||"无")+"）").join("；"):
      "确认从 "+group_ids.length+" 个群移除 "+ids.length+" 个玩家的监控？目标："+group_ids.join("、")+"。玩家："+ids.join("、")+"。删除主监控后由剩余分发群接管；无剩余群时停止监控并清理对应绑定。";
    if(!await pageConfirm(title)||!button.isConnected)return;
  }
  const controls=button.closest(".card").querySelectorAll("button,input,textarea,select");
  const enabled=Array.from(controls).filter(el=>!el.disabled);
  enabled.forEach(el=>el.disabled=true);
  try{
    if(remove){
      const r=await API.post("/api/groups/delete-batch",{group_ids,steamids:ids,...(snapshot?{snapshot,role}:{})});
      if(!r.ok)throw new Error(r.error||"删除失败");
      const lines=[globalRemoval?"已停止 "+ids.length+" 位玩家的全部监控，移除 "+r.removed+" 条关系":"删除 "+r.removed+" 条 · 跳过 "+r.skipped+" 条"];
      for(const [gid,c] of Object.entries(r.groups))lines.push("群 "+gid+"：删除 "+c.removed+(globalRemoval?"":"，跳过 "+c.skipped));
      for(const [sid,gid] of Object.entries(r.promoted))lines.push(sid+" → 新主监控群 "+gid);
      if(!button.isConnected)return;
      if(r.removed)await renderGroups(chosen&&!globalRemoval?group_ids:[],[],filters);
      document.getElementById("quick-result").textContent=lines.join("\n");
      return;
    }
    const payload={group_ids,text:ids.join("\n")};
    if(chosen)payload.existing_only=true;
    const r=await API.post("/api/groups/import-batch",payload);
    if(!r.ok)throw new Error(r.error||"添加失败");
    const summary="目标群 "+group_ids.length+" 个 · 新增主监控 "+r.primary+" 条 · 新增分发 "+r.push+" 条 · 已有跳过 "+r.skipped+" 条";
    const details=Object.entries(r.groups||{}).map(([gid,c])=>"群 "+gid+"：主监控 +"+c.primary+"，分发 +"+c.push+"，跳过 "+c.skipped);
    if(r.inactive?.length)details.push("主监控未启动，请确认 API Key 或在群内执行 /steam on："+r.inactive.join("、"));
    if(!button.isConnected)return;
    const filling=button.id==="fill-missing"||button.classList.contains("fill-player");
    if(r.imported||filling)await renderGroups(restore,filters.playerChecks||[],filters);
    if(filling)toast("补齐 "+r.push+" 条分发关系，已有跳过 "+r.skipped+" 条");
    document.getElementById("quick-result").textContent=[summary,...details,...r.errors].join("\n");
  }catch(e){result.textContent=e.message}finally{enabled.forEach(el=>el.disabled=false)}
};
window.addGroup=async()=>{const g=await pagePrompt("添加群聊","群号或官方群 OpenID");if(!g)return;const r=await API.post("/api/groups/add-group",{group_id:g});if(r.ok){toast("已添加");navigateTo("groups")}else toast(r.error||"失败","error")};
window.delGroup=async gid=>{if(!await pageConfirm(`删除群 ${gid} 的所有监控？仍有分发群的玩家将自动转移主监控。`))return;const r=await API.post("/api/groups/delete-group",{group_id:gid});if(r.ok){toast("已删除");navigateTo("groups")}else toast(r.error||"失败","error")};
window.showAddSIDModal=gid=>{document.getElementById("addsid-title").textContent=`向群 ${gid} 添加玩家`;document.getElementById("addsid-sid").value="";document.getElementById("addsid-qq").value="";document.getElementById("addsid-nick").value="";const btn=document.getElementById("addsid-confirm");const newBtn=btn.cloneNode(true);btn.parentNode.replaceChild(newBtn,btn);newBtn.onclick=async()=>{const s=document.getElementById("addsid-sid").value,q=document.getElementById("addsid-qq").value,n=document.getElementById("addsid-nick").value;if(!s){toast("请输入SteamID","error");return}const r=await API.post("/api/groups/add",{group_id:gid,steamid:s,qq:q,nickname:n});if(r.ok){toast("添加成功");document.getElementById("addsid-modal").classList.remove("show");navigateTo("groups")}else toast(r.error||"失败","error")};document.getElementById("addsid-modal").classList.add("show")};
window.removeSteamID=async(gid,sid,name)=>{if(!await pageConfirm(`从群 ${gid} 删除 ${name}？`))return;const r=await API.post("/api/groups/delete",{group_id:gid,steamid:sid});if(r.ok){toast("已删除");navigateTo("groups")}else toast(r.error||"失败","error")};
window.showBatchModal=gid=>{document.getElementById("batch-text").value="";document.getElementById("batch-result").innerHTML="";const textarea=document.getElementById("batch-text");textarea.dataset.gid=gid;document.getElementById("batch-modal").classList.add("show")};
window.runBatch=async btn=>{const text=document.getElementById("batch-text").value;if(!text.trim())return;const gid=document.getElementById("batch-text").dataset.gid;btn.disabled=true;btn.textContent="导入中...";try{const r=await API.post("/api/groups/import-batch",{group_id:gid,text:text});const res=document.getElementById("batch-result");if(r.ok)res.innerHTML=`<span style="color:var(--accent-green)">✅ 已导入 ${r.imported} 条</span>${r.errors.length?`<br><span style="color:var(--accent-red)">${r.errors.map(escapeHtml).join('<br>')}</span>`:""}`;if(r.imported>0)navigateTo("groups")}catch(e){toast(e.message,"error")}finally{btn.disabled=false;btn.textContent="导入"}};
window.showBindModal=sid=>{document.getElementById("bind-qq").value="";document.getElementById("bind-nick").value="";const btn=document.getElementById("bind-confirm");const newBtn=btn.cloneNode(true);btn.parentNode.replaceChild(newBtn,btn);newBtn.onclick=async()=>{const q=document.getElementById("bind-qq").value,n=document.getElementById("bind-nick").value;if(!q){toast("请输入QQ号或用户 OpenID","error");return}const r=await API.post("/api/bindings/add",{qq:q,steamid:sid,nickname:n});if(r.ok){toast("绑定成功");document.getElementById("bind-modal").classList.remove("show");navigateTo("groups")}else toast(r.error||"失败","error")};document.getElementById("bind-modal").classList.add("show")};
window.unbindQQ=async(sid,qq)=>{if(!await pageConfirm(`解除 ${qq} 的绑定？`))return;const r=await API.post("/api/bindings/delete",{qq});if(r.ok){toast("已解绑");navigateTo("groups")}else toast(r.error||"失败","error")};
window.editBindNick=async(sid,qq,oldNick)=>{const nick=await pagePrompt("修改备注",oldNick||"");if(nick===null)return;const r=await API.post("/api/bindings/update",{qq,nickname:nick});if(r.ok){toast("已更新");navigateTo("groups")}else toast(r.error||"失败","error")};

// ====== Push & Settings ======
async function renderPush(){
  const d=await API.get("/api/push/settings");const c=document.getElementById("content");
  c.innerHTML=`<h2 class="page-title">每日推送设置</h2>
    <div class="card mb-20"><div class="card-title">推送时间</div><div class="flex gap-8" style="align-items:center"><input id="push-hour" class="form-input" type="number" min="0" max="23" value="${d.rank_push_hour}" style="width:80px"><span>时</span><input id="push-min" class="form-input" type="number" min="0" max="59" value="${d.rank_push_minute}" style="width:80px"><span>分</span><button class="btn btn-primary" onclick="updPush()">保存</button></div></div>
    <div class="card mb-20"><div class="card-title">榜单内容范围</div><select id="push-rank-scope" class="form-input" onchange="setRankScope(this.value)" style="max-width:360px"><option value="group" ${d.rank_push_all?"":"selected"}>每个群独立统计本群玩家</option><option value="global" ${d.rank_push_all?"selected":""}>所有目标群共享全局榜单</option></select><p class="permission-help" style="margin-top:8px">默认使用分群榜单；只有显式选择全局模式时，目标群才会收到同一张总榜。</p></div>
    <div class="card"><div class="card-title">接收每日榜单的群聊</div><div id="push-group-list"></div></div>`;
  const allG=d.all_groups||[],pushG=d.rank_push_groups||[];
  document.getElementById("push-group-list").innerHTML=allG.map(gid=>`<div class="form-group" style="margin-bottom:8px"><label class="flex gap-8" style="align-items:center;cursor:pointer"><label class="toggle"><input type="checkbox" ${pushG.includes(gid)?"checked":""} onchange="togGroup(${jsArg(gid)},this.checked)"><span class="slider"></span></label><span>群${escapeHtml(gid)}</span></label></div>`).join("");
  window.updPush=async()=>{const h=parseInt(document.getElementById("push-hour").value),m=parseInt(document.getElementById("push-min").value);await API.post("/api/push/update",{rank_push_hour:h,rank_push_minute:m});toast("已更新")};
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
enable_failure_blacklist:"成就连续失败自动拉黑",steam_api_key:"Steam Web API 密钥（多个逗号分隔，留空保留）",sgdb_api_key:"SteamGridDB API密钥",steam_api_base:"Steam Web API代理地址",steam_store_base:"Steam商店代理地址",sgdb_api_base:"SteamGridDB代理地址",fixed_poll_interval:"固定轮询间隔(秒)",smart_poll_intervals:"智能轮询间隔(分)",retry_times:"API重试次数",max_group_size:"单群最大监控人数",detailed_poll_log:"详细轮询日志",enable_achievement_poll:"成就轮询推送",enable_steam_style:"列表新版渲染风格",enable_game_start_notify:"游戏开始通知",enable_game_end_notify:"游戏结束通知",enable_network_fluctuation_notify:"网络波动通知",enable_user_online_notify:"用户上线通知",enable_user_offline_notify:"用户下线通知",notify_send_image:"通知发送图片",notify_send_text:"通知发送文本",notify_quiet_hours:"静默时段(起始,结束)",game_filter_mode:"游戏过滤模式",game_filter_ids:"游戏过滤游戏ID",rank_push_hour:"排行榜推送小时",rank_push_minute:"排行榜推送分钟",enable_proxy:"启用网络代理",proxy_url:"代理链接",cache_avatar_hours:"头像缓存时间(小时)",cache_avatar_frame_hours:"头像框缓存时间(小时)",enable_owned_games_notify:"游戏库新入库播报",owned_games_notify_style:"新入库播报样式",owned_games_auto_compact_threshold:"自动切换合并图的款数阈值",owned_games_compact_page_size:"简洁图片每页游戏数",owned_games_compact_max_pages:"简洁模式单轮最多页数",owned_games_compact_cover_concurrency:"简洁图片封面并发数",owned_games_max_per_notify:"单轮最多渲染卡片数(详细模式)",owned_games_ignore_appids:"游戏库忽略的AppID"};
const SO=["itad_api_key","itad_api_base","price_currency","price_region","price_compare_regions","font_download_enabled","font_pack_url","font_download_timeout_sec","ssl_ca_file","cache_cover_vertical_hours","cache_cover_horizontal_hours","owned_games_poll_interval","owned_games_include_free","owned_games_daily_budget","owned_games_grace_days","enable_failure_blacklist","steam_api_key","sgdb_api_key","steam_api_base","steam_store_base","sgdb_api_base","fixed_poll_interval","smart_poll_intervals","retry_times","max_group_size","enable_game_start_notify","enable_game_end_notify","enable_network_fluctuation_notify","enable_user_online_notify","enable_user_offline_notify","enable_achievement_poll","enable_steam_style","notify_send_text","notify_send_image","notify_quiet_hours","detailed_poll_log","game_filter_mode","game_filter_ids","rank_push_hour","rank_push_minute","enable_proxy","proxy_url","cache_avatar_hours","cache_avatar_frame_hours","enable_owned_games_notify","owned_games_notify_style","owned_games_auto_compact_threshold","owned_games_compact_page_size","owned_games_compact_max_pages","owned_games_compact_cover_concurrency","owned_games_max_per_notify","owned_games_ignore_appids"];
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
const IK=["font_download_timeout_sec","cache_cover_vertical_hours","cache_cover_horizontal_hours","owned_games_poll_interval","owned_games_daily_budget","owned_games_grace_days","fixed_poll_interval","retry_times","max_group_size","cache_avatar_hours","cache_avatar_frame_hours","rank_push_hour","rank_push_minute","owned_games_auto_compact_threshold","owned_games_compact_page_size","owned_games_compact_max_pages","owned_games_compact_cover_concurrency","owned_games_max_per_notify"];
const SEK=["itad_api_key","steam_api_key","sgdb_api_key"];
async function renderSettings(){
  const data=await API.get("/api/settings");const c=document.getElementById("content");
  let h='<h2 class="page-title">插件设置</h2><div class="card">';
  h+='<button class="btn mb-12" onclick="renderSettings()">重新读取插件配置</button><div class="form-group"><label for="cfg-mapping">监控映射（每行 SteamID64|群号或完整会话，增量添加；删除请到群聊管理）</label><textarea class="form-input" id="cfg-mapping" rows="3">'+escapeHtml((data.steam_group_mapping||[]).join("\n"))+'</textarea></div>';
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
    const rows=document.getElementById("cfg-mapping").value.split("\n").map(x=>x.trim()).filter(Boolean);
    if(JSON.stringify(rows)!==JSON.stringify(data.steam_group_mapping||[]))patch.steam_group_mapping=rows;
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
