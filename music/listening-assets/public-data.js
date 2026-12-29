"use strict";

(() => {
  const C = ListeningCore;
  const P = PeriodCore;
  const timeZone = "Asia/Shanghai";
  const dayOf = C.dayFormatter(timeZone);

  function create(archive, revision) {
    const deleted = new Set(archive.deletedPlays || []);
    const active = archive.records.filter(record => !deleted.has(C.playKey(record)));
    const records = C.applyPlayEdits(C.uniqueRecords(active, true).records, archive.playEdits || {});
    const catalog = C.buildCatalog(records, true, archive.creditLinks || []);
    const report = C.aggregate(records, catalog, archive.durations || {}, {
      timeZone, timeMethod:"gap", confirmSpecial:true, playReviews:archive.playReviews || {}
    });
    const tracks = [...catalog.tracks.values()].map(track => ({
      id:track.id, name:track.track, artist:track.artist, artists:[...track.artists]
    }));
    const days = new Map();
    for (const record of records) {
      const day = dayOf(record.timestamp);
      const track = catalog.mapping.get(C.keyOf(record.artist, record.track));
      const album = record.album || "";
      const key = JSON.stringify([day,track,C.normalize(album)]);
      if (!days.has(key)) days.set(key, {day,track,album,plays:0,seconds:0});
      const row = days.get(key);
      row.plays++;
      row.seconds += report.estimates.get(record)?.seconds ?? 0;
    }
    const rows = [...days.values()];
    const albumArtists = Object.fromEntries(catalog.albumArtists || []);
    const through = rows.reduce((latest,row) => row.day > latest ? row.day : latest, "");
    return {format:"listening-daily",version:1,revision,timeZone,through,tracks,albumArtists,rows};
  }

  function open(data) {
    if (data?.format !== "listening-daily" || data.version !== 1 || !Array.isArray(data.rows) || !Array.isArray(data.tracks)) {
      throw new Error("统计数据格式无效。");
    }
    const metadata = new Map(data.tracks.map(track => [track.id,track]));
    for (const row of data.rows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !metadata.has(row.track) ||
          !Number.isSafeInteger(row.plays) || row.plays < 1 || !Number.isFinite(row.seconds) || row.seconds < 0) {
        throw new Error("统计数据包含无效记录。");
      }
    }
    function aggregate(settings) {
      const tracks = new Map(), artists = new Map(), albums = new Map(), days = new Set();
      let plays = 0, seconds = 0;
      function add(map,id,name,artist,row) {
        if (!map.has(id)) map.set(id,{id,name,artist,plays:0,seconds:0,days:new Set()});
        const item = map.get(id);
        item.plays += row.plays;
        item.seconds += row.seconds;
        item.days.add(row.day);
      }
      for (const row of data.rows) {
        if (settings.from && row.day < settings.from || settings.to && row.day > settings.to) continue;
        const track = metadata.get(row.track);
        plays += row.plays;
        seconds += row.seconds;
        days.add(row.day);
        add(tracks,track.id,track.name,track.artist,row);
        for (const name of track.artists) add(artists,C.normalize(name),name,"",row);
        if (row.album) add(albums,C.normalize(row.album),row.album,data.albumArtists?.[C.normalize(row.album)] || "",row);
      }
      const finalize = map => [...map.values()].map(({days,...item}) => ({...item,listeningDays:days.size}));
      return {plays,seconds,activeDays:days.size,tracks:finalize(tracks),artists:finalize(artists),albums:finalize(albums)};
    }
    function history(kind) {
      const tracks = new Map();
      let first = Infinity, last = -Infinity;
      function add(id,name,artist,row,day) {
        if (!tracks.has(id)) tracks.set(id,{id,track:name,artist,days:[]});
        const target = tracks.get(id).days;
        for (let count=0; count<row.plays; count++) target.push(day);
      }
      for (const row of data.rows) {
        const day = P.ordinal(row.day), track = metadata.get(row.track);
        first = Math.min(first,day);
        last = Math.max(last,day);
        if (kind === "artists") {
          for (const name of track.artists) add(C.normalize(name),name,"",row,day);
        } else if (kind === "albums") {
          if (row.album) add(C.normalize(row.album),row.album,data.albumArtists?.[C.normalize(row.album)] || "",row,day);
        } else add(track.id,track.name,track.artist,row,day);
      }
      for (const track of tracks.values()) track.days.sort((a,b) => a-b);
      return {tracks,first,last,kind};
    }
    const dates = data.rows.map(row => row.day).sort();
    return {aggregate,history,bounds:dates.length ? {from:dates[0],to:dates.at(-1)} : null,data};
  }
  globalThis.ListeningPublicData = {create,open};
})();
