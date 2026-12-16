(function(root) {
"use strict";
const DAY=86400000;
const ordinal=date=>Math.floor(Date.parse(date+"T00:00:00Z")/DAY);
const dateOf=day=>new Date(day*DAY).toISOString().slice(0,10);
function indexHistory(records,catalog,timeZone,kind="tracks") {
 const dayOf=ListeningCore.dayFormatter(timeZone),tracks=new Map();
 let first=Infinity,last=-Infinity;
 for(const record of records){
  const day=ordinal(dayOf(record.timestamp));first=Math.min(first,day);last=Math.max(last,day);
  const track=catalog.tracks.get(catalog.mapping.get(ListeningCore.keyOf(record.artist,record.track)));
  if(!track)continue;
  if(kind==="artists"){
   for(const name of track.artists){
    const id=ListeningCore.normalize(name);
    if(!tracks.has(id))tracks.set(id,{id,track:name,artist:"",days:[]});
    tracks.get(id).days.push(day);
   }
   continue;
  }
  let id=track.id,name=track.track,artist=track.artist;
  if(kind==="albums"){
   id=ListeningCore.normalize(record.album);
   if(!id)continue;
   name=record.album;artist=catalog.albumArtists?.get(id)??"";
  }
  if(!tracks.has(id))tracks.set(id,{id,track:name,artist,days:[]});
  tracks.get(id).days.push(day);
 }
 for(const track of tracks.values())track.days.sort((a,b)=>a-b);
 return {tracks,first,last,kind,records,catalog,timeZone};
}
function lowerBound(array,value) {
  let left=0,right=array.length;
  while(left<right){const mid=(left+right)>>>1;if(array[mid]<value)left=mid+1;else right=mid;}
  return left;
}
const count=(days,start,end)=>lowerBound(days,end+1)-lowerBound(days,start);
function peakWindow(days, leftBound, rightBound, start, end, width) {
  let best = null;
  let left = leftBound;
  for (let right = leftBound; right < rightBound; right++) {
    while (days[left] < days[right] - width + 1) left++;
    if (right + 1 < rightBound && days[right + 1] === days[right]) continue;
    const plays = right - left + 1;
    if (!best || plays > best.plays) {
      const windowStart = Math.max(start, days[right] - width + 1);
      best = { start: windowStart, end: days[right], plays, observed: Math.min(width, end - windowStart + 1) };
    }
  }
  return best;
}
function analyze(history,options) {
  if(options.kind && options.kind!==history.kind)history=indexHistory(history.records,history.catalog,history.timeZone,options.kind);
  const width=Number(options.width)||30;
  const start=Math.max(history.first,options.from?ordinal(options.from):history.first);
  const end=Math.min(history.last,options.to?ordinal(options.to):history.last);
  if(start>end) return {windows:[],discoveries:[],returns:[],peaks:[],start,end};
  const windows=[];
  const ends=[];
  const firstSample=options.fullWindow?Math.min(end,start+width-1):start;
  for(let day=firstSample;day<=end;day+=3)ends.push(day);
  if(ends.at(-1)!==end)ends.push(end);
  for(const finish of ends) {
    const begin=Math.max(options.limitToPeriod?start:history.first,finish-width+1);
    const scores=new Map();
    for(const track of history.tracks.values()) {
      const plays=count(track.days,begin,finish);
      if(!plays)continue;
      const id=track.id;
      scores.set(id,{id,name:track.track,artist:track.artist,plays});
    }
    const ranking=[...scores.values()].sort((a,b)=>b.plays-a.plays||a.name.localeCompare(b.name,"zh-CN"));
    windows.push({start:begin,end:finish,ranking});
  }
  const discoveries=[],returns=[],peaks=[];
  const gap=options.returnGapDays ?? 90;
  for(const track of history.tracks.values()) {
    const days=track.days,first=days[0],last=days.at(-1);
    const common={id:track.id,name:track.track,artist:track.artist};
    if(first>=start&&first<=end) {
      const horizon=Math.min(first+29,end);
      const initial=days.slice(lowerBound(days,first),lowerBound(days,horizon+1));
      discoveries.push({...common,first,initial:initial.length,active:new Set(initial).size,
        follow:count(days,first+30,end),observed:horizon-first+1,last:Math.min(last,end)});
    }
    let bestReturn=null;
    for(let i=1;i<days.length;i++) {
      const silence=days[i]-days[i-1]-1;
      if(silence<gap||days[i]<start||days[i]>end)continue;
      const plays=count(days,days[i],Math.min(days[i]+29,end));
      const item={...common,returned:days[i],gap:silence,plays,observed:Math.min(30,end-days[i]+1)};
      if(!bestReturn||plays>bestReturn.plays)bestReturn=item;
    }
    if(bestReturn)returns.push(bestReturn);
    const leftBound=lowerBound(days,start),rightBound=lowerBound(days,end+1);
    const best = peakWindow(days, leftBound, rightBound, start, end, 15);
    if (best) {
      const peak30 = peakWindow(days, leftBound, rightBound, start, end, 30);
      peaks.push({ ...common, ...best, peak30 });
    }
  }
  discoveries.sort((a,b)=>b.initial-a.initial||a.first-b.first||a.name.localeCompare(b.name,"zh-CN"));
  returns.sort((a,b)=>b.plays-a.plays||a.returned-b.returned);
  peaks.sort((a,b)=>b.plays-a.plays||a.end-b.end);
  return {windows,discoveries,returns,peaks,start,end};
}
const api={ordinal,dateOf,indexHistory,analyze,count};
root.PeriodCore=api;
if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);

