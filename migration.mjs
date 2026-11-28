import {ratingValue} from './ratings.mjs';
import {countKey} from './counts.mjs';

const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const readJson=(storage,key,fallback)=>{try{const raw=storage.getItem(key);return raw===null?fallback:JSON.parse(raw);}catch{return fallback;}};
const writeJson=(storage,key,value)=>{try{storage.setItem(key,JSON.stringify(value));return true;}catch{return false;}};
const normalizeFilename=name=>String(name||'').trim().normalize('NFC');

function parseFavoritesKey(rawKey){
 try{
  const parsed=JSON.parse(rawKey);
  if(Array.isArray(parsed)&&parsed.length===2&&typeof parsed[1]==='string'){
   return {rawKey,id:parsed[1]};
  }
 }catch{}
 return {rawKey,id:String(rawKey)};
}

function legacyAccountIds(storage,targetAccountId){
 const accounts=new Set();
 for(let i=0;i<storage.length;i++){
  const key=storage.key(i);
  const match=/^qb\.(.{1,300})\.(favorites|progress|counts|filenames|books|items)$/u.exec(key);
  if(!match)continue;
  const account=match[1];
  if(account===targetAccountId||account==='demo'||account==='none')continue;
  accounts.add(account);
 }
 return Array.from(accounts).sort();
}

function collectLegacyFilenameMap(storage,oldAccount){
 const idToName=new Map();
 const add=(id,name)=>{
  if(typeof id==='string'&&id&&typeof name==='string'&&name.trim()){
   idToName.set(id,name.trim());
  }
 };
 for(const suffix of ['filenames','books','items']){
  const data=readJson(storage,`qb.${oldAccount}.${suffix}`,null);
  if(Array.isArray(data)){
   for(const item of data){
    if(!plain(item)||typeof item.name!=='string')continue;
    if(typeof item.id==='string')add(item.id,item.name);
    if(typeof item.id==='string')add(countKey(item),item.name);
   }
  }else if(plain(data)){
   for(const [k,v] of Object.entries(data)){
    if(typeof v==='string'){
     add(k,v);
     const parsed=parseFavoritesKey(k);
     add(parsed.id,v);
    }else if(plain(v)&&typeof v.name==='string'){
     add(k,v.name);
     const parsed=parseFavoritesKey(k);
     add(parsed.id,v.name);
    }
   }
  }
 }
 const counts=readJson(storage,`qb.${oldAccount}.counts`,null);
 if(plain(counts)){
  for(const [k,v] of Object.entries(counts)){
   if(plain(v)&&typeof v.name==='string'){
    add(k,v.name);
    const parsed=parseFavoritesKey(k);
    add(parsed.id,v.name);
   }
  }
 }
 const prog=readJson(storage,`qb.${oldAccount}.progress`,null);
 if(plain(prog)){
  for(const [k,v] of Object.entries(prog)){
   if(plain(v)&&typeof v.name==='string')add(k,v.name);
  }
 }
 return idToName;
}

function validProgress(entry){
 return plain(entry)&&Number.isFinite(entry.ratio)&&entry.ratio>=0&&entry.ratio<=1&&Number.isFinite(entry.at)&&entry.at>=0;
}

function readMigrated(storage,targetNamespace){
 const raw=readJson(storage,targetNamespace+'.migrated',null);
 return {
  favorites:plain(raw?.favorites)?{...raw.favorites}:{},
  progress:plain(raw?.progress)?{...raw.progress}:{}
 };
}

/**
 * Migrate legacy (OneDrive / Microsoft) ratings and reading positions into the
 * Google Drive namespace by matching filenames. Legacy keys are strictly
 * read-only and are never deleted, modified, or renamed.
 */
export function migrateLegacyByFilename(storage,targetAccountId,driveBooks){
 if(!storage||!targetAccountId||targetAccountId==='demo'||targetAccountId==='none'||!Array.isArray(driveBooks)||!driveBooks.length){
  return {ratingsMigrated:0,progressMigrated:0};
 }
 const legacyAccounts=legacyAccountIds(storage,targetAccountId);
 if(!legacyAccounts.length)return {ratingsMigrated:0,progressMigrated:0};

 const byExact=new Map();
 const byLower=new Map();
 for(const book of driveBooks){
  if(!book||typeof book.name!=='string'||!book.id)continue;
  const exact=normalizeFilename(book.name);
  if(!byExact.has(exact))byExact.set(exact,book);
  const lower=exact.toLowerCase();
  if(!byLower.has(lower))byLower.set(lower,book);
  else if(byLower.get(lower)!==book)byLower.set(lower,null);
 }
 const findBook=candidate=>{
  const norm=normalizeFilename(candidate);
  if(!norm)return null;
  if(byExact.has(norm))return byExact.get(norm);
  return byLower.get(norm.toLowerCase())||null;
 };

 const targetNs=`qb.${targetAccountId}`;
 const targetFavorites={...readJson(storage,targetNs+'.favorites',{})};
 const targetProgress={...readJson(storage,targetNs+'.progress',{})};
 const migrated=readMigrated(storage,targetNs);
 let favChanged=false,progChanged=false,ratingsMigrated=0,progressMigrated=0;

 for(const oldAccount of legacyAccounts){
  const idToName=collectLegacyFilenameMap(storage,oldAccount);

  const oldFavs=readJson(storage,`qb.${oldAccount}.favorites`,null);
  if(plain(oldFavs)){
   for(const [rawKey,rawVal] of Object.entries(oldFavs)){
    const {id}=parseFavoritesKey(rawKey);
    const candidate=idToName.get(rawKey)||idToName.get(id)||(plain(rawVal)&&typeof rawVal.name==='string'?rawVal.name:'')||id;
    const book=findBook(candidate);
    if(!book)continue;
    const targetKey=countKey(book);
    if(Object.prototype.hasOwnProperty.call(targetFavorites,targetKey)||migrated.favorites[targetKey])continue;
    const rating=ratingValue(plain(rawVal)?rawVal.rating:rawVal);
    if(rating>0){
     targetFavorites[targetKey]=rating;
     migrated.favorites[targetKey]=true;
     favChanged=true;
     ratingsMigrated++;
    }
   }
  }

  const oldProg=readJson(storage,`qb.${oldAccount}.progress`,null);
  if(plain(oldProg)){
   for(const [oldId,entry] of Object.entries(oldProg)){
    if(!validProgress(entry))continue;
    const candidate=(typeof entry.name==='string'?entry.name:'')||idToName.get(oldId)||oldId;
    const book=findBook(candidate);
    if(!book)continue;
    if(migrated.progress[book.id])continue;
    const current=targetProgress[book.id];
    if(!current||entry.at>current.at){
     targetProgress[book.id]={ratio:entry.ratio,at:entry.at};
     migrated.progress[book.id]=true;
     progChanged=true;
     progressMigrated++;
    }
   }
  }
 }

 if(favChanged)writeJson(storage,targetNs+'.favorites',targetFavorites);
 if(progChanged)writeJson(storage,targetNs+'.progress',targetProgress);
 if(favChanged||progChanged)writeJson(storage,targetNs+'.migrated',migrated);

 return {ratingsMigrated,progressMigrated};
}

/**
 * Fallback migration when a legacy OneDrive localStorage has counts metadata
 * (character count + first two caption lines) without stored filenames.
 * Strictly read-only on legacy keys.
 */
export function migrateLegacyByFingerprint(storage,targetAccountId,book,countEntry){
 if(!storage||!targetAccountId||targetAccountId==='demo'||targetAccountId==='none'||!book?.id||!plain(countEntry))return {ratingsMigrated:0,progressMigrated:0};
 const count=countEntry.count,first=countEntry.caption?.first??'',second=countEntry.caption?.second??'';
 if(!Number.isSafeInteger(count)||count<=0||(!first&&!second))return {ratingsMigrated:0,progressMigrated:0};

 const legacyAccounts=legacyAccountIds(storage,targetAccountId);
 if(!legacyAccounts.length)return {ratingsMigrated:0,progressMigrated:0};

 const targetNs=`qb.${targetAccountId}`;
 const targetFavorites={...readJson(storage,targetNs+'.favorites',{})};
 const targetProgress={...readJson(storage,targetNs+'.progress',{})};
 const migrated=readMigrated(storage,targetNs);
 const targetKey=countKey(book);
 let favChanged=false,progChanged=false,ratingsMigrated=0,progressMigrated=0;

 for(const oldAccount of legacyAccounts){
  const oldCounts=readJson(storage,`qb.${oldAccount}.counts`,null);
  if(!plain(oldCounts))continue;
  const matches=[];
  for(const [rawKey,entry] of Object.entries(oldCounts)){
   if(!plain(entry)||entry.count!==count)continue;
   if((entry.caption?.first??'')===first&&(entry.caption?.second??'')===second){
    matches.push(parseFavoritesKey(rawKey));
   }
  }
  if(matches.length!==1)continue;
  const matched=matches[0];

  const oldFavs=readJson(storage,`qb.${oldAccount}.favorites`,null);
  if(plain(oldFavs)&&!Object.prototype.hasOwnProperty.call(targetFavorites,targetKey)&&!migrated.favorites[targetKey]){
   const rawVal=Object.prototype.hasOwnProperty.call(oldFavs,matched.rawKey)?oldFavs[matched.rawKey]:oldFavs[matched.id];
   const rating=ratingValue(rawVal);
   if(rating>0){
    targetFavorites[targetKey]=rating;
    migrated.favorites[targetKey]=true;
    favChanged=true;
    ratingsMigrated++;
   }
  }

  const oldProg=readJson(storage,`qb.${oldAccount}.progress`,null);
  if(plain(oldProg)&&!migrated.progress[book.id]){
   const entry=oldProg[matched.id];
   if(validProgress(entry)){
    const current=targetProgress[book.id];
    if(!current||entry.at>current.at){
     targetProgress[book.id]={ratio:entry.ratio,at:entry.at};
     migrated.progress[book.id]=true;
     progChanged=true;
     progressMigrated++;
    }
   }
  }
 }

 if(favChanged)writeJson(storage,targetNs+'.favorites',targetFavorites);
 if(progChanged)writeJson(storage,targetNs+'.progress',targetProgress);
 if(favChanged||progChanged)writeJson(storage,targetNs+'.migrated',migrated);

 return {ratingsMigrated,progressMigrated};
}
