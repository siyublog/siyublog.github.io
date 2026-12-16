"use strict";

(async () => {
  const app = document.querySelector("#listening-app");
  try {
    const config = globalThis.ListeningPublicConfig;
    const response = config?.publishableKey
      ? await fetch(config.projectUrl + "/rest/v1/rpc/listening_public_read", {
          method:"POST", headers:{apikey:config.publishableKey,"Content-Type":"application/json"},
          body:"{}",cache:"no-store",redirect:"error"
        })
      : await fetch("/music/listening-assets/listening-daily.json", {cache:"no-cache"});
    if (!response.ok) throw new Error("统计数据暂时无法读取，请稍后刷新。");
    const data = await response.json();
    if (!data) throw new Error("统计数据尚未发布，请稍后再来。");
    const daily = ListeningPublicData.open(data);
    app.dataset.archiveRevision = String(data.revision);
    app.dataset.dataSource = config?.publishableKey ? "supabase" : "file";
    const today = new Intl.DateTimeFormat("en-CA",{
      timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"
    }).format(new Date());
    globalThis.ListeningFixture = {daily,timeZone:"Asia/Shanghai",today};
    const script = document.createElement("script");
    script.src = "/music/listening-assets/stats.js";
    script.onerror = () => { app.textContent = "统计界面暂时无法加载，请刷新重试。"; };
    script.onload = () => {
      ListeningPreviewSync.receive(message => {
        ListeningFixture.daily = ListeningPublicData.open(message.daily);
        app.dataset.archiveRevision = String(message.revision);
        window.dispatchEvent(new Event("listening-fixture-change"));
      });
    };
    document.head.append(script);
  } catch (error) { app.textContent = error.message; }
})();
