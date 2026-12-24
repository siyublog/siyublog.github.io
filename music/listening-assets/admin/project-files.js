(function () {
  "use strict";
  let handle = null, saving = false;
  const types = [{ description:"听歌档案项目 JSON", accept:{ "application/json":[".json"] } }];
  function reset() { handle = null; update(); }
  function update() {
    $("project-file-status").textContent = handle ? "项目文件 · " + handle.name : "保存项目时可选择文件位置";
    $("save-project").disabled = !state.records.length || state.busy || saving;
  }
  function snapshot() {
    return { format:"listening-archive", version:1, savedAt:new Date().toISOString(), filename:state.filename,
      records:state.records, durations:state.durations, playReviews:state.playReviews, creditLinks:state.creditLinks, playEdits:state.playEdits,
      deletedPlays:[...state.deletedPlays], hiddenCreditReviews:[...state.hiddenCreditReviews],
      settings:{ ...settings(), preset:$("preset").value }, lastfm:state.lastfm };
  }
  async function save(asNew = false) {
    if (!state.records.length || saving || state.busy) return;
    saving = true; state.busy = true; update();
    const name = "listening-archive-" + C.dayFormatter("Asia/Shanghai")(Date.now()) + ".json";
    let stream;
    try {
      let target = asNew ? null : handle;
      if (window.showSaveFilePicker) {
        if (!target) target = await window.showSaveFilePicker({ id:"listening-project", suggestedName:handle?.name || name, types });
        if (target.queryPermission && await target.queryPermission({mode:"readwrite"}) !== "granted") {
          if (await target.requestPermission({mode:"readwrite"}) !== "granted") throw new Error("未获得写入许可，请使用另存为选择文件。");
        }
        stream = await target.createWritable();
        await stream.write(JSON.stringify(snapshot())); await stream.close(); stream = null;
        handle = target; update();
        tell("已保存到 " + handle.name + "。下次载入此文件，再从 API 更新即可。");
      } else {
        const chosen = prompt("保存文件名（保存位置由浏览器的下载设置决定）", handle?.name || name);
        if (!chosen) return;
        download(chosen.endsWith(".json") ? chosen : chosen + ".json", JSON.stringify(snapshot()), "application/json");
        tell("已生成项目下载。若需每次选择路径，请在浏览器下载设置中开启下载前询问保存位置，或使用 Chrome / Edge。");
      }
    } catch (error) {
      if (stream) { try { await stream.abort(); } catch {} }
      if (error.name !== "AbortError") tell("保存失败，当前数据仍在页面中。" + error.message, true);
    } finally { saving = false; state.busy = false; update(); }
  }
  async function load(file, selectedHandle = null) {
    const success = await loadProject(file);
    if (success) { handle = selectedHandle; update(); document.dispatchEvent(new Event("project-loaded")); }
    return success;
  }
  async function open() {
    if (state.running || state.busy) return tell("请先停止当前任务，再载入项目。", true);
    if (!window.showOpenFilePicker) return $("project-input").click();
    try {
      const [selected] = await window.showOpenFilePicker({id:"listening-project", multiple:false, types});
      await load(await selected.getFile(), selected);
    } catch (error) { if (error.name !== "AbortError") tell("打开项目失败。" + error.message, true); }
  }
  window.ProjectFiles = { reset, update, snapshot, save, load, open };
  $("welcome-load").addEventListener("click", open);
  document.addEventListener("archive-render", update);
  update();
})();
