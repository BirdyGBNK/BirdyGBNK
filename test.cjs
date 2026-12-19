const assert=require('node:assert/strict');
const {source,load}=require('./sources');
const id='1234567890123456789012';
assert.equal(source('https://open.spotify.com/intl-de/playlist/'+id+'?si=xyz').id,id);
assert.equal(source('https://youtu.be/123456789ab?list=PLabc').url,'https://www.youtube.com/playlist?list=PLabc');
assert.equal(source('https://soundcloud.com/user/sets/test').url,'https://soundcloud.com/user/sets/test');
for(const u of ['https://localhost','https://youtube.com.example.org','file:///passwd','https://youtube.com@localhost']) assert.throws(()=>source(u));
process.env.SPOTIFY_CLIENT_ID=process.env.SPOTIFY_CLIENT_SECRET='test';
const t={name:'Test',artists:[{name:'Name'}]};
global.fetch=async url=>({ok:true,json:async()=>url.includes('accounts.')?{access_token:'test'}:url.includes('offset=0')?{items:[{item:t},{item:null}],next:true}:{items:[{track:t}]}});
load('https://open.spotify.com/playlist/'+id,100).then(xs=>{
  assert.equal(xs.length,2);
  assert.equal(xs[0].url,'ytsearch1:Name – Test audio');
  console.log('OK');
});
