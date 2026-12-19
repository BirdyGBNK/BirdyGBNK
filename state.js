const fs=require('node:fs');
fs.mkdirSync('data',{recursive:true});
const file='data/state.json';
const db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
function save(){
  fs.writeFileSync(file+'.tmp',JSON.stringify(db),{mode:0o600});
  fs.renameSync(file+'.tmp',file);
}
function profile(id){
  return db[id]??={volume:70,loop:'aus',auto:false,favs:[],pending:[],dj:null};
}
function snapshot(s){
  const p=profile(s.id);
  p.pending=[s.current,...s.queue].filter(Boolean).map(({name,url,remote})=>({name,url,remote}));
  p.voice=s.channel;
  p.text=s.message?.channelId;
  save();
}
function move(s){
  const p=profile(s.id);
  if(s.current && !s.skip && !s.failed && s.resource?.playbackDuration>0){
    if(p.loop==='Titel') s.queue.unshift(s.current);
    else if(p.loop==='Liste') s.queue.push(s.current);
    else if(!s.queue.length && p.auto && p.favs.length){
      const picks=p.favs.filter(t=>t.url!==s.current.url);
      const pool=picks.length?picks:p.favs;
      s.queue.push({...pool[Math.floor(Math.random()*pool.length)],channel:s.message.channel});
    }
  }
  s.skip=s.failed=false;
  s.current=s.queue.shift();
}
function control(s,cmd,value){
  const p=profile(s.id);
  switch(cmd){
    case 'lauter': case 'leiser': case 'lautstaerke':
      p.volume=Math.max(0,Math.min(100,cmd==='lautstaerke'?value:p.volume+(cmd==='lauter'?10:-10)));
      s.resource?.volume.setVolume(p.volume/100);
      return 'Lautstärke '+p.volume+' %';
    case 'mix':
      for(let i=s.queue.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [s.queue[i],s.queue[j]]=[s.queue[j],s.queue[i]];
      }
      return 'Warteschlange gemischt.';
    case 'loop':
      p.loop={aus:'Titel',Titel:'Liste',Liste:'aus'}[p.loop];
      return 'Wiederholung '+p.loop;
    case 'auto':
      if(!p.favs.length && !p.auto) return 'Zuerst eine Lieblingsliste speichern.';
      p.auto=!p.auto;
      return 'Autoplay aus Favoriten '+(p.auto?'an':'aus');
    case 'merken':
      p.favs=[s.current,...s.queue].filter(t=>t?.remote).map(({name,url,remote})=>({name,url,remote}));
      if(!p.favs.length) p.auto=false;
      return p.favs.length+' Linktitel als Server-Lieblingsliste gespeichert. Dateien werden ausgelassen.';
    case 'herz':
      if(!s.current?.remote) return 'Nur Linktitel können gespeichert werden.';
      const n=p.favs.findIndex(t=>t.url===s.current.url);
      if(n>=0){p.favs.splice(n,1);if(!p.favs.length)p.auto=false;return 'Favorit entfernt.'}
      if(p.favs.length>=201)return 'Lieblingsliste voll.';
      p.favs.push({name:s.current.name,url:s.current.url,remote:true});
      return 'Favorit gespeichert.';
  }
}
module.exports={db,save,profile,snapshot,move,control};
