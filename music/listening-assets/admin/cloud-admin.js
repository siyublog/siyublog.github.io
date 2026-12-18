"use strict";

(() => {
  const raw = $("raw-records-dialog");
  const status = $("cloud-status");
  const lastSync = $("cloud-last-sync");
  const lastSyncTime = lastSync.querySelector("time");
  const syncTimeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", hourCycle:"h23"
  });
  $("cloud-key").value = globalThis.ListeningPublicConfig?.publishableKey || "";
  let backend = null;
  let revision = 0;
  let baseline = "";
  let busy = false;
  let loading = false;
  let uncertain = false;
  let savedArchive = null;
  let publishedRevision = null;
  let publication = null;
  document.body.classList.add("preview-manager");
  $("close-raw-records").hidden = true;
  raw.showModal = () => raw.show();

  function fingerprint(archive) {
    const { savedAt, ...content } = archive;
    return JSON.stringify(content);
  }
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]));
    return value;
  }
  function dirty() {
    return !!backend && fingerprint(ProjectFiles.snapshot()) !== baseline;
  }
  function statusDetails() {
    if (!backend) { status.removeAttribute("title"); return; }
    const details = [`数据版本：${revision}`, `已加载 ${state.records.length.toLocaleString("zh-CN")} 条记录`];
    if (publishedRevision > 0) details.push(`公开数据版本：${publishedRevision}`);
    if (publication !== null) details.push(`发布编号：${publication}`);
    status.title = details.join("\n");
  }
  async function readPublicationState(client) {
    publishedRevision = null;
    publication = null;
    try {
      const data = await client.readPublic();
      if (Number.isSafeInteger(data?.revision)) publishedRevision = data.revision;
      else if (data === null) publishedRevision = 0;
    } catch { /* A failed public read must not prevent access to private data. */ }
  }
  function showLastSync(result) {
    if (typeof result?.last_success_at !== "string") return;
    const date = new Date(result.last_success_at);
    if (!Number.isFinite(date.getTime()) || date.getTime() < Date.parse(lastSyncTime.dateTime)) return;
    const parts = Object.fromEntries(syncTimeFormat.formatToParts(date).map(({type,value}) => [type,value]));
    lastSyncTime.dateTime = date.toISOString();
    lastSyncTime.textContent = `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
    lastSync.hidden = false;
    height();
  }
  function savedStatus() {
    status.hidden = false;
    status.textContent = publishedRevision === revision ? "已发布" : publishedRevision !== null ? "已保存，待发布" : "已加载";
    statusDetails();
  }
  function controls() {
    $("cloud-update").disabled = busy || uncertain || !backend || dirty();
    $("cloud-save").disabled = busy || uncertain || !dirty();
    $("cloud-publish").disabled = busy || uncertain || !backend || dirty();
    $("cloud-export").disabled = busy;
    $("cloud-signout").disabled = busy;
    $("cloud-login").querySelector("button").disabled = busy;
    raw.inert = busy;
    statusDetails();
  }
  async function task(action) {
    if (busy) return;
    busy = true;
    status.hidden = false;
    controls();
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; controls(); }
  }
  function height() {
    if (window.parent !== window) window.parent.postMessage({type:"listening-manager-height", height:document.body.offsetHeight + 4}, location.origin);
  }
  window.addEventListener("message", event => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== "listening-manager-theme") return;
    const {scheme, colors} = event.data;
    if (scheme !== "light" && scheme !== "dark") return;
    document.documentElement.dataset.userColorScheme = scheme;
    for (const name of ["--preview-surface","--preview-ink","--preview-line","--preview-accent","--preview-soft"]) {
      if (typeof colors?.[name] === "string" && CSS.supports("color", colors[name])) document.documentElement.style.setProperty(name, colors[name]);
    }
  });
  $("cloud-login").onsubmit = event => {
    event.preventDefault();
    task(async () => {
      const password = $("cloud-password").value;
      $("cloud-password").value = "";
      const client = StagingBackend.client("https://rpjlhcbxtajvnatjzbfu.supabase.co", $("cloud-key").value.trim());
      await client.signIn($("cloud-email").value.trim(), password);
      try {
        const entry = await client.read();
        if (!entry?.archive) throw new Error("云端档案为空，请先导入项目。");
        loading = true;
        const loaded = await ProjectFiles.load({text:async () => JSON.stringify(entry.archive)});
        if (!loaded) throw new Error("云端档案读取失败，请检查项目格式。");
        backend = client;
        revision = entry.revision;
        savedArchive = entry.archive;
        baseline = fingerprint(ProjectFiles.snapshot());
        uncertain = false;
        await readPublicationState(client);
        ListeningPreviewSync.saved(entry);
        $("cloud-login").hidden = true;
        $("cloud-actions").hidden = false;
        $("open-raw-records").click();
        savedStatus();
        client.syncStatus().then(result => {
          if (backend === client) showLastSync(result);
        }).catch(() => { /* An unavailable timestamp must not block access to the archive. */ });
      } catch (error) {
        await client.signOut().catch(() => {});
        throw error;
      } finally { loading = false; height(); }
    });
  };
  $("cloud-save").onclick = () => task(async () => {
    const archive = ProjectFiles.snapshot();
    try {
      const result = await backend.save(archive, revision);
      const fetched = await backend.read(result.revision);
      if (fetched?.revision !== result.revision || JSON.stringify(canonical(fetched.archive)) !== JSON.stringify(canonical(archive))) throw new Error("保存后核对失败，请导出当前项目，再退出并重新登录核对云端版本。");
      revision = fetched.revision;
      savedArchive = fetched.archive;
      baseline = fingerprint(archive);
      ListeningPreviewSync.saved(fetched);
      status.textContent = "已保存，待发布";
    } catch (error) {
      uncertain = true;
      throw new Error(error.message + " 请先导出当前项目，再重新登录读取最新版本。");
    }
  });
  $("cloud-publish").onclick = () => task(async () => {
    const data = ListeningPublicData.create(savedArchive,revision);
    const result = await backend.publish(data,revision);
    const fetched = await backend.readPublic();
    if (fetched?.revision !== revision || JSON.stringify(canonical(fetched)) !== JSON.stringify(canonical(data))) {
      throw new Error("发布结果尚未核对，请稍后重新读取公开统计。");
    }
    publishedRevision = revision;
    publication = result.publication;
    savedStatus();
  });
  $("cloud-update").title = "从 Last.fm 更新，成功后自动发布";
  $("cloud-update").onclick = () => task(async () => {
    if (dirty()) throw new Error("请先保存当前修改，再更新 Last.fm。");
    const job = await backend.requestUpdate();
    if (job.warning) {
      if (job.warning === "DISPATCH_CONFIGURATION_REQUIRED") {
        const names = (job.missing || []).filter(name => ["LISTENING_GITHUB_TOKEN","LISTENING_GITHUB_REPOSITORY"].includes(name));
        status.textContent = "尚未启动更新：请在 Supabase Edge Functions → Secrets 检查" + (names.length ? " " + names.join("、") : " GitHub 令牌和仓库名") + "。修正后等待两分钟即可重试。";
      } else if (job.warning === "DISPATCH_NETWORK_FAILED") {
        status.textContent = "尚未启动更新：Supabase 未能连接 GitHub。请两分钟后重试。";
      } else if (job.github_status) {
        const reasons = {401:"令牌无效或已过期",403:"请检查令牌是否允许该仓库的 Actions 写入，或是否受到访问限制",404:"请检查仓库访问权限及 lastfm-sync.yml 是否位于 main 分支",422:"请检查 main 分支和 workflow_dispatch 配置",429:"GitHub 请求频率受限"};
        const reason = reasons[job.github_status] || "请检查 GitHub 接口及服务状态";
        status.textContent = `尚未启动更新：GitHub 返回 ${job.github_status}，${reason}。修正后等待两分钟即可重试。`;
      } else {
        status.textContent = "尚未启动更新：触发结果未确认，请检查云端配置后重试。";
      }
      return;
    }
    if (!job.dispatched && job.state === "queued") {
      const seconds = Number.isFinite(job.retry_after_seconds) ? Math.max(1,job.retry_after_seconds) : 120;
      status.textContent = `尚无更新程序开始运行。请求仍在排队，请约 ${seconds} 秒后重试；也可在 GitHub Actions 查看任务。`;
      return;
    }
    if (!job.dispatch && !["queued","running"].includes(job.state)) {
      status.textContent = "刚刚已请求过更新，请稍后再试。";
      return;
    }
    const deadline = Date.now() + 180000;
    let phase = job.state;
    while (Date.now() < deadline) {
      status.textContent = phase === "running" ? "云端正在更新，完成后自动发布……" : "GitHub 已接受触发请求，正在等待更新程序启动……";
      await new Promise(resolve => setTimeout(resolve,3000));
      const result = await backend.syncStatus();
      phase = result.state;
      if (result.job_id !== job.job_id) throw new Error("云端任务已变化，请稍后重新登录查看最新数据。");
      if (result.state === "failed") throw new Error("本次更新失败，原有数据已保留。请在 GitHub Actions 查看任务结果后重试。");
      if (result.state !== "succeeded") continue;
      showLastSync(result);
      const entry = await backend.read();
      loading = true;
      try {
        if (!entry?.archive || !await ProjectFiles.load({text:async () => JSON.stringify(entry.archive)})) {
          throw new Error("更新已完成，但页面未重新载入，请导出当前项目后重新登录。");
        }
        revision = entry.revision;
        savedArchive = entry.archive;
        baseline = fingerprint(ProjectFiles.snapshot());
        await readPublicationState(backend);
        ListeningPreviewSync.saved(entry);
        $("open-raw-records").click();
        savedStatus();
      } finally { loading = false; height(); }
      return;
    }
    status.textContent = phase === "running" ? "云端仍在更新。页面已结束等待，关闭页面不会停止后台任务，请稍后重新登录查看。" : "GitHub 已接受请求，但更新程序尚未开始。请在 Actions 查看排队状态，两分钟后可重试触发。";
  });
  function downloadJson(value, filename) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value)],{type:"application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  const exportDialog = $("cloud-export-dialog");
  const exportMode = $("cloud-export-mode");
  const exportYear = $("cloud-export-year");
  const exportError = $("cloud-export-error");
  function exportFields() {
    const snapshot = exportMode.value === "snapshot";
    $("cloud-export-year-label").hidden = !snapshot;
    $("cloud-export-range").hidden = !snapshot || !exportYear.value;
    $("cloud-export-range").textContent = exportYear.value + "-01-01 — " + exportYear.value + "-12-31";
    exportError.hidden = true;
    $("cloud-export-submit").disabled = snapshot && !exportYear.value;
    if (snapshot && !exportYear.value) {
      exportError.textContent = "档案中没有已经结束且有播放记录的年份。";
      exportError.hidden = false;
    }
  }
  $("cloud-export").onclick = () => {
    exportMode.value = "archive";
    exportYear.replaceChildren(...ListeningSnapshot.years(savedArchive).map(year => {
      const option = document.createElement("option");
      option.value = String(year);
      option.textContent = String(year);
      return option;
    }));
    exportFields();
    exportDialog.showModal();
  };
  exportMode.addEventListener("change",exportFields);
  exportYear.addEventListener("change",exportFields);
  $("cloud-export-close").onclick = () => exportDialog.close();
  $("cloud-export-form").onsubmit = event => {
    event.preventDefault();
    try {
      if (exportMode.value === "snapshot") {
        if (dirty() || uncertain) throw new Error("请先保存修改，再导出年度快照。");
        const snapshot = ListeningSnapshot.create(savedArchive,revision,exportYear.value);
        downloadJson(snapshot,snapshot.year+".json");
      } else downloadJson(ProjectFiles.snapshot(),`listening-archive-cloud-${revision}-draft.json`);
      exportDialog.close();
    } catch (error) {
      exportError.textContent = error.message;
      exportError.hidden = false;
    }
  };
  $("cloud-signout").onclick = () => {
    if (dirty() && !confirm("有尚未保存的修改。确定退出并放弃这些修改吗？")) return;
    task(async () => {
      const client = backend;
      backend = null;
      lastSync.hidden = true;
      ListeningPreviewSync.clear();
      try { await client.signOut(); }
      finally {
        const statsPath = window.frameElement?.dataset.statsPath;
        if (statsPath) {
          const statsUrl = new URL(statsPath, window.parent.location.href);
          window.parent.location.replace(statsUrl.href);
        } else {
          location.reload();
        }
      }
    });
  };
  function archiveChanged() {
    if (loading || !backend) return;
    controls();
    if (dirty()) {
      status.hidden = false;
      status.textContent = "有未保存修改";
    } else if (status.textContent === "有未保存修改") savedStatus();
  }
  document.addEventListener("archive-render", archiveChanged);
  document.addEventListener("archive-change", archiveChanged);
  window.addEventListener("beforeunload", event => {
    if (dirty()) { event.preventDefault(); event.returnValue = ""; }
  });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(height).observe(document.body);
  controls();
  height();
})();
