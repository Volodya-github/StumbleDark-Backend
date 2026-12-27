'use strict';
const crypto = require('node:crypto');
const SPECIAL_EMOTES = Object.freeze(require('./shared-050.json').Emotes_v2.filter(e=>e.Rarity==='SPECIAL'&&!e.Hidden).map(e=>e.ID));
const STARTER_SKINS = Object.freeze(['SKIN1', 'SKIN2']);
function formatUsername(id) {
 if(!/^\d{3}$/.test(id)) throw new Error('Invalid league ID');
 return `Zeno<sup><color=yellow>${id}`;
}
function applyPolicy(user) {
 const u=structuredClone(user);
 // Remove the temporary Pikachu testing grant once, without resetting earned inventory.
 if((u.EconomyPolicyVersion||0)<2) {
  u.Skins=(u.Skins||[]).filter(s=>s!=='SKIN999'||(u.EarnedSkins||[]).includes(s));
  u.EconomyPolicyVersion=2;
 }
 u.Username=u.CustomUsername||formatUsername(u.LeagueId);
 u.Skins=[...new Set([...STARTER_SKINS,...u.Skins||[]])];
 u.Emotes=[...new Set([...SPECIAL_EMOTES,...u.Emotes||[]])];
 for(const key of ['SkinVariants','Animations','Footsteps','Rewards','FreePassRewards','PremiumPassRewards'])u[key]||=[];
 u.BattlePass={PassID:1,PassTokens:u.PassTokens||0,HasPurchased:!!u.HasBattlePass,SecondsToEnd:2592000,
  FreePassRewards:u.FreePassRewards,PremiumPassRewards:u.PremiumPassRewards,...u.BattlePass};
 u.HasBattlePass=!!u.BattlePass.HasPurchased;u.PassTokens=u.BattlePass.PassTokens;
 u.FreePassRewards=u.BattlePass.FreePassRewards;u.PremiumPassRewards=u.BattlePass.PremiumPassRewards;
 u.NameChangeCount||=0;
 return u;
}
function createUser(device, shared, legacy={}) {
 const now=new Date().toISOString();
 return {...legacy, Id:legacy.Id||crypto.randomInt(100000,2000000000), UniqueId:legacy.UniqueId||crypto.randomUUID(),DeviceId:device,
 Token:legacy.Token||crypto.randomBytes(24).toString('hex'), Country:legacy.Country||'NL',Region:legacy.Region||'EU',Version:'0.37',VersionResult:'OK',
 Friends:legacy.Friends||[], Balances:legacy.Balances||shared.Currencies.General.map(c=>({Name:c.Name,Amount:c.Name==='gems'?1000:c.DefaultAmount||0})),
 Created:legacy.Created||now,LastLogin:now,SkillRating:legacy.SkillRating||0,Crowns:legacy.Crowns||0,HiddenRating:legacy.HiddenRating||0,Experience:legacy.Experience||0,
 NewsVersion:0,AvailableNewsVersion:0,PassTokens:0,FreePassRewards:[],SecondsSinceCreated:0,RewardID:'',
 BattlePass:legacy.BattlePass||{PassID:shared.BattlePasses?.[0]?.PassID||1,PassTokens:0,HasPurchased:false,SecondsToEnd:2592000,FreePassRewards:[],PremiumPassRewards:[]}};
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
  return this.mutate(device,user.Id,u=>{u.LastLogin=new Date().toISOString();u.Rewards=[];});
 }
 async find(device,id) {const user=await this.users.findOne(device?{DeviceId:device}:{Id:Number(id)});if(!user)return null;const {_id,...result}=applyPolicy(user);return result;}
 async mutate(device,id,fn) {
  for(let attempt=0;attempt<12;attempt++) {
   const current=await this.users.findOne(device?{DeviceId:device}:{Id:Number(id)});
   if(!current){const e=new Error('Login required');e.status=401;throw e;}
   const {_id:ignored,...next}=applyPolicy(current);await fn(next);
   const revision=current.EconomyRevision;
   next.EconomyRevision=(revision||0)+1;
   const result=await this.users.updateOne({_id:current._id,EconomyRevision:revision===undefined?{$exists:false}:revision},{$set:next});
   if(result.matchedCount)return next;
  }
  const e=new Error('Account busy; please retry');e.status=409;throw e;
 }
 async migrate(legacy) {for(const [device,user] of Object.entries(legacy))await this.login(device,user);}
}
module.exports={AccountStore,applyPolicy,formatUsername,STARTER_SKINS};

