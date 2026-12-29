"use strict";
const P=PeriodCore;
const periodState={histories:new Map(),records:null,catalog:null,result:null,view:"discoveries",offset:0,rankPage:0,rankWindow:null,section:"trajectory",kinds:{discoveries:"tracks",returns:"tracks",peaks:"tracks"}};
const discoveryTabs = document.querySelectorAll("[data-discovery-kind]");
function periodSettings(){return {width:$("period-width").value,kind:$("period-kind").value,gap:90};}
function historyFor(kind){
  if(periodState.records!==state.prepared||periodState.catalog!==state.catalog){periodState.histories.clear();periodState.records=state.prepared;periodState.catalog=state.catalog;}
  if(!periodState.histories.has(kind))periodState.histories.set(kind,P.indexHistory(state.prepared,state.catalog,"Asia/Shanghai",kind));
  return periodState.histories.get(kind);
}
function showSection(name,toggle=false){
  if(toggle&&periodState.section===name)name=null;
  periodState.section=name;
  if(name!=="ranking")closeRankingTracks();
  $("trajectory-panel").hidden=name!=="trajectory";$("ranking-panel").hidden=name!=="ranking";
  $("discovery-panel").hidden=!["discoveries","returns","peaks"].includes(name);
  document.querySelectorAll("[data-section]").forEach(button=>button.setAttribute("aria-expanded",String(button.dataset.section===name)));
  if (["discoveries","returns","peaks"].includes(name)) {
    periodState.view = name;
    periodState.offset = 0;
    $("discovery-panel").setAttribute("aria-label", {discoveries:"首次收听",returns:"再次收听",peaks:"反复收听"}[name]);
    $("discovery-search").value = "";
    renderDiscoveryTable();
  }
  if(name==="trajectory"&&state.catalog)renderPeriodChart();
  if (name === "ranking") fitRankingText();
}
function refreshPeriods(){
  if(!state.catalog)return;
  const previousEnd=periodState.result?.windows[Number($("period-slider").value)]?.end;
  periodState.result=P.analyze(historyFor($("period-kind").value),{...settings(),...periodSettings()});
  const windows=periodState.result.windows;$("period-slider").max=Math.max(0,windows.length-1);
  let index=windows.findIndex(window=>window.end===previousEnd);if(index<0)index=Math.max(0,windows.length-1);
  $("period-slider").value=index;$("period-slider").disabled=!windows.length;periodState.offset=0;
  renderPeriodChart();renderPeriodWindow();renderDiscoveryTable();
}
const colors=["#2685b3","#546d92","#536f7e","#c4986e","#6d8f9f"];
function renderPeriodChart(){
  const windows=periodState.result?.windows||[],container=$("period-chart");container.replaceChildren();$("period-legend").replaceChildren();
  if(!windows.length){container.append(textNode("p","当前范围没有播放记录。","table-note"));return;}
  const totals=new Map();for(const window of windows)for(const row of window.ranking)totals.set(row.id,{...row,score:(totals.get(row.id)?.score||0)+row.plays});
  const chosen=[...totals.values()].sort((a,b)=>b.score-a.score).slice(0,5);
  const max=Math.max(1,...windows.flatMap(window=>chosen.map(row=>window.ranking.find(item=>item.id===row.id)?.plays||0)));
  const canvas=document.createElement("canvas");canvas.width=1100;canvas.height=245;canvas.style.width="100%";canvas.style.height="auto";
  canvas.setAttribute("role","img");canvas.setAttribute("aria-label","滚动收听轨迹，各曲线名称见下方图例。");
  const ctx=canvas.getContext("2d"),pad=40,w=1020,h=175;if(!ctx)return;
  ctx.font="13px system-ui";ctx.lineWidth=1;ctx.textAlign="right";
  for(let i=0;i<=4;i++){const y=15+h-h*i/4;ctx.strokeStyle="#e5e9ec";ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(pad+w,y);ctx.stroke();ctx.fillStyle="#7b838b";ctx.fillText(String(Math.round(max*i/4)),pad-8,y+4);}
  chosen.forEach((row,i)=>{ctx.strokeStyle=colors[i];ctx.lineWidth=2.4;ctx.beginPath();windows.forEach((window,j)=>{const value=window.ranking.find(item=>item.id===row.id)?.plays||0;const x=pad+(windows.length===1?w/2:w*j/(windows.length-1)),y=15+h-h*value/max;if(j===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();const legend=textNode("span",row.name+(row.artist?" · "+row.artist:""),"period-legend-item");legend.style.borderColor=colors[i];$("period-legend").append(legend);});
  ctx.fillStyle="#7b838b";ctx.textAlign="left";ctx.fillText(P.dateOf(windows[0].end),pad,220);ctx.textAlign="right";ctx.fillText(P.dateOf(windows.at(-1).end),pad+w,220);container.append(canvas);
}
function renderPeriodWindow(){
  const window=periodState.result?.windows[Number($("period-slider").value)];
  const key=window ? [window.start,window.end,$("period-kind").value,$("period-width").value].join(":") : "";
  if(periodState.rankWindow!==key){periodState.rankPage=0;periodState.rankWindow=key;}
  const rows = window?.ranking ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / sectionPageSize));
  periodState.rankPage=Math.min(periodState.rankPage,pages-1);
  $("period-rank-count").textContent="共 "+format.format(rows.length)+" 项";
  renderSectionPager("period",periodState.rankPage,pages);
  $("period-rank-prev").disabled=periodState.rankPage===0;
  $("period-rank-next").disabled=periodState.rankPage+1>=pages;
  $("period-top").replaceChildren();$("period-top-second").replaceChildren();
  $("period-window-label").textContent=window?P.dateOf(window.start)+" 至 "+P.dateOf(window.end):"无记录";
  $("period-window-note").textContent=window?"截至所选日期向前 "+$("period-width").value+" 天，每 3 天采样；窗口可使用统计起点之前的已导入历史。":"";
  const start = periodState.rankPage * sectionPageSize;
  const pageRows = rows.slice(start, start + sectionPageSize);
  $("period-top-second").closest(".ranking-second").hidden = pageRows.length <= sectionColumnSize;
  for (const [index, row] of pageRows.entries()) {
    const item = document.createElement("tr");
    const name = textNode("td", "", "name-cell");
    name.append(textNode("strong", row.name));
    if (row.artist) name.append(textNode("small", row.artist));
    item.append(textNode("td", String(start + index + 1).padStart(2, "0"), "section-rank"),
      name, textNode("td", format.format(row.plays) + " 次", "numeric play-number"));
    $(index < sectionColumnSize ? "period-top" : "period-top-second").append(item);
  }
  if (!pageRows.length) {
    const item = document.createElement("tr");
    const cell = textNode("td", "这个窗口没有播放记录。", "empty-row");
    cell.colSpan = 3;
    item.append(cell);
    $("period-top").append(item);
  }
}
function discoveryResult(){
  if(!state.catalog)return {discoveries:[],returns:[],peaks:[]};
  const kind = periodState.kinds[periodState.view];
  return P.analyze(historyFor(kind), {...settings(),kind,width:30,gap:90});
}
function discoveryRows(){const query=C.normalize($("discovery-search").value);return discoveryResult()[periodState.view].filter(row=>!query||C.normalize(row.name+" "+row.artist).includes(query));}
function discoveryValues(row) {
  const playCount = (value, observed, width) => ({ value, note: observed < width ? `已观察 ${observed} 天` : "" });
  if (periodState.view === "discoveries") return [P.dateOf(row.first), row.initial + (row.observed < 30 ? "（观察 " + row.observed + " 天）" : ""), row.active, row.follow];
  if (periodState.view === "returns") return [P.dateOf(row.returned), row.gap + " 天", playCount(row.plays, row.observed, 30)];
  return [P.dateOf(row.start), playCount(row.plays, row.observed, 15),
    P.dateOf(row.peak30.start), playCount(row.peak30.plays, row.peak30.observed, 30)];
}
function renderDiscoveryTable(){
  for (const button of discoveryTabs) {
    button.setAttribute("aria-selected", String(button.dataset.discoveryKind === periodState.kinds[periodState.view]));
  }
  const heads=periodState.view==="discoveries"?["#","名称 / 艺术家","首次记录","首 30 天播放","活跃天数","30 天后播放"]:periodState.view==="returns"?["#","名称 / 艺术家","再听日期","此前无记录","随后 30 天播放"]:["#","名称 / 艺术家","15 天开始日期","15 天播放","30 天开始日期","30 天播放"];
  const header = document.createElement("tr");
  heads.forEach((head, index) => header.append(textNode("th", head, index > 1 ? "numeric" : "")));
  $("discovery-head").replaceChildren(header);
  $("discovery-head-second").replaceChildren(header.cloneNode(true));
  const rows = discoveryRows();
  const pages = Math.max(1, Math.ceil(rows.length / sectionPageSize));
  periodState.offset = Math.min(periodState.offset, pages - 1);
  const start = periodState.offset * sectionPageSize;
  const pageRows = rows.slice(start, start + sectionPageSize);
  $("discovery-body").replaceChildren();$("discovery-body-second").replaceChildren();
  $("discovery-body-second").closest(".ranking-second").hidden = pageRows.length <= sectionColumnSize;
  for (const [index, row] of pageRows.entries()) {
    const line = document.createElement("tr");
    line.append(textNode("td", String(start + index + 1).padStart(2, "0"), "section-rank"));
    const name = textNode("td", "", "name-cell");
    name.append(textNode("strong", row.name));
    if (row.artist) name.append(textNode("small", row.artist));
    line.append(name);
    for (const value of discoveryValues(row)) {
      const annotated = typeof value === "object";
      const cell = textNode("td", String(annotated ? value.value : value), "numeric");
      if (annotated && value.note) cell.append(textNode("small", value.note, "observation-note"));
      line.append(cell);
    }
    $(index < sectionColumnSize ? "discovery-body" : "discovery-body-second").append(line);
  }
  if(!rows.length){const line=document.createElement("tr"),cell=textNode("td","当前范围没有符合的记录。","empty-row");cell.colSpan=heads.length;line.append(cell);$("discovery-body").append(line);}
  $("discovery-count").textContent="共 "+format.format(rows.length)+" 条";
  renderSectionPager("discovery",periodState.offset,pages);
  $("discovery-prev").disabled=periodState.offset===0;$("discovery-next").disabled=periodState.offset+1>=pages;
  $("discovery-description").textContent=periodState.view==="discoveries"?"以全部已导入历史判断首次出现，按首次出现后 30 天的播放次数排序。观察截止统计结束日期。":periodState.view==="returns"?"以完整历史判断：至少 90 个完整日无记录后再次收听，按随后 30 天播放次数排序；每个条目取播放最多的一次。":"在统计范围内分别找出播放最多的 15 天和 30 天窗口。按 15 天播放次数排名，同次数时优先显示较早的窗口。";
}
document.addEventListener("archive-render",refreshPeriods);
document.querySelectorAll("[data-section]").forEach(button=>button.addEventListener("click",()=>showSection(button.dataset.section,true)));
["period-width","period-kind"].forEach(id=>$(id).addEventListener("change",refreshPeriods));
$("period-slider").addEventListener("input",renderPeriodWindow);
$("period-back").addEventListener("click",()=>{$("period-slider").value=Math.max(0,Number($("period-slider").value)-1);renderPeriodWindow();});
$("period-forward").addEventListener("click",()=>{$("period-slider").value=Math.min(Number($("period-slider").max),Number($("period-slider").value)+1);renderPeriodWindow();});
discoveryTabs.forEach(button => button.addEventListener("click", () => {
  periodState.kinds[periodState.view] = button.dataset.discoveryKind;
  periodState.offset = 0;
  renderDiscoveryTable();
}));
$("discovery-search").addEventListener("input",()=>{periodState.offset=0;renderDiscoveryTable();});
$("discovery-prev").addEventListener("click",()=>{periodState.offset--;renderDiscoveryTable();});
$("discovery-next").addEventListener("click",()=>{periodState.offset++;renderDiscoveryTable();});
bindSectionPager("discovery",page=>{periodState.offset=page;renderDiscoveryTable();});
$("export-periods").addEventListener("click",()=>{const rows=periodState.result.windows.flatMap(window=>window.ranking.slice(0,10).map((row,i)=>[P.dateOf(window.start),P.dateOf(window.end),i+1,row.name,row.artist,row.plays]));download("lastfm-rolling-top10.csv",C.toCSV(["开始日期","结束日期","排名","名称","艺术家","播放次数"],rows));});


$("period-rank-prev").addEventListener("click",()=>{periodState.rankPage--;renderPeriodWindow();});
$("period-rank-next").addEventListener("click",()=>{periodState.rankPage++;renderPeriodWindow();});
bindSectionPager("period",page=>{periodState.rankPage=page;renderPeriodWindow();});
