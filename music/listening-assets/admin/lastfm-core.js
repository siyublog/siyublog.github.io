(function (root) {
  "use strict";
  const WEEK = 7 * 86400;
  function readMetadata(value) {
    if (!value) return { user: "", lastSyncAt: "", lastSyncTo: 0, pending: null };
    if (typeof value !== "object" || typeof value.user !== "string" || value.user.length > 100) throw new Error("项目中的 Last.fm 账号无效。");
    const result = { user: value.user.trim(), lastSyncAt: "", lastSyncTo: 0, pending: null };
    if (value.lastSyncAt && Number.isFinite(Date.parse(value.lastSyncAt))) result.lastSyncAt = value.lastSyncAt;
    if (Number.isSafeInteger(value.lastSyncTo) && value.lastSyncTo >= 0) result.lastSyncTo = value.lastSyncTo;
    if (value.pending) {
      const p = value.pending;
      if (!Number.isSafeInteger(p.from) || !Number.isSafeInteger(p.to) || p.from < 0 || p.to < p.from ||
          !Number.isSafeInteger(p.nextPage) || p.nextPage < 1 || p.nextPage > 10000001 || !Array.isArray(p.records) ||
          !Number.isSafeInteger(p.total) || p.total < 0 || !Number.isSafeInteger(p.totalPages) || p.totalPages < 1 ||
          !["auto", "all"].includes(p.mode)) throw new Error("项目中的未完成同步信息无效。");
      const records = p.records.map(r => {
        if (!r || typeof r.artist !== "string" || typeof r.track !== "string" ||
            !Number.isSafeInteger(r.timestamp) || r.timestamp < p.from * 1000 || r.timestamp > p.to * 1000) throw new Error("项目中的暂存同步记录无效。");
        return { artist:r.artist, track:r.track, album:typeof r.album === "string" ? r.album : "", albumArtist:"", timestamp:r.timestamp };
      });
      result.pending = { from:p.from, to:p.to, mode:p.mode, nextPage:p.nextPage, total:p.total, totalPages:p.totalPages, records };
    }
    return result;
  }
  function parsePage(data, from, to) {
    if (data.error) throw new Error("Last.fm 请求失败（" + data.error + "）。");
    const recent = data.recenttracks, attr = recent?.["@attr"];
    if (!recent || !attr) throw new Error("Last.fm 返回的数据格式不完整，请重试。");
    const total = Number(attr.total), totalPages = Math.max(1, Number(attr.totalPages));
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(totalPages) || totalPages > 10000000) throw new Error("Last.fm 返回的分页信息无效。");
    const tracks = recent.track === undefined ? [] : Array.isArray(recent.track) ? recent.track : [recent.track];
    const records = [];
    for (const t of tracks) {
      if (t?.["@attr"]?.nowplaying === "true" || t?.["@attr"]?.nowplaying === true) continue;
      const seconds = Number(t?.date?.uts);
      const artist = typeof t?.artist === "string" ? t.artist : t?.artist?.["#text"] || t?.artist?.name;
      if (!Number.isSafeInteger(seconds) || seconds < from || seconds > to ||
          (artist != null && typeof artist !== "string") || (t.name != null && typeof t.name !== "string")) {
        throw new Error("Last.fm 返回了格式无效的历史记录；本次同步暂未合并，请重试。");
      }
      records.push({ artist:artist?.trim() ?? "", track:t.name?.trim() ?? "", album:typeof t.album === "string" ? t.album : t.album?.["#text"] || "", albumArtist:"", timestamp:seconds * 1000 });
    }
    if (total > 0 && !records.length && tracks.length === 0) throw new Error("Last.fm 返回了空分页，请稍后重试。");
    return { records, total, totalPages };
  }
  function startCheckpoint(records, metadata, mode, now) {
    let latest = 0;
    for (const record of records) latest = Math.max(latest, Math.floor(record.timestamp / 1000));
    const cursor = metadata.lastSyncTo || latest;
    return { from: mode === "all" ? 0 : Math.max(0, cursor - WEEK), to: now, mode, nextPage:1, total:0, totalPages:1, records:[] };
  }
  async function sync({ records, metadata, user, mode = "auto", request, onProgress = () => {}, signal, now = Math.floor(Date.now()/1000) }) {
    if (metadata.user && metadata.user.toLowerCase() !== user.toLowerCase()) throw new Error("此项目属于 " + metadata.user + "，请使用相同账号更新；其他账号请另建项目。");
    metadata.user = user;
    if (!metadata.pending || metadata.pending.mode !== mode) metadata.pending = startCheckpoint(records, metadata, mode, now);
    const p = metadata.pending;
    if (p.to > now || p.from > p.to) throw new Error("同步时间范围异常，请校准系统时间或选择重新同步。");
    const checkStop = () => { if (signal?.aborted) { const e = new Error("同步已停止"); e.name = "AbortError"; throw e; } };
    async function page(number) {
      checkStop();
      const data = await request({ user, from:p.from, to:p.to, page:number }, signal);
      checkStop();
      return parsePage(data, p.from, p.to);
    }
    // Verify the fixed snapshot before resuming: delayed uploads can move page boundaries.
    const first = await page(1);
    if (p.nextPage > 1 && (p.total !== first.total || p.totalPages !== first.totalPages)) { p.records = []; p.nextPage = 1; }
    p.total = first.total; p.totalPages = first.totalPages;
    if (p.nextPage === 1) { p.records.push(...first.records); p.nextPage = 2; }
    onProgress(p);
    while (p.nextPage <= p.totalPages) {
      const result = await page(p.nextPage);
      if (result.total !== p.total || result.totalPages !== p.totalPages) {
        p.records = []; p.nextPage = 1;
        throw new Error("同步期间历史记录发生变化，请再次点击 API 更新，重新核对本次范围。");
      }
      p.records.push(...result.records); p.nextPage++; onProgress(p);
    }
    checkStop();
    if (p.records.length !== p.total) {
      p.records = []; p.nextPage = 1;
      throw new Error("Last.fm 返回的记录数与分页总数不一致，请再次更新核对，本次未合并。");
    }
    return { incoming:p.records, metadata:{ user, lastSyncAt:new Date().toISOString(), lastSyncTo:p.to, pending:null } };
  }
  const api = { readMetadata, parsePage, startCheckpoint, sync };
  root.LastfmCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
