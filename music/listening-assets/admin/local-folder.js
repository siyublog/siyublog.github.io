(function (root) {
  "use strict";
  function matchLocal(catalog, rows, core) {
    const byKey = new Map();
    for (const row of rows) {
      if (!Number.isFinite(row.seconds) || row.seconds <= 0) continue;
      const key = core.keyOf(row.artist, row.track);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(row);
    }
    const matches = [];
    for (const track of [...catalog.tracks.values()].flatMap(core.durationTargets)) {
      const aliases = [{ artist: track.artist, track: track.track }, ...track.aliases];
      let candidates = [...new Set(aliases.flatMap(alias => byKey.get(core.keyOf(alias.artist, alias.track)) || []))];
      const sameAlbum = candidates.filter(row => row.album && track.albums.has(core.normalize(row.album)));
      if (track.album) candidates = sameAlbum;
      for (const original of track.originals || []) {
        const rows = byKey.get(core.keyOf(original.artist, original.track)) || [];
        candidates.push(...rows.filter(row => core.normalize(row.album) === core.normalize(original.album)));
      }
      candidates = [...new Set(candidates)];
      if (!candidates.length) continue;
      candidates.sort((a, b) => a.seconds - b.seconds || a.path.localeCompare(b.path));
      const groups = [];
      for (const row of candidates) {
        const group = groups[groups.length - 1];
        if (group && row.seconds - group[0].seconds <= 1) group.push(row);
        else groups.push([row]);
      }
      matches.push({ track, groups, albumMatch: !!sameAlbum.length });
    }
    return matches;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { matchLocal };
  root.LocalMusicMatcher = { matchLocal };
  if (typeof document === "undefined") return;

  const token = new URLSearchParams(location.hash.slice(1)).get("local-token");
  let rows = [], matches = [], scanActive = false;
  const section = document.createElement("section");
  section.className = "dialog-section";
  section.innerHTML = `<p>读取艺术家、完整曲名、专辑和文件曲长，包含子文件夹。音乐留在本机，文件不会被修改。</p>
    <label for="local-path">音乐目录</label><input id="local-path" type="text" placeholder="例如 D:\\Music" autocomplete="off">
    <div class="inline-controls"><button class="button secondary" id="local-browse">选择文件夹</button><button class="button" id="local-scan">开始扫描</button><button class="button secondary" id="local-stop" hidden>停止扫描</button></div>
    <p id="local-status" role="status" aria-live="polite">选择已有的音乐目录进行扫描。</p>
    <div id="local-result" hidden><label><input type="checkbox" id="local-overwrite"> 覆盖已有的参考时长</label>
    <p id="local-summary"></p><div id="local-conflicts"></div>
    <div class="inline-controls"><button class="button" id="local-apply">应用匹配时长</button></div></div>
`;
  $("local-folder-body").append(section);
  $("open-local-folder").onclick = () => $("local-folder-dialog").showModal();
  $("close-local-folder").onclick = () => $("local-folder-dialog").close();
  const style = document.createElement("style");
  style.textContent = `#local-path{width:100%;box-sizing:border-box}#local-conflicts{max-height:300px;overflow:auto}#local-conflicts label{display:block;margin:12px 0 4px}#local-conflicts select{max-width:100%;width:100%}#local-result>label{display:flex;gap:8px;align-items:center}#local-result input[type=checkbox]{width:auto}#local-summary{font-size:13px}.local-detail{font-size:12px;color:var(--muted);overflow-wrap:anywhere}`;
  document.head.append(style);

  async function api(route, payload) {
    const response = await fetch("/api/" + route, {
      method: payload === undefined ? "GET" : "POST",
      headers: { "X-Local-Token": token || "", "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "本地服务请求失败");
    return result;
  }
  function status(message) { $("local-status").textContent = message; }
  function busy(value) {
    scanActive = value;
    $("local-scan").disabled = value;
    $("local-browse").disabled = value;
    $("local-stop").hidden = !value;
    $("local-path").disabled = value;
  }
  function showMatches() {
    matches = state.catalog ? matchLocal(state.catalog, rows, C) : [];
    const conflicts = $("local-conflicts"); conflicts.replaceChildren();
    const ambiguous = matches.filter(match => match.groups.length > 1);
    $("local-summary").textContent = `读取 ${rows.length} 个音频文件；匹配 ${matches.length} 个历史曲目，其中 ${ambiguous.length} 个有不同曲长候选，需选择。${state.catalog ? "" : "请先导入 Last.fm 文件。"}`;
    for (const match of ambiguous) {
      const label = textNode("label", match.track.artist + " · " + match.track.track + " · " + (match.track.album || "未记录专辑"));
      const select = document.createElement("select");
      select.add(new Option("暂不应用此条目", ""));
      for (let i = 0; i < match.groups.length; i++) {
        const row = match.groups[i][0];
        select.add(new Option(`${durationLabel(row.seconds)} (${row.seconds} 秒) · ${row.album || "无专辑"} · ${row.path}`, String(i)));
      }
      label.append(select);
      match.select = select;
      conflicts.append(label);
    }
    $("local-result").hidden = !rows.length;
    $("local-apply").disabled = !matches.length;
  }
  async function poll() {
    try {
      const data = await api("progress");
      status(`${data.running ? "扫描中" : data.stopped ? "已停止" : "扫描完成"}：检查 ${data.checked} 个音频文件，成功读取 ${data.readable} 个，跳过 ${data.errorCount} 个。`);
      if (data.running) return setTimeout(poll, 700);
      rows = data.rows;
      busy(false); showMatches();
    } catch (error) { busy(false); status(error.message); }
  }
  $("local-browse").onclick = async () => {
    $("local-browse").disabled = true;
    status("请在系统对话框中选择音乐文件夹；也可直接填写目录路径。");
    try { const data = await api("select-folder", {}); if (data.path) $("local-path").value = data.path; status(data.path ? "已选择目录，点击开始扫描。" : "未选择目录。"); }
    catch (error) { status(error.message + "；可直接填写路径。"); }
    finally { $("local-browse").disabled = false; }
  };
  $("local-scan").onclick = async () => {
    const path = $("local-path").value.trim();
    if (!path) return status("请先选择或填写音乐目录。");
    busy(true); $("local-result").hidden = true; status("正在开始扫描……");
    try { await api("scan", { path }); poll(); }
    catch (error) { busy(false); status(error.message); }
  };
  $("local-stop").onclick = async () => {
    try { await api("stop", {}); status("正在停止，将保留已读取的结果。"); }
    catch (error) { status(error.message); }
  };
  $("local-apply").onclick = () => {
    const overwrite = $("local-overwrite").checked;
    const missing = new Set();
    if (!overwrite) {
      for (const record of state.prepared) {
        const id = state.catalog.mapping.get(C.keyOf(record.artist,record.track));
        const track = state.catalog.tracks.get(id);
        if (!C.getDuration(track,state.durations,record)) missing.add(C.keyOf(id,record.album));
      }
    }
    let added = 0, preserved = 0, unresolved = 0;
    for (const match of matches) {
      if (!overwrite && !missing.has(C.keyOf(match.track.id,match.track.album))) { preserved++; continue; }
      const choice = match.groups.length === 1 ? 0 : match.select?.value;
      if (choice === "" || choice === undefined) { unresolved++; continue; }
      const row = match.groups[Number(choice)][0];
      const value = { seconds: row.seconds, source: "本地音频文件", album: row.album,
        ...(!overwrite ? {onlyIfMissing:true} : {}) };
      C.setDuration(match.track, state.durations, value);
      added++;
    }
    refresh();
    status(`已应用 ${added} 个曲目时长，保留已有 ${preserved} 个，暂未选择 ${unresolved} 个。请保存项目以保留这些时长。`);
    tell(`已读取本地音频时长并更新统计：${added} 个曲目。`);
  };
  // Recompute after importing a history/project or changing merge settings.
  let lastCatalog = null;
  document.addEventListener("archive-render", () => {
    if (!scanActive && rows.length && lastCatalog !== state.catalog) { lastCatalog = state.catalog; showMatches(); }
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
