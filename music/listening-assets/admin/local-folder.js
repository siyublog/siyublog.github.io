(function (root) {
  "use strict";
  function matchLocal(catalog, rows, core) {
    const byKey = new Map();
    for (const row of rows) {
      if (!Number.isFinite(row.seconds) || row.seconds <= 0) continue;
      const key = core.keyOf(row.artist, row.track);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(row);
    }
    const matches = [];
    for (const track of [...catalog.tracks.values()].flatMap(core.durationTargets)) {
      const aliases = [{ artist: track.artist, track: track.track }, ...track.aliases];
      let candidates = [...new Set(aliases.flatMap(alias => byKey.get(core.keyOf(alias.artist, alias.track)) || []))];
      const sameAlbum = candidates.filter(row => row.album && track.albums.has(core.normalize(row.album)));
      if (track.album) candidates = sameAlbum;
      for (const original of track.originals || []) {
        const rows = byKey.get(core.keyOf(original.artist, original.track)) || [];
        candidates.push(...rows.filter(row => core.normalize(row.album) === core.normalize(original.album)));
      }
      candidates = [...new Set(candidates)];
      if (!candidates.length) continue;
      candidates.sort((a, b) => a.seconds - b.seconds || a.path.localeCompare(b.path));
      const groups = [];
      for (const row of candidates) {
        const group = groups[groups.length - 1];
        if (group && row.seconds - group[0].seconds <= 1) group.push(row);
        else groups.push([row]);
      }
      matches.push({ track, groups, albumMatch: !!sameAlbum.length });
    }
    return matches;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { matchLocal };
  root.LocalMusicMatcher = { matchLocal };
  if (typeof document === "undefined") return;

  const workerUrl = new URL('audio-metadata-worker.js?v=browser-local',document.currentScript?.src || document.baseURI);
  const extensions = /\.(mp3|flac|m4a|m4b|mp4|ogg|oga|opus|wav|aif|aiff|wma|asf|ape|wv|mpc|tta|aac|dsf|dff)$/i;
  let rows = [], matches = [], active = null, applied = false;
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.id = 'local-folder-picker';
  picker.setAttribute('webkitdirectory','');
  picker.multiple = true;
  picker.hidden = true;
  const section = document.createElement('section');
  section.id = 'local-inline';
  section.className = 'local-inline';
  section.hidden = true;
  section.setAttribute('aria-label','本地曲长读取');
  section.innerHTML = `<div class="local-inline-heading"><p id="local-status" role="status" aria-live="polite"></p>
    <div class="local-inline-actions"><button id="local-stop" class="text-button" type="button" hidden>停止</button>
    <button id="local-apply" class="button secondary small" type="button" hidden>应用曲长</button>
    <button id="local-collapse" class="text-button" type="button">收起</button></div></div>
    <details id="local-conflicts" hidden><summary id="local-conflict-summary"></summary><div id="local-conflict-list"></div></details>`;
  const table = $('raw-table').closest('.table-scroll');
  table.before(picker,section);
  const status = message => { $('local-status').textContent = message; };
  const matchKey = match => C.keyOf(match.track.id,match.track.album);
  const choiceKey = row => JSON.stringify([row.path,row.seconds]);

  function showMatches() {
    const choices = new Map(matches.filter(match=>match.select?.value).map(match=>[matchKey(match),match.select.value]));
    matches = state.catalog ? matchLocal(state.catalog,rows,C).filter(match=>!C.getDuration(match.track,state.durations)) : [];
    const list = $('local-conflict-list');
    list.replaceChildren();
    const ambiguous = matches.filter(match=>match.groups.length>1);
    for (const match of ambiguous) {
      const label = textNode('label',`${match.track.track} · ${match.track.artist}${match.track.album ? ' · '+match.track.album : ''}`);
      const select = document.createElement('select');
      select.setAttribute('aria-label',`${match.track.track}的曲长版本`);
      select.add(new Option('暂不处理',''));
      for (const group of match.groups) {
        const row = group[0];
        select.add(new Option(`${durationLabel(row.seconds)} · ${row.path}`,choiceKey(row)));
      }
      const previous = choices.get(matchKey(match));
      if ([...select.options].some(option=>option.value===previous)) select.value=previous;
      label.append(select);
      match.select=select;
      list.append(label);
    }
    $('local-conflict-summary').textContent=`待确认（${ambiguous.length}）`;
    $('local-conflicts').hidden=!ambiguous.length;
    $('local-apply').hidden=applied || !matches.length;
    return {ready:matches.length-ambiguous.length,ambiguous:ambiguous.length};
  }

  function progress(job) {
    status(`已读取 ${job.checked} / ${job.total} 个音频文件，读出 ${rows.length} 首曲目的标签和曲长。`);
  }

  async function scan(files) {
    if (active || state.busy || state.running) return;
    rows=[];matches=[];applied=false;
    section.hidden=false;
    $('local-conflicts').hidden=true;
    $('local-apply').hidden=true;
    const audio=files.filter(file=>extensions.test(file.name));
    if (!audio.length) { status('所选文件夹中没有支持的音频文件。'); return; }
    const job={checked:0,total:audio.length,unreadable:0,incomplete:0,stopped:false,worker:null,cancel:null};
    active=job;
    $('local-stop').hidden=false;
    $('open-local-folder').disabled=true;
    progress(job);
    try {
      job.worker=new Worker(workerUrl);
      for (const file of audio) {
        if (job.stopped) break;
        try {
          const result=await new Promise((resolve,reject)=>{
            const id=job.checked;
            const timeout=setTimeout(()=>{job.fatal=true;finish(reject,new Error('timeout'));},45000);
            function finish(callback,value) {
              clearTimeout(timeout);job.cancel=null;
              job.worker.onmessage=null;job.worker.onerror=null;job.worker.onmessageerror=null;
              callback(value);
            }
            job.cancel=()=>finish(reject,new Error('stopped'));
            job.worker.onmessage=({data})=>{if(data.id===id) finish(resolve,data);};
            job.worker.onerror=event=>{event.preventDefault();job.fatal=true;finish(reject,new Error('worker'));};
            job.worker.onmessageerror=()=>{job.fatal=true;finish(reject,new Error('worker'));};
            try {job.worker.postMessage({id,file});} catch(error) {finish(reject,error);}
          });
          if (result.row) rows.push(result.row);
          else if(result.unreadable) job.unreadable++;
          else job.incomplete++;
        } catch {
          if(job.stopped) break;
          job.unreadable++;
          if(job.fatal) break;
        }
        job.checked++;
        progress(job);
      }
    } catch { job.fatal=true; }
    finally {
      job.worker?.terminate();job.cancel=null;active=null;
      $('local-stop').hidden=true;
      $('open-local-folder').disabled=false;
      const count=showMatches();
      const failures=job.unreadable+job.incomplete;
      status(`${job.fatal ? '读取中断，请刷新后重试' : job.stopped ? '已停止' : '扫描完成'}：已读取 ${job.checked} 个文件，可补充 ${count.ready} 首，${count.ambiguous} 首待选择${failures ? `；${failures} 个文件未读出完整标签或曲长` : ''}。`);
    }
  }

  $('open-local-folder').onclick=()=>{
    if (active || state.busy || state.running) return;
    if (!state.catalog) return tell('请先读取听歌档案。',true);
    // Keep the file picker directly inside the click's user activation.
    picker.value='';picker.click();
  };
  picker.addEventListener('change',()=>{
    const files=Array.from(picker.files || []);
    if(files.length) void scan(files);
  });
  $('local-stop').onclick=()=>{
    if(!active) return;
    active.stopped=true;active.cancel?.();active.worker?.terminate();
  };
  $('local-collapse').onclick=()=>{
    section.hidden=true;
    if(active) {active.stopped=true;active.cancel?.();active.worker?.terminate();}
  };
  $('local-apply').onclick=()=>{
    if(active || state.busy || state.running || !state.catalog) return;
    // Re-match against current edits and durations so another action cannot be overwritten.
    showMatches();
    let added=0,unresolved=0;
    for(const match of matches) {
      if(C.getDuration(match.track,state.durations)) continue;
      const selected=match.groups.length===1 ? match.groups[0][0] :
        match.groups.map(group=>group[0]).find(row=>choiceKey(row)===match.select.value);
      if(!selected) {unresolved++;continue;}
      C.setDuration(match.track,state.durations,{seconds:selected.seconds,source:'本地音频文件',onlyIfMissing:true,album:match.track.album});
      added++;
    }
    if(added) {
      refresh();
      document.dispatchEvent(new Event('local-durations-applied'));
      document.dispatchEvent(new Event('archive-change'));
    }
    applied=unresolved===0;
    $('local-apply').hidden=applied;
    $('local-conflicts').open=false;
    status(`已补充 ${added} 首，${unresolved} 首未处理。${added ? '请点击保存以保存并发布。' : ''}`);
  };
  document.addEventListener('archive-render',()=>{
    if(!active && rows.length && !applied) showMatches();
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
