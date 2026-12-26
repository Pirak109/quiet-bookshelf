export function titleOf(item){return item.name.replace(/\.txt\s*$/i,'');}
export function txtFiles(items){
 return items.filter(x=>{
  const mime=String(x.mimeType||'').toLowerCase();
  if(mime.startsWith('application/vnd.google-apps.'))return false;
  if(mime==='text/plain'||mime.startsWith('text/plain;'))return true;
  return Boolean(x.file||mime)&&/\.txt\s*$/i.test(String(x.name||''));
 });
}
export function normalizeDriveFile(file,driveId='gdrive'){
 return {
  id:file.id,
  driveId,
  name:file.name,
  mimeType:file.mimeType||'',
  file:{mimeType:file.mimeType||''},
  eTag:file.md5Checksum||file.version||file.modifiedTime||'',
  createdDateTime:file.createdTime||'',
  lastModifiedDateTime:file.modifiedTime||'',
  size:file.size!==undefined&&file.size!==null?Number(file.size):null
 };
}
export function parseFolderId(input){
 const raw=String(input||'').trim();
 if(!raw)return '';
 const folderMatch=/\/folders\/([a-zA-Z0-9_-]{3,256})/i.exec(raw);
 if(folderMatch)return folderMatch[1];
 try{
  const url=new URL(raw);
  const id=url.searchParams.get('id');
  if(id&&/^[a-zA-Z0-9_-]{3,256}$/.test(id))return id;
 }catch{}
 return /^[a-zA-Z0-9_-]{3,256}$/.test(raw)?raw:'';
}
export function normalizeSort(order){return ['favorites','favorites-unread'].includes(order)?'rating-desc':['name','added','modified','rating-desc','rating-asc','author','finished-last'].includes(order)?order:'name';}
export function normalizeLengthFilter(filter){return ['all','short','medium','long'].includes(filter)?filter:'all';}
export function normalizeContentFilter(filter){return ['all','general','nsfw'].includes(filter)?filter:'all';}
export function isFinished(entry){return Boolean(entry&&(entry.finished===true||(entry.ratio??0)>=.995));}
export function lengthCategory(count){
 if(!Number.isSafeInteger(count)||count<0)return '';
 if(count<=25000)return 'short';
 if(count<=90000)return 'medium';
 return 'long';
}
export function filterByLength(items,filter,{getCount=()=>null}={}){
 filter=normalizeLengthFilter(filter);
 if(filter==='all')return [...items];
 return items.filter(book=>lengthCategory(getCount(book))===filter);
}
export function filterByContentRating(items,filter,{getContentRating=()=>null}={}){
 filter=normalizeContentFilter(filter);
 if(filter==='all')return [...items];
 return items.filter(book=>getContentRating(book)===filter);
}
export function sorted(items,order,{progress={},isFavorite=()=>false,getRating=book=>isFavorite(book)?5:0,getAuthor=()=>''}={}){
 order=normalizeSort(order);
 const byName=(a,b)=>a.name.localeCompare(b.name,'ja',{numeric:true});
 const finished=book=>isFinished(progress[book.id]);
 return [...items].sort((a,b)=>{
  if(order==='finished-last'){
   const rank=Number(finished(a))-Number(finished(b));if(rank)return rank;
  }
  if(order==='rating-desc'||order==='rating-asc'){
   const left=getRating(a)||0,right=getRating(b)||0;
   const unrated=Number(left===0)-Number(right===0);if(unrated)return unrated;
   const rank=order==='rating-desc'?right-left:left-right;if(rank)return rank;
  }
  if(order==='author'){
   const left=String(getAuthor(a)||'').trim(),right=String(getAuthor(b)||'').trim();
   const missing=Number(!left)-Number(!right);if(missing)return missing;
   const rank=left.localeCompare(right,'ja',{numeric:true});if(rank)return rank;
  }
  if(order==='added'||order==='modified'){
   const field=order==='added'?'createdDateTime':'lastModifiedDateTime';
   const rank=(Date.parse(b[field])||0)-(Date.parse(a[field])||0);if(rank)return rank;
  }
  return byName(a,b);
 });
}
export function decodeText(buffer,encoding='auto'){const b=new Uint8Array(buffer);if(encoding!=='auto')return new TextDecoder(encoding).decode(b);if(b[0]===255&&b[1]===254)return new TextDecoder('utf-16le').decode(b);if(b[0]===254&&b[1]===255)return new TextDecoder('utf-16be').decode(b);try{return new TextDecoder('utf-8',{fatal:true}).decode(b);}catch{return new TextDecoder('shift_jis').decode(b);}}
export function ratio(scroll,height,viewport){return height<=viewport?1:Math.max(0,Math.min(1,scroll/(height-viewport)));}
export async function allPages(requestPage){
 const items=[];let pageToken='';const seen=new Set();
 for(;;){
  const page=await requestPage(pageToken);
  if(!Array.isArray(page?.files))throw Error('フォルダ一覧を取得できませんでした。');
  items.push(...page.files);
  const next=page.nextPageToken||'';
  if(!next)break;
  if(seen.has(next))throw Error('フォルダ一覧の取得を再試行してください。');
  seen.add(next);
  pageToken=next;
 }
 return items;
}
