(function (root) {
  "use strict";

  const normalize = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en");
  const keyOf = (...parts) => JSON.stringify(parts.map(normalize));
  const cleanHeader = value => normalize(value).replace(/[ _-]/g, "");

  function splitArtistCredit(credit) {
    const names = new Map();
    for (const part of credit.split(/[/／]/u)) {
      const name = part.trim(), key = normalize(name);
      if (key && !names.has(key)) names.set(key,name);
    }
    return [...names.values()];
  }

  function delimiterFor(text) {
    const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
    const scores = [",", ";", "\t"].map(delimiter => {
      let inside = false, count = 0;
      for (let i = 0; i < first.length; i++) {
        if (first[i] === '"') {
          if (inside && first[i + 1] === '"') i++;
          else inside = !inside;
        } else if (!inside && first[i] === delimiter) count++;
      }
      return { delimiter, count };
    });
    return scores.sort((a, b) => b.count - a.count)[0].delimiter;
  }

  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, "");
    const delimiter = delimiterFor(text);
    const rows = [];
    let row = [], cell = "", inside = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"' && (inside || cell === "")) {
        if (inside && text[i + 1] === '"') { cell += '"'; i++; }
        else inside = !inside;
      } else if (!inside && char === delimiter) {
        row.push(cell); cell = "";
      } else if (!inside && (char === "\r" || char === "\n")) {
        row.push(cell);
        if (row.some(value => value !== "")) rows.push(row);
        row = []; cell = "";
        if (char === "\r" && text[i + 1] === "\n") i++;
      } else cell += char;
    }
    if (inside) throw new Error("CSV 中有未闭合的引号，请重新导出文件。");
    if (cell !== "" || row.length) {
      row.push(cell);
      if (row.some(value => value !== "")) rows.push(row);
    }
    return rows;
  }

  function columnIndex(headers, names) {
    const wanted = new Set(names.map(cleanHeader));
    return headers.findIndex(header => wanted.has(cleanHeader(header)));
  }

  function parseTimestamp(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    if (/^-?\d+(\.\d+)?$/.test(raw)) {
      const number = Number(raw);
      const timestamp = Math.abs(number) < 1e11 ? number * 1000 : number;
      return Number.isFinite(timestamp) && timestamp >= 0 && timestamp < 8640000000000000 ? timestamp : null;
    }
    const numericDate = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;
    // Exports without an explicit zone are interpreted as UTC, independent of the device.
    const date = numericDate.test(raw) ? raw.replace(" ", "T") + (raw.length === 10 ? "T00:00:00Z" : "Z") : raw;
    const timestamp = Date.parse(date);
    return Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : null;
  }

  function parseScrobbles(text) {
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error("文件中没有可读取的播放记录。");
    const headers = rows[0];
    const artistIndex = columnIndex(headers, ["Artist", "artist_name", "艺术家", "歌手"]);
    const albumIndex = columnIndex(headers, ["Album", "album_name", "专辑", "专辑名"]);
    const trackIndex = columnIndex(headers, ["Track", "track_name", "Title", "曲名", "歌曲"]);
    let dateIndex = headers.findIndex(header => /^date#/i.test(header.trim()));
    if (dateIndex < 0) dateIndex = columnIndex(headers, ["uts", "timestamp", "date", "utc_time", "played_at", "播放时间", "时间戳"]);
    const preciseDateIndex = columnIndex(headers, ["uts", "timestamp", "Timestamp_ms"]);
    if (preciseDateIndex >= 0) dateIndex = preciseDateIndex;
    const albumArtistIndex = columnIndex(headers, ["albumartist", "album_artist", "专辑艺术家"]);
    if (artistIndex < 0 || trackIndex < 0 || dateIndex < 0) {
      throw new Error("需要逐次播放明细，至少包含 Artist、Track 和时间戳。每首歌播放次数的汇总表无法还原日期。");
    }
    const records = [], rejected = [];
    rows.slice(1).forEach((row, i) => {
      const rawDate = row[dateIndex];
      const utcText = cleanHeader(headers[dateIndex]) === "utctime";
      const needsZone = utcText && rawDate && !/^[\d.]+$/.test(rawDate.trim()) && !/(?:Z|[+-]\d{2}:?\d{2}|UTC|GMT)\s*$/i.test(rawDate.trim());
      const timestamp = parseTimestamp(needsZone ? rawDate + " UTC" : rawDate);
      const artist = String(row[artistIndex] ?? "").trim();
      const track = String(row[trackIndex] ?? "").trim();
      if (row.length !== headers.length || timestamp === null || !artist || !track) {
        rejected.push({ line: i + 2, reason: row.length !== headers.length ? "列数不匹配" : timestamp === null ? "缺少有效时间" : "缺少艺术家或曲名" });
        return;
      }
      records.push({
        artist, track, album: String(row[albumIndex] ?? "").trim(),
        albumArtist: String(row[albumArtistIndex] ?? "").trim(), timestamp
      });
    });
    if (!records.length) throw new Error("没有有效的播放记录，请检查文件表头和时间戳。");
    return { records, rejected, headers };
  }

  function uniqueRecords(records, deduplicate) {
    if (!deduplicate) return { records: records.slice(), duplicates: 0 };
    const merged = mergeScrobbles([], records);
    return { records: merged.records, duplicates: merged.duplicates };
  }

  function mergeScrobbles(existing, incoming, {preserveCopies = false} = {}) {
    const output = [], seen = new Map();
    const existingCounts = new Map(), incomingCounts = new Map();
    let duplicates = 0, existingDuplicates = 0, added = 0, enriched = 0, albumConflicts = 0;
    for (const [records, isNew] of [[existing, false], [incoming, true]]) {
      for (const record of records) {
        const key = playKey(record);
        if (preserveCopies) {
          const counts = isNew ? incomingCounts : existingCounts;
          const count = (counts.get(key) || 0) + 1;
          counts.set(key,count);
          // Keep raw copies and use multiplicity to avoid adding them again on resync.
          if (!isNew || count > (existingCounts.get(key) || 0)) {
            if (!seen.has(key)) seen.set(key,output.length);
            output.push({...record});
            if (isNew) added++;
            continue;
          }
        }
        if (seen.has(key)) {
          const prior = output[seen.get(key)];
          if (isNew) duplicates++; else existingDuplicates++;
          let changed = false;
          for (const field of ["album", "albumArtist"]) {
            if (!prior[field] && record[field]) { prior[field] = record[field]; changed = true; }
          }
          if (changed) enriched++;
          if (prior.album && record.album && normalize(prior.album) !== normalize(record.album)) albumConflicts++;
        } else {
          seen.set(key, output.length);
          output.push({ ...record });
          if (isNew) added++;
        }
      }
    }
    return { records: output, added, duplicates, existingDuplicates, enriched, albumConflicts };
  }

  function mostCommon(counter) {
    return [...counter].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))[0]?.[0] ?? "";
  }

  function readCreditLinks(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error("项目中的曲目合并规则无效。");
    return value.map(link => {
      if (!Array.isArray(link) || link.length !== 3 || link.some(part => typeof part !== "string" || !part.trim()) || normalize(link[1]) === normalize(link[2])) {
        throw new Error("项目中的曲目合并规则无效。");
      }
      return link;
    });
  }

  const editablePlayFields = ["track", "artist", "album", "albumArtist"];

  function readPlayEdits(value) {
    if (value === undefined) return {};
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("播放记录更正格式无效。");
    const edits = {};
    for (const [key, fields] of Object.entries(value)) {
      const parts = JSON.parse(key);
      if (!Array.isArray(parts) || parts.length !== 3 || !Number.isFinite(parts[0]) || parts.slice(1).some(part => typeof part !== "string") || !fields || typeof fields !== "object") throw new Error("播放记录更正格式无效。");
      const edit = {};
      for (const field of editablePlayFields) {
        if (!Object.hasOwn(fields, field)) continue;
        const text = fields[field];
        if (typeof text !== "string" || ((field === "track" || field === "artist") && !text.trim())) throw new Error("播放记录更正字段无效。");
        edit[field] = text;
      }
      if (Object.keys(edit).length) edits[key] = edit;
    }
    return edits;
  }

  function applyPlayEdits(records, edits) {
    return records.map(record => {
      const edit = edits[playKey(record)];
      return edit ? { ...record, ...edit, original: record } : record;
    });
  }

  function buildCatalog(records, mergeCredits, creditLinks = []) {
    const entries = new Map();
    for (const record of records) {
      const id = keyOf(record.artist, record.track);
      if (!entries.has(id)) entries.set(id, { id, artist: record.artist, track: record.track, count: 0, albums: new Set(), versions: new Map(), originals: new Map() });
      const entry = entries.get(id);
      entry.count++;
      entry.versions.set(normalize(record.album), record.album || "");
      if (record.original) {
        const album = normalize(record.album);
        const { artist, track, album: sourceAlbum } = record.original;
        if (!entry.originals.has(album)) entry.originals.set(album, new Map());
        entry.originals.get(album).set(keyOf(artist,track,sourceAlbum), { artist, track, album: sourceAlbum });
      }
      if (record.album) entry.albums.add(normalize(record.album));
    }
    const parent = new Map([...entries.keys()].map(id => [id, id]));
    function find(id) {
      let current = id;
      while (parent.get(current) !== current) current = parent.get(current);
      while (id !== current) { const next = parent.get(id); parent.set(id, current); id = next; }
      return current;
    }
    const approvedAliases = new Map();
    for (const [title, first, second] of creditLinks) {
      const a = keyOf(first, title), b = keyOf(second, title);
      if (!parent.has(a)) parent.set(a,a);
      if (!parent.has(b)) parent.set(b,b);
      parent.set(find(a),find(b));
      approvedAliases.set(a,{artist:first,track:title});
      approvedAliases.set(b,{artist:second,track:title});
    }
    const aliasGroups = new Map();
    for (const [id, alias] of approvedAliases) {
      const root = find(id);
      if (!aliasGroups.has(root)) aliasGroups.set(root,[]);
      aliasGroups.get(root).push(alias);
    }
    const aliasesByEntry = new Map([...approvedAliases.keys()].map(id=>[id,aliasGroups.get(find(id))]));
    if (mergeCredits) {
      const release = new Map();
      for (const entry of entries.values()) {
        for (const album of entry.albums) {
          const key = keyOf(entry.track, album);
          if (release.has(key)) parent.set(find(entry.id), find(release.get(key)));
          else release.set(key, entry.id);
        }
      }
    }
    const components = new Map();
    for (const entry of entries.values()) {
      const id = find(entry.id);
      if (!components.has(id)) components.set(id, []);
      components.get(id).push(entry);
    }
    const tracks = new Map(), mapping = new Map();
    for (const members of components.values()) {
      members.sort((a, b) => b.count - a.count || a.artist.localeCompare(b.artist, "zh-CN"));
      const chosen = members[0];
      const id = [...members.map(member => member.id)].sort()[0];
      const track = {
        id, artist: chosen.artist, track: chosen.track,
        artists: splitArtistCredit(chosen.artist),
        aliases: members.map(member => ({ artist: member.artist, track: member.track })),
        albums: new Set(members.flatMap(member => [...member.albums])),
        versions: [...new Set(members.flatMap(member => [...member.versions.keys()]))].map(album => ({
          album: members.find(member => member.versions.has(album)).versions.get(album),
          originals: members.flatMap(member => [...(member.originals.get(album)?.values() || [])]),
          ownAliases: members.filter(member => member.versions.has(album)).map(member => ({artist:member.artist,track:member.track})),
          aliases: [...new Map(members.filter(member => member.versions.has(album)).flatMap(member => [
            {artist:member.artist, track:member.track}, ...(aliasesByEntry.get(member.id) || [])
          ]).map(alias=>[keyOf(alias.artist,alias.track),alias])).values()]
        }))
      };
      tracks.set(id, track);
      members.forEach(member => mapping.set(member.id, id));
    }
    return { tracks, mapping, albumArtists: indexAlbumArtists(records) };
  }

  function indexAlbumArtists(records) {
    const albums = new Map();
    for (const record of records) {
      const album = normalize(record.album);
      if (!album) continue;
      if (!albums.has(album)) albums.set(album,{explicit:new Map(),credits:new Map()});
      const {explicit,credits} = albums.get(album);
      if (normalize(record.albumArtist)) explicit.set(normalize(record.albumArtist),record.albumArtist.trim());
      const credit = normalize(record.artist);
      if (credit && !credits.has(credit)) credits.set(credit,splitArtistCredit(record.artist));
    }
    const artistsByAlbum = new Map();
    for (const [name,{explicit,credits}] of albums) {
      if (explicit.size === 1) {
        artistsByAlbum.set(name,explicit.values().next().value);
        continue;
      }
      if (explicit.size || !credits.size) continue;
      const [first,...rest] = [...credits.values()];
      if (!rest.length) {
        artistsByAlbum.set(name,first.join(" / "));
        continue;
      }
      const others = rest.map(artists=>new Set(artists.map(normalize)));
      const shared = first.filter(artist=>others.every(names=>names.has(normalize(artist))));
      if (shared.length === 1) artistsByAlbum.set(name,shared[0]);
    }
    return artistsByAlbum;
  }

  function dayFormatter(timeZone) {
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    return timestamp => {
      const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(part => [part.type, part.value]));
      return parts.year + "-" + parts.month + "-" + parts.day;
    };
  }

  function durationTargets(track) {
    if (track.albumScoped) return [track];
    return (track.versions || [{album:"",aliases:track.aliases}]).map(version => ({
      ...track, album:version.album, albumScoped:true, aliases:version.aliases, ownAliases:version.ownAliases, originals:version.originals,
      artist:(version.ownAliases || version.aliases)[0]?.artist || track.artist,
      track:(version.ownAliases || version.aliases)[0]?.track || track.track,
      albums:new Set(version.album ? [normalize(version.album)] : [])
    }));
  }

  function getDuration(track, durations, record) {
    if (!record && !track.albumScoped) {
      const targets = durationTargets(track);
      const values = targets.map(target => getDuration(target, durations));
      if (values.some(value => !value)) return null;
      return values.length && values.every(value => value.seconds === values[0].seconds) ? values[0] : null;
    }
    const album = record ? record.album || "" : track.album || "";
    const version = record && track.versions?.find(entry => normalize(entry.album) === normalize(album));
    const aliases = [record || {artist:track.artist,track:track.track}, ...(version?.aliases || track.aliases)];
    const valid = value => value && Number.isFinite(value.seconds) && value.seconds > 0;
    let fallback = null;
    for (const alias of aliases) {
      const value = durations[keyOf(alias.artist,alias.track,album)];
      if (!valid(value)) continue;
      if (!value.onlyIfMissing) return value;
      fallback ??= value;
    }
    // Old project entries remain a fallback, but never cross an explicit album boundary.
    for (const alias of aliases) {
      const value = durations[keyOf(alias.artist,alias.track)];
      if (valid(value) && (!value.album || normalize(value.album) === normalize(album))) return value;
    }
    for (const original of record ? [record.original].filter(Boolean) : track.originals || []) {
      const scoped = durations[keyOf(original.artist,original.track,original.album)];
      if (valid(scoped)) {
        if (!scoped.onlyIfMissing) return scoped;
        fallback ??= scoped;
      }
      const legacy = durations[keyOf(original.artist,original.track)];
      if (valid(legacy) && (!legacy.album || normalize(legacy.album) === normalize(original.album))) return legacy;
    }
    return fallback;
  }

  function setDuration(track, durations, value) {
    const target = track.albumScoped ? track : durationTargets(track)[0];
    for (const alias of [{artist:target.artist,track:target.track},...(target.ownAliases || target.aliases)]) {
      durations[keyOf(alias.artist,alias.track,target.album)] = {...value,album:target.album};
    }
  }

  function nextPlayIntervals(records) {
    const ordered = records.slice().sort((a, b) => a.timestamp - b.timestamp);
    const intervals = new Map();
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i], next = ordered[i + 1];
      const tied = ordered[i - 1]?.timestamp === current.timestamp || next?.timestamp === current.timestamp;
      intervals.set(current, {
        seconds: next && !tied ? (next.timestamp - current.timestamp) / 1000 : null,
        status: tied ? "同一时间有多条记录" : next ? "相邻记录间隔" : "最后一条记录"
      });
    }
    return intervals;
  }

  function restoreTimeSettings(saved = {}) {
    const current = saved.timestampEstimateVersion === 2;
    return {
      timeMethod: current && saved.timeMethod === "full" ? "full" : "gap",
      gapWithoutDuration: current ? saved.gapWithoutDuration !== false : true,
      timestampEstimateVersion: 2, migrated: !current
    };
  }

  function estimatePlay(record, duration, intervals, settings) {
    const interval = intervals?.get(record) || { seconds: null, status: "没有相邻记录" };
      if (settings.confirmSpecial) return reviewedEstimate(record, duration, interval, settings.playReviews || {});
    if (settings.timeMethod !== "gap") {
      return { seconds: duration?.seconds ?? null, source: duration ? "完整曲长" : "缺少曲长", gap: interval.seconds, intervalStatus: interval.status };
    }
    if (duration) {
      const seconds = interval.seconds === null ? duration.seconds : Math.min(duration.seconds, interval.seconds);
      return { seconds, source: interval.seconds === null ? "按曲长估算（" + interval.status + "）" : seconds < duration.seconds ? "按相邻间隔截短" : "按完整曲长计入", gap: interval.seconds, intervalStatus: interval.status };
    }
    return {
      seconds: settings.gapWithoutDuration && interval.seconds !== null ? interval.seconds : null,
      source: settings.gapWithoutDuration && interval.seconds !== null ? "仅按间隔暂估（无曲长）" : "缺少曲长，待补",
      gap: interval.seconds, intervalStatus: interval.status
    };
  }

  function playKey(record) {
    record = record.original || record;
    return JSON.stringify([record.timestamp, normalize(record.artist), normalize(record.track)]);
  }

  function reviewedEstimate(record, duration, interval, reviews) {
    const reasons = [];
    if (!duration) reasons.push("missing");
    if (interval.seconds === null) reasons.push("gap");
    else if (interval.seconds < 30) reasons.push("short");
    const stored = reviews[playKey(record)];
    const signature = interval.seconds === null ? "none" : String(interval.seconds);
    const review = stored?.signature === signature ? stored : null;
    const base = { gap: interval.seconds, intervalStatus: interval.status, reasons, signature };
    if (review?.action === "exclude") return { ...base, seconds: null, source: "用户确认不计时长", excluded: true, pending: false };
    if (!duration || ((reasons.includes("short") || reasons.includes("gap")) && review?.action !== "include")) {
      return { ...base, seconds: null, source: "待用户确认", pending: true };
    }
    const limits = [duration.seconds];
    if (interval.seconds !== null) limits.push(interval.seconds);
    if (review?.action === "include" && Number.isFinite(review.seconds) && review.seconds > 0) limits.push(review.seconds);
    return { ...base, seconds: Math.min(...limits), pending: false,
      source: review?.action === "include" ? "用户确认后取较短值" : "播放间隔与参考曲长取较短值" };
  }

  function parsePlayReviews(value) {
    const output = {};
    if (value === undefined) return output;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("播放确认数据无效");
    for (const [key, item] of Object.entries(value)) {
      let parts;
      try { parts = JSON.parse(key); } catch { throw new Error("播放确认记录键无效"); }
      if (!Array.isArray(parts) || parts.length !== 3 || !Number.isFinite(parts[0]) ||
        parts.slice(1).some(p => typeof p !== "string") || !item || !["include", "exclude"].includes(item.action) ||
        typeof item.signature !== "string" || (item.signature !== "none" && (!Number.isFinite(Number(item.signature)) || Number(item.signature) < 0)) ||
        (item.seconds !== undefined && (!Number.isFinite(item.seconds) || item.seconds <= 0 || item.seconds > 86400))) {
        throw new Error("播放确认数据无效");
      }
      output[playKey({timestamp:parts[0],artist:parts[1],track:parts[2]})] = {
        action: item.action, signature: item.signature, ...(item.seconds === undefined ? {} : { seconds:item.seconds })
      };
    }
    return output;
  }

  function aggregate(records, catalog, durations, settings) {
    const dayOf = dayFormatter(settings.timeZone);
    const intervals = nextPlayIntervals(records);
    const estimates = new Map();
    const tracks = new Map(), artists = new Map(), albums = new Map(), months = new Map();
    let plays = 0, matchedPlays = 0, estimatedPlays = 0, gapOnlyPlays = 0, fallbackPlays = 0, clippedPlays = 0, seconds = 0, missingAlbums = 0;
    const activeDays = new Set(), filtered = [];
    function group(map, id, values) {
      if (!map.has(id)) map.set(id, { id, ...values, plays: 0, seconds: 0, matchedPlays: 0, estimatedPlays: 0, trackIds: new Set(), albums: new Map(), days: new Set() });
      return map.get(id);
    }
    for (const record of records) {
      const day = dayOf(record.timestamp);
      if (settings.from && day < settings.from || settings.to && day > settings.to) continue;
      const trackId = catalog.mapping.get(keyOf(record.artist, record.track));
      const track = catalog.tracks.get(trackId);
      if (!track) continue;
      const duration = getDuration(track, durations, record);
      const estimate = estimatePlay(record, duration, intervals, settings);
      estimates.set(record, estimate);
      const trackGroup = group(tracks, trackId, { artist: track.artist, name: track.track, duration: duration?.seconds ?? null, source: duration?.source ?? "", aliases: track.aliases, missingDurationPlays:0, durationValues:new Set() });
      if (!duration) trackGroup.missingDurationPlays++;
      else trackGroup.durationValues.add(duration.seconds);
      const monthGroup = group(months, day.slice(0, 7), { name: day.slice(0, 7), artist: "" });
      const groups = [trackGroup, monthGroup];
      for (const name of track.artists) groups.push(group(artists, normalize(name), { name, artist: "" }));
      const albumId = normalize(record.album);
      if (albumId) {
        groups.push(group(albums,albumId,{name:record.album,artist:catalog.albumArtists?.get(albumId) ?? ""}));
      } else missingAlbums++;
      for (const item of groups) {
        item.plays++; item.trackIds.add(trackId); item.days.add(day);
        if (record.album) item.albums.set(record.album, (item.albums.get(record.album) ?? 0) + 1);
        if (duration) item.matchedPlays++;
        if (estimate.seconds !== null) { item.estimatedPlays++; item.seconds += estimate.seconds; }
      }
      plays++; activeDays.add(day); filtered.push(record);
      if (duration) matchedPlays++;
      if (estimate.seconds !== null) {
        estimatedPlays++; seconds += estimate.seconds;
        if (!duration) gapOnlyPlays++;
        if (settings.timeMethod === "gap" && duration && estimate.gap === null) fallbackPlays++;
        if (duration && estimate.seconds < duration.seconds) clippedPlays++;
      }
    }
    const finalize = map => [...map.values()].map(({ days, ...item }) => ({
      ...item, tracks: item.trackIds.size, listeningDays: days.size,
      ...(item.durationValues ? {duration:item.missingDurationPlays || item.durationValues.size !== 1 ? null : [...item.durationValues][0], multipleDurations:item.durationValues.size > 1} : {}),
      albumNames: [...item.albums.keys()].sort((a, b) => item.albums.get(b) - item.albums.get(a)),
      coverage: item.plays ? item.estimatedPlays / item.plays : 0
    }));
    return {
      plays, matchedPlays, estimatedPlays, gapOnlyPlays, fallbackPlays, clippedPlays, seconds, missingAlbums, estimates, activeDays: activeDays.size, filtered,
      pendingPlays: [...estimates.values()].filter(e => e.pending).length,
      excludedPlays: [...estimates.values()].filter(e => e.excluded).length,
      tracks: finalize(tracks), artists: finalize(artists), albums: finalize(albums),
      months: finalize(months).sort((a, b) => a.name.localeCompare(b.name))
    };
  }

  function parseDuration(value, unit = "seconds") {
    const text = String(value ?? "").trim();
    if (!text) return null;
    let seconds;
    if (/^\d+:\d{1,2}(?::\d{1,2}(?:\.\d+)?)?$/.test(text)) {
      const parts = text.split(":").map(Number);
      if (parts.slice(1).some(part => part >= 60)) return null;
      seconds = parts.reduce((sum, part) => sum * 60 + part, 0);
    } else {
      const number = Number(text);
      seconds = unit === "milliseconds" ? number / 1000 : unit === "minutes" ? number * 60 : number;
    }
    return Number.isFinite(seconds) && seconds > 0 && seconds <= 86400 ? seconds : null;
  }

  function parseDurationCSV(text, defaultUnit) {
    const rows = parseCSV(text), headers = rows[0] ?? [];
    const artistIndex = columnIndex(headers, ["artist", "艺术家", "歌手", "artist_name"]);
    const trackIndex = columnIndex(headers, ["track", "title", "曲名", "歌曲", "track_name"]);
    let index = columnIndex(headers, ["duration_ms", "时长毫秒"]);
    let unit = "milliseconds";
    if (index < 0) { index = columnIndex(headers, ["duration_seconds", "duration_sec", "seconds", "时长秒"]); unit = "seconds"; }
    if (index < 0) { index = columnIndex(headers, ["duration", "length", "时长", "曲目时长"]); unit = defaultUnit; }
    if (artistIndex < 0 || trackIndex < 0 || index < 0) throw new Error("时长表需要 Artist、Track，以及 duration_seconds、duration_ms 或 Duration 列。");
    const albumIndex = columnIndex(headers, ["album", "album_name", "专辑", "专辑名"]);
    const durations = {}, rejected = [];
    for (const [i, row] of rows.slice(1).entries()) {
      const seconds = parseDuration(row[index], unit);
      if (!seconds || !row[artistIndex]?.trim() || !row[trackIndex]?.trim()) { rejected.push(i + 2); continue; }
      durations[keyOf(...[row[artistIndex], row[trackIndex], ...(albumIndex >= 0 ? [row[albumIndex] || ""] : [])])] = { seconds, source: "导入时长表", ...(albumIndex >= 0 ? {album:row[albumIndex] || ""} : {}) };
    }
    return { durations, rejected };
  }

  function toCSV(headers, rows) {
    function cell(value) {
      let text = String(value ?? "");
      // Spreadsheet applications must display names as text, including formula-like song titles.
      if (/^[=+@\t\r]/.test(text) || /^-(?!\d+(?:\.\d+)?$)/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    }
    return "\uFEFF" + [headers, ...rows].map(row => row.map(cell).join(",")).join("\r\n");
  }

  const api = { splitArtistCredit, editablePlayFields, readPlayEdits, applyPlayEdits, readCreditLinks, durationTargets, setDuration, playKey, reviewedEstimate, parsePlayReviews, restoreTimeSettings, mergeScrobbles, nextPlayIntervals, estimatePlay, normalize, keyOf, parseCSV, parseScrobbles, uniqueRecords, buildCatalog, dayFormatter, aggregate, getDuration, parseDuration, parseDurationCSV, toCSV };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ListeningCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

