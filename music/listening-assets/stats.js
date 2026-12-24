"use strict";

(() => {
function mount(root,F) {
const C = ListeningCore;
const P = PeriodCore;
const number = new Intl.NumberFormat("zh-CN");
const overviewNumber = new Intl.NumberFormat("zh-CN",{useGrouping:false});
const dayOf = C.dayFormatter(F.timeZone);
const trajectoryWidth = 7;
const periods = {
  d7:"过去 7 天", d15:"过去 15 天", d30:"过去 30 天", d90:"过去 90 天",
  this:"今年", last:"去年", before:"前年", all:"全部历史", custom:"自定义"
};
const kinds = { artists:"艺术家", albums:"专辑", tracks:"曲目" };
const measures = { plays:"听歌记录", seconds:"听歌时长", listeningDays:"听歌天数" };
const tabs = {
  trajectory:"听歌轨迹", ranking:"听歌排行",
  discoveries:"首次收听", returns:"再次收听", peaks:"反复收听"
};
const params = new URLSearchParams(location.search);
const year = Number(F.today.slice(0,4));
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && Number.isFinite(P.ordinal(value)) && P.dateOf(P.ordinal(value)) === value;
const period = /^\d{4}$/.test(params.get("year") || "") && !params.has("period") ? "custom" : params.get("period");
const state = {
  period: Object.hasOwn(periods, period) ? period : "this",
  from: isDate(params.get("from")) ? params.get("from") : /^\d{4}$/.test(params.get("year") || "") ? params.get("year")+"-01-01" : year+"-01-01",
  to: isDate(params.get("to")) ? params.get("to") : /^\d{4}$/.test(params.get("year") || "") ? params.get("year")+"-12-31" : F.today,
  tab:"trajectory", type:"tracks", metric:"plays", page:0, sample:null, durationUnit:"minutes"
};
if (state.from > state.to) { state.from = year+"-01-01"; state.to = F.today; }

const fmt = value => number.format(value ?? 0);
const qty = (value,unit) => overviewNumber.format(value) + " " + unit;
const durationInHours = () => state.durationUnit === "hours";
const durationLabel = seconds => durationInHours() ?
  fmt(Math.round(seconds / 3600)) + " 小时" : fmt(Math.round(seconds / 60)) + " 分钟";
const date = ordinal => Number.isFinite(ordinal) ? P.dateOf(ordinal) : "—";
const safe = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
})[character]);
const options = (values, selected) => Object.entries(values).map(([value,label]) =>
  `<option value="${safe(value)}" ${String(selected) === value ? "selected" : ""}>${safe(label)}</option>`).join("");

function historyBounds(records) {
  let earliest=Infinity,latest=-Infinity;
  for (const {timestamp} of records) {
    earliest=Math.min(earliest,timestamp);
    latest=Math.max(latest,timestamp);
  }
  return Number.isFinite(earliest) ? {from:dayOf(earliest),to:dayOf(latest)} : null;
}

function range(bounds) {
  if (F.snapshot) return {from:F.snapshot.from,to:F.snapshot.to};
  if (state.period === "custom") return { from:state.from,to:state.to };
  if (state.period === "all") return bounds || {from:F.today,to:F.today};
  if (state.period.startsWith("d")) {
    return { from:date(P.ordinal(F.today) - Number(state.period.slice(1)) + 1),to:F.today };
  }
  const offset = { this:0,last:1,before:2 }[state.period];
  return { from:(year-offset)+"-01-01",to:offset ? (year-offset)+"-12-31" : F.today };
}

function compute() {
  if (F.daily) {
    const settings = {...range(F.daily.bounds),timeZone:F.timeZone};
    return {settings,report:F.daily.aggregate(settings),dataThrough:F.snapshot?.to || F.daily.bounds?.to};
  }
  const saved = F.read().current;
  const deleted = new Set(saved.deletedPlays);
  const active = F.records.filter(record => !deleted.has(C.playKey(record)));
  const prepared = C.applyPlayEdits(C.uniqueRecords(active,true).records,saved.playEdits);
  const catalog = C.buildCatalog(prepared,true,saved.creditLinks);
  const bounds = historyBounds(prepared);
  const settings = { ...range(bounds), timeZone:F.timeZone, timeMethod:"gap", confirmSpecial:true, playReviews:saved.playReviews };
  const report = C.aggregate(prepared,catalog,saved.durations,settings);
  return { prepared,catalog,settings,report,dataThrough:bounds?.to };
}

function render() {
  const data = compute();
  const {settings,report,dataThrough} = data;
  const metrics = [
    ["听歌记录",qty(report.plays,"次")], ["听歌时长",durationLabel(report.seconds)], ["听歌天数",qty(report.activeDays,"天")],
    ["艺术家",qty(report.artists.length,"位")], ["专辑",qty(report.albums.length,"张")], ["曲目",qty(report.tracks.length,"首")]
  ];
  root.innerHTML = `
    <section class="listen-overview">
      ${F.snapshot ? `<div class="listen-snapshot-divider" aria-hidden="true"></div>` : `<header class="listen-bar listen-header">
        <h2>概览</h2>
        <div class="listen-header-meta">
          <span class="listen-muted" data-through>统计截至 ${dataThrough || "—"}</span>
          <a class="listen-manage-link" data-open-manager href="${safe(root.dataset.managerUrl || "/music/manage/")}">管理</a>
        </div>
      </header>`}
      ${F.snapshot ? "" : `<form id="listen-custom" class="listen-period-fields">
        <label>统计时段 <select id="listen-period">${options(periods,state.period)}</select></label>
        <label>开始日期 <input type="date" name="from" value="${settings.from}" required></label>
        <label>结束日期 <input type="date" name="to" value="${settings.to}" required></label>
        <p class="listen-period-status listen-muted" data-date-status role="status" hidden></p>
      </form>`}
      <div class="listen-metrics">${metrics.map(([label,value]) =>
      label === "听歌时长" ?
        `<button id="listen-duration-unit" class="listen-duration-unit" type="button" aria-label="听歌时长 ${value}，切换为${durationInHours()?"分钟":"小时"}">
          <strong class="listen-count">${value}</strong><span class="listen-muted">${label}</span></button>` :
        `<div><strong class="listen-count">${value}</strong><span class="listen-muted">${label}</span></div>`).join("")}</div>
    </section>
    <div class="listen-tabs${state.tab==="trajectory"?"":" listen-tabs--above-table"}" role="group" aria-label="听歌统计栏目">${Object.entries(tabs).map(([key,label]) =>
      `<button type="button" data-tab="${key}" aria-pressed="${key===state.tab}">${label}</button>`).join("")}</div>
    <section class="listen-panel listen-results" aria-label="${tabs[state.tab]}"></section>
    <dialog class="listen-name-dialog" id="listen-name-dialog" aria-label="名称全称">
      <p></p><form method="dialog"><button>关闭</button></form>
    </dialog>`;

  renderResults(root.querySelector(".listen-panel"),data);
  fitOverviewNumbers();
}

function fitOverviewNumbers() {
  const metrics = root.querySelector(".listen-metrics");
  if (!metrics) return;
  metrics.style.removeProperty("--listen-count-size");
  let scale = 1;
  for (const count of metrics.querySelectorAll(".listen-count")) {
    if (count.clientWidth > 0) scale = Math.min(scale, count.clientWidth / count.scrollWidth);
  }
  if (scale < 1) metrics.style.setProperty("--listen-count-size", (Math.floor(22 * scale * 10) / 10) + "px");
}

if (typeof ResizeObserver !== "undefined") {
  let previousWidth = 0;
  new ResizeObserver(entries => {
    const width = entries[0].contentRect.width;
    if (width === previousWidth) return;
    previousWidth = width;
    fitOverviewNumbers();
  }).observe(root);
}
document.fonts?.ready.then(fitOverviewNumbers);

function headerSelect(field,label,items,value) {
  return `<span class="listen-table-control"><select data-table-field="${field}" aria-label="${label}">${options(items,value)}</select></span>`;
}

function sampleProgress(value,max) {
  return max > 0 ? Math.max(0,Math.min(100,Number(value)/max*100)) : 0;
}

function renderResults(panel,{prepared,catalog,settings,report}) {
  if (state.tab === "ranking") {
    const ranked = [...report[state.type]].sort((a,b) => b[state.metric]-a[state.metric] || a.name.localeCompare(b.name));
    renderRows(panel,ranked,[headerSelect("type","统计对象",kinds,state.type),headerSelect("metric","排行指标",measures,state.metric)],row =>
      [nameCell(row),state.metric==="seconds"?durationLabel(row.seconds):fmt(row[state.metric])],[1]);
    return;
  }
  const kind = state.tab === "trajectory" ? state.type : "tracks";
  const history = F.daily ? F.daily.history(kind) : P.indexHistory(prepared,catalog,F.timeZone,kind);
  const result = P.analyze(history,
    { ...settings,width:trajectoryWidth,returnGapDays:30,limitToPeriod:true,fullWindow:true });
  if (state.tab === "trajectory") {
    const {windows} = result;
    const index = Math.min(state.sample ?? windows.length-1,windows.length-1);
    const sample = windows[index];
    panel.innerHTML = sample ? `<canvas width="900" height="150" role="img" aria-label="每三天取样的 7 天听歌轨迹"></canvas>
      <label class="listen-muted" for="listen-sample">取样日期</label><input type="range" id="listen-sample" min="0" max="${windows.length-1}" value="${index}" style="--listen-range-progress:${sampleProgress(index,windows.length-1)}%">
      <p class="listen-muted" data-sample-range>${date(sample.start)} 至 ${date(sample.end)}</p>` : "";
    if (sample) drawChart(panel.querySelector("canvas"),windows.map(window =>
      window.ranking.reduce((sum,row)=>sum+row.plays,0)),index);
    renderRows(panel,sample?.ranking || [],[headerSelect("type","统计对象",kinds,state.type),"播放次数"],row => [nameCell(row),fmt(row.plays)],[1]);
    return;
  }
  if (state.tab === "discoveries") {
    renderRows(panel,result.discoveries,["曲目","首次收听日期","前 30 天"],row =>
      [nameCell(row),date(row.first),fmt(row.initial)],[2]);
  } else if (state.tab === "returns") {
    renderRows(panel,result.returns,["曲目","再次收听日期","间隔（天）","后 30 天"],row =>
      [nameCell(row),date(row.returned),fmt(row.gap),fmt(row.plays)],[2,3]);
  } else {
    renderRows(panel,result.peaks,["曲目","15 天窗口"],row =>
      [nameCell(row),date(row.start)+" · "+fmt(row.plays)+"次"+(row.observed<15?" <small>未满 15 天</small>":"")],[1]);
  }
}

function nameCell(row) {
  const name = row.name || row.track || row.artist || "Various";
  const credit = row.artist && row.artist !== name ? " · "+row.artist : "";
  const fullName = safe(name+credit);
  return `<button type="button" class="listen-name-line" data-listen-full-name="${fullName}" title="${fullName}" aria-label="查看全名：${fullName}">
    <span class="listen-name-label"><span class="listen-track">${safe(name)}</span>${credit?`<span class="listen-muted listen-artist-credit">${safe(credit)}</span>`:""}</span>
  </button>`;
}

function renderRows(panel, rows, headings, cells, numeric) {
  const hasControls = ["trajectory","ranking"].includes(state.tab);
  if (!rows.length && !hasControls) {
    panel.insertAdjacentHTML("beforeend",'<p class="listen-muted" role="status">这个时段没有符合条件的记录。</p>');
    return;
  }
  const pages = Math.max(1,Math.ceil(rows.length/20));
  const page = Math.min(state.page,pages-1);
  const start = page*20;
  const slice = rows.slice(start,start+20);
  const alignment = index => numeric.includes(index) ? ' class="listen-numeric"' : "";
  const body = slice.length ? slice.map((row,index) => `<tr><td class="listen-numeric">${start+index+1}</td>${cells(row).map((cell,index) => `<td${index===0?' class="listen-name-cell"':alignment(index)}>${cell}</td>`).join("")}</tr>`).join("") :
    `<tr><td colspan="${headings.length+1}" class="listen-muted">这个时段没有符合条件的记录。</td></tr>`;
  panel.insertAdjacentHTML("beforeend",`
    <div class="listen-scroll"><table><thead><tr><th scope="col" class="listen-numeric">#</th>${headings.map((heading,index) => `<th scope="col"${alignment(index)}>${heading}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody></table></div>${pages>1 ?
    `<label>页码 <select id="listen-page">${options(Object.fromEntries(Array.from({length:pages},(_,index)=>[index,index+1])),page)}</select> / ${pages}</label>` : ""}`);
}

function drawChart(canvas,values,chosen) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const max = Math.max(1,...values);
  const x = index => values.length===1 ? canvas.width/2 : 16+index*(canvas.width-32)/Math.max(1,values.length-1);
  const y = value => 132-value*112/max;
  const color = getComputedStyle(root).getPropertyValue("--link-hover-color").trim() || "#27829b";
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  values.forEach((value,index)=>index?ctx.lineTo(x(index),y(value)):ctx.moveTo(x(index),y(value)));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x(chosen),y(values[chosen]),5,0,2*Math.PI);
  ctx.fill();
}

function rememberPeriod() {
  if (location.protocol === "file:") return;
  const url = new URL(location.href);
  for (const key of ["year","from","to"]) url.searchParams.delete(key);
  url.searchParams.set("period",state.period);
  if (state.period === "custom") {
    url.searchParams.set("from",state.from);
    url.searchParams.set("to",state.to);
  }
  history.replaceState(null,"",url);
}

root.addEventListener("input",event => {
  if (event.target.id !== "listen-sample") return;
  const slider = event.target;
  slider.style.setProperty("--listen-range-progress",sampleProgress(slider.value,Number(slider.max))+"%");
});
root.addEventListener("change",event => {
  const { id,value,name } = event.target;
  if (event.target.matches("#listen-custom input[type=date]")) {
    applyDates(event.target.form,name);
    return;
  }
  const tableField = event.target.dataset.tableField;
  const field = tableField || { "listen-period":"period","listen-page":"page","listen-sample":"sample" }[id];
  if (!field) return;
  if (field === "period") {
    if (value === "custom") {
      const dates = new FormData(event.target.form);
      const from=dates.get("from"),to=dates.get("to");
      if (isDate(from) && isDate(to) && from<=to) Object.assign(state,{from,to});
    }
    state.period = value;
    rememberPeriod();
  } else state[field] = ["page","sample"].includes(field) ? Number(value) : value;
  if (field !== "page") state.page=0;
  if (["period","type"].includes(field)) state.sample=null;
  render();
  const control = tableField ? `[data-table-field="${tableField}"]` : "#"+id;
  root.querySelector(control)?.focus({preventScroll:true});
});
root.addEventListener("click",event => {
  const fullName = event.target.closest("[data-listen-full-name]");
  if (fullName) {
    const dialog = root.querySelector("#listen-name-dialog");
    dialog.querySelector("p").textContent = fullName.dataset.listenFullName;
    dialog.showModal();
    return;
  }
  const duration = event.target.closest("#listen-duration-unit");
  if (duration) {
    state.durationUnit = durationInHours() ? "minutes" : "hours";
    render();
    root.querySelector("#listen-duration-unit").focus({preventScroll:true});
    return;
  }
  const button = event.target.closest("[data-tab]");
  if (!button) return;
  state.tab=button.dataset.tab;
  state.page=0;
  render();
  root.querySelector(`[data-tab="${state.tab}"]`)?.focus({preventScroll:true});
});
function applyDates(form,focusName) {
  const fields = new FormData(form);
  const from = fields.get("from"),to = fields.get("to");
  form.querySelector("#listen-period").value="custom";
  if (!isDate(from) || !isDate(to) || from > to) {
    const status = form.querySelector("[data-date-status]");
    status.hidden=false;
    status.textContent="请填写有效的日期，开始日期不能晚于结束日期。";
    return;
  }
  Object.assign(state,{period:"custom",from,to,page:0,sample:null});
  rememberPeriod();
  render();
  if (focusName) root.querySelector(`#listen-custom [name="${focusName}"]`)?.focus({preventScroll:true});
}
root.addEventListener("submit",event => {
  if (event.target.id !== "listen-custom") return;
  event.preventDefault();
  applyDates(event.target);
});
if (!F.snapshot) {
  window.addEventListener("storage",event=>{ if (event.key===F.storageKey) render(); });
  root.addEventListener("listening-fixture-change",render);
}
render();

}
globalThis.ListeningStats = {mount};
})();
