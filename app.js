import {ratingValue} from './ratings.mjs?v=20261207-meta';
import {createBackup,validateBackup,importBackup,backupSummary} from './backup.mjs?v=20261207-meta';
import {titleOf,txtFiles,sorted,decodeText,ratio,allPages,normalizeSort,normalizeDriveFile,parseFolderId,normalizeLengthFilter,filterByLength,normalizeContentFilter,filterByContentRating,isFinished} from './core.mjs?v=20261227-txt-mime';
import {downloadBook} from './download.mjs?v=20261207-meta';
import {characterCount,countKey,countRevision,cachedCount,cachedCaption,captionLines,contentRatingLine,cachedContentRating,scanCounts} from './counts.mjs?v=20261207-meta';
import {migrateLegacyByFilename,migrateLegacyByFingerprint} from './migration.mjs?v=20261207-meta';

const $=id=>document.getElementById(id);
// Google Cloud Console で発行した Web アプリ用 OAuth クライアントID をここへ設定することもできます（公開識別子のためコード内記載可）。
const DEFAULT_GOOGLE_CLIENT_ID='464429724378-nrped03l3p75fdmgjmsh3s6v7rsqhh2g.apps.googleusercontent.com';
const DRIVE_API='https://www.googleapis.com/drive/v3';
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.readonly';
const DRIVE_ID='gdrive';
const SESSION_KEY='qb.google.session';
const GOOGLE_CLIENT_ID_RE=/^[\w.-]{1,256}\.apps\.googleusercontent\.com$/i;

const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
let storageFailed=false;
const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{storageFailed=true;return false;}};
const readSession=()=>{try{const raw=sessionStorage.getItem(SESSION_KEY);if(!raw)return null;const data=JSON.parse(raw);if(!data?.accessToken||!data?.account?.sub||Date.now()>=Number(data.expiresAt||0))return null;return data;}catch{return null;}};
const writeSession=data=>{try{sessionStorage.setItem(SESSION_KEY,JSON.stringify(data));return true;}catch{return false;}};
const clearSession=()=>{try{sessionStorage.removeItem(SESSION_KEY);}catch{}};

history.scrollRestoration='manual';
const preferences={size:18,line:'2',font:'serif',theme:'paper',encoding:'auto',...read('qb.preferences',{})};
let session=null,account=null,folder=null,books=[],progress={},demo=false,current=null,bytes=null,loading=false,pickerStack=[],shelfScroll=0,scrollTimer;
const namespace=()=>`qb.${demo?'demo':account?.sub||'none'}`;
const activeClientId=()=>read('qb.googleClientId','')||DEFAULT_GOOGLE_CLIENT_ID;
const savedAccount=()=>read('qb.googleAccount',null);
let tokenRefreshPromise=null;
let countCache={},countOwner='',countRun=0;
const countFields=new Map(),captionFields=new Map(),badgeFields=new Map();

function setCaption(caption,value){const author=caption.closest('.cover').querySelector('.cover-author'),second=document.createElement('span');author.textContent=value?.first??'';author.title=author.textContent;author.hidden=!author.textContent;second.className='caption-second';second.textContent=value?.second??'';caption.replaceChildren(second);caption.hidden=!second.textContent;caption.title=second.textContent;}
function fitCoverCaptions(){for(const caption of captionFields.values()){if(caption.hidden||caption.clientHeight<=0)continue;const second=caption.querySelector('.caption-second');if(!second.textContent)continue;const lineHeight=parseFloat(getComputedStyle(second).lineHeight);const lines=Math.max(0,Math.floor((caption.clientHeight+.01)/lineHeight));second.hidden=lines===0;second.style.webkitLineClamp=String(Math.max(1,lines));second.style.maxHeight=(lines*lineHeight)+'px';}}
const captionSizer=new ResizeObserver(()=>requestAnimationFrame(fitCoverCaptions));
document.fonts.ready.then(()=>requestAnimationFrame(fitCoverCaptions));

function prepareCounts(){if(countOwner!==namespace()){countOwner=namespace();countCache=read(countOwner+'.counts',{});}}
function countLabel(book){const n=cachedCount(countCache,book,preferences.encoding);return n===null?'集計中…':n.toLocaleString('ja-JP')+'文字';}
function saveCount(book,text){prepareCounts();const entry={revision:countRevision(book,preferences.encoding),count:characterCount(text),caption:captionLines(text),captionVersion:2,contentRating:contentRatingLine(text),ratingVersion:1,name:book.name};countCache[countKey(book)]=entry;write(countOwner+'.counts',countCache);if(!demo&&account?.sub){const migrated=migrateLegacyByFingerprint(localStorage,account.sub,book,entry);if(migrated.progressMigrated)progress=read(namespace()+'.progress',{});}}
function updateBookCardFromStorage(book){
 const key=countKey(book);
 const card=Array.from($('books').children).find(el=>el.dataset.bookKey===key);
 if(!card)return;
 const ratingButton=card.querySelector('.rating-toggle');
 if(ratingButton){
  const value=bookRating(book);
  ratingButton.textContent=value?'☆'+value:'☆';
  ratingButton.classList.toggle('rated',value>0);
  ratingButton.setAttribute('aria-label',`${titleOf(book)}の評価を変更（${value?'星'+value:'未評価'}）`);
 }
 const state=card.querySelector('.book-state');
 if(state){
  const p=progress[book.id];
  state.textContent=!p?'未読':isFinished(p)?'読了':`読みかけ · ${Math.round(p.ratio*100)}%`;
 }
 renderContinueSection();
}
function scanBookCounts(){const run=++countRun,owner=namespace(),encoding=preferences.encoding,isDemo=demo;void scanCounts([...books],{cache:countCache,encoding,isCurrent:()=>run===countRun&&owner===namespace()&&encoding===preferences.encoding,load:async book=>isDemo?book.text:decodeText(await downloadBook(book.id,()=>token(false)),encoding),onResult:(book,error)=>{if(!error){if(countCache[countKey(book)])countCache[countKey(book)].name=book.name;write(owner+'.counts',countCache);if(!isDemo&&account?.sub){const migrated=migrateLegacyByFingerprint(localStorage,account.sub,book,countCache[countKey(book)]);if(migrated.ratingsMigrated||migrated.progressMigrated){progress=read(namespace()+'.progress',{});updateBookCardFromStorage(book);}}}const field=countFields.get(countKey(book));if(field){field.textContent=error?'文字数 未取得':countLabel(book);field.title=error?'本棚を更新すると再取得します':'空白・改行を除いた文字数';}const badge=badgeFields.get(countKey(book));if(badge&&!error){badge.hidden=cachedContentRating(countCache,book,encoding)!=='nsfw';}const caption=captionFields.get(countKey(book));if(caption&&!error){setCaption(caption,cachedCaption(countCache,book,encoding));requestAnimationFrame(fitCoverCaptions);scheduleAuthorSort();}if(!error&&(lengthFilter!=='all'||contentFilter!=='all'))scheduleFilterRefresh();}});}

let ratingTarget=null,authorSortFrame=0,filterRefreshFrame=0;
let lengthFilter=normalizeLengthFilter(read('qb.lengthFilter','all'));
let contentFilter=normalizeContentFilter(read('qb.contentFilter','all'));
let bookmarkOnly=Boolean(read('qb.bookmarkFilter',false));
const hasActiveFilter=()=>lengthFilter!=='all'||contentFilter!=='all'||bookmarkOnly;
function bookRating(book){return ratingValue(read(namespace()+'.favorites',{})[countKey(book)]);}
function bookBookmarked(book){return Boolean(read(namespace()+'.bookmarks',{})[countKey(book)]);}
function bookNote(book){const v=read(namespace()+'.notes',{})[countKey(book)];return typeof v==='string'?v:'';}
function saveBookBookmark(book,value){const bookmarks={...read(namespace()+'.bookmarks',{})};bookmarks[countKey(book)]=Boolean(value);return write(namespace()+'.bookmarks',bookmarks);}
function saveBookNote(book,text){const notes={...read(namespace()+'.notes',{})};notes[countKey(book)]=String(text||'').trim().slice(0,200);return write(namespace()+'.notes',notes);}
function paintBookmarkButton(id,active){const button=$(id);button.setAttribute('aria-pressed',String(active));button.textContent=active?'栞 ブックマーク済み':'栞 ブックマーク';}
function orderedBooks(){const ratings=read(namespace()+'.favorites',{});let filtered=filterByLength(books,lengthFilter,{getCount:book=>cachedCount(countCache,book,preferences.encoding)});filtered=filterByContentRating(filtered,contentFilter,{getContentRating:book=>cachedContentRating(countCache,book,preferences.encoding)});if(bookmarkOnly)filtered=filtered.filter(book=>bookBookmarked(book));return sorted(filtered,$('sort').value,{progress,getRating:book=>ratingValue(ratings[countKey(book)]),getAuthor:book=>cachedCaption(countCache,book,preferences.encoding)?.first||''});}
function scheduleFilterRefresh(){if(filterRefreshFrame)return;filterRefreshFrame=requestAnimationFrame(()=>{filterRefreshFrame=0;if(!$('library').hidden)renderBookList();});}
function scheduleAuthorSort(){if($('sort').value!=='author'||authorSortFrame)return;authorSortFrame=requestAnimationFrame(()=>{authorSortFrame=0;const cards=new Map(Array.from($('books').children,card=>[card.dataset.bookKey,card]));const focused=document.activeElement;for(const book of orderedBooks()){const card=cards.get(countKey(book));if(card)$('books').append(card);}if(focused?.isConnected&&focused.closest('#books'))focused.focus({preventScroll:true});});}
function saveBookRating(book,value){const ratings={...read(namespace()+'.favorites',{})};ratings[countKey(book)]=value;return write(namespace()+'.favorites',ratings);}
function makeStars(id,choose){for(let value=1;value<=5;value++){const button=document.createElement('button');button.type='button';button.className='rating-star';button.dataset.value=String(value);button.setAttribute('aria-label',`星${value}で評価`);button.onclick=()=>choose(value);$(id).append(button);}}
function paintStars(id,value){for(const button of $(id).children){const n=Number(button.dataset.value);button.textContent=n<=value?'★':'☆';button.classList.toggle('filled',n<=value);button.setAttribute('aria-pressed',String(n===value));}}
function renderReaderRating(){if(!current)return;const value=bookRating(current);paintStars('reader-stars',value);$('reader-rating-value').textContent=value?`${value} / 5`:'未評価';$('reader-rating-clear').disabled=!value;paintBookmarkButton('reader-bookmark',bookBookmarked(current));$('reader-note').value=bookNote(current);$('reader-note-status').textContent='';}
function chooseReaderRating(value){if(!current)return;if(saveBookRating(current,value))renderReaderRating();else $('reader-rating-value').textContent='評価を保存できませんでした。';}
function openRating(book){ratingTarget=book;const value=bookRating(book);$('rating-book-title').textContent=titleOf(book);paintStars('dialog-stars',value);$('rating-current').textContent=value?`現在の評価：${value} / 5`:'未評価';$('rating-clear').disabled=!value;paintBookmarkButton('dialog-bookmark',bookBookmarked(book));$('dialog-note').value=bookNote(book);$('rating-error').textContent='';$('rating-dialog').showModal();}
function chooseShelfRating(value){if(!ratingTarget)return;const key=countKey(ratingTarget);if(!saveBookRating(ratingTarget,value)){$('rating-error').textContent='評価を保存できませんでした。';return;}paintStars('dialog-stars',value);$('rating-current').textContent=value?`現在の評価：${value} / 5`:'未評価';$('rating-clear').disabled=!value;renderBookList();}
// Keep existing reading-position ratios tied to the text, excluding the rating panel.
function readingHeight(){return document.documentElement.scrollHeight-$('reader-rating').offsetHeight;}

const persist=()=>{write(namespace()+'.progress',progress);};
const notice=(message,error=false)=>{$('notice').textContent=message;$('notice').classList.toggle('error',error);};
const errorText=e=>e?.errorCode==='user_cancelled'?'ログインをキャンセルしました。':(e?.message||'読み込みに失敗しました。もう一度お試しください。');
const guarded=fn=>async(...args)=>{try{await fn(...args);}catch(e){notice(errorText(e),true);}};

function applyPreferences(){document.body.dataset.theme=preferences.theme;document.documentElement.style.setProperty('--read-size',preferences.size+'px');document.documentElement.style.setProperty('--read-line',preferences.line);document.documentElement.style.setProperty('--read-font',preferences.font==='serif'?"'Yu Mincho','Noto Serif JP',serif":"'Noto Sans JP','Yu Gothic',Meiryo,sans-serif");$('font-size').value=preferences.size;$('size-value').value=preferences.size;$('line-height').value=preferences.line;$('font').value=preferences.font;$('theme').value=preferences.theme;$('encoding').value=preferences.encoding;}
function showSetup(){$('client-id').value=activeClientId();$('js-origin').textContent=location.origin;$('setup-help').open=!$('client-id').value;$('account-area').hidden=!account;$('account-name').textContent=account?.email||account?.name||'';$('setup-error').textContent='';$('setup-dialog').showModal();}

function requestAccessToken(clientId,prompt='select_account',hint=''){
 return new Promise((resolve,reject)=>{
  if(!globalThis.google?.accounts?.oauth2?.initTokenClient){
   reject(Error('Googleのログイン機能を読み込めませんでした。再読み込みしてください。'));
   return;
  }
  const config={
   client_id:clientId,
   scope:DRIVE_SCOPE,
   callback:response=>{
    if(response?.error){
     if(response.error==='access_denied')reject(Error('Google Driveへのアクセスが許可されませんでした。'));
     else reject(Error(`Googleログインに失敗しました（${response.error}）。`));
     return;
    }
    if(!response?.access_token){
     reject(Error('アクセストークンを取得できませんでした。もう一度お試しください。'));
     return;
    }
    const expiresIn=Math.max(60,Number(response.expires_in||3600));
    resolve({accessToken:response.access_token,expiresAt:Date.now()+(expiresIn-60)*1000});
   },
   error_callback:err=>{
    if(err?.type==='popup_closed'){
     const e=Error('ログインをキャンセルしました。');e.errorCode='user_cancelled';reject(e);
    }else if(err?.type==='popup_failed_to_open'){
     reject(Error('ログイン画面を開けませんでした。ポップアップの許可を確認してもう一度お試しください。'));
    }else{
     reject(Error('Googleログインを開始できませんでした。もう一度お試しください。'));
    }
   }
  };
  if(hint)config.hint=hint;
  const client=google.accounts.oauth2.initTokenClient(config);
  client.requestAccessToken({prompt});
 });
}

async function resolveGoogleAccount(accessToken){
 const aboutRes=await fetch(`${DRIVE_API}/about?fields=user(permissionId,emailAddress,displayName)`,{
  headers:{Authorization:`Bearer ${accessToken}`},
  cache:'no-store'
 });
 if(!aboutRes.ok){
  if(aboutRes.status===401)throw Error('Googleへの接続が切れました。設定からログインし直してください。');
  if(aboutRes.status===403)throw Error('Google Drive APIが有効になっていないか、読み取り権限がありません。');
  throw Error(`Googleアカウント情報を取得できませんでした（${aboutRes.status}）。`);
 }
 const about=await aboutRes.json();
 let sub='';
 try{
  const infoRes=await fetch('https://oauth2.googleapis.com/tokeninfo',{
   method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:'access_token='+encodeURIComponent(accessToken),
   cache:'no-store'
  });
  if(infoRes.ok){
   const info=await infoRes.json();
   if(typeof info?.sub==='string'&&info.sub)sub=info.sub;
  }
 }catch{}
 const accountId=sub||about?.user?.permissionId||'';
 if(!accountId)throw Error('Googleアカウントの識別子を取得できませんでした。もう一度ログインしてください。');
 return {sub:String(accountId),email:about?.user?.emailAddress||'',name:about?.user?.displayName||''};
}

async function refreshTokenInteractive(){
 if(tokenRefreshPromise)return tokenRefreshPromise;
 const id=activeClientId();
 if(!GOOGLE_CLIENT_ID_RE.test(id))throw Error('設定からGoogleにログインしてください。');
 const hint=account?.email||savedAccount()?.email||'';
 tokenRefreshPromise=(async()=>{
  const authResult=await requestAccessToken(id,'',hint);
  const user=account||await resolveGoogleAccount(authResult.accessToken);
  account=user;
  write('qb.googleAccount',user);
  session={accessToken:authResult.accessToken,expiresAt:authResult.expiresAt,account:user};
  writeSession(session);
  return authResult.accessToken;
 })();
 try{return await tokenRefreshPromise;}finally{tokenRefreshPromise=null;}
}

async function token(interactive=false){
 const currentSession=session||readSession();
 if(currentSession?.accessToken&&Date.now()<Number(currentSession.expiresAt||0)){
  session=currentSession;
  return currentSession.accessToken;
 }
 session=null;clearSession();
 if(interactive)return refreshTokenInteractive();
 throw Error('ログインの期限が切れました。本を開くか「更新」を押すと再接続します。');
}

async function driveGet(path,interactive=true,retried=false){
 const url=DRIVE_API+path;
 const response=await fetch(url,{headers:{Authorization:`Bearer ${await token(interactive)}`},cache:'no-store'});
 if(!response.ok){
  if(response.status===401){
   session=null;clearSession();
   if(interactive&&!retried)return driveGet(path,true,true);
   throw Error('Googleへの接続が切れました。もう一度お試しいただくか、設定からログインし直してください。');
  }
  if(response.status===403)throw Error('読み取りが許可されていません。Google CloudのDrive API設定と権限を確認してください。');
  if(response.status===404)throw Error('フォルダかファイルが見つかりません。移動・削除されていないか確認してください。');
  if(response.status===429)throw Error('Google Driveへのアクセスが混み合っています。少し待って更新してください。');
  throw Error(`Google Driveから取得できませんでした（${response.status}）。`);
 }
 return response.json();
}

const escapeDriveQuery=value=>String(value).replace(/\\/g,'\\\\').replace(/'/g,"\\'");

async function listSubfolders(folderId){
 const q=`'${escapeDriveQuery(folderId)}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
 return allPages(pageToken=>{
  const params=new URLSearchParams({q,fields:'nextPageToken,files(id,name)',orderBy:'name',pageSize:'200'});
  if(pageToken)params.set('pageToken',pageToken);
  return driveGet('/files?'+params.toString());
 });
}

async function listTxtFiles(folderId){
 const q=`'${escapeDriveQuery(folderId)}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`;
 return allPages(pageToken=>{
  const params=new URLSearchParams({q,fields:'nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size,md5Checksum,version)',pageSize:'1000'});
  if(pageToken)params.set('pageToken',pageToken);
  return driveGet('/files?'+params.toString());
 });
}

function useAccount(){demo=false;folder=read(namespace()+'.folder',null);progress=read(namespace()+'.progress',{});books=[];$('exit-demo').hidden=true;$('choose-folder').hidden=!folder;$('refresh').disabled=!folder;}

function renderContinueSection(){
 const last=books.filter(b=>progress[b.id]&&!isFinished(progress[b.id])).sort((a,b)=>progress[b.id].at-progress[a.id].at)[0];
 $('continue-section').hidden=!last;
 if(last){
  $('continue-title').textContent=titleOf(last);
  $('continue-meta').textContent=`${Math.round(progress[last.id].ratio*100)}%まで読みました`;
  $('continue-progress').style.width=progress[last.id].ratio*100+'%';
  $('continue-book').onclick=guarded(()=>openBook(last));
 }
}

function renderBookList(){prepareCounts();countFields.clear();captionFields.clear();badgeFields.clear();captionSizer.disconnect();const list=orderedBooks();$('welcome').hidden=true;$('library').hidden=false;const hasBooks=books.length>0;$('empty').hidden=list.length>0;if(!hasBooks){$('empty').innerHTML='このフォルダには、まだTXTがありません。<br>Google Driveに追加して「更新」を押してください。';}else if(!list.length){const counting=books.some(b=>cachedCount(countCache,b,preferences.encoding)===null||cachedContentRating(countCache,b,preferences.encoding)===null);$('empty').textContent=counting?'条件に合う本がありません。文字数・区分の集計中は少しお待ちください。':'条件に合う本がありません。';}$('book-count').textContent=hasActiveFilter()?`${list.length}冊 / 全${books.length}冊`:`${books.length}冊`;$('books').replaceChildren();list.forEach(book=>{const card=document.createElement('div');card.className='book-card';card.dataset.bookKey=countKey(book);const button=document.createElement('button');button.className='book';button.type='button';button.setAttribute('aria-label',`${titleOf(book)}を読む`);const cover=document.createElement('span');cover.className='cover';const title=document.createElement('span');title.className='cover-title';title.textContent=titleOf(book);const author=document.createElement('span');author.className='cover-author';cover.append(author,title);const caption=document.createElement('span');caption.className='book-caption';captionFields.set(countKey(book),caption);const coverFooter=document.createElement('span');coverFooter.className='cover-footer';const count=document.createElement('span');count.className='book-count-text';count.textContent=countLabel(book);count.title='空白・改行を除いた文字数';countFields.set(countKey(book),count);const nsfwBadge=document.createElement('span');nsfwBadge.className='nsfw-badge';nsfwBadge.textContent='NSFW';nsfwBadge.hidden=cachedContentRating(countCache,book,preferences.encoding)!=='nsfw';badgeFields.set(countKey(book),nsfwBadge);coverFooter.append(count,nsfwBadge);cover.append(caption,coverFooter);setCaption(caption,cachedCaption(countCache,book,preferences.encoding));const metaRow=document.createElement('span');metaRow.className='book-meta-row';const state=document.createElement('span');state.className='book-state';const p=progress[book.id];state.textContent=!p?'未読':isFinished(p)?'読了':`読みかけ · ${Math.round(p.ratio*100)}%`;const bookmarkBadge=document.createElement('span');bookmarkBadge.className='bookmark-badge';bookmarkBadge.textContent='栞';bookmarkBadge.title='ブックマーク済み';bookmarkBadge.hidden=!bookBookmarked(book);metaRow.append(state,bookmarkBadge);button.append(cover,metaRow);const note=bookNote(book);if(note){const noteEl=document.createElement('span');noteEl.className='book-note-preview';noteEl.textContent=note;noteEl.title=note;button.append(noteEl);}button.addEventListener('click',guarded(()=>openBook(book)));const ratingButton=document.createElement('button');ratingButton.type='button';ratingButton.className='rating-toggle';const key=countKey(book),value=bookRating(book);ratingButton.textContent=value?'☆'+value:'☆';ratingButton.classList.toggle('rated',value>0);ratingButton.setAttribute('aria-label',`${titleOf(book)}の評価・メモを変更（${value?'星'+value:'未評価'}）`);ratingButton.dataset.ratingKey=key;ratingButton.onclick=()=>openRating(book);card.append(button,ratingButton);$('books').append(card);captionSizer.observe(cover);});renderContinueSection();$('folder-label').textContent=demo?'見本の本棚 · Google Driveには接続していません':`Google Drive / ${folder?.path||folder?.name||''}`;$('choose-folder').hidden=demo||!account;$('exit-demo').hidden=!demo;$('refresh').disabled=demo||!folder||loading;requestAnimationFrame(fitCoverCaptions);}
function renderBooks(){renderBookList();scanBookCounts();}

async function refresh(){
 if(loading||!folder)return;
 loading=true;$('refresh').disabled=true;$('refresh').textContent='更新中…';
 try{
  const result=await listTxtFiles(folder.id);
  books=txtFiles(result.map(f=>normalizeDriveFile(f,DRIVE_ID)));
  let migrationNotice='';
  if(!demo&&account?.sub){
   const migrated=migrateLegacyByFilename(localStorage,account.sub,books);
   if(migrated.progressMigrated)progress=read(namespace()+'.progress',{});
   if(migrated.ratingsMigrated||migrated.progressMigrated){
    migrationNotice=`以前の本棚から星評価 ${migrated.ratingsMigrated}件・読書位置 ${migrated.progressMigrated}冊を引き継ぎました。`;
   }
  }
  renderBooks();
  $('updated').textContent=`${new Intl.DateTimeFormat('ja-JP',{hour:'2-digit',minute:'2-digit'}).format(new Date())} に更新`;
  notice(migrationNotice);
 }catch(e){
  notice(errorText(e)+' 本棚の表示は更新されていません。',true);
 }finally{
  loading=false;$('refresh').textContent='↻ 更新';$('refresh').disabled=demo||!folder;
 }
}

async function openPicker(){
 if(!account){showSetup();return;}
 pickerStack=[{id:'root',driveId:DRIVE_ID,name:'マイドライブ',path:''}];
 $('folder-id-input').value='';
 $('folder-dialog').showModal();
 await renderFolders();
}

async function renderFolders(){
 const target=pickerStack.at(-1);
 $('folder-path').textContent='Google Drive'+(target.path?' / '+target.path:'');
 $('folder-up').disabled=pickerStack.length===1;
 $('folders').replaceChildren();
 $('folder-error').textContent='読み込み中…';
 $('folder-select').disabled=true;
 try{
  const folders=await listSubfolders(target.id);
  if(pickerStack.at(-1)!==target)return;
  folders.sort((a,b)=>a.name.localeCompare(b.name,'ja'));
  folders.forEach(f=>{
   const button=document.createElement('button');
   button.className='folder-row';button.type='button';
   button.textContent='▱ '+f.name+'  ›';
   button.onclick=async()=>{
    pickerStack.push({id:f.id,driveId:DRIVE_ID,name:f.name,path:[target.path,f.name].filter(Boolean).join('/')});
    await renderFolders();
   };
   $('folders').append(button);
  });
  $('folder-error').textContent=folders.length?'':'下位フォルダはありません。このフォルダを選べます。';
 }catch(e){
  $('folder-error').textContent=errorText(e);
 }finally{
  if(pickerStack.at(-1)===target)$('folder-select').disabled=false;
 }
}

function savePosition(){if(!current||$('reader').hidden)return;const value=ratio(window.scrollY,readingHeight(),window.innerHeight);const prev=progress[current.id];const finished=Boolean(isFinished(prev)||value>=.995);progress[current.id]=finished?{ratio:value,at:Date.now(),finished:true}:{ratio:value,at:Date.now()};persist();$('reading-percent').textContent=finished?`読了 · ${Math.round(value*100)}%`:`${Math.round(value*100)}%`;$('position-status').textContent=storageFailed?'端末の保存が無効です':'読書位置を保存済み';}

async function openBook(book){
 if(loading)return;
 loading=true;notice('本文を読み込んでいます…');
 try{
  let buffer;
  if(demo){buffer=new TextEncoder().encode(book.text).buffer;}
  else{buffer=await downloadBook(book.id,()=>token(true));}
  const text=decodeText(buffer,preferences.encoding);
  saveCount(book,text);
  shelfScroll=window.scrollY;bytes=buffer;current=book;
  renderReaderRating();
  $('text').textContent=text||'（本文は空です）';
  $('reader-title').replaceChildren(document.createTextNode(titleOf(book)));
  if(cachedContentRating(countCache,book,preferences.encoding)==='nsfw'){
   const badge=document.createElement('span');badge.className='nsfw-badge';badge.textContent='NSFW';
   $('reader-title').append(badge);
  }
  $('reading-settings').hidden=true;
  $('type-open').setAttribute('aria-expanded','false');
  $('shelf').hidden=true;$('reader').hidden=false;
  history.pushState({reader:true},'',location.pathname+location.search+'#reading');
  const saved=progress[book.id]?.ratio||0;
  await document.fonts.ready;
  requestAnimationFrame(()=>{window.scrollTo(0,saved*Math.max(0,readingHeight()-innerHeight));savePosition();});
  notice('');
 }finally{loading=false;}
}

function closeReader(){if($('reader').hidden)return;savePosition();current=null;bytes=null;$('reader').hidden=true;$('shelf').hidden=false;renderBooks();window.scrollTo(0,shelfScroll);}

function demoShelf(){demo=true;folder=null;progress=read(namespace()+'.progress',{});const intro='夕方の雨は、いつのまにか上がっていた。窓を少し開けると、湿った土と、遠くの夕飯の匂いがした。\n\n読みかけの本を伏せて、私は外へ出ることにした。行き先は決めず、川のほうへ歩いてみようと思った。\n\n道にはまだ小さな水たまりが残っていた。街灯の光がそのひとつひとつに映って、足もとに別の街が続いているようだった。\n\n橋の上で立ち止まる。水の流れる音だけが、静かに聞こえていた。';books=['夜の散歩道','雨の日の喫茶店','季節のあわい','旅の記録'].map((name,i)=>({id:`sample-${i}`,driveId:'demo',name:name+'.txt',mimeType:'text/plain',file:{mimeType:'text/plain'},eTag:'sample-authors-v3',createdDateTime:new Date(2026,9,i+1).toISOString(),lastModifiedDateTime:new Date(2026,9,i+1).toISOString(),text:['山田花子','佐藤一','鈴木春','高橋旅人'][i]+'\n'+['雨上がりの街を、あてもなく歩いた夜。','窓辺の席で過ごす、静かな午後の話。','春と夏のあいだに見つけた、小さな記録。','いつかまた訪れたい場所の覚え書き。'][i]+'\n'+(i===3?'NSFW':'一般')+'\n\n'+intro+'\n\n'+intro+'\n\n'+intro}));notice('見本の文章です。実際の本はGoogle Driveを接続すると表示されます。');$('updated').textContent='';renderBooks();}

async function reconnectGoogle(){
 const id=activeClientId();
 if(!GOOGLE_CLIENT_ID_RE.test(id)){showSetup();return;}
 $('start').disabled=true;notice('Google Driveに接続しています…');
 try{
  const hint=savedAccount()?.email||'';
  const authResult=await requestAccessToken(id,'',hint);
  const user=await resolveGoogleAccount(authResult.accessToken);
  write('qb.googleAccount',user);
  session={accessToken:authResult.accessToken,expiresAt:authResult.expiresAt,account:user};
  writeSession(session);
  account=user;
  useAccount();
  if(folder)await refresh();
  else await openPicker();
 }catch(e){
  notice(errorText(e),true);
 }finally{
  $('start').disabled=false;
 }
}
function updateStartButton(){
 const canQuickReconnect=GOOGLE_CLIENT_ID_RE.test(activeClientId())&&!!savedAccount()?.sub;
 $('start').textContent=canQuickReconnect?'Google Driveに再接続する':'Google Driveを接続する';
}
$('settings-open').onclick=showSetup;
$('start').onclick=()=>{if(GOOGLE_CLIENT_ID_RE.test(activeClientId())&&savedAccount()?.sub)void reconnectGoogle();else showSetup();};
$('sample').onclick=demoShelf;
$('refresh').onclick=guarded(refresh);$('choose-folder').onclick=guarded(openPicker);

$('connect').onclick=async()=>{
 const id=$('client-id').value.trim();
 if(!GOOGLE_CLIENT_ID_RE.test(id)){
  $('setup-error').textContent='クライアントIDを確認してください（末尾が .apps.googleusercontent.com の文字列です）。';
  return;
 }
 $('connect').disabled=true;$('setup-error').textContent='';
 try{
  if(!write('qb.googleClientId',id))throw Error('ブラウザの保存が無効です。サイトデータの保存を許可してください。');
  const authResult=await requestAccessToken(id,'select_account');
  const user=await resolveGoogleAccount(authResult.accessToken);
  write('qb.googleAccount',user);
  session={accessToken:authResult.accessToken,expiresAt:authResult.expiresAt,account:user};
  writeSession(session);
  account=user;
  updateStartButton();
  $('setup-dialog').close();
  useAccount();
  if(folder)await refresh();
  else await openPicker();
 }catch(e){
  $('setup-error').textContent=errorText(e);
 }finally{
  $('connect').disabled=false;
 }
};

$('disconnect').onclick=()=>{
 const currentToken=session?.accessToken;
 if(currentToken&&globalThis.google?.accounts?.oauth2?.revoke){
  try{google.accounts.oauth2.revoke(currentToken,()=>{});}catch{}
 }
 clearSession();
 write('qb.googleAccount',null);
 session=null;account=null;demo=false;books=[];folder=null;progress={};
 updateStartButton();
 $('setup-dialog').close();$('library').hidden=true;$('welcome').hidden=false;$('choose-folder').hidden=true;$('refresh').disabled=true;
 $('folder-label').textContent='Google Drive とつなぐ、あなただけの本棚';
 notice('この端末のログインを解除しました。');
};

$('copy-origin').onclick=async()=>{try{await navigator.clipboard.writeText(location.origin);$('copy-origin').textContent='コピーしました';}catch{$('setup-error').textContent='URLを長押ししてコピーしてください。';}};
$('folder-up').onclick=async()=>{if(pickerStack.length>1){pickerStack.pop();await renderFolders();}};
$('folder-select').onclick=guarded(async()=>{const selected={...pickerStack.at(-1)};demo=false;progress=read(namespace()+'.progress',{});folder=selected;write(namespace()+'.folder',folder);$('folder-dialog').close();books=[];renderBooks();await refresh();});

$('folder-id-apply').onclick=async()=>{
 const id=parseFolderId($('folder-id-input').value);
 if(!id){$('folder-error').textContent='Google DriveのフォルダIDまたはURLを確認してください。';return;}
 $('folder-id-apply').disabled=true;$('folder-error').textContent='フォルダを確認しています…';
 try{
  const meta=await driveGet(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed`);
  if(meta.trashed||meta.mimeType!=='application/vnd.google-apps.folder'){
   throw Error('指定されたIDはフォルダではありません。フォルダのIDまたはURLを確認してください。');
  }
  demo=false;progress=read(namespace()+'.progress',{});
  folder={id:meta.id,driveId:DRIVE_ID,name:meta.name||'選択フォルダ',path:meta.name||meta.id};
  write(namespace()+'.folder',folder);
  $('folder-dialog').close();books=[];renderBooks();await refresh();
 }catch(e){
  $('folder-error').textContent=errorText(e);
 }finally{
  $('folder-id-apply').disabled=false;
 }
};

$('exit-demo').onclick=guarded(async()=>{demo=false;if(account){useAccount();if(folder)await refresh();else await openPicker();}else{$('library').hidden=true;$('welcome').hidden=false;$('exit-demo').hidden=true;$('folder-label').textContent='Google Drive とつなぐ、あなただけの本棚';notice('');}});
$('sort').value=normalizeSort(read('qb.sort','name'));write('qb.sort',$('sort').value);$('sort').onchange=()=>{write('qb.sort',$('sort').value);renderBookList();};
function applyFilterUI(){
 for(const button of $('length-filter').querySelectorAll('.filter-chip'))button.setAttribute('aria-pressed',String(button.dataset.filter===lengthFilter));
 for(const button of $('content-filter').querySelectorAll('.filter-chip'))button.setAttribute('aria-pressed',String(button.dataset.content===contentFilter));
 $('bookmark-filter').setAttribute('aria-pressed',String(bookmarkOnly));
}
$('length-filter').addEventListener('click',e=>{const button=e.target.closest('.filter-chip');if(!button)return;lengthFilter=normalizeLengthFilter(button.dataset.filter);write('qb.lengthFilter',lengthFilter);applyFilterUI();if(!$('library').hidden)renderBookList();});
$('content-filter').addEventListener('click',e=>{const button=e.target.closest('.filter-chip');if(!button)return;contentFilter=normalizeContentFilter(button.dataset.content);write('qb.contentFilter',contentFilter);applyFilterUI();if(!$('library').hidden)renderBookList();});
$('bookmark-filter').onclick=()=>{bookmarkOnly=!bookmarkOnly;write('qb.bookmarkFilter',bookmarkOnly);applyFilterUI();if(!$('library').hidden)renderBookList();};
applyFilterUI();
$('back').onclick=()=>{savePosition();if(history.state?.reader)history.back();else closeReader();};addEventListener('popstate',closeReader);
$('type-open').onclick=()=>{const saved=current?progress[current.id]?.ratio||0:0;$('reading-settings').hidden=!$('reading-settings').hidden;$('type-open').setAttribute('aria-expanded',String(!$('reading-settings').hidden));requestAnimationFrame(()=>window.scrollTo(0,saved*Math.max(0,readingHeight()-innerHeight)));};
for(const [id,key] of [['font-size','size'],['line-height','line'],['font','font'],['theme','theme'],['encoding','encoding']]){$(id).addEventListener('input',()=>{const saved=current?progress[current.id]?.ratio||0:0;preferences[key]=id==='font-size'?Number($(id).value):$(id).value;write('qb.preferences',preferences);applyPreferences();if(key==='encoding'&&bytes){$('text').textContent=decodeText(bytes,preferences.encoding);saveCount(current,$('text').textContent);}requestAnimationFrame(()=>window.scrollTo(0,saved*Math.max(0,readingHeight()-innerHeight)));});}
addEventListener('scroll',()=>{if(!current)return;clearTimeout(scrollTimer);scrollTimer=setTimeout(savePosition,180);},{passive:true});addEventListener('pagehide',savePosition);document.addEventListener('visibilitychange',()=>{if(document.hidden)savePosition();});
makeStars('reader-stars',chooseReaderRating);makeStars('dialog-stars',chooseShelfRating);$('reader-rating-clear').onclick=()=>chooseReaderRating(0);$('rating-clear').onclick=()=>chooseShelfRating(0);
$('reader-bookmark').onclick=()=>{if(!current)return;const next=!bookBookmarked(current);if(saveBookBookmark(current,next))paintBookmarkButton('reader-bookmark',next);else $('reader-note-status').textContent='ブックマークを保存できませんでした。';};
const saveReaderNote=()=>{if(!current)return;if(saveBookNote(current,$('reader-note').value)){$('reader-note').value=bookNote(current);$('reader-note-status').textContent=$('reader-note').value?'一言メモを保存しました':'一言メモを削除しました';}else $('reader-note-status').textContent='一言メモを保存できませんでした。';};
$('reader-note-save').onclick=saveReaderNote;$('reader-note').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveReaderNote();}});
$('dialog-bookmark').onclick=()=>{if(!ratingTarget)return;const next=!bookBookmarked(ratingTarget);if(!saveBookBookmark(ratingTarget,next)){$('rating-error').textContent='ブックマークを保存できませんでした。';return;}paintBookmarkButton('dialog-bookmark',next);renderBookList();};
const saveDialogNote=()=>{if(!ratingTarget)return;const key=countKey(ratingTarget);if(!saveBookNote(ratingTarget,$('dialog-note').value)){$('rating-error').textContent='一言メモを保存できませんでした。';return;}$('rating-dialog').close();ratingTarget=null;renderBookList();const replacement=Array.from($('books').querySelectorAll('.rating-toggle')).find(button=>button.dataset.ratingKey===key);replacement?.focus({preventScroll:true});};
$('dialog-note-save').onclick=saveDialogNote;$('dialog-note').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveDialogNote();}});
applyPreferences();
updateStartButton();

(async()=>{
 const savedSession=readSession();
 if(!savedSession)return;
 session=savedSession;
 account=savedSession.account;
 try{
  useAccount();
  if(folder)await refresh();
  else await openPicker();
 }catch(e){
  notice(errorText(e),true);
 }
})();

let pendingBackup=null;
const backupDescription=summary=>`星評価 ${summary.favorites}件・読書位置 ${summary.progress}冊`;
$('backup-open').onclick=()=>{pendingBackup=null;$('backup-file').value='';$('backup-import').disabled=true;$('backup-preview').textContent='';$('backup-message').textContent='';try{$('backup-current').textContent=backupDescription(backupSummary(createBackup(localStorage,location.origin)));}catch(error){$('backup-current').textContent=errorText(error);}$('backup-dialog').showModal();};
$('backup-export').onclick=()=>{try{savePosition();const backup=createBackup(localStorage,location.origin);const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='yohaku-bookshelf-backup-'+new Intl.DateTimeFormat('sv-SE').format(new Date())+'.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);$('backup-message').textContent='バックアップの保存を開始しました。'+backupDescription(backupSummary(backup))+'。';}catch(error){$('backup-message').textContent=errorText(error);}};
$('backup-file').onchange=async()=>{pendingBackup=null;$('backup-import').disabled=true;$('backup-message').textContent='';const file=$('backup-file').files[0];if(!file)return;try{if(file.size>5*1024*1024)throw Error('ファイルが大きすぎます。本棚から保存したJSONを選んでください。');pendingBackup=validateBackup(JSON.parse(await file.text()));$('backup-preview').textContent=backupDescription(backupSummary(pendingBackup))+'を引き継ぎます。';$('backup-import').disabled=false;}catch(error){$('backup-preview').textContent='';$('backup-message').textContent=errorText(error);}};
$('backup-import').onclick=()=>{if(!pendingBackup)return;$('backup-import').disabled=true;try{const summary=importBackup(localStorage,pendingBackup);$('backup-message').textContent=backupDescription(summary)+'を取り込みました。本棚を開き直します。';setTimeout(()=>location.reload(),1000);}catch(error){$('backup-message').textContent=errorText(error);$('backup-import').disabled=false;}};
