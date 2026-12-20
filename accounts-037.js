'use strict';
const crypto = require('node:crypto');
const STARTER_SKINS = Object.freeze(['SKIN1', 'SKIN2', 'SKIN999']);
function formatUsername(id) {
 if(!/^\d{3}$/.test(id)) throw new Error('Invalid league ID');
 return `VZLeague<sup><#fc9803>${id}`;
}
function applyPolicy(user) {
 return {...user, Username:formatUsername(user.LeagueId), Skins:[...STARTER_SKINS], SkinVariants:[],
 Emotes:['emote_punch','emote_hug','emote_kick'], Animations:[], Footsteps:[], Rewards:[], HasBattlePass:false, PremiumPassRewards:[],
 BattlePass:{...user.BattlePass,HasPurchased:false,PremiumPassRewards:[]}};
}
function createUser(device, shared, legacy={}) {
 const now=new Date().toISOString();
 return {...legacy, Id:legacy.Id||crypto.randomInt(100000,2000000000), UniqueId:legacy.UniqueId||crypto.randomUUID(),DeviceId:device,
 Token:legacy.Token||crypto.randomBytes(24).toString('hex'), Country:legacy.Country||'NL',Region:legacy.Region||'EU',Version:'0.37',VersionResult:'OK',
 Friends:legacy.Friends||[], Balances:legacy.Balances||shared.Currencies.General.map(c=>({Name:c.Name,Amount:c.DefaultAmount||0})),
 Created:legacy.Created||now,LastLogin:now,SkillRating:legacy.SkillRating||0,Crowns:legacy.Crowns||0,HiddenRating:legacy.HiddenRating||0,Experience:legacy.Experience||0,
 NewsVersion:0,AvailableNewsVersion:0,PassTokens:0,FreePassRewards:[],SecondsSinceCreated:0,RewardID:'',
 BattlePass:legacy.BattlePass||{PassID:1,PassTokens:0,HasPurchased:false,SecondsToEnd:2592000,FreePassRewards:[],PremiumPassRewards:[]}};
}
class AccountStore {
 constructor(db,shared,{users='Users037',counters='Counters037'}={}) {this.users=db.collection(users);this.counters=db.collection(counters);this.shared=shared;}
 async init() {await this.users.createIndex({DeviceId:1},{unique:true});await this.users.createIndex({LeagueId:1},{unique:true,sparse:true});await this.users.createIndex({Id:1},{unique:true});}
 async allocateId() {
  const counter=await this.counters.findOneAndUpdate({_id:'league-id'},{$inc:{value:1}},{upsert:true,returnDocument:'after'});
  if(counter.value>999) {const e=new Error('All 999 three-digit league IDs are allocated');e.code='IDS_EXHAUSTED';throw e;}
  return String(counter.value).padStart(3,'0');
 }
 async login(device,legacy={}) {
  let user=await this.users.findOne({DeviceId:device});
  if(!user) {
   const candidate=createUser(device,this.shared,legacy);candidate.LeagueId=await this.allocateId();
   try {user=await this.users.findOneAndUpdate({DeviceId:device},{$setOnInsert:applyPolicy(candidate)},{upsert:true,returnDocument:'after'});}
   catch(e) {if(e.code!==11000)throw e;user=await this.users.findOne({DeviceId:device});if(!user)throw e;}
  }
  if(!user.LeagueId) {
   const id=await this.allocateId();await this.users.updateOne({_id:user._id,LeagueId:{$exists:false}},{$set:{LeagueId:id}});user=await this.users.findOne({_id:user._id});
  }
  const {_id,...updated}=applyPolicy({...user,LastLogin:new Date().toISOString()});
  await this.users.updateOne({_id},{$set:updated});return updated;
 }
 async find(device,id) {const user=await this.users.findOne(device?{DeviceId:device}:{Id:Number(id)});if(!user)return null;const {_id,...result}=applyPolicy(user);return result;}
 async migrate(legacy) {for(const [device,user] of Object.entries(legacy))await this.login(device,user);}
}
module.exports={AccountStore,applyPolicy,formatUsername,STARTER_SKINS};

