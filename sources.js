const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const args=['--ignore-config','--js-runtimes','node','--socket-timeout','12','--retries','1'];
function source(raw){
  let u;
  try { u=new URL(raw.trim()); } catch {throw Error('Bitte einen vollständigen HTTPS-Link einsetzen.')}
  if(u.protocol!=='https:' || u.username || u.password || u.port) throw Error('Nur HTTPS-Links ohne Login oder Port.');
  const host=u.hostname.replace(/^www\./,'');
  if(host==='open.spotify.com'){
    const m=u.pathname.match(/^\/(?:intl-[a-z]+\/)?(playlist|track|album)\/([a-zA-Z0-9]{22})\/?$/);
    if(m) return {kind:m[1],id:m[2]};
  }
  if(['youtube.com','m.youtube.com','music.youtube.com','youtu.be'].includes(host)){
    const list=u.searchParams.get('list');
    if(list && /^[\w-]+$/.test(list)) return {url:'https://www.youtube.com/playlist?list='+list};
    const id=host==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')||u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1];
    if(/^[\w-]{11}$/.test(id||'')) return {url:'https://www.youtube.com/watch?v='+id};
  }
  if(host==='soundcloud.com' && /^\/[\w-]+\/(?:sets\/)?[\w-]+\/?$/.test(u.pathname)) return {url:'https://soundcloud.com'+u.pathname};
  throw Error('Nutze einen normalen Link von open.spotify.com, YouTube oder SoundCloud.');
}
async function spotify({kind,id},limit){
  const {SPOTIFY_CLIENT_ID:a,SPOTIFY_CLIENT_SECRET:b}=process.env;
  if(!a||!b) throw Error('Spotify ist noch nicht in der .env eingerichtet.');
  async function json(url,auth,options={}){
    const r=await fetch(url,{...options,headers:{Authorization:auth},signal:AbortSignal.timeout(12000)});
    if(!r.ok) throw Error('Spotify meldet HTTP '+r.status+'. Zugangsdaten und Freigabe prüfen.');
    return r.json();
  }
  const token=await json('https://accounts.spotify.com/api/token','Basic '+Buffer.from(a+':'+b).toString('base64'),{method:'POST',body:new URLSearchParams({grant_type:'client_credentials'})});
  const base='https://api.spotify.com/v1/'+kind+'s/'+id;
  const tracks=[];
  for(let offset=0;offset<limit;offset+=50){
    const suffix=kind==='track'?'':'/'+(kind==='album'?'tracks':'items')+'?limit='+Math.min(50,limit-offset)+'&offset='+offset;
    const page=await json(base+suffix,'Bearer '+token.access_token);
    for(const entry of kind==='track'?[page]:page.items){
      const t=kind==='playlist'?(entry?.item??entry?.track):entry;
      if(t?.name && t.artists?.length && !t.is_local && t.type!=='episode'){
        const name=t.artists.map(x=>x.name).join(', ')+' – '+t.name;
        tracks.push({name,url:'ytsearch1:'+name+' audio'});
      }
    }
    if(!page.next) break;
  }
  return tracks;
}
async function load(raw,limit){
  const s=source(raw);
  if(s.kind) return spotify(s,limit);
  const {stdout}=await promisify(execFile)('yt-dlp',[...args,'--flat-playlist','--playlist-end',String(limit),'--dump-single-json','--',s.url],{timeout:60000,maxBuffer:16000000,windowsHide:true});
  const data=JSON.parse(stdout);
  return (data.entries||[data]).flatMap(t=>{
    if(!t) return [];
    try {
      const url=s.url.includes('youtube.com/') && /^[\w-]{11}$/.test(t.id||'')?'https://www.youtube.com/watch?v='+t.id:source(t.webpage_url||t.url||s.url).url;
      return url && !url.includes('/playlist?')?[{name:t.title||'Musik',url}]:[];
    } catch {return []}
  });
}
function stream(url){
  return spawn('yt-dlp',[...args,'--no-playlist','--playlist-end','1','-f','bestaudio/best','-o','-','--',url],{windowsHide:true,stdio:['ignore','pipe','ignore']});
}
module.exports={source,load,stream};
