import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Package from '../models/package/index.js';
import Country from '../models/country/index.js';
import State from '../models/state/index.js';
import City from '../models/city/index.js';
import Media from '../models/media/index.js';
import Hotel from '../models/hotel/index.js';
import Activity from '../models/activity/index.js';
import Attraction from '../models/attraction/index.js';
import Vehicle from '../models/vehicle/index.js';
export const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const models = { countries: Country, states: State, cities: City, attractions: Attraction, activities: Activity };
const protectedFields = new Set(['_id','revision','auditHistory','createdAt','updatedAt','createdBy','updatedBy','publishedAt','deletedAt','importKey','requestHash']);
export function canonicalize(input) {
  const data = { ...input };
  delete data.expectedRevision;
  if (data.theme !== undefined) { data.themes = data.themes ?? data.theme; delete data.theme; }
  for (const key of Object.keys(data)) {
    if (protectedFields.has(key) || Package.schema.pathType(key) === 'adhocOrUndefined') throw fail(`Unsupported package field: ${key}`);
  }
  for (const [primary, alias] of [['description','overview'],['inclusions','included'],['exclusions','excluded']]) {
    if (data[primary] !== undefined || data[alias] !== undefined) data[primary] = data[alias] = data[primary] ?? data[alias];
  }
  for (const field of ['canonicalUrl', 'ogImage']) {
    const value = data.seo?.[field];
    if (value && !/^https:\/\//.test(value)) throw fail(`SEO ${field} must be an HTTPS URL`);
  }
  if (data.packageType !== undefined) data.tourType = data.packageType;
  if (data.transport?.vehicleId) data.transport = { ...data.transport, vehicles: [data.transport.vehicleId] };
  if (data.title !== undefined) data.title = String(data.title).trim();
  if (data.slug !== undefined) data.slug = String(data.slug).trim().toLowerCase();
  if (data.packageCode !== undefined) data.packageCode = String(data.packageCode).trim().toUpperCase();
  return data;
}
export function validatePackageContent(doc) {
  const { days, nights } = doc.duration || {};
  if (!Number.isInteger(days) || !Number.isInteger(nights) || days < 1 || days > 365 || nights < 0 || nights >= days) throw fail('Duration must use whole days/nights, with nights less than days');
  if (doc.groupSize?.min > doc.groupSize?.max) throw fail('Minimum group size exceeds maximum');
  const itinerary = doc.itinerary || [];
  if (itinerary.some((day, i) => day.day !== i + 1) || itinerary.length > days) throw fail('Itinerary days must be consecutive and within the tour duration');
  if (doc.status === 'published') {
    if (!doc.isActive) throw fail('Inactive packages cannot be published');
    if (!doc.description?.trim() || !doc.heroImage?.mediaId || !doc.heroImage?.alt?.trim()) throw fail('Publishing requires a description, hero image and descriptive alt text');
    if (itinerary.length !== days || itinerary.some((d) => !d.title?.trim() || !d.description?.trim())) throw fail('Publishing requires a complete itinerary for every day');
  }
}
export async function validatePackageReferences(doc) {
  const publish = doc.status === 'published';
  const resolve = async (Model, ids, field) => {
    const unique = [...new Set(ids.filter(Boolean).map(String))];
    if (!unique.length) return [];
    if (unique.some((id) => !mongoose.isValidObjectId(id))) throw fail(`Invalid ${field} reference`);
    const filter = { _id: { $in: unique }, isActive: true, deletedAt: null };
    if (publish && Model.schema.path('status')) filter.status = 'published';
    const found = await Model.find(filter).lean();
    if (found.length !== unique.length) throw fail(`${field} contains a missing, inactive or unpublished reference`);
    return found;
  };
  const resolved = {};
  for (const [key, Model] of Object.entries(models)) resolved[key] = await resolve(Model, doc[key] || [], key);
  const cityIds = [...(doc.cities || []), doc.startLocation?.cityId, doc.endLocation?.cityId, ...(doc.itinerary || []).map(d => d.cityId), ...(doc.accommodation || []).map(a => a.cityId)];
  const cities = await resolve(City, cityIds, 'cities');
  for (const city of cities) {
    if (doc.states?.length && !doc.states.map(String).includes(String(city.stateId))) throw fail('City does not belong to the selected states');
    if (doc.countries?.length && !doc.countries.map(String).includes(String(city.countryId))) throw fail('City does not belong to the selected countries');
  }
  for (const state of resolved.states) if (doc.countries?.length && !doc.countries.map(String).includes(String(state.countryId))) throw fail('State does not belong to the selected countries');
  const hotelIds = [...(doc.accommodation || []).map(a => a.hotelId), ...(doc.itinerary || []).map(d => d.hotel?.hotelId)];
  const hotels = await resolve(Hotel, hotelIds, 'hotels');
  const hotelMap = new Map(hotels.map(h => [String(h._id), h]));
  for (const item of [...(doc.accommodation || []), ...(doc.itinerary || []).map(d => ({ cityId: d.cityId, hotelId: d.hotel?.hotelId }))]) {
    if (item.cityId && item.hotelId && String(hotelMap.get(String(item.hotelId))?.cityId) !== String(item.cityId)) throw fail('Hotel does not belong to itinerary city');
  }
  for (const [key, Model] of [['attractions', Attraction], ['activities', Activity]]) {
    const records = await resolve(Model, (doc.itinerary || []).flatMap(d => d[key] || []), `itinerary ${key}`);
    const map = new Map(records.map(r => [String(r._id), r]));
    for (const day of doc.itinerary || []) for (const id of day[key] || []) {
      if (day.cityId && String(map.get(String(id))?.cityId) !== String(day.cityId)) throw fail(`Itinerary ${key} does not belong to its city`);
    }
  }
  await resolve(Vehicle, [doc.transport?.vehicleId, ...(doc.transport?.vehicles || []), ...(doc.itinerary || []).map(d => d.transport?.vehicleId)], 'vehicles');
  await resolve(Media, [doc.heroImage?.mediaId, ...(doc.gallery || []).map(g => g.mediaId)], 'media');
}
const stable = (value) => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
export const contentHash = (input) => crypto.createHash('sha256').update(JSON.stringify(stable(input))).digest('hex');
export async function createPackageRecord(input, actor, { idempotencyKey, dryRun = false } = {}) {
  const data = canonicalize(input);
  const hash = contentHash(data);
  const key = idempotencyKey ? contentHash([String(actor), idempotencyKey]) : undefined;
  if (key) {
    const existing = await Package.findOne({ importKey: key }).select("+requestHash");
    if (existing) {
      if (existing.requestHash !== hash) throw fail('Idempotency key was used for different content', 409);
      return { record: existing, replayed: true };
    }
  }
  const doc = new Package({ ...data, status: data.status || 'draft', createdBy: actor, updatedBy: actor, importKey: key, requestHash: key ? hash : undefined });
  validatePackageContent(doc); await doc.validate(); if (doc.status !== "archived") await validatePackageReferences(doc);
  if (doc.status === 'published') doc.publishedAt = new Date();
  doc.auditHistory.push({ action: 'created', actor, at: new Date(), revision: 0, fields: Object.keys(data) });
  if (!dryRun) {
    try { await doc.save(); }
    catch (error) {
      if (error.code === 11000 && key) {
        const existing = await Package.findOne({ importKey: key }).select("+requestHash");
        if (existing?.requestHash === hash) return { record: existing, replayed: true };
      }
      throw error;
    }
  }
  return { record: doc, replayed: false, dryRun };
}
export async function updatePackageRecord(id, input, actor, expectedRevision) {
  if (!mongoose.isValidObjectId(id)) throw fail('Invalid package ID');
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw fail('An expectedRevision is required; reload the package before saving', 428);
  const doc = await Package.findById(id);
  if (!doc) throw fail('Package not found', 404);
  if ((doc.revision || 0) !== expectedRevision) throw fail('Package changed; reload before saving', 409);
  const data = canonicalize(input);
  doc.set(data);
  if (data.isActive === false) { doc.status = 'archived'; doc.deletedAt = new Date(); }
  if (data.isActive === true) doc.deletedAt = null;
  validatePackageContent(doc); await doc.validate(); if (doc.status !== "archived") await validatePackageReferences(doc);
  doc.publishedAt = doc.status === 'published' ? (doc.publishedAt || new Date()) : null;
  // Existing records predate the revision key. Initialize it atomically so
  // concurrent first edits still compete on revision 0 rather than bypassing it.
  if (doc.revision === undefined) {
    await Package.collection.updateOne({ _id: doc._id, revision: { $exists: false } }, { $set: { revision: 0 } });
    doc.revision = 0;
    doc.unmarkModified('revision');
  }
  doc.updatedBy = actor;
  doc.auditHistory.push({ action: doc.status === 'published' ? 'published' : 'updated', actor, at: new Date(), revision: expectedRevision + 1, fields: Object.keys(data) });
  await doc.save();
  return doc;
}
