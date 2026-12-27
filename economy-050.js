'use strict';
const {randomInt}=require('node:crypto');
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
function balance(u,name){let b=u.Balances.find(b=>b.Name===name);if(!b)u.Balances.push(b={Name:name,Amount:0});return b;}
function charge(u,name,amount){if(!Number.isSafeInteger(amount)||amount<0)fail('Invalid price');const b=balance(u,name);if(b.Amount<amount)fail('Not enough '+name);b.Amount-=amount;}
function award(u,raw,shared){
 const type=String(raw.Type??raw.type).toUpperCase();let info=raw.TypeInfo??raw.typeInfo??'';
 if(type==='SKIN'&&['COMMON','UNCOMMON','RARE','EPIC','LEGENDARY','SPECIAL'].includes(info)){
  const pool=shared.Skins_v4.filter(s=>s.Rarity===info&&s.Tier>0&&!s.Hidden&&!s.NoGacha&&s.SkinID!=='SKIN999');
  if(!pool.length)fail('No compatible skin reward available');info=pool[randomInt(pool.length)].SkinID;
 }
 const amount=raw.Amount??raw.amount??raw.min??1;
 if(!Number.isSafeInteger(amount)||amount<0)fail('Invalid reward');
 const r={Type:type,TypeInfo:info,Amount:amount};
 if(type==='CURRENCY')balance(u,info).Amount+=amount;
 else if(type==='PASSTOKENS'){u.BattlePass.PassTokens+=amount;u.PassTokens=u.BattlePass.PassTokens;}
 else if(type==='XP')u.Experience+=amount;
 else if(type==='CROWNS')u.Crowns+=amount;
 else if(type==='TROPHIES')u.SkillRating+=amount;
 else {
  const key={SKIN:'Skins',EMOTE:'Emotes',ANIMATION:'Animations',FOOTSTEPS:'Footsteps'}[type];
  if(!key)fail('Unsupported reward');
  const catalog={SKIN:shared.Skins_v4,EMOTE:shared.Emotes_v2,ANIMATION:shared.Animations_v2,FOOTSTEPS:shared.Footsteps_v2}[type];
  if(!catalog.some(item=>(item.SkinID||item.ID)===info))fail('Reward is not available in this client');
  if(u[key].includes(info)){
   const tier=shared.Skins_v4.find(s=>s.SkinID===info)?.Tier||0;
   const duplicate=shared.GeneralSettings.SkinDrops_v2.DuplicateRewards.find(d=>d.Tier===tier);
   r.duplicateCurrency=duplicate?.Currency||'dust';r.duplicateCurrencyAmount=duplicate?.Value||3;r.isDuplicatedOrigin=true;
   balance(u,r.duplicateCurrency).Amount+=r.duplicateCurrencyAmount;
  }else {u[key].push(info);if(type==='SKIN')u.EarnedSkins=[...new Set([...u.EarnedSkins||[],info])];}
 }
 return r;
}
function syncPass(u){u.HasBattlePass=u.BattlePass.HasPurchased;u.PassTokens=u.BattlePass.PassTokens;u.FreePassRewards=u.BattlePass.FreePassRewards;u.PremiumPassRewards=u.BattlePass.PremiumPassRewards;}
function rename(u,name){
 if(typeof name!=='string')fail('Enter a name');name=name.trim().normalize('NFC');
 if([...name].length<2||[...name].length>16||/[<>\p{Cc}\p{Cf}]/u.test(name))fail('Use 2â€“16 characters without formatting tags');
 if(name===u.CustomUsername)return;
 charge(u,'gems',u.NameChangeCount>0?100:0);
 u.NameChangeCount++;u.CustomUsername=name;u.Username=name;
}
function purchasePass(u,shared){if(u.BattlePass.HasPurchased)return;charge(u,'gems',shared.BattlePass.PremiumCost);u.BattlePass.HasPurchased=true;u.Rewards=[];syncPass(u);}
function claimPass(u,body,shared){
 const index=body.TierIndex,premium=body.IsPremium===true;
 if(!Number.isInteger(index)||index<0||index>=shared.BattlePass.Tiers.length)fail('Invalid pass tier');
 const tier=shared.BattlePass.Tiers[index];
 const rewards=premium?tier.PremiumReward:tier.FreeReward;
 if(!Array.isArray(rewards)||!rewards.length)fail('No reward on this tier');
 if(u.BattlePass.PassTokens<tier.Tokens)fail('Earn more pass stars first');
 if(premium&&!u.BattlePass.HasPurchased)fail('Purchase ZENO PASS first');
 const claimed=premium?u.BattlePass.PremiumPassRewards:u.BattlePass.FreePassRewards;
 u.Rewards=[];if(claimed.includes(index))return;
 u.Rewards=rewards.map(r=>award(u,r,shared));claimed.push(index);syncPass(u);
}
function purchaseTier(u,shared){const next=shared.BattlePass.Tiers.find(t=>t.Tokens>u.BattlePass.PassTokens);if(!next)fail('Pass already complete');charge(u,'gems',shared.BattlePass.TierCost);u.BattlePass.PassTokens=next.Tokens;u.Rewards=[];syncPass(u);}
function chooseWeighted(items){
 const weights=items.map(r=>r.chance===undefined?1:r.chance);
 if(weights.some(w=>typeof w!=='number'||!Number.isFinite(w)||w<0))fail('Invalid wheel odds');
 const total=weights.reduce((sum,w)=>sum+w,0);
 if(!Number.isFinite(total)||total<=0)fail('Wheel reward unavailable');
 let pick=randomInt(1000000)/1000000*total;
 for(let i=0;i<items.length;i++){pick-=weights[i];if(pick<0)return items[i];}
 return items[weights.findLastIndex(w=>w>0)];
}
function finishSpin(u){u.RewardID=u.Rewards.length===1?u.Rewards[0].TypeInfo:'deprecated';}
function skinSpin(u,id,count,shared){
 if(!Number.isInteger(count)||count<1||count>10)fail('Choose 1–10 spins');
 const p=shared.GeneralSettings.SkinDrops_v2.Purchases.find(p=>p.ID===String(id).toUpperCase());
 if(!p||p.ID==='FREE')fail('Wheel unavailable');
 if(!Array.isArray(p.Drops)||!p.Drops.length)fail('Wheel reward unavailable');
 const pools=new Map(p.Drops.map(tier=>[tier,shared.Skins_v4.filter(s=>s.Tier===tier&&!s.Hidden&&!s.NoGacha&&s.SkinID!=='SKIN999')]));
 if([...pools.values()].some(pool=>!pool.length))fail('Wheel reward unavailable');
 const price=p.Prices?.[0];if(!price||typeof price.Currency!=='string')fail('Invalid wheel price');
 charge(u,price.Currency,price.Amount*count);u.Rewards=[];
 for(let i=0;i<count;i++){
  const skins=pools.get(p.Drops[randomInt(p.Drops.length)]);
  u.Rewards.push(award(u,{Type:'SKIN',TypeInfo:skins[randomInt(skins.length)].SkinID,Amount:1},shared));
 }
 finishSpin(u);
}
function luckySpin(u,shared,now=Date.now()){
 const nextReset=(Math.floor(now/86400000)+1)*86400000;
 if(u.NextLuckySpinAt&&now<u.NextLuckySpinAt)fail('Free spin is not ready yet');
 const item=shared.ShopDef.LuckySpinWheelPurchasableItems.find(p=>(p.Name||p.name)==='lucky_spin_wheel');
 if(!item?.rewards?.length)fail('Wheel unavailable');
 const reward=chooseWeighted(item.rewards);
 const min=reward.min??reward.Amount??reward.amount??1,max=reward.max??min;
 if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<0||max<min||max-min>=2147483647)fail('Invalid wheel reward range');
 u.Rewards=[award(u,{...reward,Amount:min===max?min:randomInt(min,max+1)},shared)];finishSpin(u);u.NextLuckySpinAt=nextReset;
 refresh(u,now);
}
function refresh(u,now=Date.now()){
 if(u.NextLuckySpinAt>now)u.NextLuckySpinAt=Math.min(u.NextLuckySpinAt,(Math.floor(now/86400000)+1)*86400000);
 const ready=!u.NextLuckySpinAt||now>=u.NextLuckySpinAt;
 const b=balance(u,'default_free_spins');b.Amount=ready?1:0;
 if(!ready){const given=u.NextLuckySpinAt-86400000;b.SecondsPerUnit=86400;b.MaxAmount=1;b.SecondsSince=Math.max(0,Math.floor((now-given)/1000));b.LastGiven=new Date(given).toISOString();}
 else {b.SecondsPerUnit=0;b.MaxAmount=1;}
}
module.exports={balance,award,rename,purchasePass,claimPass,purchaseTier,skinSpin,luckySpin,refresh};
