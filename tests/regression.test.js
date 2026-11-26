import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import mongoose from 'mongoose';
import Package from '../models/package/index.js';
import Media from '../models/media/index.js';
import { requestContext } from '../utils/requestContext.js';
import { canonicalize, validatePackageContent, validatePackageReferences, contentHash, createPackageRecord, updatePackageRecord } from '../services/packageService.js';
import { validateMediaUrl, readBoundedBody, validateImageBytes } from '../utils/mediaSafety.js';
import { importRowKey, validateSpreadsheetBuffer } from '../utils/importValidation.js';
import { escapeSearch } from '../utils/search.js';
import { rateLimit } from '../middleware/requestLimits.js';
import { servicePermission } from '../middleware/adminMiddleware.js';
import { getPackages, updatePackageStatus } from '../controllers/package/index.js';

// These tests never connect to MongoDB, SMTP or an external service.
mongoose.connect = () => { throw new Error('Database access is forbidden in regression tests'); };
globalThis.fetch = () => { throw new Error('Network access is forbidden in regression tests'); };
const fixture = () => ({ title:'Test tour', slug:'test-tour', packageCode:'TEST-001', duration:{days:2,nights:1}, status:'draft', isActive:true });

test('public query scope constrains find, detail and counts without contaminating admin context', async () => {
  const original = { find:Package.collection.find, findOne:Package.collection.findOne, countDocuments:Package.collection.countDocuments };
  const seen = [];
  Package.collection.find = (filter) => { seen.push(filter); return { toArray: async()=>[] }; };
  Package.collection.findOne = async filter => { seen.push(filter); return null; };
  Package.collection.countDocuments = async filter => { seen.push(filter); return 0; };
  try {
    await requestContext.run({ publicCatalog:true }, async()=> {
      await Package.find({status:'draft', isActive:false});
      await Package.findById(new mongoose.Types.ObjectId());
      await Package.countDocuments({});
    });
    for (const filter of seen) assert.deepEqual(filter.$and[1], {isActive:true,status:'published',deletedAt:null});
    await Package.find({status:'draft'});
    assert.equal(seen.at(-1).status,'draft'); assert.equal(seen.at(-1).$and,undefined);
  } finally { Object.assign(Package.collection, original); }
});

test('public population queries hide inactive media', async()=> {
  const original = Media.collection.find; let filter;
  Media.collection.find = query => { filter=query; return {toArray:async()=>[]}; };
  try { await requestContext.run({publicCatalog:true},async()=>await Media.find({_id:{$in:[new mongoose.Types.ObjectId()]}})); assert.equal(filter.$and[1].isActive,true); }
  finally { Media.collection.find=original; }
});

test('path-ID and slug detail use findOne rather than a list', async()=> {
  const original = Package.findOne; let captured;
  Package.findOne = filter => {captured=filter; const query={populate:()=>query,lean:async()=>({_id:filter._id,slug:filter.slug})};return query;};
  const res={status(){return this;},json(body){return body;}};
  try {
    const id=String(new mongoose.Types.ObjectId());
    await getPackages({params:{id},query:{}},res); assert.equal(captured._id,id);
    await getPackages({params:{slug:'test-tour'},query:{}},res); assert.equal(captured.slug,'test-tour');
  } finally { Package.findOne=original; }
});

test('drafts allow missing media; publishing requires real complete content', async()=> {
  const draft=new Package(fixture()); await draft.validate(); validatePackageContent(draft);
  assert.throws(()=>validatePackageContent({...fixture(),status:'published'}),/hero image/);
  assert.throws(()=>validatePackageContent({...fixture(),duration:{days:2.5,nights:1}}),/whole/);
  assert.throws(()=>validatePackageContent({...fixture(),itinerary:[{day:2}]}),/consecutive/);
  assert.throws(()=>validatePackageContent({...fixture(),groupSize:{min:5,max:2}}),/group/);
});

test('pricing survives schema validation and unsupported fields are rejected', async()=> {
  const doc=new Package({...fixture(),pricing:{currency:'INR',standard:{startingPrice:1200}}}); await doc.validate();
  assert.equal(doc.toObject().pricing.standard.startingPrice,1200);
  assert.throws(()=>canonicalize({auditHistory:[]}),/Unsupported/);
  assert.throws(()=>canonicalize({invented:'value'}),/Unsupported/);
  const data=canonicalize({duration:{days:2,nights:1},seo:{noIndex:true},overview:'Accurate content',included:['Transfer']});
  assert.equal(data.description,data.overview); assert.deepEqual(data.inclusions,data.included);
});

test('missing media references cannot be saved through shared validation', async()=> {
  const original=Media.find; Media.find=()=>({lean:async()=>[]});
  try { await assert.rejects(validatePackageReferences({...fixture(),heroImage:{mediaId:new mongoose.Types.ObjectId()}}),/missing/); }
  finally {Media.find=original;}
});

test('idempotent create returns prior record without inserting and rejects changed payload',async()=> {
  const original=Package.findOne; const input=canonicalize(fixture());
  Package.findOne=()=>({select:async()=>({_id:'existing',requestHash:contentHash(input)})});
  try {
    const result=await createPackageRecord(fixture(),'actor',{idempotencyKey:'run-1'}); assert.equal(result.replayed,true);
    await assert.rejects(createPackageRecord({...fixture(),title:'Changed'},'actor',{idempotencyKey:'run-1'}),/different content/);
  } finally {Package.findOne=original;}
});

test('optimistic update rejects missing and stale revisions', async()=> {
  const id=String(new mongoose.Types.ObjectId()); const original=Package.findById;
  Package.findById=async()=>({revision:3});
  try {
    await assert.rejects(updatePackageRecord(id,{},id,undefined),error=>error.status===428);
    await assert.rejects(updatePackageRecord(id,{},id,2),error=>error.status===409);
  } finally {Package.findById=original;}
});

test('empty status PATCH never toggles a package', async()=> {
  let error;await updatePackageStatus({params:{},body:{}},{},e=>{error=e;});assert.match(error.message,/Explicit/);
});

test('import identity is stable across column order, limits reject oversized inputs',()=> {
  assert.equal(importRowKey('package',{title:' Tour ',days:2}),importRowKey('package',{days:'2',title:'Tour'}));
  assert.notEqual(importRowKey('package',{title:'Tour'}),importRowKey('hotel',{title:'Tour'}));
  assert.throws(()=>validateSpreadsheetBuffer({originalname:'x.csv',buffer:Buffer.alloc(2*1024*1024+1)}),/2 MB/);
  assert.throws(()=>validateSpreadsheetBuffer({originalname:'x.xlsx',buffer:Buffer.from('not a zip archive')}),/XLSX/);
});

test('SSRF policy rejects alternative hosts, accounts, protocols and credentials',()=> {
  for (const url of ['http://127.0.0.1/private','https://res.cloudinary.com.evil.test/demo/x','https://res.cloudinary.com/other/x','http://res.cloudinary.com/demo/x','https://user:pass@res.cloudinary.com/demo/x']) assert.throws(()=>validateMediaUrl(url,'demo'));
  assert.equal(validateMediaUrl('https://res.cloudinary.com/demo/image/upload/x.jpg','demo'),'https://res.cloudinary.com/demo/image/upload/x.jpg');
});

test('media byte limits and signatures are enforced',async()=> {
  await assert.rejects(readBoundedBody(new Response('too large'),3),/size/);
  assert.throws(()=>validateImageBytes({buffer:Buffer.from('<svg>not an image</svg>')}),/valid/);
  assert.doesNotThrow(()=>validateImageBytes({buffer:Buffer.from([255,216,255,0])}));
});

test('plain search input cannot inject a regular expression',()=> {
  const regex=new RegExp(escapeSearch('a.*['),'i'); assert.equal(regex.test('a.*['),true);assert.equal(regex.test('anything'),false);
});

test('rate limiter returns Retry-After and bounded request count',()=> {
  const middleware=rateLimit({limit:2}); let accepted=0,status,header;
  const res={setHeader(k,v){header=[k,v];},status(s){status=s;return this;},json(){}};
  for(let i=0;i<3;i++) middleware({ip:'fixture'},res,()=>accepted++);
  assert.equal(accepted,2);assert.equal(status,429);assert.equal(header[0],'Retry-After');
});

test('service scope excludes PII, destructive operations and publish without scope',()=> {
  assert.equal(servicePermission({originalUrl:'/api/enquiry/get',method:'GET'}),null);
  assert.equal(servicePermission({originalUrl:'/api/media/bulk-delete',method:'POST'}),null);
  assert.equal(servicePermission({originalUrl:'/api/package/123/status',method:'PATCH',body:{status:'published'}}),'package:publish');
});

test('legacy package updates initialize revision atomically and retain optimistic save predicate', async () => {
  const id = new mongoose.Types.ObjectId();
  const originalFind = Package.findById, originalUpdate = Package.collection.updateOne;
  const writes = [];
  Package.findById = async () => Package.hydrate({ ...fixture(), _id: id });
  Package.collection.updateOne = async (filter, update) => { writes.push({filter, update}); return { acknowledged:true, matchedCount:1, modifiedCount:1 }; };
  try {
    const doc = await updatePackageRecord(String(id), {title:'Changed title'}, id, 0);
    assert.deepEqual(writes[0].filter.revision, { $exists:false });
    assert.equal(writes[1].filter.revision, 0);
    assert.equal(writes[1].update.$inc.revision, 1);
    assert.equal(doc.revision, 1);
  } finally { Package.findById = originalFind; Package.collection.updateOne = originalUpdate; }
});
