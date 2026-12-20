const {Client, Events, GatewayIntentBits, SlashCommandBuilder, ChannelType, MessageFlags} = require('discord.js');
const {joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus: A,
  VoiceConnectionStatus: V, entersState, StreamType} = require('@discordjs/voice');
const {spawn} = require('node:child_process');
const ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static');
const music=require('./sources');
const {db,save,profile,snapshot,move,control}=require('./state');
music.check();
const busy=new Set();
function panel(s){
  const button=(id,label,style=2)=>({type:2,custom_id:'music:'+id,label,style});
  const p=profile(s.id);
  const paused=s.player.state.status===A.Paused;
  return {allowedMentions:{parse:[]},embeds:[{color:0x28bfa1,title:paused?'Ⅱ   Pause':'♫   Musikbot',
    description:s.current?.name||'Bereit für Musik',footer:{text:s.queue.length+' warten · '+p.volume+' % · Loop '+p.loop+' · Auto '+(p.auto?'an':'aus')}}],
    components:[{type:1,components:[button('add','+ Musik',3),button('toggle',paused?'Weiter':'Pause',1),button('skip','Skip'),button('queue','Liste'),button('stop','Stopp',4)]},
      {type:1,components:[button('leiser','− 10 %'),button('lauter',p.volume>=100?'Max. 100 %':'+ 10 %'),button('mix','Mischen'),button('loop','Loop'),button('auto','Auto',p.auto?3:2)]},
      {type:1,components:[button('herz','♥ Titel'),button('favoriten','Favoriten spielen')]}]};
}
function refresh(s){
  snapshot(s);
  s.message?.edit(panel(s)).catch(e=>console.warn('[Player]',e.code));
}
const bot = new Client({intents:[GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]});
const sessions = new Map();
const commands = Object.entries({
  dj:'DJ-Rolle setzen, ohne Rolle ausschalten', merken:'Lieblingsliste mit aktuellen Linktiteln überschreiben',
  favoriten:'Lieblingsliste einreihen', mix:'Mischen',loop:'Wiederholung wechseln',auto:'Autoplay aus Favoriten',lautstaerke:'Lautstärke ändern',
  datei:'Eigene Audiodatei abspielen', play:'Songname oder Link abspielen', pause:'Musik pausieren', weiter:'Musik fortsetzen',
  skip:'Titel überspringen', queue:'Warteschlange anzeigen', stop:'Liste leeren und Sprachkanal verlassen'
}).map(([name,description])=>{
  const c = new SlashCommandBuilder().setName(name).setDescription(description);
  if(name==='play') c.addStringOption(o=>o.setName('suche').setDescription('Songname oder Link').setMaxLength(2000).setRequired(true));
  if(name==='datei') c.addAttachmentOption(o=>o.setName('datei').setDescription('MP3, WAV, FLAC oder OGG').setRequired(true));
  if(name==='dj') c.setDefaultMemberPermissions(32n).addRoleOption(o=>o.setName('rolle').setDescription('DJ-Rolle'));
  if(name==='lautstaerke') c.addIntegerOption(o=>o.setName('wert').setDescription('Prozent').setMinValue(0).setMaxValue(100).setRequired(true));
  return c.toJSON();
});
async function register(guild){
  try { await guild.commands.set(commands); console.log('Bereit auf',guild.name); }
  catch { console.error('Befehle konnten nicht registriert werden.',guild.id); }
}
bot.once(Events.ClientReady,()=>{
  bot.guilds.cache.forEach(g=>{register(g);restore(g).catch(()=>console.error('Wiederherstellung fehlgeschlagen',g.id))});
  require('./web')(sessions,refresh,close);
});
async function restore(g){
  const p=profile(g.id);
  if(!p.pending.length || sessions.has(g.id)) return;
  const v=g.channels.cache.get(p.voice), c=g.channels.cache.get(p.text);
  if(!v?.joinable || !c || !v.members.some(m=>!m.user.bot)) return;
  const s=connect(v);
  try{
    await entersState(s.connection,V.Ready,20000);
    if(sessions.get(g.id)!==s)return;
    s.message=await c.send(panel(s));
    s.queue=p.pending.map(t=>({...t,channel:c}));
    s.ready=true;
    next(s);
  }catch{close(s)}
}
bot.on(Events.GuildCreate,register);

function close(s,clear=false){
  if(sessions.get(s.id)!==s) return;
  sessions.delete(s.id);
  if(clear){profile(s.id).pending=[];save()}
  s.message?.edit({content:'Musik beendet. Mit /play neu starten.',embeds:[],components:[]}).catch(()=>{});
  clearTimeout(s.timer);
  s.input?.kill();
  s.process?.kill();
  s.player.stop(true);
  if(s.connection.state.status!==V.Destroyed) s.connection.destroy();
}
function next(s){
  if(sessions.get(s.id)!==s) return;
  clearTimeout(s.timer);
  s.input?.kill();
  s.process?.kill();
  s.process=null;
  move(s);
  refresh(s);
  if(!s.current){
    s.timer=setTimeout(()=>close(s),60000);
    return;
  }
  const track=s.current;
  const input=s.input=track.remote?music.stream(track.url):null;
  const child=s.process=spawn(ffmpeg,['-nostdin','-loglevel','error',...(input?[]:['-rw_timeout','15000000']),
    '-protocol_whitelist',input?'pipe':'https,tls,tcp',...(input?[]:['-format_whitelist','mp3,wav,flac,ogg']),
    '-i',input?'pipe:0':track.url,'-vn','-t','3600','-ar','48000','-ac','2','-f','s16le','pipe:1'],
    {windowsHide:true,stdio:[input?'pipe':'ignore','pipe','pipe']});
  let diagnostic='',warned=false;
  child.stderr.on('data',d=>{diagnostic=(diagnostic+d).slice(-4096)});
  function failure(){
    if(input?.detail && /ERROR:/.test(input.detail))return music.explain(input);
    if(/Invalid data|End of file|empty/i.test(diagnostic))return 'Keine lesbaren Audiodaten. Teste eine andere Quelle oder /datei.';
    if(/Permission denied/i.test(diagnostic))return 'Zugriff auf die Audiodatei verweigert.';
    if(/Protocol not found|Option .*not found|Unknown decoder/i.test(diagnostic))return 'FFmpeg unterstützt dieses Format oder die Option nicht.';
    return 'FFmpeg konnte den Ton nicht lesen. Teste /datei mit einer MP3.';
  }
  function warn(reason){
    if(warned || sessions.get(s.id)!==s) return;
    if(typeof reason==='string')console.warn('[Audio]',reason);
    warned=true;
    if(s.current===track)s.failed=true;
    if(Date.now()-(s.lastWarning||0)<15000) return;
    s.lastWarning=Date.now();
    track.channel.send({content:'Wiedergabe fehlgeschlagen für '+track.name+'. '+(typeof reason==='string'?reason:'Quelle nicht verfügbar, Titel übersprungen.'),allowedMentions:{parse:[]}}).catch(()=>{});
  }
  if(input){
    child.stdin.on('error',()=>{});
    input.on('error',e=>{warn(music.explain(e));child.stdin.end()});
    input.on('close',code=>{if(code && !input.killed)warn(music.explain(input))});
    input.stdout.pipe(child.stdin);
  }
  child.on('error',e=>warn('FFmpeg startet nicht ('+e.code+').'));
  child.on('close',code=>{if(code && !child.killed) warn(failure())});
  s.resource=createAudioResource(child.stdout,{inputType:StreamType.Raw,inlineVolume:true});
  s.resource.volume.setVolume(profile(s.id).volume/100);
  s.player.play(s.resource);
}
function connect(channel){
  const id=channel.guild.id;
  const connection=joinVoiceChannel({channelId:channel.id,guildId:id,adapterCreator:channel.guild.voiceAdapterCreator});
  const player=createAudioPlayer();
  const s={id,connection,player,channel:channel.id,queue:[],ready:false};
  sessions.set(id,s);
  connection.subscribe(player);
  connection.on('error',()=>close(s));
  connection.on(V.Disconnected,()=>close(s));
  player.on('error',()=>{s.failed=true;console.error('Audiofehler',id)});
  player.on(A.Idle,()=>{if(s.current) next(s)});
  return s;
}
async function handle(i,cmd){
  const reply=content=>i.editReply({content,allowedMentions:{parse:[]}});
  const p=profile(i.guildId);
  const admin=i.memberPermissions.has(32n);
  if(cmd==='dj'){
    if(!admin)return reply('Nur mit Server verwalten möglich.');
    p.dj=i.options.getRole('rolle')?.id||null;save();
    return reply(p.dj?'DJ-Rolle gespeichert.':'DJ-Pflicht aus.');
  }
  if(p.dj && !admin && !i.member.roles.cache.has(p.dj) && cmd!=='queue')return reply('Du brauchst die DJ-Rolle.');
  const channel=i.guild.voiceStates.cache.get(i.user.id)?.channel;
  if(channel?.type!==ChannelType.GuildVoice) return reply('Betritt zuerst einen normalen Sprachkanal.');
  let s=sessions.get(i.guildId);
  if(s && !s.ready)return reply('Verbindung läuft.');
  if(s && s.channel!==channel.id) return reply('Der Bot ist in einem anderen Sprachkanal aktiv.');
  if(cmd==='play'||cmd==='datei'||cmd==='favoriten'){
    const f=cmd==='datei'?i.options.getAttachment('datei'):null;
    const link=f?null:cmd==='favoriten'?'favoriten':i.isModalSubmit()?i.fields.getTextInputValue('url'):(i.options.getString('suche')||i.options.getString('link'));
    if(!!f===!!link) return reply('Gib einen Songnamen oder Link ein.');
    if(f && (!/\.(mp3|wav|flac|ogg)$/i.test(f.name) || new URL(f.url).origin!=='https://cdn.discordapp.com')) return reply('Bitte MP3, WAV, FLAC oder OGG hochladen.');
    if(!channel.joinable || !channel.speakable) return reply('Ich brauche Verbinden und Sprechen sowie einen freien Platz.');
    const room=s?200-s.queue.length:201-p.pending.length;
    const limit=Math.min(cmd==='favoriten'?201:100,room);
    if(!limit && s) return reply('Die Liste ist voll.');
    let tracks;
    try {tracks=!limit?[]:cmd==='favoriten'?p.favs.slice(0,limit):f?[{name:f.name,url:f.url}]:await music.load(link,limit);}
    catch(e){const reason=music.explain(e);console.warn('[Import]',reason);return reply(reason);}
    if(!tracks.length && limit) return reply('Keine verfügbaren Titel gefunden.');
    if(sessions.get(i.guildId)!==s || i.guild.voiceStates.cache.get(i.user.id)?.channelId!==channel.id) return reply('Kanal oder Sitzung geändert. Bitte erneut versuchen.');
    if(!s && p.pending.length){
      if(p.voice!==channel.id && !admin)return reply('Gespeicherte Liste im ursprünglichen Sprachkanal fortsetzen oder /stop nutzen.');
    }
    if(!s){
      s=connect(channel);
      try { await entersState(s.connection,V.Ready,20000); }
      catch { close(s); return reply('Verbindung zum Sprachkanal fehlgeschlagen.'); }
      if(sessions.get(s.id)!==s) return reply('Verbindung beendet.');
      s.ready=true;
    }
    if(!s.message){
      try {s.message=await i.channel.send(panel(s));}
      catch {close(s);return reply('Ich brauche Nachrichten senden und Links einbetten im Textkanal.');}
    }
    if(sessions.get(s.id)!==s) return reply('Sitzung beendet.');
    if(!s.current && !s.queue.length && p.pending.length) s.queue=p.pending.map(t=>({...t,channel:i.channel}));
    for(const t of tracks.slice(0,Math.max(0,201-s.queue.length))) s.queue.push({...t,name:(t.url.startsWith('ytsearch1:')&&!t.name.startsWith('[YouTube] ')?'[YouTube] ':'')+t.name.slice(0,120),remote:!f,channel:i.channel});
    if(!s.current) next(s); else refresh(s);
    if(!limit)return reply('Volle Liste fortgesetzt. Kein neuer Titel hinzugefügt.');
    return reply(tracks.length+' Titel hinzugefügt.'+(tracks.length===limit?' Importlimit erreicht.':''));
  }
  if(!s && cmd==='stop'){if(p.voice && p.voice!==channel.id && !admin)return reply('Bitte im ursprünglichen Kanal stoppen.');p.pending=[];save();return reply('Gespeicherte Liste geleert.')}
  if(!s) return reply('Starte zuerst mit /play.');
  if(cmd==='stop'){close(s,true);return reply('Musik gestoppt und Liste geleert.');}
  if(['lauter','leiser','lautstaerke'].includes(cmd)){
    if(cmd==='lauter' && p.volume>=100)return reply('Bereits bei 100 %. Prüfe in Discord die Benutzerlautstärke des Bots.');
    const result=control(s,cmd,cmd==='lautstaerke'?i.options.getInteger('wert'):undefined);
    refresh(s);
    return reply(result+(s.current?'':' Für den nächsten Titel gespeichert.'));
  }
  if(!s.current) return reply('Die Warteschlange ist leer.');
  if(cmd==='toggle') cmd=s.player.state.status===A.Paused?'weiter':'pause';
  const msg=control(s,cmd,cmd==='lautstaerke'?i.options.getInteger('wert'):undefined);
  if(msg){refresh(s);return reply(msg)}
  switch(cmd){
    case 'queue': return reply(['Jetzt läuft '+s.current.name,...s.queue.map((t,n)=>(n+1)+'. '+t.name)].join('\n').slice(0,1950));
    case 'pause': return reply((s.player.pause() && (refresh(s),true))?'Pausiert.':'Pausieren gerade nicht möglich.');
    case 'weiter': return reply((s.player.unpause() && (refresh(s),true))?'Musik läuft weiter.':'Die Musik ist nicht pausiert.');
    case 'skip': s.skip=true;s.player.stop(true);return reply('Titel übersprungen.');
  }
}
bot.on(Events.InteractionCreate,async i=>{
  if(!i.inCachedGuild()) return;
  if(i.isButton() && i.customId==='music:add'){
    return i.showModal({custom_id:'music:play',title:'Musik hinzufügen',components:[{type:1,components:[{type:4,custom_id:'url',label:'Songname oder Link',style:1,required:true,max_length:2000}]}]}).catch(()=>{});
  }
  if(i.isButton() && sessions.get(i.guildId)?.message?.id!==i.message.id)return i.reply({content:'Dieser Player ist abgelaufen.',flags:MessageFlags.Ephemeral}).catch(()=>{});
  const cmd=i.isChatInputCommand()?i.commandName:i.customId?.split(':')[1];
  if(!cmd) return;
  try {await i.deferReply({flags:MessageFlags.Ephemeral});if(cmd==='play'||cmd==='datei'||cmd==='favoriten'){
    if(busy.has(i.guildId)) return await i.editReply('Ein Import läuft bereits.');
    busy.add(i.guildId);
    try {await handle(i,cmd)} finally {busy.delete(i.guildId)}
  }else await handle(i,cmd);}
  catch(e){console.error(e.name,e.code);if(i.deferred) await i.editReply('Fehler bei der Ausführung. Prüfe die Bot-Rechte und die Installation.').catch(()=>{});}
});
console.log('[Start] Discord-Anmeldung. DISCORD_TOKEN vorhanden:', Boolean(process.env.DISCORD_TOKEN));
const checkReady=setTimeout(()=>console.warn('[Start] Nach 30 Sekunden noch keine Discord-Verbindung. Gateway-Status:',bot.ws.status),30000);
bot.once(Events.ClientReady,()=>{
  clearTimeout(checkReady);
  console.log('[Discord] Online als',bot.user.tag,'| Server:',bot.guilds.cache.size);
  if(!bot.guilds.cache.size) console.log('[Discord] Bitte diese App mit dem bot-Scope zum Server hinzufuegen.');
});
bot.on(Events.ShardError,e=>console.error('[Gateway]',e.name,e.code));
bot.on(Events.ShardDisconnect,e=>console.warn('[Gateway] Getrennt, Code',e.code));
bot.login(process.env.DISCORD_TOKEN).catch(e=>{console.error("[Login]",e.name,e.code);console.error('Anmeldung fehlgeschlagen. Prüfe Token und Internetverbindung.');process.exit(1);});


