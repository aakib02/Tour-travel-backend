import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { preflight, runMigration, resolveRefs, validateTarget } from '../scripts/migrate-catalog.mjs';
import admin, {servicePermission} from '../middleware/adminMiddleware.js';
import User from '../models/user/index.js';
const directory=path.resolve('migration/golden-triangle');
const fixture=async()=>JSON.parse(await fs.readFile(path.join(directory,'manifest.json'),'utf8'));
test('sample validates offline with real schemas and no remote calls',async()=>{
 const result=await runMigration(await fixture(),directory,{fetchImpl:()=>{throw new Error('Unexpected network');}});
 assert.equal(result.records,16);assert.equal(result.assets,3);assert.equal(result.mode,'offline-preflight');
});
test('preflight rejects published payloads, unknown fields and missing references',async()=>{
 const input=await fixture();input.package.status='published';await assert.rejects(preflight(input,directory),/draft/);
 input.package.status='draft';input.records[0].data.unknownField=true;await assert.rejects(preflight(input,directory),/strict/);
 assert.throws(()=>resolveRefs({cityId:'@missing'},{}),/Unresolved/);
});
test('staging target requires explicit environment and secure remote transport',()=>{
 assert.throws(()=>validateTarget('https://example.test/api','production'),/staging/);
 assert.throws(()=>validateTarget('http://example.test/api','staging'),/HTTPS/);
 assert.throws(()=>validateTarget('https://user:secret@example.test/api','staging'),/Invalid/);
 assert.equal(validateTarget('http://localhost:6500/api','staging'),'http://localhost:6500/api');
});
test('migration uploads assets first, reuses related slugs and validates package before writing',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'tour-migration-test-'));
 await fs.cp(directory,temp,{recursive:true});
 const lists={country:[],state:[],city:[],attraction:[],activity:[],hotel:[]};
 const plural={country:'countries',state:'states',city:'cities',attraction:'attractions',activity:'activities',hotel:'hotels'};
 const calls=[];let count=0;
 const fetchImpl=async(url,options)=>{
  assert.equal(options.redirect,'error');calls.push({url,method:options.method||'GET'});
  const parsed=new URL(url), domain=parsed.pathname.split('/')[2];let data;
  if(domain==='media') {
    assert.equal(options.body.get('file').type,'image/jpeg');
    assert.match(options.body.get('description'),/Original photograph from authorized source/);
    data={_id:'111111111111111111111111'};
  }
  else if(domain==='package') { const body=JSON.parse(options.body); assert.equal(body.status,'draft'); assert.equal(body.heroImage.mediaId,'111111111111111111111111');assert.ok(options.headers['Idempotency-Key']);data={...body,_id:'222222222222222222222222',revision:0}; }
  else if(options.method==='POST') { data={...JSON.parse(options.body),_id:(++count).toString(16).padStart(24,'0')};lists[domain].push(data); }
  else data={[plural[domain]]:lists[domain],pagination:{totalPages:1}};
  return new Response(JSON.stringify({data}),{status:200});
 };
 const options={apply:true,api:'https://staging.example.test/api',environment:'staging',token:'fixture-only',fetchImpl};
 const manifest=await fixture();await runMigration(manifest,temp,options);await runMigration(manifest,temp,options);
 assert.equal(count,16);assert.ok(calls[0].url.endsWith('/media/upload'));
 const packageCalls=calls.filter(c=>c.url.includes('/package/'));
 assert.ok(packageCalls[0].url.endsWith('?dryRun=true'));assert.ok(packageCalls[1].url.endsWith('/package/create'));
});
test('catalog service can create drafts but cannot publish, update or delete related records',async()=>{
 assert.equal(servicePermission({method:'POST',originalUrl:'/api/hotel/create'}),'catalog:create');
 assert.equal(servicePermission({method:'PUT',originalUrl:'/api/hotel/update/123'}),null);
 assert.equal(servicePermission({method:'DELETE',originalUrl:'/api/hotel/delete/123'}),null);
 const original=User.findOne;
 User.findOne=()=>({select:()=>({lean:async()=>({role:'service',serviceScopes:['catalog:create'],tokenVersion:0})})});
 try {
  for(const status of ['published',undefined]) {
   const req={method:'POST',originalUrl:'/api/hotel/create',body:{status},user:{id:'fixture'}};
   let next=false;const res={status(code){this.code=code;return this;},json(){}};
   await admin(req,res,error=>{if(error)throw error;next=true;});
   if(status) {assert.equal(res.code,403);assert.equal(next,false);}else {assert.equal(next,true);assert.equal(req.body.status,'draft');}
  }
 }finally{User.findOne=original;}
});

test('real photos require authorized provenance and matching checksum', async () => {
 const input=await fixture();
 input.assets[0].sourceUrl='https://unapproved.example/photo.jpg';
 await assert.rejects(preflight(input,directory),/authorized source/);
 const modified=await fixture();modified.assets[0].sha256='0'.repeat(64);
 await assert.rejects(preflight(modified,directory),/checksum mismatch/);
});
