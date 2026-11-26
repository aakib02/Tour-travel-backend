import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import Package from '../models/package/index.js';
import { canonicalize, validatePackageContent } from '../services/packageService.js';
import { validateImageBytes } from '../utils/mediaSafety.js';

const domains = ['country', 'state', 'city', 'attraction', 'activity', 'hotel'];
const plural = {country:'countries',state:'states',city:'cities',attraction:'attractions',activity:'activities',hotel:'hotels'};
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export function resolveRefs(value, ids) {
  if (typeof value === 'string' && value.startsWith('@')) {
    if (!ids[value.slice(1)]) throw new Error(`Unresolved reference: ${value}`);
    return ids[value.slice(1)];
  }
  if (Array.isArray(value)) return value.map(item => resolveRefs(item, ids));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,resolveRefs(v,ids)]));
  return value;
}
export function validateTarget(api, environment) {
  const url = new URL(api);
  if (environment !== 'staging') throw new Error('Apply requires MIGRATION_ENV=staging; production is not supported');
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid staging API URL');
  if (url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Remote staging API requires HTTPS');
  return url.href.replace(/\/$/,'');
}
export async function preflight(manifest, directory) {
  if (manifest.version !== 1) throw new Error('Unsupported manifest version');
  const source = new URL(manifest.sourceUrl);
  if (source.protocol !== 'https:' || !['www.indiabycaranddriver.com','indiabycaranddriver.com'].includes(source.hostname) || source.username || source.password) throw new Error('Unauthorized source URL');
  if (!Array.isArray(manifest.records) || !Array.isArray(manifest.assets)) throw new Error('Records and assets are required');
  const ids = {}, assets = [];
  const claim = key => {
    if (!/^[a-z0-9-]+$/.test(key) || ids[key]) throw new Error(`Invalid or duplicate key: ${key}`);
    ids[key] = hash(key).slice(0,24);
  };
  for (const asset of manifest.assets) {
    claim(asset.key);
    if (!asset.alt || !asset.caption || typeof asset.generated !== 'boolean') throw new Error('Asset needs alt text, caption and explicit generated marker');
    if (!asset.generated) {
      const source = new URL(asset.sourceUrl);
      if (source.protocol !== 'https:' || !['www.indiabycaranddriver.com','indiabycaranddriver.com'].includes(source.hostname) || source.username || source.password || asset.authorization !== 'owner-authorized-migration') throw new Error('Photograph needs an authorized source');
    }
    const file = await fs.realpath(path.resolve(directory, asset.file));
    const base = await fs.realpath(directory);
    if (!file.startsWith(base + path.sep)) throw new Error('Asset escapes bundle directory');
    const bytes = await fs.readFile(file);
    if (bytes.length > 10*1024*1024) throw new Error('Image exceeds 10 MB');
    validateImageBytes({buffer:bytes});
    const mimeType = bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : null;
    if (!mimeType) throw new Error('Migration assets currently support JPEG and PNG');
    if (asset.sha256 && asset.sha256 !== hash(bytes)) throw new Error('Asset checksum mismatch');
    assets.push({...asset,file,bytes,mimeType,sha256:hash(bytes)});
  }
  for (const record of manifest.records) {
    if (!domains.includes(record.domain)) throw new Error('Unsupported catalog domain');
    claim(record.key);
    if (record.data.status !== 'draft') throw new Error('Migration records must be drafts');
    const {default:Model} = await import(`../models/${record.domain}/index.js`);
    const doc = new Model(resolveRefs(record.data, ids), undefined, {strict: "throw"});
    await doc.validate();
  }
  if (manifest.package.status !== 'draft') throw new Error('Migration package must be a draft');
  if (manifest.package.provenance?.sourceUrl !== manifest.sourceUrl || manifest.package.externalSourceId !== manifest.sourceUrl) throw new Error('Package provenance must match source URL');
  const data = canonicalize(resolveRefs(manifest.package,ids));
  const doc = new Package(data); await doc.validate(); validatePackageContent(doc);
  return {ids,assets};
}
export async function runMigration(manifest, directory, {apply=false,api,environment,token,fetchImpl=fetch}={}) {
  const checked = await preflight(manifest,directory);
  if (!apply) return {mode:'offline-preflight',records:manifest.records.length,assets:checked.assets.length,package:manifest.package.title,unresolved:manifest.unresolved || []};
  const base = validateTarget(api,environment);
  if (!token) throw new Error('MIGRATION_TOKEN must be configured locally');
  // Only exact configured target receives credentials; redirects are forbidden.
  const request = async (endpoint,options={}) => {
    const res = await fetchImpl(`${base}${endpoint}`,{...options,redirect:'error',signal:AbortSignal.timeout(90000),headers:{Authorization:`Bearer ${token}`,...options.headers}});
    const body = await res.json();
    if (!res.ok || body.success === false) throw Object.assign(new Error(body.message || `API error ${res.status}`),{status:res.status});
    return body.data;
  };
  const post = (endpoint,data,key) => request(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify(data)});
  const ids = {}, result = {sourceUrl:manifest.sourceUrl,target:base,records:[],package:null};
  const journal = path.join(directory,`result-${hash(base).slice(0,12)}.json`);
  const save = async () => { const temp=journal+'.tmp'; await fs.writeFile(temp,JSON.stringify(result,null,2),{mode:0o600}); await fs.rename(temp,journal); };
  for (const asset of checked.assets) {
    const form = new FormData();
    form.set('file',new Blob([asset.bytes],{type:asset.mimeType}),path.basename(asset.file));
    for (const field of ['alt','caption','title']) if(asset[field]) form.set(field,asset[field]);
    form.set('description',asset.generated ? 'AI-generated illustrative image; not a photograph of an actual booked service.' : `Original photograph from authorized source: ${asset.sourceUrl}`);
    const media = await request('/media/upload',{method:'POST',body:form});
    if (!media?._id) throw new Error('Upload did not return a media ID');
    ids[asset.key]=media._id;
    result.records.push({key:asset.key,id:media._id,sha256:asset.sha256}); await save();
  }
  for (const record of manifest.records) {
    const data=resolveRefs(record.data,ids);
    // Slugs are stable identities. Reuse only exact matches; never overwrite existing records.
    let found;
    for (let page=1;page<=1000;page++) {
      const response=await request(`/${record.domain}/get?status=all&limit=100&page=${page}`);
      const list=response?.[plural[record.domain]];
      if (!Array.isArray(list)) throw new Error(`Unexpected ${record.domain} list response`);
      found=list.find(item=>item.slug===data.slug);
      if(found || page >= (response.pagination?.totalPages || 1)) break;
      if(page===1000) throw new Error('Catalog too large for bounded migration scan');
    }
    if(found) {
      if(found.isActive===false || found.deletedAt) throw new Error(`Existing ${record.key} is archived`);
      for(const field of ['name','countryId','stateId','cityId']) {
        if(data[field] && String(found[field]?._id || found[field])!==String(data[field])) throw new Error(`Identity conflict for ${record.key}: ${field}`);
      }
    } else found=await post(`/${record.domain}/create`,data);
    if(!found?._id) throw new Error(`No ID returned for ${record.key}`);
    ids[record.key]=found._id; result.records.push({key:record.key,id:found._id}); await save();
  }
  const payload=resolveRefs(manifest.package,ids);
  const key=`migration-v1-${hash(manifest.sourceUrl)}`;
  await post('/package/create?dryRun=true',payload,key);
  const record=await post('/package/create',payload,key);
  result.package={id:record._id,slug:record.slug,revision:record.revision,status:record.status};
  await save();
  return result;
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const file=path.resolve(process.argv[2] || 'migration/golden-triangle/manifest.json');
    const manifest=JSON.parse(await fs.readFile(file,'utf8'));
    const result=await runMigration(manifest,path.dirname(file),{apply:process.argv.includes('--apply'),api:process.env.MIGRATION_API_URL,environment:process.env.MIGRATION_ENV,token:process.env.MIGRATION_TOKEN});
    console.log(JSON.stringify(result,null,2));
  } catch(error) { console.error(error.message); process.exitCode=1; }
}
