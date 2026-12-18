"use strict";

(() => {
  const timeZone = "Asia/Shanghai";
  const dayOf = ListeningCore.dayFormatter(timeZone);
  const currentYear = () => Number(dayOf(Date.now()).slice(0,4));
  const isDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value+"T00:00:00Z")) &&
    new Date(value+"T00:00:00Z").toISOString().slice(0,10) === value;

  function years(archive) {
    const deleted = new Set(archive.deletedPlays || []);
    return [...new Set(archive.records
      .filter(record => !deleted.has(ListeningCore.playKey(record)))
      .map(record => Number(dayOf(record.timestamp).slice(0,4))))]
      .filter(year => year >= 1900 && year < currentYear()).sort((a,b) => b-a);
  }

  function identifier(snapshot) {
    const year = snapshot.from?.slice(0,4);
    return snapshot.from === year+"-01-01" && snapshot.to === year+"-12-31"
      ? year : snapshot.from+"_"+snapshot.to;
  }

  function createRange(archive, revision, from, to) {
    if (!isDate(from) || !isDate(to)) throw new Error("请先填写有效的开始日期和结束日期。");
    if (from > to) throw new Error("开始日期不能晚于结束日期。");
    if (to > dayOf(Date.now())) throw new Error("结束日期不能晚于今天。");
    const daily = ListeningPublicData.create(archive, revision);
    const rows = daily.rows.filter(row => row.day <= to);
    if (!rows.some(row => row.day >= from)) throw new Error("这个时段没有可导出的播放记录。");
    const trackIds = new Set(rows.map(row => row.track));
    const albumIds = new Set(rows.map(row => ListeningCore.normalize(row.album)).filter(Boolean));
    const tracks = daily.tracks.filter(track => trackIds.has(track.id));
    const albumArtists = Object.fromEntries(Object.entries(daily.albumArtists).filter(([id]) => albumIds.has(id)));
    const through = rows.reduce((latest,row) => row.day > latest ? row.day : latest, "");
    const wholeYear = from.slice(0,4) === to.slice(0,4) && from.endsWith("-01-01") && to.endsWith("-12-31");
    return {
      format:wholeYear ? "listening-year-snapshot" : "listening-range-snapshot", version:1,
      ...(wholeYear ? {year:Number(from.slice(0,4))} : {}), from, to,
      createdAt:new Date().toISOString(), sourceRevision:revision,
      data:{format:daily.format,version:daily.version,revision,timeZone,through,tracks,albumArtists,rows}
    };
  }

  function create(archive, revision, year) {
    year = Number(year);
    if (!Number.isInteger(year) || year < 1900 || year >= currentYear()) {
      throw new Error("请选择已经结束的年份。");
    }
    return createRange(archive,revision,year+"-01-01",year+"-12-31");
  }

  function open(snapshot, expectedIdentifier) {
    const annual = snapshot?.format === "listening-year-snapshot";
    if ((!annual && snapshot?.format !== "listening-range-snapshot") || snapshot.version !== 1 ||
        !isDate(snapshot.from) || !isDate(snapshot.to) || snapshot.from > snapshot.to ||
        identifier(snapshot) !== String(expectedIdentifier) ||
        (annual && (snapshot.from !== snapshot.year+"-01-01" || snapshot.to !== snapshot.year+"-12-31")) ||
        snapshot.data?.timeZone !== timeZone || !Array.isArray(snapshot.data.rows) ||
        snapshot.data.rows.some(row => row.day > snapshot.to)) {
      throw new Error("统计快照格式或日期范围不匹配。");
    }
    const daily = ListeningPublicData.open(snapshot.data);
    return {...daily,history(kind) {
      return {...daily.history(kind),last:PeriodCore.ordinal(snapshot.to)};
    }};
  }

  globalThis.ListeningSnapshot = {years,create,createRange,identifier,open};
})();
