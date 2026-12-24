"use strict";

(() => {
  async function load(app) {
    app.dataset.loading = "true";
    try {
      const snapshotMode = app.dataset.view === "snapshot";
      const config = globalThis.ListeningPublicConfig;
      const response = snapshotMode
        ? await fetch(app.dataset.snapshotSrc, {cache:"no-cache"})
        : config?.publishableKey
          ? await fetch(config.projectUrl + "/rest/v1/rpc/listening_public_read", {
              method:"POST", headers:{apikey:config.publishableKey,"Content-Type":"application/json"},
              body:"{}",cache:"no-store",redirect:"error"
            })
          : await fetch("/music/listening-assets/listening-daily.json", {cache:"no-cache"});
      if (!response.ok) throw new Error(snapshotMode ? "年度快照无法读取，请检查对应 JSON 文件是否已放入博客。" : "统计数据暂时无法读取，请稍后刷新。");
      const data = await response.json();
      if (!data) throw new Error("统计数据尚未发布，请稍后再来。");
      const daily = snapshotMode ? ListeningSnapshot.open(data,app.dataset.snapshotYear) : ListeningPublicData.open(data);
      app.dataset.archiveRevision = String(snapshotMode ? data.sourceRevision : data.revision);
      app.dataset.dataSource = snapshotMode ? "snapshot" : config?.publishableKey ? "supabase" : "file";
      const today = new Intl.DateTimeFormat("en-CA",{
        timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"
      }).format(new Date());
      const fixture = {daily,timeZone:"Asia/Shanghai",today,
        snapshot:snapshotMode ? {year:data.year,from:data.from,to:data.to} : null};
      if (!globalThis.ListeningStatsReady) {
        globalThis.ListeningStatsReady = new Promise((resolve,reject) => {
          const script = document.createElement("script");
          script.src = app.dataset.statsScript || "/music/listening-assets/stats.js?v=year-snapshot";
          script.onerror = () => reject(new Error("统计界面暂时无法加载，请刷新重试。"));
          script.onload = resolve;
          document.head.append(script);
        });
      }
      await globalThis.ListeningStatsReady;
      ListeningStats.mount(app,fixture);
      if (!snapshotMode) {
        globalThis.ListeningFixture = fixture;
        globalThis.ListeningPreviewSync?.receive(message => {
          fixture.daily = ListeningPublicData.open(message.daily);
          app.dataset.archiveRevision = String(message.revision);
          app.dispatchEvent(new Event("listening-fixture-change"));
        });
      }
    } catch (error) { app.textContent = error.message; }
  }
  for (const app of document.querySelectorAll('.listening[data-view="stats"],.listening[data-view="snapshot"]')) {
    if (!app.dataset.loading) load(app);
  }
})();
