import test from 'node:test';
import assert from 'node:assert/strict';
import {lengthCategory,filterByLength,normalizeLengthFilter,normalizeContentFilter,filterByContentRating,isFinished,sorted} from '../core.mjs';
import {contentRatingLine,cachedContentRating,countKey,countRevision,scanCounts} from '../counts.mjs';
import {createBackup,importBackup,validateBackup} from '../backup.mjs';

class Storage{
 constructor(entries={}){this.map=new Map(Object.entries(entries).map(([key,value])=>[key,JSON.stringify(value)]));}
 get length(){return this.map.size;}
 key(i){return Array.from(this.map.keys())[i];}
 getItem(key){return this.map.get(key)??null;}
 setItem(key,value){this.map.set(key,value);}
 removeItem(key){this.map.delete(key);}
}

test('lengthCategory classifies short (<=25000), medium (25001..90000), and long (>90000)',()=>{
 assert.equal(lengthCategory(0),'short');
 assert.equal(lengthCategory(25000),'short');
 assert.equal(lengthCategory(25001),'medium');
 assert.equal(lengthCategory(90000),'medium');
 assert.equal(lengthCategory(90001),'long');
 assert.equal(lengthCategory(null),'');
 assert.equal(lengthCategory(undefined),'');
 assert.equal(lengthCategory(-1),'');
});

test('filterByLength filters books by character count and handles unknown counts safely',()=>{
 const books=[
  {id:'s1',name:'短編1.txt',count:5000},
  {id:'s2',name:'短編境界.txt',count:25000},
  {id:'m1',name:'中編下限.txt',count:25001},
  {id:'m2',name:'中編上限.txt',count:90000},
  {id:'l1',name:'長編.txt',count:90001},
  {id:'u1',name:'集計中.txt',count:null}
 ];
 const getCount=b=>b.count;
 assert.deepEqual(filterByLength(books,'all',{getCount}).map(b=>b.id),['s1','s2','m1','m2','l1','u1']);
 assert.deepEqual(filterByLength(books,'short',{getCount}).map(b=>b.id),['s1','s2']);
 assert.deepEqual(filterByLength(books,'medium',{getCount}).map(b=>b.id),['m1','m2']);
 assert.deepEqual(filterByLength(books,'long',{getCount}).map(b=>b.id),['l1']);
 assert.equal(normalizeLengthFilter('invalid'),'all');
});

test('contentRatingLine detects NSFW vs general from the 3rd line across line endings',async()=>{
 for(const nl of ['\n','\r\n','\r']){
  assert.equal(contentRatingLine('\uFEFF作者'+nl+'キャプション'+nl+'NSFW'+nl+'本文'),'nsfw');
  assert.equal(contentRatingLine('作者'+nl+'キャプション'+nl+'nsfw'+nl+'本文'),'nsfw');
  assert.equal(contentRatingLine('作者'+nl+'キャプション'+nl+'区分：NSFW'+nl+'本文'),'nsfw');
  assert.equal(contentRatingLine('作者'+nl+'キャプション'+nl+'一般'+nl+'本文'),'general');
  assert.equal(contentRatingLine('作者'+nl+'キャプション'+nl+'本文そのまま'),'general');
 }
 const book={id:'b1',driveId:'gdrive',eTag:'v1',size:50},encoding='auto';
 const cache={[countKey(book)]:{revision:countRevision(book,encoding),count:50,caption:{first:'作者',second:'説明'},captionVersion:2}};
 assert.equal(cachedContentRating(cache,book,encoding),null);
 await scanCounts([book],{cache,encoding,isCurrent:()=>true,load:async()=>'作者\n説明\nNSFW\n本文',onResult:(_,err)=>assert.equal(err,null)});
 assert.equal(cachedContentRating(cache,book,encoding),'nsfw');
});

test('filterByContentRating filters general and NSFW books cleanly',()=>{
 const books=[
  {id:'g1',name:'一般1.txt',rating:'general'},
  {id:'n1',name:'NSFW1.txt',rating:'nsfw'},
  {id:'u1',name:'集計中.txt',rating:null}
 ];
 const getContentRating=b=>b.rating;
 assert.deepEqual(filterByContentRating(books,'all',{getContentRating}).map(b=>b.id),['g1','n1','u1']);
 assert.deepEqual(filterByContentRating(books,'general',{getContentRating}).map(b=>b.id),['g1']);
 assert.deepEqual(filterByContentRating(books,'nsfw',{getContentRating}).map(b=>b.id),['n1']);
 assert.equal(normalizeContentFilter('invalid'),'all');
});

test('sticky finished status remains finished even when scrolled back up and sorts accordingly',()=>{
 assert.equal(isFinished({ratio:1,at:100}),true);
 assert.equal(isFinished({ratio:.995,at:100}),true);
 assert.equal(isFinished({ratio:.3,at:200,finished:true}),true);
 assert.equal(isFinished({ratio:.3,at:200}),false);
 const books=[{id:'a',name:'a.txt'},{id:'b',name:'b.txt'}];
 const progress={a:{ratio:.2,at:200,finished:true},b:{ratio:.5,at:100}};
 assert.deepEqual(sorted(books,'finished-last',{progress}).map(b=>b.id),['b','a']);
});

test('backup preserves bookmarks, notes, and sticky finished flag across merge',()=>{
 const k1=JSON.stringify(['gdrive','book-1']);
 const src=new Storage({
  'qb.sub1.bookmarks':{[k1]:true},
  'qb.sub1.notes':{[k1]:'すごく好きな短編'},
  'qb.sub1.progress':{'book-1':{ratio:.25,at:2000,finished:true}}
 });
 const backup=createBackup(src,'https://pirak109.github.io');
 assert.doesNotThrow(()=>validateBackup(backup));
 const dst=new Storage({
  'qb.sub1.progress':{'book-1':{ratio:.4,at:3000}}
 });
 importBackup(dst,backup);
 assert.equal(JSON.parse(dst.getItem('qb.sub1.bookmarks'))[k1],true);
 assert.equal(JSON.parse(dst.getItem('qb.sub1.notes'))[k1],'すごく好きな短編');
 // Newer scroll ratio is kept AND sticky finished flag from either side is preserved.
 assert.deepEqual(JSON.parse(dst.getItem('qb.sub1.progress'))['book-1'],{ratio:.4,at:3000,finished:true});
});
