const http=require('node:http');
const {profile,control}=require('./state');
const page=require('fs').readFileSync('dashboard.html');
module.exports=function(sessions,refresh,close){
  const key=process.env.DASHBOARD_PASSWORD;
  if(!key || key.length<16)return;
  http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
    if(req.url==='/' && req.method==='GET'){
      res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});return res.end(page);
    }
    if(req.headers.authorization!=='Bearer '+key)return send(401,'Passwort prüfen.');
    if(req.url==='/sessions' && req.method==='GET'){
      return send(200,[...sessions.values()].filter(s=>s.ready&&s.message).map(s=>{
        const p=profile(s.id);
        return {id:s.id,name:s.message.guild.name,track:s.current?.name,queue:s.queue.map(t=>t.name),volume:p.volume,auto:p.auto,loop:p.loop,paused:s.player.state.status==='paused',favorites:p.favs.length};
      }));
    }
    const match=req.url.match(/^\/([0-9]+)\/(toggle|skip|stop|mix|loop|auto|herz|lauter|leiser)$/);
    if(!match || req.method!=='POST')return send(404,'Unbekannte Aktion.');
    const [,id,cmd]=match,s=sessions.get(id);
    if(!s?.ready || !s.current)return send(409,'Keine Wiedergabe.');
    if(cmd==='stop'){close(s,true);return send(200,'Gestoppt.')}
    if(cmd==='skip'){s.skip=true;s.player.stop(true);return send(200,'Übersprungen.')}
    if(cmd==='toggle') s.player.state.status==='paused'?s.player.unpause():s.player.pause();
    const msg=control(s,cmd);
    refresh(s);send(200,msg||'OK');
  }).listen(8787,process.env.DASHBOARD_BIND||'127.0.0.1');
};
