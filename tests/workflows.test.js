import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import Package from '../models/package/index.js';
import Media from '../models/media/index.js';
import Country from '../models/country/index.js';
import State from '../models/state/index.js';
import City from '../models/city/index.js';
import Hotel from '../models/hotel/index.js';
import Activity from '../models/activity/index.js';
import Attraction from '../models/attraction/index.js';
import Vehicle from '../models/vehicle/index.js';
import Hero from '../models/hero/index.js';
import Review from '../models/review/index.js';
import AboutUs from '../models/aboutUs/index.js';
import cloudinary from '../config/cloudinary.js';
import { bulkUploadPackagesFromExcel } from '../controllers/package/excelUpload.js';
import { deleteMedia, restoreMedia, createMediaBulk } from '../controllers/media/index.js';
const actor='000000000000000000000001';
const assetId='000000000000000000000002';
const query = value => ({select(){return this;},sort(){return this;},populate(){return this;},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject);}});
const response = () => ({statusCode:200,status(value){this.statusCode=value;return this;},json(body){this.body=body;return this;}});
globalThis.fetch=()=>{throw new Error('No external fetch in tests');};

test('spreadsheet imports stay draft, preserve pricing, replay safely, and dry-run performs no save', async t=> {
  const stored=[];
  t.mock.method(State,'find',()=>query([])); t.mock.method(City,'find',()=>query([])); t.mock.method(Country,'findOne',()=>query(null));
  t.mock.method(Package,'find',()=>query(stored));
  t.mock.method(Package,'findOne',filter=>query(stored.find(p=>p.importKey===filter.importKey)||null));
  t.mock.method(Package.prototype,'save',async function(){stored.push(this);return this;});
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([{title:'Reviewed Tour',days:2,nights:1,priceStandard:12500,status:'published'}]),'Packages');
  const buffer=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
  const req={file:{buffer,originalname:'fixture.xlsx'},user:{id:actor},query:{dryRun:'true'}};
  let res=response();await bulkUploadPackagesFromExcel(req,res);assert.equal(res.body.data.failedCount,0);assert.equal(stored.length,0);
  req.query={};res=response();await bulkUploadPackagesFromExcel(req,res);
  assert.equal(stored.length,1);assert.equal(stored[0].status,'draft');assert.equal(stored[0].pricing.standard.startingPrice,12500);assert.equal(stored[0].itinerary.length,0);
  res=response();await bulkUploadPackagesFromExcel(req,res);assert.equal(stored.length,1);assert.equal(res.body.data.skippedCount,1);
});

test('media archive checks current AboutUs and Hotel SEO paths and blocks referenced assets',async t=> {
  let updated=false;const filters=new Map();
  t.mock.method(Media,'find',()=>query([{_id:assetId,secureUrl:'https://res.cloudinary.com/demo/image/upload/travel/fixture.jpg'}]));
  for(const Model of [Package,Country,State,City,Hotel,Activity,Attraction,Vehicle,Hero,Review,AboutUs]) {
    t.mock.method(Model,'find',filter=>{filters.set(Model.modelName,filter);return query(Model===AboutUs?[{_id:'about',name:'About'}]:[]);});
  }
  t.mock.method(Media,'updateMany',async()=>{updated=true;return {modifiedCount:1};});
  let res=response();await deleteMedia({params:{id:assetId}},res,error=>{throw error;});
  assert.equal(res.statusCode,409);assert.equal(updated,false);
  assert.ok(filters.get('AboutUs').$or.some(condition=>condition['hero.image.mediaId']));
  assert.ok(filters.get('Hotel').$or.some(condition=>condition['seo.ogImage']));
});

test('unreferenced archive is reversible and does not call Cloudinary destroy',async t=> {
  t.mock.method(Media,'find',()=>query([{_id:assetId,secureUrl:'https://res.cloudinary.com/demo/image/upload/travel/fixture.jpg'}]));
  for(const Model of [Package,Country,State,City,Hotel,Activity,Attraction,Vehicle,Hero,Review,AboutUs]) t.mock.method(Model,'find',()=>query([]));
  let update;t.mock.method(Media,'updateMany',async(filter,change)=>{update=change;return {modifiedCount:1};});
  t.mock.method(cloudinary.uploader,'destroy',()=>{throw new Error('Remote deletion forbidden');});
  const res=response();await deleteMedia({params:{id:assetId}},res,error=>{throw error;});
  assert.equal(res.statusCode,200);assert.equal(update.$set.isActive,false);
});

test('asset registration rejects another cloud account before any provider lookup',async t=> {
  const previous=process.env.CLOUDINARY_CLOUD_NAME;process.env.CLOUDINARY_CLOUD_NAME='fixture';
  t.mock.method(cloudinary.api,'resource',()=>{throw new Error('Provider lookup must not run');});
  let captured;
  try { await createMediaBulk({body:{items:[{publicId:'travel/file',secureUrl:'https://res.cloudinary.com/another/image/upload/file.jpg'}]},user:{id:actor}},response(),err=>{captured=err;});assert.equal(captured.status,400); }
  finally { if(previous===undefined) delete process.env.CLOUDINARY_CLOUD_NAME; else process.env.CLOUDINARY_CLOUD_NAME=previous; }
});
