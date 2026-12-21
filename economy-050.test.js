'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {AccountStore,applyPolicy}=require('./accounts-037');const e=require('./economy-050');const shared=require('./shared-050.json');
const user=()=>applyPolicy({LeagueId:'123',Id:1,DeviceId:'test',Skins:['SKIN1','SKIN2','SKIN999'],Balances:[{Name:'gems',Amount:3000}],Experience:0,Crowns:0,SkillRating:0});
test('test grant removed once; earned skins, pass, rename and progress survive policy',()=>{
 const u=user();assert(!u.Skins.includes('SKIN999'));e.rename(u,'Pikachu Fan');e.purchasePass(u,shared);
 u.BattlePass.PassTokens=shared.BattlePass.Tiers.at(-1).Tokens;e.claimPass(u,{TierIndex:shared.BattlePass.Tiers.length-1,IsPremium:true},shared);
 const loggedIn=applyPolicy(u);assert(loggedIn.Skins.includes('SKIN999'));assert.equal(loggedIn.Username,'Pikachu Fan');assert(loggedIn.BattlePass.HasPurchased);assert.equal(loggedIn.PassTokens,shared.BattlePass.Tiers.at(-1).Tokens);
});
test('first name free, later names 100 gems; invalid and failed changes do not charge',()=>{
 const u=user();e.rename(u,'First');assert.equal(e.balance(u,'gems').Amount,3000);e.rename(u,'Second');assert.equal(e.balance(u,'gems').Amount,2900);
 e.rename(u,'Second');assert.equal(e.balance(u,'gems').Amount,2900);assert.throws(()=>e.rename(u,'<size=99>X'));assert.equal(u.Username,'Second');
 e.balance(u,'gems').Amount=99;assert.throws(()=>e.rename(u,'Third'));assert.equal(u.Username,'Second');
});
test('pass costs 2100 once; claims require progress and premium; repeat claim gives nothing',()=>{
 const u=user();assert.throws(()=>e.claimPass(u,{TierIndex:29,IsPremium:true},shared));e.purchasePass(u,shared);assert.equal(e.balance(u,'gems').Amount,900);e.purchasePass(u,shared);assert.equal(e.balance(u,'gems').Amount,900);
 assert.throws(()=>e.claimPass(u,{TierIndex:-1,IsPremium:false},shared));assert.throws(()=>e.claimPass(u,{TierIndex:0,IsPremium:false},shared));
 u.BattlePass.PassTokens=50;e.claimPass(u,{TierIndex:0,IsPremium:false},shared);const gems=e.balance(u,'gems').Amount;e.claimPass(u,{TierIndex:0,IsPremium:false},shared);assert.equal(e.balance(u,'gems').Amount,gems);assert.equal(u.Rewards.length,0);
 const poor=user();e.balance(poor,'gems').Amount=2099;assert.throws(()=>e.purchasePass(poor,shared));assert(!poor.BattlePass.HasPurchased);
});
test('tier purchases unlock exactly the next tier for configured price',()=>{
 const u=user();e.purchaseTier(u,shared);assert.equal(u.PassTokens,50);assert.equal(e.balance(u,'gems').Amount,2970);e.purchaseTier(u,shared);assert.equal(u.PassTokens,110);
});
test('free wheel has a persistent cooldown and only supported rewards',()=>{
 assert(shared.ShopDef.LuckySpinWheel.RotationItemList.length>0,'native rotating preview requires an item');
 assert.equal(shared.ShopDef.LuckySpinWheel.SpinVisualDropsList.length,32,'0.50 animation indexes a 32-section wheel');
 const groups=new Set(shared.ShopDef.LuckySpinWheelPurchasableItems[0].rewards.map(r=>r.dropGroup));
 for(const group of shared.ShopDef.LuckySpinWheel.SpinVisualDropsList)assert(groups.has(group));
 assert.equal(typeof shared.ShopDef.CreatorCode.Id,'string','shop requires an identifier even without a selected creator');
 for(const skin of shared.ShopDef.LuckySpinWheel.RotationItemList)assert(shared.Skins_v4.some(s=>s.SkinID===skin));
 const u=user(),now=Date.now();e.refresh(u,now);assert.equal(e.balance(u,'default_free_spins').Amount,1);e.luckySpin(u,shared,now);assert.equal(u.Rewards.length,1);assert.throws(()=>e.luckySpin(u,shared,now+1));
 const periodStart=Math.floor(now/86400000)*86400000;
 const next=applyPolicy(u);e.refresh(next,now+1000);const counter=e.balance(next,'default_free_spins');assert.equal(counter.Amount,0);assert.equal(counter.LastGiven,new Date(periodStart).toISOString());assert.equal(counter.SecondsPerUnit,86400);assert.equal(counter.SecondsSince,Math.floor((now+1000-periodStart)/1000));assert.throws(()=>e.luckySpin(next,shared,periodStart+86400000-1));e.luckySpin(next,shared,periodStart+86400000);assert.equal(next.Rewards.length,1);
});
test('skin wheels charge per spin, preserve winnings, exclude pass-exclusive Pikachu',()=>{
 const u=user();e.skinSpin(u,'COMMON',3,shared);assert.equal(e.balance(u,'gems').Amount,2835);assert.equal(u.Rewards.length,3);assert(!u.Rewards.some(r=>r.TypeInfo==='SKIN999'));
 const after=applyPolicy(u);for(const skin of u.Skins)assert(after.Skins.includes(skin));assert.throws(()=>e.skinSpin(u,'COMMON',100,shared));assert.throws(()=>e.skinSpin(u,'UNKNOWN',1,shared));
 for(const item of shared.PurchasableItems)assert(!item.rewards.some(r=>r.typeInfo==='SKIN999'));
});
// Models MongoDB's atomic revision compare-and-set, including concurrent readers.
class Collection {
 constructor(){this.rows=[];}
 async createIndex(){}
 matches(r,q){return Object.entries(q).every(([k,v])=>v&&typeof v==='object'&&'$exists'in v?(k in r)===v.$exists:r[k]===v);}
 async findOne(q){const r=this.rows.find(r=>this.matches(r,q));return r?structuredClone(r):null;}
 async findOneAndUpdate(q,op,options){let r=this.rows.find(r=>this.matches(r,q));if(!r&&options?.upsert){r={...q,_id:this.rows.length+1,...op.$setOnInsert};this.rows.push(r);}if(op.$inc)for(const[k,v]of Object.entries(op.$inc))r[k]=(r[k]||0)+v;return structuredClone(r);}
 async updateOne(q,op){const r=this.rows.find(r=>this.matches(r,q));if(!r)return{matchedCount:0};Object.assign(r,structuredClone(op.$set));return{matchedCount:1};}
}
function store(){const collections={};return new AccountStore({collection:n=>collections[n]||=(new Collection())},shared);}
test('new accounts get 1000 gems once, never on a returning login',async()=>{
 const s=store();let u=await s.login('new');assert.equal(e.balance(u,'gems').Amount,1000);assert.deepEqual(u.Skins,['SKIN1','SKIN2']);
 await s.mutate('new',null,u=>e.rename(u,'Persistent'));await s.mutate('new',null,u=>e.rename(u,'Paid'));
 u=await s.login('new');assert.equal(e.balance(u,'gems').Amount,900);assert.equal(u.Username,'Paid');
});
test('concurrent pass purchases charge once and claims award once',async()=>{
 const s=store();await s.login('race');await s.mutate('race',null,u=>{e.balance(u,'gems').Amount=3000;u.BattlePass.PassTokens=50;});
 await Promise.all([s.mutate('race',null,u=>e.purchasePass(u,shared)),s.mutate('race',null,u=>e.purchasePass(u,shared))]);
 assert.equal(e.balance(await s.find('race'),'gems').Amount,900);
 await Promise.all([s.mutate('race',null,u=>e.claimPass(u,{TierIndex:0,IsPremium:false},shared)),s.mutate('race',null,u=>e.claimPass(u,{TierIndex:0,IsPremium:false},shared))]);
 const u=await s.login('race');assert.equal(e.balance(u,'gems').Amount,900);assert.deepEqual(u.BattlePass.FreePassRewards,[0]);
});

test('all sample pass rewards resolve to real 0.50 inventory items; Banana precedes Pikachu',()=>{
 const u=user();e.balance(u,'gems').Amount=100000;e.purchasePass(u,shared);u.BattlePass.PassTokens=shared.BattlePass.Tiers.at(-1).Tokens;
 for(let i=0;i<shared.BattlePass.Tiers.length;i++)for(const premium of [false,true])if(premium||shared.BattlePass.Tiers[i].FreeReward)e.claimPass(u,{TierIndex:i,IsPremium:premium},shared);
 assert(u.Emotes.includes('Emote055_Banana'));assert(u.Skins.includes('SKIN999'));assert(!u.Skins.includes('COMMON'));assert(!u.Skins.includes('RARE'));assert(!u.Skins.includes('EPIC'));
 assert.equal(shared.BattlePass.Tiers[28].PremiumReward[0].TypeInfo,'Emote055_Banana');assert.equal(shared.BattlePass.Tiers[29].PremiumReward[0].TypeInfo,'SKIN999');
});

test('tiers without free rewards use null for the 0.50 client and cannot be claimed',()=>{assert.equal(shared.BattlePass.Tiers[1].FreeReward,null);assert.throws(()=>e.claimPass(user(),{TierIndex:1,IsPremium:false},shared),/No reward/);});
