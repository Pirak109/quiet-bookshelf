import test from 'node:test';
import assert from 'node:assert/strict';
import {lengthCategory,filterByLength,normalizeLengthFilter} from '../core.mjs';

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
