(function () {
  "use strict";
  let controller = null;
  const token = new URLSearchParams(location.hash.slice(1)).get("local-token") || "";
  const storageKey = "listening-archive-lastfm";
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    $("lastfm-user").value = saved.user || ""; $("lastfm-key").value = saved.key || "";
    $("lastfm-remember").checked = !!saved.key;
  } catch {}
  function status(message, inline = message) {
    $("lastfm-status").textContent = message;
    $("project-sync-status").textContent = inline;
    $("project-sync").hidden = !inline;
  }
  function showMetadata() {
    if (state.lastfm.user) $("lastfm-user").value = state.lastfm.user;
    $("sync-account").textContent = state.lastfm.user ? "当前账号 · " + state.lastfm.user + "，更新后请保存项目。" : "读取新增记录，保留已有曲长和确认结果。";
    const date = state.lastfm.lastSyncAt ? new Intl.DateTimeFormat("zh-CN", {timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short"}).format(new Date(state.lastfm.lastSyncAt)) : "尚未同步";
    $("lastfm-last-sync").textContent = "上次同步 · " + date + (state.lastfm.pending ? " · 有未完成任务，点击更新可继续" : "");
  }
  async function request(params, signal) {
    const timeout = new AbortController();
    const abort = () => timeout.abort(); signal?.addEventListener("abort", abort, {once:true});
    const timer = setTimeout(abort, 95000);
    try {
      const response = await fetch("/api/lastfm", { method:"POST", signal:timeout.signal,
        headers:{ "Content-Type":"application/json", "X-Local-Token":token },
        body:JSON.stringify({...params, apiKey:$("lastfm-key").value.trim()}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Last.fm 连接失败。");
      return data;
    } catch (error) {
      if (signal?.aborted) { const stopped = new Error("同步已停止"); stopped.name = "AbortError"; throw stopped; }
      if (error.name === "AbortError") throw new Error("请求超时，已保留进度，请稍后继续。");
      throw error;
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
  }
  function controls(busy) {
    for (const id of ["lastfm-user","lastfm-key","lastfm-mode","lastfm-remember","lastfm-sync","lastfm-restart","load-project","welcome-load"]) $(id).disabled = busy;
    $("lastfm-stop").hidden = !busy; $("inline-stop").hidden = !busy;
    $("update-records").disabled = busy;
    if (state.records.length) { $("save-project").disabled = busy; }
    ProjectFiles.update();
  }
  async function run() {
    if (state.running || state.busy) return tell("请先完成或停止当前任务，再更新 Last.fm。", true);
    const user = $("lastfm-user").value.trim(), key = $("lastfm-key").value.trim();
    if (!user || user.length > 100) return status("请填写 Last.fm 用户名。");
    if (!/^[a-f0-9]{32}$/i.test(key)) return status("请填写 32 位 API Key，无需填写 Shared Secret。");
    if (!token) return status("请通过 Start.cmd 启动新版本地工具，再使用 API 更新。");
    try {
      if ($("lastfm-remember").checked) localStorage.setItem(storageKey, JSON.stringify({user,key}));
      else localStorage.removeItem(storageKey);
    } catch {}
    state.busy = true; controller = new AbortController(); controls(true);
    $("lastfm-progress").hidden = false; $("lastfm-progress").value = 0; $("lastfm-progress").max = 1;
    const oldPreset = $("preset").value, oldBounds = state.records.length ? bounds() : null;
    const oldFrom = $("from-date").value, oldTo = $("to-date").value;
    status("正在连接 Last.fm……");
    try {
      const result = await LastfmCore.sync({records:state.records,metadata:state.lastfm,user,mode:$("lastfm-mode").value,request,signal:controller.signal,
        onProgress:p => { $("lastfm-progress").max = p.totalPages; $("lastfm-progress").value = p.nextPage - 1;
          status(`已读取 ${p.nextPage - 1} / ${p.totalPages} 页，暂存 ${p.records.length} 条。全部读取后合并。`); }
      });
      const merged = C.mergeScrobbles(state.records, result.incoming, {preserveCopies:true});
      state.records = merged.records; state.lastfm = result.metadata;
      if (!state.filename) state.filename = "Last.fm · " + user;
      state.busy = false;
      if (state.records.length) {
        fillPresets(); const [earliest, latest] = bounds();
        if (!oldBounds) { const year = latest.slice(0,4); $("preset").value = year; $("from-date").value = year + "-01-01"; $("to-date").value = year + "-12-31"; }
        else if (oldPreset === "all") { $("preset").value="all"; $("from-date").value=earliest; $("to-date").value=latest; }
        else if (oldPreset === "custom") { $("preset").value="custom"; $("from-date").value=oldFrom===oldBounds[0]?earliest:oldFrom; $("to-date").value=oldTo===oldBounds[1]?latest:oldTo; }
        rebuild();
      }
      const message = `同步完成：新增 ${merged.added} 条，跳过重叠 ${merged.duplicates} 条，补全专辑信息 ${merged.enriched} 条。现有曲长、确认结果和统计设置已保留。请保存项目。`;
      status(message, "");
    } catch (error) {
      const message = error.name === "AbortError" ? "同步已停止。" : "同步未完成：" + error.message;
      status(message + " 原有记录保留；已读分页暂存，点击 API 更新可继续，也可保存项目后下次继续。");
    } finally {
      $("lastfm-progress").hidden = true;
      state.busy = false;
      controller = null;
      controls(false);
      showMetadata();
    }
  }

  $("update-records").addEventListener("click", () => {
    if (state.running || state.busy) return tell("请先完成或停止当前任务。", true);
    showMetadata();
    const ready = !!$("lastfm-user").value.trim() && /^[a-f0-9]{32}$/i.test($("lastfm-key").value.trim());
    $("connection-settings").open = !ready;
    $("lastfm-mode").value = state.lastfm.pending?.mode || "auto";
    $("sync-dialog").showModal();
    if (ready) return run(); else $("lastfm-key").focus();
  });
  $("close-sync").addEventListener("click", () => $("sync-dialog").close());
  $("inline-stop").addEventListener("click", () => controller?.abort());

  $("lastfm-sync").addEventListener("click", run);
  $("lastfm-stop").addEventListener("click", () => { controller?.abort(); status("正在停止，已读取的分页将保留……"); });
  $("lastfm-restart").addEventListener("click", () => { state.lastfm.pending=null; status("已清除本次暂存进度，已有听歌记录保留。下次更新将重新读取所选范围。"); showMetadata(); });
  $("lastfm-remember").addEventListener("change", () => { if (!$("lastfm-remember").checked) { try { localStorage.removeItem(storageKey); } catch {} } });
  document.addEventListener("project-loaded", () => {
    showMetadata();
    status("增量更新会回查最近 7 天并核对重叠记录。", state.lastfm.pending ? "有未完成更新，点击更新记录可继续" : "");
    $("lastfm-progress").hidden = true;
    $("sync-dialog").close();
  });
  document.addEventListener("archive-render", showMetadata);
  showMetadata();
})();
