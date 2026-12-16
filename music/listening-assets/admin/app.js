"use strict";
const C = ListeningCore;
const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const sectionColumnSize = 10;
const sectionPageSize = sectionColumnSize * 2;
const state = {
  records: [], durations: {}, lastfm: LastfmCore.readMetadata(), catalog: null, report: null, prepared: [],
  filename: "", rejected: [], duplicates: 0, tab: "tracks", page: 0,
  playReviews: {}, creditLinks: [], hiddenCreditReviews: new Map(), playEdits: {}, deletedPlays: new Set(), running: false, stop: false, manualId: null, manualTarget: null, busy: false
};

function tell(message, error = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
  $("notice").hidden = !message;
}

function settings() {
 return {from:$("from-date").value,to:$("to-date").value,timeZone:"Asia/Shanghai",
 mergeCredits:true,deduplicate:true,
 periods:periodSettings(),timeMethod:"gap",gapWithoutDuration:false,confirmSpecial:true};
}

function textNode(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function durationLabel(seconds) {
  const rounded = Math.round(seconds);
  return Math.floor(rounded / 60) + ":" + String(rounded % 60).padStart(2, "0");
}

function download(filename, content, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function bounds() {
  const dayOf = C.dayFormatter(settings().timeZone);
  const days = state.records.map(record => dayOf(record.timestamp)).sort();
  return [days[0], days[days.length - 1]];
}

function fillPresets() {
  const previous = $("preset").value;
  $("preset").replaceChildren(new Option("全部历史", "all"));
  const [from, to] = bounds();
  const newest = Number(to.slice(0, 4)), earliest = Number(from.slice(0, 4));
  for (let year = newest; year >= earliest; year--) $("preset").add(new Option(year + " 年", String(year)));
  $("preset").add(new Option("自定义日期", "custom"));
  if ([...$("preset").options].some(option => option.value === previous)) $("preset").value = previous;
}

function choosePreset(value) {
  $("preset").value = value;
  const [earliest, latest] = bounds();
  if (value === "all") { $("from-date").value = earliest; $("to-date").value = latest; }
  else if (/^\d{4}$/.test(value)) { $("from-date").value = value + "-01-01"; $("to-date").value = value + "-12-31"; }
  refresh();
}

function rebuild() {
  const active = state.deletedPlays.size
    ? state.records.filter(record=>!state.deletedPlays.has(C.playKey(record)))
    : state.records;
  const unique = C.uniqueRecords(active, true);
  state.prepared = C.applyPlayEdits(unique.records, state.playEdits);
  state.duplicates = unique.duplicates;
  state.catalog = C.buildCatalog(state.prepared, true, state.creditLinks);
  renderRecentTrack();
  refresh();
}

function renderRecentTrack() {
  const end = Date.parse(state.lastfm.lastSyncAt);
  const start = end - 30 * 24 * 60 * 60 * 1000;
  const counts = new Map();
  let winner;
  if (Number.isFinite(end)) {
    for (const record of state.prepared) {
      if (record.timestamp <= start || record.timestamp > end) continue;
      const id = state.catalog.mapping.get(C.keyOf(record.artist, record.track));
      if (!id) continue;
      const entry = counts.get(id) ?? { id, plays: 0, latest: 0 };
      entry.plays++;
      entry.latest = Math.max(entry.latest, record.timestamp);
      counts.set(id, entry);
      if (!winner || entry.plays > winner.plays ||
          (entry.plays === winner.plays && entry.latest > winner.latest)) winner = entry;
    }
  }
  const track = winner && state.catalog.tracks.get(winner.id);
  $("recent-track-name").textContent = track?.track ?? "";
  $("recent-track-artist").textContent = track?.artist ?? "";
  $("recent-track-artist").hidden = !track?.artist;
  $("recent-track").hidden = !track;
}

function refresh() {
  if (!state.catalog) return;
  const options = settings();
  if (options.from && options.to && options.from > options.to) {
    tell("开始日期需要早于或等于结束日期。", true);
    return;
  }
  state.report = C.aggregate(state.prepared, state.catalog, state.durations, {...options, playReviews:state.playReviews});
  state.page = 0;
  render();
}

function render() {
  const report = state.report;
  if (!report) return;
  document.body.classList.add("loaded");
  $("workspace").hidden = false; $("welcome-panel").hidden = true;
  $("save-project").disabled = state.busy;
  $("file-name").textContent = state.lastfm.user ? "Last.fm · " + state.lastfm.user : state.filename;
  $("range-label").textContent = ($("from-date").value || "最早") + " 至 " + ($("to-date").value || "最新");
  $("metric-plays").textContent = format.format(report.plays);
  $("metric-days").textContent = format.format(report.activeDays);
  $("metric-artists").textContent = format.format(report.artists.length);
  $("metric-tracks").textContent = format.format(report.tracks.length);
  $("metric-albums").textContent = format.format(report.albums.length);
  $("metric-minutes").textContent = format.format(Math.round(report.seconds / 60));
  const pending = [...report.estimates.values()].filter(estimate=>estimate.pending &&
    !(estimate.intervalStatus === "最后一条记录" && estimate.reasons.length === 1 && estimate.reasons[0] === "gap")).length;
  const badge = $("pending-review-count");
  badge.textContent = pending ? `待确认 ${format.format(pending)} 条` : "";
  badge.hidden = !pending;
  renderTable();
  document.dispatchEvent(new Event("archive-render"));
}

function rankingArtist(row) {
  return row.artist || (state.tab === "albums" ? "Various Artists" : "");
}

function tableRows() {
  if (!state.report) return [];
  let rows = state.report[state.tab];
  const query = C.normalize($("search").value);
  rows = rows.filter(row => !query || C.normalize([row.name, rankingArtist(row), ...row.albumNames].join(" ")).includes(query));
  const sort = "plays";
  return rows.slice().sort((a, b) => sort === "name" ? a.name.localeCompare(b.name, "zh-CN") :
    b[sort] - a[sort] || b.plays - a.plays || a.name.localeCompare(b.name, "zh-CN"));
}

function renderSectionPager(prefix,page,pages) {
  const input = $(prefix + "-page-input");
  input.value = String(page + 1);
  input.defaultValue = input.value;
  input.max = String(pages);
  input.disabled = pages === 1;
  $(prefix + "-page-total").textContent = "/ " + pages;
}

function bindSectionPager(prefix,jump) {
  $(prefix + "-page-form").addEventListener("submit",event=>{
    event.preventDefault();
    const input = $(prefix + "-page-input");
    const page = Number(input.value);
    if (!input.value || !Number.isSafeInteger(page)) {
      input.value = input.defaultValue;
      return;
    }
    jump(Math.min(Number(input.max),Math.max(1,page)) - 1);
  });
}

function showRankingTracks(row,button) {
  const popover = $("ranking-tracks-popover");
  const list = $("ranking-tracks-list");
  $("ranking-tracks-title").textContent = row.name;
  list.replaceChildren();
  const tracks = [...row.trackIds].map(id=>state.catalog.tracks.get(id))
    .sort((a,b)=>a.track.localeCompare(b.track,"zh-CN") || a.artist.localeCompare(b.artist,"zh-CN"));
  for (const track of tracks) {
    const item = textNode("li",track.track || "未记录曲名");
    if (track.artist) item.append(textNode("small",track.artist));
    list.append(item);
  }
  list.scrollTop = 0;
  popover.showPopover({source:button});
  const anchor = button.getBoundingClientRect();
  const left = Math.max(8,Math.min(anchor.right - popover.offsetWidth,window.innerWidth - popover.offsetWidth - 8));
  const below = anchor.bottom + 6;
  const top = below + popover.offsetHeight <= window.innerHeight - 8 ? below : anchor.top - popover.offsetHeight - 6;
  popover.style.left = left + "px";
  popover.style.top = Math.max(8,Math.min(top,window.innerHeight - popover.offsetHeight - 8)) + "px";
}

function closeRankingTracks() {
  $("ranking-tracks-popover").hidePopover?.();
}

function rankingText(tag, value) {
  const line = textNode(tag, "", "ranking-fit");
  line.append(textNode("span", value));
  return line;
}

function fitRankingText() {
  const panel = $("ranking-panel");
  if (panel.hidden) return;
  const lines = Array.from(panel.querySelectorAll(".ranking-fit"));
  for (const line of lines) line.firstElementChild.style.fontSize = "";
  const sizes = lines.map(line => {
    const style = getComputedStyle(line);
    if (style.whiteSpace !== "nowrap") return "";
    const text = line.firstElementChild;
    const available = line.clientWidth;
    const needed = text.getBoundingClientRect().width;
    if (!available || needed <= available) return "";
    const normal = parseFloat(style.fontSize);
    const size = Math.floor(normal * (available - 1) / needed * 4) / 4;
    return Math.max(normal - 1, size) + "px";
  });
  lines.forEach((line, index) => { line.firstElementChild.style.fontSize = sizes[index]; });
  for (const line of lines) {
    line.title = line.scrollWidth > line.clientWidth ? line.textContent : "";
  }
}

function renderTable() {
  if (!state.report) return;
  closeRankingTracks();
  const trackMode = state.tab === "tracks";
  const rows = tableRows();
  const pages = Math.max(1, Math.ceil(rows.length / sectionPageSize));
  state.page = Math.min(state.page, pages - 1);
  const labels = ["#", trackMode ? "曲目 / 艺术家" : state.tab === "albums" ? "专辑 / 艺术家" : "艺术家",
    trackMode ? "专辑" : "曲目数", "听歌记录", "听歌时长", "听歌天数"];
  $("ranking-head").replaceChildren();
  const header = document.createElement("tr");
  labels.forEach((label, i) => header.append(textNode("th", label, i > 2 || (i === 2 && !trackMode) ? "numeric" : "")));
  $("ranking-head").append(header);
  $("ranking-head-second").replaceChildren(header.cloneNode(true));
  $("ranking-body").replaceChildren();
  $("ranking-body-second").replaceChildren();
  const start = state.page * sectionPageSize;
  const slice = rows.slice(start, start + sectionPageSize);
  for (const [index, row] of slice.entries()) {
    const tr = document.createElement("tr");
    const rank = start + index + 1;
    tr.append(textNode("td", String(rank).padStart(2, "0"), "section-rank"));
    const name = textNode("td", "", "name-cell");
    name.append(rankingText("strong", row.name));
    if (state.tab !== "artists") name.append(rankingText("small", rankingArtist(row)));
    if (trackMode && row.aliases?.length > 1) {
      name.title = "已合并署名\n" + row.aliases.map(alias => alias.artist).join("\n");
    }
    tr.append(name);
    const detail = textNode("td", "", trackMode ? "album-cell" : "numeric");
    if (trackMode) {
      detail.append(rankingText("span", row.albumNames.join(" ｜ ") || "未记录专辑"));
    } else {
      const button = textNode("button",format.format(row.tracks),"text-button ranking-track-count");
      button.type = "button";
      button.setAttribute("aria-label",`查看《${row.name}》的 ${format.format(row.tracks)} 首曲目`);
      button.setAttribute("aria-controls","ranking-tracks-popover");
      button.addEventListener("click",()=>showRankingTracks(row,button));
      detail.append(button);
    }
    tr.append(detail);
    tr.append(textNode("td", format.format(row.plays) + " 次", "numeric play-number"));
    tr.append(textNode("td", row.estimatedPlays ? format.format(Math.round(row.seconds / 60)) + " 分钟" : "—", "numeric minutes"));
    tr.append(textNode("td", format.format(row.listeningDays) + " 天", "numeric"));
    const target = index < sectionColumnSize ? "ranking-body" : "ranking-body-second";
    $(target).append(tr);
  }
  $("ranking-body-second").closest(".ranking-second").hidden = slice.length <= sectionColumnSize;
  if (!slice.length) {
    const row = document.createElement("tr");
    const cell = textNode("td", "没有符合条件的记录。", "empty-row");
    cell.colSpan = labels.length; row.append(cell); $("ranking-body").append(row);
  }
  $("result-count").textContent = "共 " + format.format(rows.length) + " 个条目";
  renderSectionPager("ranking",state.page,pages);
  $("previous").disabled = state.page === 0; $("next").disabled = state.page >= pages - 1;
  const note = state.tab === "artists" ?
    "联合署名下的每位艺术家各记一次播放，并各自计入这次收听时长。" : state.tab === "albums" ?
    "同名专辑计为一张。没有专辑名的 " + format.format(state.report.missingAlbums) + " 条记录未计入专辑排行。" :
    "收听分钟数固定取播放间隔与参考曲长较短值，待确认的特殊播放暂不计入。";
  $("table-note").textContent = "按播放次数排列。 " + note;
  fitRankingText();
}

function switchTab(tab) {
  state.tab = tab; state.page = 0;
  document.querySelectorAll("[data-tab]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.tab === tab)));
  renderTable();
}

function exportDetail() {
  const rows = state.report.filtered.map(record => {
    const track = state.catalog.tracks.get(state.catalog.mapping.get(C.keyOf(record.artist, record.track)));
    const duration = C.getDuration(track, state.durations, record);
    return [record.artist, record.album, record.track, record.timestamp, new Date(record.timestamp).toISOString(),
      track.artist, track.track, duration?.seconds ?? "", duration?.source ?? "",
      state.report.estimates.get(record)?.gap ?? "",
      state.report.estimates.get(record)?.seconds ?? "",
      state.report.estimates.get(record)?.source ?? "",
      state.report.estimates.get(record)?.intervalStatus ?? "",
      settings().timeMethod];
  });
  download("lastfm-filtered-plays.csv", C.toCSV(["Artist", "Album", "Track", "Timestamp_ms", "Date_UTC", "整理后艺术家", "整理后曲名", "duration_seconds", "时长来源", "下一首间隔秒", "估算播放秒", "估算依据", "间隔状态", "计算模式"], rows));
}

function saveProject() { return ProjectFiles.save(); }

async function loadProject(file) {
  if (state.running || state.busy) return tell("请先停止时长查询或等待导入结束，再载入项目。", true);
  state.busy = true;
  try {
    const project = JSON.parse(await file.text());
    if (project.format !== "listening-archive" || project.version !== 1 || !Array.isArray(project.records) || !project.records.length) throw new Error("这不是支持的听歌档案项目文件。");
    const records = project.records.map(record => {
      if (!record || (record.artist != null && typeof record.artist !== "string") ||
        (record.track != null && typeof record.track !== "string") || !Number.isFinite(record.timestamp) ||
        record.timestamp < 0 || record.timestamp > 8.64e15) throw new Error("项目中的播放记录不完整。");
      return { artist: record.artist ?? "", track: record.track ?? "", album: typeof record.album === "string" ? record.album : "",
        albumArtist: typeof record.albumArtist === "string" ? record.albumArtist : "", timestamp: record.timestamp };
    });
    const durations = {};
    for (const [key, value] of Object.entries(project.durations || {})) {
      let names;
      try { names = JSON.parse(key); } catch { throw new Error("项目中的时长索引无效。"); }
      if (!Array.isArray(names) || ![2,3].includes(names.length) || names.some(name => typeof name !== "string") ||
        !value || !Number.isFinite(value.seconds) || value.seconds <= 0 || value.seconds > 86400) throw new Error("项目中的曲目时长无效。");
      durations[C.keyOf(...names)] = { seconds: value.seconds, source: typeof value.source === "string" ? value.source : "项目文件",
        ...(value.onlyIfMissing === true ? {onlyIfMissing:true} : {}),
        ...(typeof value.album === "string" ? {album:value.album} : {}),
        ...(typeof value.mbid === "string" ? {mbid:value.mbid} : {}),
        ...(typeof value.url === "string" && value.url.startsWith("https://musicbrainz.org/") ? {url:value.url} : {}) };
    }
    const lastfm = LastfmCore.readMetadata(project.lastfm);
    const saved = project.settings || {};
    const playReviews = C.parsePlayReviews(project.playReviews);
    const creditLinks = C.readCreditLinks(project.creditLinks);
    const hiddenCreditReviews = project.hiddenCreditReviews ?? [];
    if (!Array.isArray(hiddenCreditReviews) || hiddenCreditReviews.some(entry =>
      !Array.isArray(entry) || entry.length !== 2 || entry.some(value=>typeof value !== "string"))) {
      throw new Error("项目中的不同专辑确认记录无效。");
    }
    const playEdits = C.readPlayEdits(project.playEdits);
    const deletedPlays = project.deletedPlays ?? [];
    if (!Array.isArray(deletedPlays) || deletedPlays.some(key=>typeof key !== "string")) throw new Error("项目中的已删除记录列表无效。");
    for (const value of [saved.from, saved.to]) if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("项目中的日期格式无效。");
    if (saved.from && saved.to && saved.from > saved.to) throw new Error("项目的开始日期晚于结束日期。");
    state.records = records; state.durations = durations; state.filename = String(project.filename || file.name); state.rejected = [];
    state.playReviews = playReviews; state.creditLinks = creditLinks; state.lastfm = lastfm;
    state.hiddenCreditReviews = new Map(hiddenCreditReviews);
    state.playEdits = playEdits;
    state.deletedPlays = new Set(deletedPlays);
    fillPresets(); $("preset").value = "custom";
    $("from-date").value = saved.from || ""; $("to-date").value = saved.to || "";
    if ([...$("preset").options].some(option => option.value === saved.preset)) $("preset").value = saved.preset;
    if(saved.periods) {
      for(const [id,key] of [["period-width","width"],["period-kind","kind"]]) {
        const control=$(id);
        const restored=key==="width"&&String(saved.periods[key])==="28"?"30":String(saved.periods[key]);
        if([...control.options].some(option=>option.value===restored))control.value=restored;
      }
    }
    state.busy = false;
    rebuild(); tell("已载入项目，使用北京时间及间隔与曲长取较短值。特殊播放未确认前暂不计入时长，已有确认结果已恢复。");
    return true;
  } catch (error) { tell("载入失败。" + error.message, true); return false; }
  finally { state.busy = false; }
}

function showManual(id, album) {
  state.manualId = id;
  const track = state.catalog.tracks.get(id), targets = C.durationTargets(track);
  $("manual-album").replaceChildren();
  targets.forEach((target,i) => $("manual-album").add(new Option(target.album || "未记录专辑", String(i))));
  const selected=album === undefined ? 0 : Math.max(0,targets.findIndex(target=>C.normalize(target.album)===C.normalize(album)));
  $("manual-album").value=String(selected); updateManualTarget();
  $("manual-error").textContent=""; $("manual-dialog").showModal(); $("manual-seconds").focus();
}
function updateManualTarget() {
  const track=state.catalog.tracks.get(state.manualId);
  state.manualTarget=C.durationTargets(track)[Number($("manual-album").value)||0];
  const duration=C.getDuration(state.manualTarget,state.durations);
  $("manual-track").textContent=track.track+"\n"+track.artist;
  $("manual-seconds").value=duration?String(duration.seconds):"";
}
$("manual-album").addEventListener("change", updateManualTarget);

$("preset").addEventListener("change", event => { if (event.target.value !== "custom") choosePreset(event.target.value); });
["from-date", "to-date"].forEach(id => $(id).addEventListener("change", () => { $("preset").value = "custom"; tell(""); refresh(); }));
document.querySelectorAll("[data-tab]").forEach(button => button.addEventListener("click", () => switchTab(button.dataset.tab)));
$("search").addEventListener("input", () => { state.page = 0; renderTable(); });
$("previous").addEventListener("click", () => { state.page--; renderTable(); });
$("next").addEventListener("click", () => { state.page++; renderTable(); });
bindSectionPager("ranking",page=>{ state.page = page; renderTable(); });
$("close-ranking-tracks").addEventListener("click",closeRankingTracks);
window.addEventListener("resize",closeRankingTracks);
window.addEventListener("resize", fitRankingText);
window.addEventListener("scroll",closeRankingTracks);
$("close-manual").addEventListener("click", () => $("manual-dialog").close());
$("manual-form").addEventListener("submit", event => {
  event.preventDefault();
  const seconds = C.parseDuration($("manual-seconds").value);
  if (!seconds) { $("manual-error").textContent = "请输入大于零的秒数或有效的 mm:ss，最长支持 24 小时。"; return; }
  const track = state.catalog.tracks.get(state.manualId);
  // Apply to every observed artist credit so toggling the merge rule preserves the edit.
  C.setDuration(state.manualTarget,state.durations,{seconds,source:"手动填写"});
  $("manual-dialog").close(); refresh();
});
$("save-project").addEventListener("click", saveProject);
$("load-project").addEventListener("click", () => ProjectFiles.open());
$("project-input").addEventListener("change", event => { const file = event.target.files[0]; event.target.value = ""; if (file) ProjectFiles.load(file); });
window.addEventListener("beforeunload", event => {
  if (state.records.length && !document.body.classList.contains("preview-manager")) {
    event.preventDefault();
    event.returnValue = "";
  }
});


{
  const labels = { track:"曲名", artist:"艺术家", album:"专辑" };
  const visibleFields = Object.keys(labels);
  const dayOf = C.dayFormatter("Asia/Shanghai");
  const clock = new Intl.DateTimeFormat("zh-CN", { timeZone:"Asia/Shanghai", dateStyle:"short", timeStyle:"medium" });
  const titleOrder = new Intl.Collator("zh-CN", {numeric:true});
  const pageSize = 25;
  let entries = [], results = [], page = 0, preview = null;
  let creditGroups = new Map(), matchedGroups = [], pageRecords = [];
  let sortFields = [];
  const metadataFields = ["artist","album","track"];
  let candidateGroups = new Map();
  const selected = new Set();
  const expandedGroups = new Set();
  let needsRebuild = false;

  function isIntervalCondition(condition) {
    return condition === "short" || condition === "gap";
  }

  function isGroupedCondition(condition) {
    return condition === "same-title" || condition === "same-title-albums";
  }

  function compareFields(first,second) {
    for (let index = 0; index < first.length; index++) {
      const a = first[index], b = second[index];
      if (a === b) continue;
      if (!a || !b) return a ? -1 : 1;
      return titleOrder.compare(a,b) || (a < b ? -1 : 1);
    }
    return 0;
  }

  function currentField(record,key,field) {
    return state.playEdits[key]?.[field] ?? record[field] ?? "";
  }

  function clearPreview() {
    preview = null;
    $("raw-apply").disabled = true;
    $("raw-apply").textContent = "应用修改";
    $("raw-status").textContent = "";
  }

  function creditGroupRow(group, matches) {
    const expanded = expandedGroups.has(group.key);
    const confirmed = state.hiddenCreditReviews.has(group.confirmationKey);
    const row = document.createElement("tr");
    row.className = "raw-credit-row";
    const cell = document.createElement("td");
    cell.colSpan = 6;
    const content = document.createElement("div");
    content.className = "raw-credit-group";
    const details = document.createElement("div");
    const toggle = textNode("button",`${expanded ? "▾" : "▸"} ${group.title}（${format.format(matches.length)} 条）`,"text-button raw-credit-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded",String(expanded));
    toggle.addEventListener("click",()=>{
      if (expanded) expandedGroups.delete(group.key);
      else expandedGroups.add(group.key);
      renderPage();
      const replacement = $("raw-body").querySelectorAll(".raw-credit-toggle");
      for (const control of replacement) {
        if (control.dataset.group === group.key) { control.focus(); break; }
      }
    });
    toggle.dataset.group = group.key;
    const summary = document.createElement("ul");
    const versions = [...group.versions.values()].sort((a,b)=>
      compareFields([a.artist,a.album].map(C.normalize),[b.artist,b.album].map(C.normalize)));
    for (const {artist,album,plays} of versions) {
      summary.append(textNode("li",`${artist || "未记录艺术家"} · ${album || "未记录专辑"} · ${format.format(plays)} 次`));
    }
    details.append(toggle,summary);
    const action = textNode("button",confirmed ? "撤销确认" : "确认无误","button secondary small");
    action.type = "button";
    action.addEventListener("click",()=>{
      if (confirmed) state.hiddenCreditReviews.delete(group.confirmationKey);
      else state.hiddenCreditReviews.set(group.confirmationKey,group.title);
      expandedGroups.delete(group.key);
      for (const {key} of matches) selected.delete(key);
      filter(false);
      $("raw-status").textContent = `《${group.title}》${confirmed ? "已撤销确认" : "已确认无误"}。保存项目后可保留。`;
    });
    content.append(details,action);
    cell.append(content);
    row.append(cell);
    return row;
  }

  function appendFieldCandidates(cell,record,key,field) {
    const group = candidateGroups.get(currentTitle(record,key));
    if (!group) return;
    const choices = new Map();
    for (const version of group.versions.values()) {
      const value = version[field];
      const normalized = C.normalize(value);
      if (normalized && !choices.has(normalized)) choices.set(normalized,value);
    }
    if (!choices.size) return;
    const suggestions = document.createElement("details");
    suggestions.className = "raw-field-candidates";
    suggestions.append(textNode("summary",`同名候选（${format.format(choices.size)}）`));
    for (const [,value] of [...choices].sort(([a],[b])=>compareFields([a],[b]))) {
      const choice = document.createElement("div");
      const fill = textNode("button","填入","text-button");
      fill.type = "button";
      fill.setAttribute("aria-label",`填入${labels[field]}${value}`);
      fill.addEventListener("click",()=>{
        if (state.busy || state.running || C.normalize(currentField(record,key,field))) return;
        applyFieldChanges(field,new Map([[key,value]]));
        $("raw-status").textContent = `已填入${labels[field]}「${value}」。保存项目后可保留。`;
      });
      choice.append(textNode("span",value),fill);
      suggestions.append(choice);
    }
    cell.append(suggestions);
  }

  function renderPage() {
    const condition = $("raw-condition").value;
    const grouped = isGroupedCondition(condition);
    const auditOnly = condition === "duplicates";
    const fillDuration = condition === "missing-duration" && !$("raw-deleted").checked;
    $("raw-edit-form").hidden = auditOnly;
    $("raw-selection-actions").hidden = auditOnly;
    $("raw-select-page").hidden = auditOnly;
    $("open-local-folder").hidden = condition !== "missing-duration";
    $("raw-confirmed-label").hidden = !grouped;
    $("open-interval-review").hidden = !isIntervalCondition(condition) || !results.length;
    $("raw-action-heading").textContent = fillDuration ? "补曲长" : auditOnly ? "" : "操作";
    $("raw-table").classList.toggle("raw-duration-mode",fillDuration);
    const pageable = grouped ? matchedGroups : results;
    const pages = Math.max(1, Math.ceil(pageable.length / pageSize));
    page = Math.max(0, Math.min(page,pages - 1));
    const body = $("raw-body");
    body.replaceChildren();
    const pageItems = pageable.slice(page * pageSize, (page + 1) * pageSize);
    pageRecords = [];
    const items = grouped ? pageItems.flatMap(([group,matches]) =>
      [{group,matches},...(expandedGroups.has(group.key) ? matches : [])]) : pageItems;
    for (const {record,key,group,matches} of items) {
      if (group) {
        body.append(creditGroupRow(group,matches));
        continue;
      }
      pageRecords.push({record,key});
      const row = document.createElement("tr");
      const selectionCell = document.createElement("td");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.hidden = auditOnly;
      checkbox.checked = selected.has(key);
      checkbox.setAttribute("aria-label", `选中 ${state.playEdits[key]?.track ?? record.track}，${clock.format(record.timestamp)}`);
      checkbox.addEventListener("change",()=>{
        clearPreview();
        if (checkbox.checked) selected.add(key);
        else selected.delete(key);
        updateSelectionControls();
      });
      selectionCell.append(checkbox);
      row.append(selectionCell);
      row.append(textNode("td",clock.format(record.timestamp)));
      for (const field of visibleFields) {
        const value = currentField(record,key,field);
        const artists = field === "artist" ? C.splitArtistCredit(value) : [];
        const cell = textNode("td", artists.length > 1 ? "" : value || "—");
        if (artists.length > 1) {
          const tags = document.createElement("div");
          tags.className = "raw-artist-tags";
          for (const artist of artists) tags.append(textNode("span", artist));
          cell.append(tags);
        }
        if (condition === "missing-fields" && !C.normalize(value) && field !== "track") {
          appendFieldCandidates(cell,record,key,field);
        }
        row.append(cell);
      }
      const action = document.createElement("td");
      const deleted = state.deletedPlays.has(key);
      const button = textNode("button", deleted ? "恢复" : "删除", "text-button");
      button.type = "button";
      button.addEventListener("click",()=>{
        const keys = new Set([key]);
        applyDeletion(keys, !deleted, entries.filter(entry=>entry.key === key).length);
      });
      if (fillDuration) {
        const current = {...record,...state.playEdits[key]};
        const track = durationTrack(current,state.catalog);
        const targets = track ? C.durationTargets(track) : [];
        const target = targets.find(item=>C.normalize(item.album) === C.normalize(current.album))
          || {artist:current.artist,track:current.track,album:current.album,albumScoped:true,aliases:[]};
        const form = document.createElement("form");
        form.className = "raw-duration-entry";
        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = "mm:ss 或秒";
        input.required = true;
        input.setAttribute("aria-label",`${current.track} · ${current.album || "未记录专辑"}的曲长`);
        const save = textNode("button","保存","text-button");
        save.type = "submit";
        form.append(input,save,button);
        form.addEventListener("submit",event=>{
          event.preventDefault();
          if (state.busy || state.running) return;
          const seconds = C.parseDuration(input.value);
          if (!seconds) {
            $("raw-status").textContent = "请输入有效秒数或 mm:ss，且时长大于 0。";
            return;
          }
          C.setDuration(target,state.durations,{seconds,source:"手动填写"});
          refresh();
          filter(false);
          $("raw-status").textContent = `已补充《${current.track}》的曲长。保存项目后可保留。`;
        });
        action.append(form);
      } else if (!auditOnly) {
        action.append(button);
      }
      row.append(action);
      body.append(row);
    }
    const orderLabel = sortFields.length ? ` · 按${sortFields.map(field=>labels[field]).join(" → ")}排序` : "";
    const groupCount = grouped ? `${format.format(matchedGroups.length)} 组 · ` : "";
    $("raw-count").textContent = `筛选到 ${groupCount}${format.format(results.length)} 条 · 第 ${page + 1} / ${pages} 页${orderLabel}`;
    $("raw-prev").disabled = page === 0;
    $("raw-next").disabled = page + 1 >= pages;
    $("raw-delete-filtered").textContent = $("raw-deleted").checked ? "恢复筛选结果" : "删除筛选结果";
    $("raw-delete-filtered").disabled = !results.length;
    updateSelectionControls();
  }

  function updateSelectionControls() {
    const checkedOnPage = pageRecords.filter(({key})=>selected.has(key)).length;
    const pageCount = pageRecords.length;
    $("raw-select-page").checked = pageCount > 0 && checkedOnPage === pageCount;
    $("raw-select-page").indeterminate = checkedOnPage > 0 && checkedOnPage < pageCount;
    $("raw-select-page").disabled = !pageCount;
    $("raw-delete-selected").textContent = `${$("raw-deleted").checked ? "恢复" : "删除"}选中（${selected.size}）`;
    $("raw-delete-selected").disabled = !selected.size;
    $("raw-clear-selection").disabled = !selected.size;
  }

  function filter(resetPage = true) {
    clearPreview();
    if (resetPage) {
      page = 0;
      selected.clear();
    }
    const exact = $("raw-exact").checked;
    const queries = visibleFields.map(field => [field, $("raw-" + field).value.split(/[|｜]/).map(C.normalize).filter(Boolean)])
      .filter(([, values]) => values.length);
    const from = $("raw-from").value, to = $("raw-to").value;
    const editedOnly = $("raw-edited").checked;
    const deletedOnly = $("raw-deleted").checked;
    const condition = $("raw-condition").value;
    creditGroups = new Map();
    candidateGroups = condition === "missing-fields"
      ? buildCreditGroups(state.records.filter(record=>!state.deletedPlays.has(C.playKey(record)))) : new Map();
    const conditionMatches = condition ? findConditionMatches(condition, deletedOnly) : null;
    results = entries.filter(({record,key,day}) => {
      if (state.deletedPlays.has(key) !== deletedOnly) return false;
      if (conditionMatches && !conditionMatches(record,key)) return false;
      if ((from && day < from) || (to && day > to) || (editedOnly && !state.playEdits[key])) return false;
      return queries.every(([field,values]) => {
        const current = C.normalize(currentField(record,key,field));
        return values.some(query => exact ? current === query : current.includes(query));
      });
    });
    sortFields = condition ? metadataFields : editedOnly ? ["track"] : [];
    if (sortFields.length) {
      const sortKeys = new Map(results.map(entry=>[entry,sortFields.map(field=>
        C.normalize(currentField(entry.record,entry.key,field)))]));
      results.sort((a,b)=>compareFields(sortKeys.get(a),sortKeys.get(b)) || b.record.timestamp - a.record.timestamp);
    }
    const grouped = new Map();
    if (isGroupedCondition(condition)) {
      for (const entry of results) {
        const title = currentTitle(entry.record,entry.key);
        if (!grouped.has(title)) grouped.set(title,[]);
        grouped.get(title).push(entry);
      }
    }
    matchedGroups = [...grouped].map(([title,matches])=>[creditGroups.get(title),matches]);
    renderPage();
  }

  function currentTitle(record,key) {
    return C.normalize(currentField(record,key,"track"));
  }

  function buildCreditGroups(records) {
    const groups = new Map();
    for (const record of C.applyPlayEdits(records,state.playEdits)) {
      const title = C.normalize(record.track);
      if (!title) continue;
      if (!groups.has(title)) groups.set(title,{title:record.track,artists:new Set(),albums:new Set(),versions:new Map()});
      const group = groups.get(title);
      const artist = C.normalize(record.artist), album = C.normalize(record.album);
      if (artist) group.artists.add(artist);
      if (album) group.albums.add(album);
      const version = C.keyOf(record.artist,record.album);
      if (!group.versions.has(version)) group.versions.set(version,{artist:record.artist,album:record.album,plays:0});
      group.versions.get(version).plays++;
    }
    return groups;
  }

  function findConditionMatches(condition, deletedOnly) {
    if (condition === "missing-fields") {
      return (record,key)=>visibleFields.some(field=>!C.normalize(currentField(record,key,field)));
    }
    if (isIntervalCondition(condition)) {
      if (deletedOnly) return ()=>false;
      if (needsRebuild) {
        needsRebuild = false;
        rebuild();
      }
      const pending = new Set(specialRows(condition).map(({record})=>C.playKey(record)));
      return (_record,key)=>pending.has(key);
    }
    const source = entries.filter(({key})=>state.deletedPlays.has(key) === deletedOnly).map(({record})=>record);
    if (condition === "duplicates") {
      const seen = new Set(), duplicates = new Set();
      for (const record of source) {
        const key = C.playKey(record);
        if (seen.has(key)) duplicates.add(key);
        seen.add(key);
      }
      return (_record,key)=>duplicates.has(key);
    }
    if (isGroupedCondition(condition)) {
      creditGroups = buildCreditGroups(C.uniqueRecords(source,true).records);
      const showConfirmed = $("raw-show-confirmed").checked;
      const byAlbum = condition === "same-title-albums";
      for (const [title,group] of creditGroups) {
        group.key = JSON.stringify([title,...[...group.versions.keys()].sort()]);
        group.confirmationKey = byAlbum ? `albums:${group.key}` : group.key;
        const variants = byAlbum ? group.albums : group.artists;
        if (variants.size < 2 || (!showConfirmed && state.hiddenCreditReviews.has(group.confirmationKey))) {
          creditGroups.delete(title);
        }
      }
      return (record,key)=>creditGroups.has(currentTitle(record,key));
    }
    const records = C.applyPlayEdits(source,state.playEdits);
    const catalog = deletedOnly || needsRebuild
      ? C.buildCatalog(records,true,state.creditLinks) : state.catalog;
    const missing = new Set();
    records.forEach((record,index)=>{
      const track = durationTrack(record,catalog);
      if (!track || !C.getDuration(track,state.durations,record)) missing.add(source[index]);
    });
    return record=>missing.has(record);
  }

  function durationTrack(record,catalog) {
    return catalog.tracks.get(catalog.mapping.get(C.keyOf(record.artist,record.track)));
  }

  function openRawRecords() {
    if (state.busy || state.running) return tell("请先结束当前任务。",true);
    $("raw-deleted").checked = false;
    $("raw-edit-scope").value = "selected";
    $("raw-show-confirmed").checked = false;
    expandedGroups.clear();
    entries = state.records.slice().sort((a,b)=>b.timestamp-a.timestamp).map(record=>({record,key:C.playKey(record),day:dayOf(record.timestamp)}));
    filter();
    $("raw-records-dialog").showModal();
  }
  $("open-raw-records").addEventListener("click",()=>openRawRecords());
  $("open-interval-review").addEventListener("click",()=>{
    openIntervalReview($("raw-condition").value,new Set(results.map(({key})=>key)));
  });
  for (const id of ["local-folder-dialog","review-dialog","manual-dialog"]) {
    $(id).addEventListener("close",()=>{ if ($("raw-records-dialog").open) filter(false); });
  }
  $("close-raw-records").addEventListener("click",()=>$("raw-records-dialog").close());
  for (const field of [...visibleFields,"from","to","exact","edited","deleted"]) $("raw-" + field).addEventListener("input",filter);
  $("raw-condition").addEventListener("change",filter);
  $("raw-show-confirmed").addEventListener("change",filter);
  $("raw-records-dialog").addEventListener("close",()=>{
    if (!needsRebuild) return;
    needsRebuild = false;
    rebuild();
  });
  $("raw-select-page").addEventListener("change",()=>{
    clearPreview();
    for (const {key} of pageRecords) {
      if ($("raw-select-page").checked) selected.add(key);
      else selected.delete(key);
    }
    renderPage();
  });
  $("raw-clear-selection").addEventListener("click",()=>{
    clearPreview();
    selected.clear();
    renderPage();
  });
  $("raw-prev").addEventListener("click",()=>{ page--; renderPage(); });
  $("raw-next").addEventListener("click",()=>{ page++; renderPage(); });
  $("raw-field").addEventListener("change",clearPreview);
  $("raw-edit-scope").addEventListener("change",clearPreview);
  $("raw-value").addEventListener("input",clearPreview);
  $("raw-operation").addEventListener("change",()=>{
    clearPreview();
    $("raw-value-label").hidden = $("raw-operation").value === "restore";
  });
  function applyDeletion(keys, deleting, affected) {
    if (state.busy || state.running) return;
    for (const key of keys) {
      if (deleting) state.deletedPlays.add(key);
      else state.deletedPlays.delete(key);
      selected.delete(key);
    }
    needsRebuild = true;
    filter(false);
    $("raw-status").textContent = `已${deleting ? "删除" : "恢复"} ${format.format(affected)} 条。统计预览已更新。`;
    document.dispatchEvent(new Event("archive-change"));
  }

  function previewDeletion(rows, deleting, scope) {
    clearPreview();
    if (!rows.length) return;
    preview = { deleting, keys:new Set(rows.map(({key})=>key)), affected:rows.length };
    const action = deleting ? "删除" : "恢复";
    $("raw-status").textContent = `将${action}${scope} ${format.format(rows.length)} 条记录。`;
    $("raw-apply").textContent = `确认${action}`;
    $("raw-apply").disabled = false;
  }
  $("raw-delete-filtered").addEventListener("click",()=>previewDeletion(results, !$("raw-deleted").checked, "全部筛选结果中的"));
  $("raw-delete-selected").addEventListener("click",()=>previewDeletion(results.filter(({key})=>selected.has(key)), !$("raw-deleted").checked, "选中的"));
  $("raw-edit-form").addEventListener("submit",event=>{
    event.preventDefault();
    clearPreview();
    const all = $("raw-edit-scope").value === "all";
    const targets = all ? results : results.filter(({key})=>selected.has(key));
    if (!targets.length) {
      $("raw-status").textContent = all ? "当前筛选没有记录。" : "请先勾选要修改的记录。";
      return;
    }
    const scope = all ? "全部筛选结果中" : "已勾选记录中";
    const field = $("raw-field").value;
    const restore = $("raw-operation").value === "restore";
    const value = $("raw-value").value.trim();
    if (!restore && !value) {
      $("raw-status").textContent = "请填写新值，或选择「恢复原值」。";
      return;
    }
    const changes = new Map();
    let affected = 0;
    for (const {record,key} of targets) {
      const old = state.playEdits[key]?.[field] ?? (record[field] || "");
      const next = restore ? record[field] || "" : value;
      if (old === next) continue;
      affected++;
      changes.set(key, restore || next === (record[field] || "") ? null : next);
    }
    if (!affected) {
      $("raw-status").textContent = `${scope}没有需要修改的记录。`;
      return;
    }
    preview = {field,changes,affected};
    $("raw-status").textContent = `将修改${scope}的 ${format.format(affected)} 条记录，将${labels[field]}${restore ? "恢复为原值" : `统一改为「${value}」`}。`;
    $("raw-apply").disabled = false;
  });
  $("raw-apply").addEventListener("click",()=>{
    if (!preview || state.busy || state.running) return;
    if (preview.keys) {
      const {deleting,keys,affected} = preview;
      applyDeletion(keys,deleting,affected);
      return;
    }
    const {field,changes,affected} = preview;
    applyFieldChanges(field,changes);
    $("raw-status").textContent = `已更正 ${format.format(affected)} 条记录。统计预览已更新。`;
  });

  function applyFieldChanges(field,changes) {
    for (const [key,value] of changes) {
      const edit = { ...state.playEdits[key] };
      if (value === null) delete edit[field];
      else edit[field] = value;
      if (Object.keys(edit).length) state.playEdits[key] = edit;
      else delete state.playEdits[key];
    }
    selected.clear();
    needsRebuild = false;
    rebuild();
    filter(false);
  }
}
