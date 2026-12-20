const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const args=['--ignore-config','--js-runtimes','node','--socket-timeout','12','--retries','1'];
function source(raw){
  let u;
  try {
    let v=raw.trim().replace(/\\([:.?&=_-])/g,'$1').replace(/^<|>$/g,'');
    v=v.match(/https?:\/\/[^\s<>]+/i)?.[0]||v;
    if(/^(?:(?:www|music|m|open)\.)?(?:youtube\.com|youtu\.be|spotify\.com|soundcloud\.com)\//i.test(v))v='https://'+v;
    u=new URL(v);
  } catch {throw Error('Bitte einen vollständigen HTTPS-Link einsetzen.')}
  if(u.protocol!=='https:' || u.username || u.password || u.port) throw Error('Nur HTTPS-Links ohne Login oder Port.');
  const host=u.hostname.replace(/^www\./,'');
  if(host==='open.spotify.com'){
    const m=u.pathname.match(/^\/(?:intl-[a-z]+\/)?(playlist|track|album)\/([a-zA-Z0-9]{22})\/?$/);
    if(m) return {kind:m[1],id:m[2]};
  }
  if(['youtube.com','m.youtube.com','music.youtube.com','youtu.be'].includes(host)){
    const list=u.searchParams.get('list');
    if(list && !(list.startsWith('RD') && u.searchParams.has('v')) && /^[\w-]+$/.test(list)) return {url:'https://www.youtube.com/playlist?list='+list};
    const id=host==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')||u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1];
    if(/^[\w-]{11}$/.test(id||'')) return {url:'https://www.youtube.com/watch?v='+id};
  }
  if(['soundcloud.com','m.soundcloud.com'].includes(host) && /^\/[\w-]+\/(?:sets\/)?[\w-]+\/?$/.test(u.pathname)) return {url:'https://soundcloud.com'+u.pathname};
  throw Error('Nutze einen normalen Link von open.spotify.com, YouTube oder SoundCloud.');
}
async function spotify({kind,id},limit){
  const {SPOTIFY_CLIENT_ID:a,SPOTIFY_CLIENT_SECRET:b}=process.env;
  if(!a||!b) throw Error('Spotify ist beim Hoster noch nicht eingerichtet. Nutze einen YouTube-Link.');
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
  const q=raw.trim().replace(/\s+/g,' ');
  if(!q) throw Error('Bitte einen Songnamen oder Link eingeben.');
  const search=!/https?:|^[a-z][a-z0-9+.-]*:\/\/|^(?:\S+\.)+[a-z]{2,}\//i.test(q);
  const s=search?{url:'ytsearch1:'+q}:source(q);
  if(search) limit=1;
  if(s.kind) return spotify(s,limit);
  await ensure();
  const {stdout}=await promisify(execFile)(binary,[...args,'--flat-playlist','--playlist-end',String(limit),'--dump-single-json','--',s.url],{timeout:60000,maxBuffer:16000000,windowsHide:true});
  const data=JSON.parse(stdout);
  return (data.entries||[data]).flatMap(t=>{
    if(!t) return [];
    try {
      const url=(search || s.url.includes('youtube.com/')) && /^[\w-]{11}$/.test(t.id||'')?'https://www.youtube.com/watch?v='+t.id:source(t.webpage_url||t.url||s.url).url;
      return url && !url.includes('/playlist?')?[{name:t.title||'Musik',url}]:[];
    } catch {return []}
  });
}
function stream(url){
  const child=spawn(binary,[...args,'--no-playlist','--playlist-end','1','-f','bestaudio/best','-o','-','--',url],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stderr.on('data',d=>{child.detail=((child.detail||'')+d).slice(-4096)});
  return child;
}
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
let binary='yt-dlp',pending;
async function version(file){
  const r=await promisify(execFile)(file,['--version'],{timeout:15000,windowsHide:true});
  console.log('[Musik] yt-dlp bereit:',r.stdout.trim().slice(0,40));
}
async function prepare(){
  try {await version(binary);return}
  catch(e){if(e.code!=='ENOENT'||process.platform!=='linux'||process.env.YTDLP_AUTO==='0')throw e}
  const arch={x64:'',arm64:'_aarch64'}[process.arch];
  if(arch===undefined)throw Object.assign(Error(),{code:'ENOENT'});
  const name=(process.report.getReport().header.glibcVersionRuntime?'yt-dlp_linux':'yt-dlp_musllinux')+arch;
  const dir=path.resolve('data','tools');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,name);
  if(!fs.existsSync(file)){
    console.log('[Musik] yt-dlp fehlt. Prüfe offiziellen GitHub-Release.');
    const get=async url=>{
      const r=await fetch(url,{signal:AbortSignal.timeout(60000)});
      if(!r.ok)throw Error('HTTP '+r.status);
      return r;
    };
    try{
      const meta=await (await get('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest')).json();
      const asset=meta.assets.find(x=>x.name===name);
      if(!asset?.digest?.startsWith('sha256:')||!asset.browser_download_url.startsWith('https://github.com/yt-dlp/yt-dlp/releases/download/'))throw Error('Release-Prüfung');
      const buf=Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer());
      if('sha256:'+crypto.createHash('sha256').update(buf).digest('hex')!==asset.digest)throw Error('SHA256');
      const temp=file+'.'+crypto.randomUUID();
      fs.writeFileSync(temp,buf,{flag:'wx',mode:0o700});
      fs.renameSync(temp,file);
    }catch(e){console.warn('[Musik] Installation:',e.code||e.name);throw Object.assign(Error(),{code:'INSTALL'})}
  }
  await version(file);
  binary=file;
}
function ensure(){
  return pending??=prepare().catch(e=>{pending=null;throw e});
}
function check(){ensure().catch(e=>console.warn('[Musik]',explain(e)))}
function explain(e){
  if(/^(Spotify |Bitte |Nur |Nutze )/.test(e.message||''))return e.message;
  if(e.code==='ENOENT'||e.code==='INSTALL')return 'yt-dlp fehlt oder konnte nicht installiert werden. Bitte beim Hoster prüfen.';
  if(e.code==='EACCES'||e.code==='EPERM')return 'Der Hoster verweigert das Speichern oder Starten von yt-dlp.';
  const msg=e.detail||String(e.stderr||'');
  if(/not a bot|sign in|login required|confirm your age|private video/i.test(msg))return 'Die Plattform verlangt eine Anmeldung oder Bestätigung. Versuch eine andere Quelle.';
  if(/403|429|blocked|not available in your country/i.test(msg))return 'Die Plattform blockiert den Zugriff vom Server. Versuch eine andere Quelle.';
  if(/unknown option|no such option/i.test(msg))return 'yt-dlp auf dem Server ist veraltet. Bitte aktualisieren.';
  if(/unavailable|removed/i.test(msg))return 'Dieser Titel ist auf dem Server nicht verfügbar.';
  if(e.killed||e.name==='TimeoutError'||/timed out/i.test(msg))return 'Die Musikquelle antwortet zu langsam. Später erneut versuchen.';
  return 'Import fehlgeschlagen. Prüfe die Hosting-Konsole und die Verfügbarkeit des Titels.';
}
module.exports={source,load,stream,check,explain};


