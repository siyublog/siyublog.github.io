"use strict";

(() => {
  const timeZone = "Asia/Shanghai";
  const dayOf = ListeningCore.dayFormatter(timeZone);
  const currentYear = () => Number(dayOf(Date.now()).slice(0,4));

  function years(archive) {
    const deleted = new Set(archive.deletedPlays || []);
    return [...new Set(archive.records
      .filter(record => !deleted.has(ListeningCore.playKey(record)))
      .map(record => Number(dayOf(record.timestamp).slice(0,4))))]
      .filter(year => year >= 1900 && year < currentYear()).sort((a,b) => b-a);
  }

  function create(archive, revision, year) {
    year = Number(year);
    if (!Number.isInteger(year) || year < 1900 || year >= currentYear()) {
      throw new Error("请选择已经结束的年份。");
    }
    const from = year + "-01-01", to = year + "-12-31";
    const daily = ListeningPublicData.create(archive, revision);
    const rows = daily.rows.filter(row => row.day <= to);
    if (!rows.some(row => row.day >= from)) throw new Error("这个年份没有可导出的播放记录。");
    const trackIds = new Set(rows.map(row => row.track));
    const albumIds = new Set(rows.map(row => ListeningCore.normalize(row.album)).filter(Boolean));
    const tracks = daily.tracks.filter(track => trackIds.has(track.id));
    const albumArtists = Object.fromEntries(Object.entries(daily.albumArtists).filter(([id]) => albumIds.has(id)));
    const through = rows.reduce((latest,row) => row.day > latest ? row.day : latest, "");
    return {
      format:"listening-year-snapshot", version:1, year, from, to,
      createdAt:new Date().toISOString(), sourceRevision:revision,
      data:{format:daily.format,version:daily.version,revision,timeZone,through,tracks,albumArtists,rows}
    };
  }

  function open(snapshot, expectedYear) {
    const year = Number(expectedYear);
    if (snapshot?.format !== "listening-year-snapshot" || snapshot.version !== 1 ||
        snapshot.year !== year || snapshot.from !== year+"-01-01" || snapshot.to !== year+"-12-31" ||
        snapshot.data?.timeZone !== timeZone || snapshot.data.rows?.some(row => row.day > snapshot.to)) {
      throw new Error("年度快照格式或年份不匹配。");
    }
    const daily = ListeningPublicData.open(snapshot.data);
    return {...daily,history(kind) {
      // A completed year includes the quiet days after its last scrobble.
      return {...daily.history(kind),last:PeriodCore.ordinal(snapshot.to)};
    }};
  }

  globalThis.ListeningSnapshot = {years,create,open};
})();
