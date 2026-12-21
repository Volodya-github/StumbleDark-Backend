'use strict';
// VZLeague 0.37 compatibility service. Accounts persist in MongoDB.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const shared = require('./shared-037.json');
const shared050 = require('./shared-050.json');
function forVersion(user, version) { return version && version.startsWith('0.50') ? {...user, Version:'0.50', FeaturesEnabled:user.FeaturesEnabled||[], StumbleId:user.StumbleId||user.UniqueId, LatestNewsIdBackend:0} : user; }
require('dotenv').config({path:path.join(__dirname,'.env'),quiet:true});
const {MongoClient}=require('mongodb');
const {AccountStore}=require('./accounts-037');
const economy=require('./economy-050');
let accounts;
const client=new MongoClient(process.env.mongoUri,{serverSelectionTimeoutMS:15000});
function send(res, status, value) { const body=typeof value==='string'?value:JSON.stringify(value); res.writeHead(status, {'Content-Type':typeof value==='string'?'text/plain; charset=utf-8':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body)}); res.end(body); }
const server = http.createServer(async (req,res) => {
 const url = new URL(req.url,'http://localhost'); const is050=url.pathname.startsWith('/v050/'); const route=(is050?url.pathname.slice(5):url.pathname).replace(/\/+$/,'')||'/'; let body={};
 try {
  const chunks=[]; let size=0; for await(const c of req) { size+=c.length; if(size>1048576) {send(res,413,{error:'Request too large'});return;} chunks.push(c); }
  let raw=Buffer.concat(chunks); const enc=req.headers['content-encoding'];
  if(raw.length && enc==='gzip') raw=zlib.gunzipSync(raw);
  if(raw.length && enc==='br') raw=zlib.brotliDecompressSync(raw);
  if(raw.length) body=JSON.parse(raw.toString('utf8'));
  console.log(new Date().toISOString(),req.method,route);
  if(route==='/health') {
   try {await client.db(process.env.MONGODB_DB||'VZLeague').command({ping:1},{timeoutMS:3000});return send(res,200,{ok:true,clientVersion:'0.37',mode:'vzleague-mongo'});}
   catch {return send(res,503,{ok:false,error:'Database unavailable'});}
  }
  if(route==='/onlinecheck'||route==='/api/v1/ping') return send(res,200,'OK');
  if(route.startsWith('/shared/')) { const v=route.split('/')[2]; return send(res,200,is050||Number(v)>=40||v==='0.50'?shared050:shared); }
  if(route==='/user/config') return send(res,200,shared050);
  if(route==='/api/maintenance') return send(res,200,{maintenance:false});
  if(route==='/api/update-required') return send(res,200,{updateRequired:false,requiredVersion:'0.37'});
  let auth={}; try {auth=JSON.parse(req.headers.authorization||'{}');}catch{}
  const device=body.DeviceId||auth.DeviceId;
  if(route==='/user/login') {
   if(!device) return send(res,400,{error:'DeviceId is required'});
   await accounts.login(device);
   const requestedVersion=is050?'0.50':body.Version||body.ClientVersion;
   const u=await accounts.mutate(device,null,u=>{if(/^0\.(37|50)(\.|$)/.test(requestedVersion||''))u.Version=requestedVersion;economy.refresh(u);});
   console.log('CLIENT_VERSION',body.Version||body.ClientVersion||'unspecified'); return send(res,200,{User:forVersion(u,is050?'0.50':body.Version||body.ClientVersion)});
  }
  if(route==='/user/news'||route==='/news/getall') return send(res,200,{News:[],Version:0});
  if(route==='/servers'||route.startsWith('/servers/')) return send(res,200,[]);
  if(route.startsWith('/highscore/')) return send(res,200,{scores:[]});
  if(route==='/analytics') return send(res,200,{});
  if(route==='/economy/offers/purchased/'||route==='/economy/offers/purchased') return send(res,200,{});
  if(route==='/user/inventory/selection') return send(res,200,{});
  if(route==='/usersettings') return send(res,200,{FriendIsOnlinePush:false,InvitedToPartyPush:false,PartyInviteToastNotification:false,PartyInviteInGameToastNotification:false});
  if(route==='/collection-events/me') return send(res,200,{CollectionEvents:[]});
  if(route.startsWith('/game-events/me')) return send(res,200,{GameEvents:[],Progressions:[],Events:[]});
  const u=await accounts.find(device,auth.Id);
  const client050=is050||String(auth.Version||body.Version||u?.Version||'').startsWith('0.50');
  const config=client050?shared050:shared;
  const respondUser=updated=>send(res,200,{User:forVersion(updated,client050?'0.50':null),Rewards:updated.Rewards||[],BattlePass:updated.BattlePass});
  const mutate=async fn=>{
   if(!u){const e=new Error('Login required');e.status=401;throw e;}
   return accounts.mutate(device,auth.Id,updated=>{updated.Rewards=[];economy.refresh(updated);return fn(updated);});
  };
  if(route==='/user/refresheconomy'||(route==='/user/update'&&!Object.hasOwn(body,'Username'))) {
   return respondUser(await mutate(()=>{}));
  }
  if(route==='/user/updateusername'||(route==='/user/update'&&Object.hasOwn(body,'Username'))) {
   return respondUser(await mutate(updated=>economy.rename(updated,body.Username)));
  }
  if(route==='/battlepass') {if(!u)return send(res,401,{error:'Login required'});return respondUser(u);}
  if(['/battlepass/purchase','/battlepass/purchasev2'].includes(route))return respondUser(await mutate(updated=>economy.purchasePass(updated,config)));
  if(['/battlepass/claim','/battlepass/claimv2','/battlepass/claimv3'].includes(route))return respondUser(await mutate(updated=>economy.claimPass(updated,body,config)));
  if(['/battlepass/purchasetier','/battlepass/purchasetierv2'].includes(route))return respondUser(await mutate(updated=>economy.purchaseTier(updated,config)));
  const lucky=route.match(/^\/economy\/(?:purchaseluckyspinwheel|purchaseluckyspin|luckyspin)(?:\/([^/]+))?$/);
  if(lucky){
   const fields=['WheelId','wheelId','LuckySpinWheelId','luckySpinWheelId','LuckySpinWheelPurchasableItem','PurchasableItem','purchasableItem','ItemId','itemId','Id','id','Name','name'];
   const sources=[body,body.Wheel,body.wheel,Object.fromEntries(url.searchParams)];
   let wheel=lucky[1]?decodeURIComponent(lucky[1]):undefined;
   if(wheel===undefined)for(const source of sources){if(typeof source==='string'){wheel=source;break;}if(source&&typeof source==='object'){const key=fields.find(k=>source[k]!==undefined);if(key){wheel=source[key];break;}}}
   if(wheel!==undefined&&wheel!=='lucky_spin_wheel'){const error=new Error('Wheel unavailable');error.status=400;throw error;}
   const count=body.Count??body.count??body.SpinCount??body.spinCount??url.searchParams.get('count')??1;
   if(Number(count)!==1){const error=new Error('Choose one free spin');error.status=400;throw error;}
   return respondUser(await mutate(updated=>economy.luckySpin(updated,config)));
  }
  const purchase=route.match(/^\/economy\/purchase\/([^/]+)$/);
  if(purchase){
   const id=decodeURIComponent(purchase[1]);
   if(id==='lucky_spin_wheel'){
    if(Number(body.Count??body.count??url.searchParams.get('count')??1)!==1){const error=new Error('Choose one free spin');error.status=400;throw error;}
    return respondUser(await mutate(updated=>economy.luckySpin(updated,config)));
   }
   return respondUser(await mutate(updated=>economy.skinSpin(updated,id,Number(body.Count??body.count??url.searchParams.get('count')??1),config)));
  }
  const spin=route.match(/^\/economy\/(?:purchasedrop|skindrop|purchasegasha|purchasegacha)\/([^/]+)\/(\d+)$/);
  if(spin)return respondUser(await mutate(updated=>economy.skinSpin(updated,decodeURIComponent(spin[1]),Number(spin[2]),config)));
  const skin=route.match(/^\/economy\/purchaseskinv2\/([^/]+)$/);
  if(skin)return respondUser(await mutate(updated=>economy.skinSpin(updated,decodeURIComponent(skin[1]),1,config)));
  console.log('UNHANDLED',route);return send(res,404,{error:'Route not implemented for the local menu',route});
 } catch(err) {console.error('Request failed:',err.code||err.name);if(!res.headersSent)send(res,err.code==='IDS_EXHAUSTED'?503:err.status||400,{error:err.code==='IDS_EXHAUSTED'?'No three-digit IDs remain':err.status?err.message:'Invalid request'});else res.end();}
});
async function start() {
 await client.connect();
 const db=client.db(process.env.MONGODB_DB||'VZLeague');accounts=new AccountStore(db,shared050,
  {users:process.env.MONGODB_USERS||'Users037',counters:process.env.MONGODB_COUNTERS||'Counters037'});await accounts.init();
 const legacyFile=path.join(__dirname,'users-037.json');
 const migrations=db.collection('Migrations037');
 if(!process.env.MONGODB_USERS&&fs.existsSync(legacyFile)&&!await migrations.findOne({_id:'local-users-v1'})) {
  await accounts.migrate(JSON.parse(fs.readFileSync(legacyFile,'utf8')));
  await migrations.updateOne({_id:'local-users-v1'},{$set:{completedAt:new Date()}},{upsert:true});
 }
 server.listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('VZLeague 0.37 backend ready; database '+db.databaseName));
}
start().catch(async e=>{console.error('Backend startup failed:',e.code||e.name);await client.close();process.exitCode=1;});
let stopping=false;
async function stop(){
 if(stopping)return;stopping=true;
 const timeout=setTimeout(()=>process.exit(1),10000);timeout.unref();
 await new Promise(resolve=>{server.close(resolve);server.closeIdleConnections();});
 await client.close();clearTimeout(timeout);process.exit(0);
}
process.on('SIGINT',stop);process.on('SIGTERM',stop);





