import test from 'node:test';
import assert from 'node:assert/strict';
import {migrateLegacyByFilename,migrateLegacyByFingerprint} from '../migration.mjs';
import {countKey} from '../counts.mjs';
import {txtFiles,normalizeDriveFile,parseFolderId,allPages} from '../core.mjs';
import {downloadBook} from '../download.mjs';
import {createBackup,importBackup,validateBackup} from '../backup.mjs';

class Storage{
 constructor(entries={}){this.map=new Map(Object.entries(entries).map(([key,value])=>[key,JSON.stringify(value)]));}
 get length(){return this.map.size;}
 key(i){return Array.from(this.map.keys())[i];}
 getItem(key){return this.map.get(key)??null;}
 setItem(key,value){this.map.set(key,value);}
 removeItem(key){this.map.delete(key);}
}

test('migrates OneDrive ratings and reading positions to Google sub namespace by filename without touching legacy keys',()=>{
 const oldAccount='ms-home-account-123.tenant';
 const googleSub='108234567890123456789';
 const oldFavKeyA=JSON.stringify(['onedrive-1','od-item-a']);
 const oldFavKeyB=JSON.stringify(['onedrive-1','od-item-b']);
 const storage=new Storage({
  [`qb.${oldAccount}.favorites`]:{[oldFavKeyA]:true,[oldFavKeyB]:3},
  [`qb.${oldAccount}.progress`]:{'od-item-a':{ratio:.65,at:1730000001000},'od-item-b':{ratio:1,at:1730000002000}},
  [`qb.${oldAccount}.filenames`]:{'od-item-a':'夜の散歩道.txt','od-item-b':'雨の日の喫茶店.txt'}
 });
 const snapshotFav=storage.getItem(`qb.${oldAccount}.favorites`);
 const snapshotProg=storage.getItem(`qb.${oldAccount}.progress`);
 const snapshotNames=storage.getItem(`qb.${oldAccount}.filenames`);

 const driveBooks=[
  normalizeDriveFile({id:'gd-file-101',name:'夜の散歩道.txt',mimeType:'text/plain',size:'1200'}),
  normalizeDriveFile({id:'gd-file-102',name:'雨の日の喫茶店.txt',mimeType:'text/plain',size:'2400'}),
  normalizeDriveFile({id:'gd-file-103',name:'新しい本.txt',mimeType:'text/plain',size:'800'})
 ];

 const result=migrateLegacyByFilename(storage,googleSub,driveBooks);
 assert.deepEqual(result,{ratingsMigrated:2,progressMigrated:2});

 const newFavs=JSON.parse(storage.getItem(`qb.${googleSub}.favorites`));
 assert.equal(newFavs[countKey(driveBooks[0])],5);
 assert.equal(newFavs[countKey(driveBooks[1])],3);
 assert.equal(newFavs[countKey(driveBooks[2])],undefined);

 const newProg=JSON.parse(storage.getItem(`qb.${googleSub}.progress`));
 assert.deepEqual(newProg['gd-file-101'],{ratio:.65,at:1730000001000});
 assert.deepEqual(newProg['gd-file-102'],{ratio:1,at:1730000002000});

 // Legacy Microsoft namespace keys must remain completely untouched.
 assert.equal(storage.getItem(`qb.${oldAccount}.favorites`),snapshotFav);
 assert.equal(storage.getItem(`qb.${oldAccount}.progress`),snapshotProg);
 assert.equal(storage.getItem(`qb.${oldAccount}.filenames`),snapshotNames);
});

test('does not overwrite cleared ratings or newer reading positions in Google namespace',()=>{
 const oldAccount='ms-home-account-456';
 const googleSub='109999999999999999999';
 const book=normalizeDriveFile({id:'gd-file-201',name:'季節のあわい.txt',mimeType:'text/plain'});
 const storage=new Storage({
  [`qb.${oldAccount}.favorites`]:{[JSON.stringify(['od','季節のあわい.txt'])]:5},
  [`qb.${oldAccount}.progress`]:{'季節のあわい.txt':{ratio:.4,at:1000}},
  [`qb.${googleSub}.favorites`]:{[countKey(book)]:0},
  [`qb.${googleSub}.progress`]:{[book.id]:{ratio:.8,at:2000}}
 });

 const result=migrateLegacyByFilename(storage,googleSub,[book]);
 assert.deepEqual(result,{ratingsMigrated:0,progressMigrated:0});
 assert.equal(JSON.parse(storage.getItem(`qb.${googleSub}.favorites`))[countKey(book)],0);
 assert.deepEqual(JSON.parse(storage.getItem(`qb.${googleSub}.progress`))[book.id],{ratio:.8,at:2000});
});

test('falls back to counts fingerprint matching when legacy storage has no filename map',()=>{
 const oldAccount='ms-home-account-789';
 const googleSub='107777777777777777777';
 const oldKey=JSON.stringify(['od-drive','od-id-9']);
 const storage=new Storage({
  [`qb.${oldAccount}.favorites`]:{[oldKey]:4},
  [`qb.${oldAccount}.progress`]:{'od-id-9':{ratio:.35,at:1730000005000}},
  [`qb.${oldAccount}.counts`]:{[oldKey]:{revision:'["etag",500,"auto"]',count:420,caption:{first:'山田花子',second:'静かな午後の話。'},captionVersion:2}}
 });
 const book=normalizeDriveFile({id:'gd-file-301',name:'午後.txt',mimeType:'text/plain'});
 const countEntry={revision:'["md5",500,"auto"]',count:420,caption:{first:'山田花子',second:'静かな午後の話。'},captionVersion:2};

 const result=migrateLegacyByFingerprint(storage,googleSub,book,countEntry);
 assert.deepEqual(result,{ratingsMigrated:1,progressMigrated:1});
 assert.equal(JSON.parse(storage.getItem(`qb.${googleSub}.favorites`))[countKey(book)],4);
 assert.deepEqual(JSON.parse(storage.getItem(`qb.${googleSub}.progress`))[book.id],{ratio:.35,at:1730000005000});
 assert.ok(storage.getItem(`qb.${oldAccount}.favorites`)!==null);
});

test('backup supports both legacy OneDrive backups and new Google Drive backups without leaking tokens',()=>{
 const oldBackup={
  format:'quiet-bookshelf-backup',
  version:1,
  entries:{
   'qb.clientId':'12345678-1234-1234-1234-1234567890ab',
   'qb.ms-account.favorites':{[JSON.stringify(['od','item1'])]:true},
   'qb.ms-account.progress':{item1:{ratio:.5,at:1000}}
  }
 };
 const storage=new Storage({
  'qb.googleClientId':'123456789012-abcDEF123456.apps.googleusercontent.com',
  'qb.108234567890123456789.folder':{id:'folder-1',driveId:'gdrive',name:'小説',path:'小説'},
  'qb.108234567890123456789.favorites':{[JSON.stringify(['gdrive','gd-1'])]:4},
  'qb.108234567890123456789.progress':{'gd-1':{ratio:.25,at:2000}},
  'qb.108234567890123456789.migrated':{favorites:{},progress:{}},
  'qb.google.session':{accessToken:'secret-token'}
 });
 importBackup(storage,oldBackup);
 const exported=createBackup(storage,'https://pirak109.github.io');
 assert.doesNotThrow(()=>validateBackup(exported));
 assert.equal(exported.entries['qb.googleClientId'],'123456789012-abcDEF123456.apps.googleusercontent.com');
 assert.equal(exported.entries['qb.ms-account.favorites'][JSON.stringify(['od','item1'])],5);
 assert.equal(exported.entries['qb.108234567890123456789.migrated'],undefined);
 assert.equal(exported.entries['qb.google.session'],undefined);
});

test('Drive helpers parse folder IDs, paginate files.list, and download via alt=media',async()=>{
 assert.equal(parseFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing'),'1AbCdEfGhIjKlMnOpQrStUvWxYz');
 assert.equal(parseFolderId('https://drive.google.com/drive/u/0/folders/1AbCdEf_99'),'1AbCdEf_99');
 assert.equal(parseFolderId('1AbCdEf_99'),'1AbCdEf_99');
 assert.equal(parseFolderId('not a valid folder id!'),'');

 const pages=new Map([
  ['',{files:[{id:'1',name:'a.txt',mimeType:'text/plain'},{id:'4',name:'sjis.txt',mimeType:'application/octet-stream'}],nextPageToken:'p2'}],
  ['p2',{files:[{id:'2',name:'b.txt',mimeType:'text/plain'},{id:'3',name:'note.md',mimeType:'text/markdown'},{id:'5',name:'converted.txt',mimeType:'application/vnd.google-apps.document'},{id:'6',name:'plain-no-ext',mimeType:'text/plain'}]}]
 ]);
 const raw=await allPages(async token=>pages.get(token));
 const books=txtFiles(raw.map(f=>normalizeDriveFile(f)));
 assert.deepEqual(books.map(b=>b.id),['1','4','2','6']);

 let requestedUrl='',authHeader='';
 const payload=new TextEncoder().encode('作者名\nキャプション\n本文').buffer;
 const buf=await downloadBook('gd-file-1',async()=>'tok-123',async(url,init)=>{
  requestedUrl=url;authHeader=init.headers.Authorization;
  return {ok:true,status:200,arrayBuffer:async()=>payload};
 });
 assert.equal(requestedUrl,'https://www.googleapis.com/drive/v3/files/gd-file-1?alt=media');
 assert.equal(authHeader,'Bearer tok-123');
 assert.equal(new TextDecoder().decode(buf),'作者名\nキャプション\n本文');
});
