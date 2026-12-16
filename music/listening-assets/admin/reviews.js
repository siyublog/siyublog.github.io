"use strict";
const reviewState={kind:"short",page:0,keys:new Set()};
const reviewClock=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
function specialRows(kind){
  if(!state.catalog)return [];
  const intervals=C.nextPlayIntervals(state.prepared);
  const rows=[];
  for(const record of state.prepared){
    const interval=intervals.get(record);
    if(kind==="gap" ? interval.seconds!==null : interval.seconds===null||interval.seconds>=30)continue;
    const track=state.catalog.tracks.get(state.catalog.mapping.get(C.keyOf(record.artist,record.track)));
    const duration=C.getDuration(track,state.durations,record);
    const estimate=C.reviewedEstimate(record,duration,interval,state.playReviews);
    if(!estimate.pending)continue;
    const target=C.durationTargets(track).find(target=>C.normalize(target.album)===C.normalize(record.album));
    rows.push({record,estimate,track:target || track,duration});
  }
  return rows.sort((a,b)=>b.record.timestamp-a.record.timestamp);
}
function confirmPlay(row,action,seconds){
  if(action==="include"&&!C.getDuration(row.track,state.durations))throw new Error("请先补充该曲目的参考曲长。");
  state.playReviews[C.playKey(row.record)]={action,signature:row.estimate.signature,...(seconds?{seconds}:{})};
  refresh();
}
function renderReviews(){
  const kind=reviewState.kind;
  const labels={short:"间隔不足 30 秒",gap:"无可用间隔"};
  $("review-title").textContent=labels[kind]+" · 待确认";
  $("review-note").textContent=kind==="short"?"逐次确认间隔不足 30 秒的播放。确认计入后，仍取间隔、参考曲长及填写的本次时长中较短值。":"最后一条或时间戳相同等记录没有可用间隔。逐次确认使用参考曲长，或填写更短的本次时长。";
  const query=C.normalize($("review-search").value);
  const rows=specialRows(kind).filter(row=>reviewState.keys.has(C.playKey(row.record)) &&
    (!query||C.normalize(row.track.artist+" "+row.track.track).includes(query)));
  const pages=Math.max(1,Math.ceil(rows.length/10));reviewState.page=Math.min(reviewState.page,pages-1);
  const list=$("review-list");list.replaceChildren();
  for(const row of rows.slice(reviewState.page*10,reviewState.page*10+10)){
    const article=document.createElement("article");article.className="review-item";
    article.append(textNode("strong",row.track.track),textNode("small",row.track.artist+" · "+(row.track.album || "未记录专辑")));
    article.append(textNode("p",reviewClock.format(row.record.timestamp)+" · 间隔："+(row.estimate.gap===null?"不可用（"+row.estimate.intervalStatus+"）":row.estimate.gap+" 秒")+" · 参考曲长："+(row.duration?durationLabel(row.duration.seconds):"待补")));
    const controls=document.createElement("form");controls.className="review-controls";
    const input=document.createElement("input");input.type="text";input.autocomplete="off";input.inputMode="decimal";
    input.placeholder="本次时长，可留空";
    input.setAttribute("aria-label",row.track.track+" 本次收听时长");
    const save=textNode("button","确认计入","button small");save.type="submit";
    if(!row.duration){save.disabled=true;input.disabled=true;const fill=textNode("button","先补曲长","button secondary small");fill.type="button";fill.onclick=()=>showManual(row.track.id,row.record.album);controls.append(fill);}
    controls.append(input,save);
    controls.onsubmit=event=>{
      event.preventDefault();const seconds=input.value.trim()?C.parseDuration(input.value):null;
      if(input.value.trim()&&!seconds){$("review-message").textContent="请输入有效秒数或 mm:ss，且时长大于 0。";return;}
      try{
        confirmPlay(row,"include",seconds);
        $("review-message").textContent="已保存确认并更新统计，请保存项目。";
      }catch(error){$("review-message").textContent=error.message;}
    };
    const exclude=textNode("button","本次不计时长","button secondary small");exclude.type="button";
    exclude.onclick=()=>{confirmPlay(row,"exclude");$("review-message").textContent="本次播放保留次数，不计入时长。请保存项目。";};controls.append(exclude);
    article.append(controls);list.append(article);
  }
  if(!rows.length)list.append(textNode("p","当前范围没有此类待确认记录。","empty-row"));
  $("review-page").textContent="共 "+rows.length+" 条 · "+(reviewState.page+1)+" / "+pages+" 页";
  $("review-prev").disabled=reviewState.page===0;$("review-next").disabled=reviewState.page+1>=pages;
}
function openIntervalReview(kind,keys){
  reviewState.kind=kind;reviewState.keys=keys;reviewState.page=0;$("review-search").value="";$("review-message").textContent="";
  renderReviews();if(!$("review-dialog").open)$("review-dialog").showModal();
}
$("close-review").addEventListener("click",()=>$("review-dialog").close());
$("review-search").addEventListener("input",()=>{reviewState.page=0;renderReviews();});
$("review-prev").addEventListener("click",()=>{reviewState.page--;renderReviews();});
$("review-next").addEventListener("click",()=>{reviewState.page++;renderReviews();});
document.addEventListener("archive-render",()=>{if($("review-dialog").open)renderReviews();});
