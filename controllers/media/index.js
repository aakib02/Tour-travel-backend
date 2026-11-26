import { validateMediaUrl, validateFolder, validateImageBytes } from "../../utils/mediaSafety.js";
import { escapeSearch } from "../../utils/search.js";
import crypto from "crypto";
import mongoose from "mongoose";

import cloudinary from "../../config/cloudinary.js";
import Media from "../../models/media/index.js";
import Package from "../../models/package/index.js";
import Hotel from "../../models/hotel/index.js";
import Vehicle from "../../models/vehicle/index.js";
import Activity from "../../models/activity/index.js";
import Attraction from "../../models/attraction/index.js";
import Country from "../../models/country/index.js";
import State from "../../models/state/index.js";
import City from "../../models/city/index.js";
import Hero from "../../models/hero/index.js";
import AboutUs from "../../models/aboutUs/index.js";
import Review from "../../models/review/index.js";

import {
  HTTP_STATUS_CODES,
  RESPONSE_MESSAGES,
} from "../../helpers/response.js";

import {
  sendResponse,
  sendError,
} from "../../helpers/responseHelper.js";

import { buildZipBuffer, fetchMediaBuffers } from "../../utils/zipStream.js";


// ============================================================
// GENERATE UPLOAD SIGNATURE
// ============================================================

export const generateUploadSignature = async (req, res) => {
  try {
    const {
      folder = "travel",
      uploadSessionId = null,
    } = req.body;

    validateFolder(folder);
    const fileHash = req.body.fileHash;
    if (fileHash !== undefined && !/^[a-f0-9]{64}$/.test(fileHash)) return sendError(res, 400, 'Invalid SHA-256 file hash');
    const timestamp = Math.floor(Date.now() / 1000);

    const paramsToSign = {
      folder,
      timestamp,
      allowed_formats: "jpg,jpeg,png,webp,gif,avif",
      ...(fileHash ? { public_id: `${req.user.id}-${fileHash}`, overwrite: false } : {}),
    };



    const signature = cloudinary.utils.api_sign_request(
      paramsToSign,
      process.env.CLOUDINARY_API_SECRET
    );

    return sendResponse(
      res,
      HTTP_STATUS_CODES.OK,
      "Upload signature generated successfully",
      {
        cloudName: process.env.CLOUDINARY_CLOUD_NAME,
        apiKey: process.env.CLOUDINARY_API_KEY,
        timestamp,
        signature,
        folder,
        uploadSessionId,
        allowedFormats: paramsToSign.allowed_formats,
        publicId: paramsToSign.public_id,
        overwrite: paramsToSign.overwrite,
      }
    );

  } catch (error) {
    console.error("Generate Upload Signature Error:", error);

    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};


// ============================================================
// CREATE MEDIA RECORD
// ============================================================

export const createMedia = async (req, res, next) => {
  try {
    if (Array.isArray(req.body) || req.body?.items || req.body?.media) {
      return createMediaBulk(req, res, next);
    }

    let {
      name,
      originalName,
      url,
      secureUrl,
      publicId,
      resourceType = "image",
      format,
      mimeType,
      folder,
      size,
      width,
      height,
      duration,
      alt,
      title,
      caption,
      description,
      fileHash,
      tags = [],
      clientUploadId,
      uploadSessionId,
    } = req.body;

    // ----------------------------------------------------------
    // DIRECT FILE UPLOAD HANDLER (IF req.file IS PRESENT)
    // ----------------------------------------------------------
    if (req.file) {
      validateImageBytes(req.file);
      fileHash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      clientUploadId = `${req.user.id}-${fileHash}`;
      const prior = await Media.findOne({ clientUploadId, isActive: true });
      if (prior) return sendResponse(res, 200, 'Media already exists', prior);
      validateFolder(folder || 'travel');
      originalName = req.file.originalname;
      name = name || originalName.split(".")[0];
      alt = alt || req.body.alt || name;
      mimeType = req.file.mimetype;
      size = req.file.size;

      // Upload buffer directly to Cloudinary
      const uploadResult = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: folder || "travel",
            resource_type: "image",
            public_id: clientUploadId,
            overwrite: false,
          },
          (error, result) => {
            if (error) return reject(error);
            resolve(result);
          }
        );
        stream.end(req.file.buffer);
      });

      url = uploadResult.url;
      secureUrl = uploadResult.secure_url;
      publicId = uploadResult.public_id;
      format = uploadResult.format;
      width = uploadResult.width;
      height = uploadResult.height;
      resourceType = uploadResult.resource_type;
    }

    // ----------------------------------------------------------
    // REQUIRED CLOUDINARY DATA
    // ----------------------------------------------------------

    if (!secureUrl || !publicId) {
      return sendError(
        res,
        HTTP_STATUS_CODES.BAD_REQUEST,
        "File or Cloudinary secureUrl and publicId are required"
      );
    }


    // ----------------------------------------------------------
    // IDEMPOTENCY CHECK
    // ----------------------------------------------------------

    validateMediaUrl(secureUrl);
    const verified = await verifyAsset({ publicId, resourceType, secureUrl });
    ({ url, secureUrl, format, width, height, size } = verified);

    if (clientUploadId) {
      const existingMedia = await Media.findOne({
        clientUploadId,
        isActive: true,
      }).lean();

      if (existingMedia) {
        return sendResponse(
          res,
          HTTP_STATUS_CODES.OK,
          "Media already exists",
          existingMedia
        );
      }
    }


    // ----------------------------------------------------------
    // PUBLIC ID DUPLICATE CHECK
    // ----------------------------------------------------------

    const existingPublicId = await Media.findOne({
      publicId,
      isActive: true,
    }).lean();

    if (existingPublicId) {
      return sendResponse(
        res,
        HTTP_STATUS_CODES.OK,
        "Media already exists",
        existingPublicId
      );
    }


    // ----------------------------------------------------------
    // FILE HASH DUPLICATE CHECK
    // ----------------------------------------------------------

    if (fileHash) {
      const existingHash = await Media.findOne({
        fileHash,
        isActive: true,
      }).lean();

      if (existingHash) {
        return sendResponse(
          res,
          HTTP_STATUS_CODES.OK,
          "Duplicate media detected",
          existingHash
        );
      }
    }


    // ----------------------------------------------------------
    // CREATE MEDIA
    // ----------------------------------------------------------

    const media = await Media.create({
      name: name || originalName || "Untitled Media",
      originalName,

      url: url || secureUrl,
      secureUrl,

      publicId,
      resourceType,

      format,
      mimeType,
      folder,

      size,
      width,
      height,
      duration,

      alt,
      title,
      caption,
      description,

      fileHash,

      tags,

      uploadedBy: req.admin?._id || req.user?.id || null,

      clientUploadId,
      uploadSessionId,

      isActive: true,
      deletedAt: null,
    });


    return sendResponse(
      res,
      HTTP_STATUS_CODES.CREATED,
      "Media uploaded successfully",
      media
    );

  } catch (error) {

    if (error.status) return sendError(res, error.status, error.message);
    console.error("Create Media Error:", error);


    // ----------------------------------------------------------
    // DUPLICATE KEY
    // ----------------------------------------------------------

    if (error.code === 11000) {

      const existingMedia = await Media.findOne({
        $or: [
          { clientUploadId: req.body.clientUploadId },
          { publicId: req.body.publicId },
        ],
      }).lean();

      if (existingMedia) {
        return sendResponse(
          res,
          HTTP_STATUS_CODES.OK,
          "Media already exists",
          existingMedia
        );
      }

      return sendError(
        res,
        HTTP_STATUS_CODES.CONFLICT,
        "Media already exists"
      );
    }


    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};


// ============================================================
// CREATE MEDIA RECORDS IN BULK (SHOPIFY-STYLE STAGED FLOW)
// ============================================================

async function verifyAsset(item) {
  if (!['image', 'video', 'raw'].includes(item.resourceType || 'image') || typeof item.publicId !== 'string' || !item.publicId.startsWith('travel/')) throw Object.assign(new Error('Invalid Cloudinary asset identity'), { status: 400 });
  validateMediaUrl(item.secureUrl);
  const asset = await cloudinary.api.resource(item.publicId, { resource_type: item.resourceType || 'image' });
  if (asset.secure_url !== item.secureUrl || asset.bytes > 10 * 1024 * 1024 || (asset.width || 0) * (asset.height || 0) > 40_000_000) throw Object.assign(new Error('Asset identity or size is invalid'), { status: 400 });
  return { url: asset.secure_url, secureUrl: asset.secure_url, format: asset.format, width: asset.width, height: asset.height, size: asset.bytes };
}
export const createMediaBulk = async (req, res, next) => {
  try {
    const items = Array.isArray(req.body) ? req.body : req.body?.items || req.body?.media;
    if (!Array.isArray(items) || !items.length || items.length > 20) return sendError(res, 400, 'Save between 1 and 20 assets per request');
    const saved = [];
    for (const item of items) {
      const verified = await verifyAsset(item);
      const doc = {
        name: item.name || item.originalName || 'Untitled Media', originalName: item.originalName,
        ...verified, publicId: item.publicId, resourceType: item.resourceType || 'image',
        alt: item.alt || '', title: item.title, caption: item.caption, description: item.description,
        folder: validateFolder(item.folder || 'travel'), fileHash: item.fileHash,
        clientUploadId: item.clientUploadId, uploadSessionId: item.uploadSessionId,
        uploadedBy: req.user.id, isActive: true, deletedAt: null,
      };
      const prior = await Media.findOne({ publicId: item.publicId });
      if (prior) {
        if (!prior.isActive) return sendError(res, 409, 'Asset is archived; restore it before reuse');
        saved.push(prior); continue;
      }
      try { saved.push(await Media.create(doc)); }
      catch (err) {
        if (err.code !== 11000) throw err;
        const replay = await Media.findOne({ publicId: item.publicId, isActive: true });
        if (!replay) throw err;
        saved.push(replay);
      }
    }
    res.status(201).json({ message: 'Assets registered', data: saved });
  } catch (err) { next(err); }
};

export const getMedia = async (req, res) => {
  try {

    const {
      page = 1,
      limit = 30,
      search,
      resourceType,
      folder,
      isActive = "true",
      tags,
      uploadSessionId,
      sortBy = "createdAt",
      sortOrder = "desc",
    } = req.query;


    const pageNumber = Math.max(Number(page) || 1, 1);
    const limitNumber = Math.min(
      Math.max(Number(limit) || 30, 1),
      100
    );


    const filter = {};


    // ----------------------------------------------------------
    // ACTIVE
    // ----------------------------------------------------------

    if (isActive !== "all") {
      filter.isActive = isActive === "true";
    }


    // ----------------------------------------------------------
    // RESOURCE TYPE
    // ----------------------------------------------------------

    if (resourceType) {
      filter.resourceType = resourceType;
    }


    // ----------------------------------------------------------
    // FOLDER
    // ----------------------------------------------------------

    if (folder) {
      filter.folder = folder;
    }


    // ----------------------------------------------------------
    // SESSION
    // ----------------------------------------------------------

    if (uploadSessionId) {
      filter.uploadSessionId = uploadSessionId;
    }


    // ----------------------------------------------------------
    // TAG
    // ----------------------------------------------------------

    if (tags) {
      filter.tags = {
        $in: tags
          .split(",")
          .map((tag) => tag.trim().toLowerCase()),
      };
    }


    // ----------------------------------------------------------
    // SEARCH
    // ----------------------------------------------------------

    if (search?.trim()) {

      const searchRegex = new RegExp(
        escapeSearch(search),
        "i"
      );

      filter.$or = [
        { name: searchRegex },
        { originalName: searchRegex },
        { alt: searchRegex },
        { title: searchRegex },
        { description: searchRegex },
        { tags: searchRegex },
      ];
    }


    const skip =
      (pageNumber - 1) * limitNumber;


    const sort = {
      [(["createdAt", "name", "size"].includes(sortBy) ? sortBy : "createdAt")]: sortOrder === "asc" ? 1 : -1,
    };


    const [
      media,
      total,
    ] = await Promise.all([

      Media.find(filter)
        .sort(sort)
        .skip(skip)
        .limit(limitNumber)
        .lean(),

      Media.countDocuments(filter),

    ]);


    return sendResponse(
      res,
      HTTP_STATUS_CODES.OK,
      "Media fetched successfully",
      {
        media,
        pagination: {
          page: pageNumber,
          limit: limitNumber,
          total,
          totalPages: Math.ceil(
            total / limitNumber
          ),
        },
      }
    );

  } catch (error) {

    console.error("Get Media Error:", error);

    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};


// ============================================================
// GET SINGLE MEDIA
// ============================================================

export const getSingleMedia = async (req, res) => {
  try {

    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendError(
        res,
        HTTP_STATUS_CODES.BAD_REQUEST,
        "Invalid media ID"
      );
    }


    const media = await Media.findOne({
      _id: id,
      isActive: true,
    }).lean();


    if (!media) {
      return sendError(
        res,
        HTTP_STATUS_CODES.NOT_FOUND,
        "Media not found"
      );
    }


    return sendResponse(
      res,
      HTTP_STATUS_CODES.OK,
      "Media fetched successfully",
      media
    );

  } catch (error) {

    console.error(
      "Get Single Media Error:",
      error
    );

    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};

// ============================================================
// SCAN MEDIA USAGE ACROSS ALL COLLECTIONS
// ============================================================

const mediaReferences = [
  [Package, ['heroImage.mediaId', 'gallery.mediaId', 'seo.ogImage']],
  [Hotel, ['heroImage.mediaId', 'gallery.mediaId', 'roomTypes.images.mediaId', 'seo.ogImage']],
  [Vehicle, ['heroImage.mediaId', 'gallery.mediaId']],
  [Activity, ['heroImage.mediaId', 'gallery.mediaId']],
  [Attraction, ['heroImage.mediaId', 'gallery.mediaId']],
  [Country, ['heroImage', 'gallery.mediaId']],
  [State, ['heroImage.mediaId', 'gallery.mediaId']],
  [City, ['heroImage.mediaId', 'gallery.mediaId']],
  [Hero, ['slides.image.mediaId', 'slides.thumbnail.mediaId', 'showcase.image.mediaId', 'trustCard.avatars.mediaId']],
  [Review, ['images.mediaId']],
  [AboutUs, ['hero.image.mediaId', 'introduction.image.mediaId', 'introduction.sideImages.mediaId', 'story.mainImage.mediaId', 'story.sideImages.mediaId', 'offices.items.image.mediaId', 'cta.image.mediaId', 'hero.image.url', 'introduction.image.url', 'introduction.sideImages.url', 'story.mainImage.url', 'story.sideImages.url', 'offices.items.image.url', 'cta.image.url']],
];
export const findMediaUsages = async (mediaIds) => {
  const ids = mediaIds.filter(id => mongoose.isValidObjectId(id));
  const assets = await Media.find({ _id: { $in: ids } }).select('secureUrl').lean();
  const urls = assets.map(a => a.secureUrl).filter(Boolean);
  const usages = [];
  for (const [Model, paths] of mediaReferences) {
    const query = { $or: paths.map(path => ({ [path]: { $in: path.endsWith('.url') || (Model === Package && path === 'seo.ogImage') ? urls : ids } })) };
    const records = await Model.find(query).select('name title').lean();
    usages.push(...records.map(r => ({ entityType: Model.modelName, entityId: r._id, entityTitle: r.title || r.name || Model.modelName })));
  }
  return { totalUsages: usages.length, usages };
};

export const checkMediaUsage = async (req, res) => {
  try {
    const rawIds = req.body?.ids || req.body?.mediaIds || (req.query?.id ? [req.query.id] : []);
    const ids = Array.isArray(rawIds) ? rawIds : [rawIds];
    const validIds = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));

    if (!validIds.length) {
      return sendResponse(res, HTTP_STATUS_CODES.OK, "No valid media IDs to check", {
        totalUsages: 0,
        usages: [],
      });
    }

    const usageData = await findMediaUsages(validIds);
    return sendResponse(res, HTTP_STATUS_CODES.OK, "Media usages checked successfully", usageData);
  } catch (error) {
    console.error("Check Media Usage Error:", error);
    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};

// ============================================================
// DELETE SINGLE MEDIA (With Cascade Cleanup & Cloudinary Deletion)
// ============================================================

async function archiveMedia(ids, res) {
  if (!ids.length || ids.length > 100 || ids.some(id => !mongoose.isValidObjectId(id))) return sendError(res, 400, 'Supply 1–100 valid media IDs');
  const usage = await findMediaUsages(ids);
  if (usage.totalUsages) return res.status(409).json({ message: 'Media is still referenced. Remove its uses before archiving.', data: usage });
  // Keep provider assets and links intact. No remote purge is exposed through this API.
  const result = await Media.updateMany({ _id: { $in: ids }, isActive: true }, { $set: { isActive: false, deletedAt: new Date() } });
  return res.json({ message: 'Media archived; assets remain recoverable', data: { deletedCount: result.modifiedCount } });
}
export const deleteMedia = async (req, res, next) => {
  try { return await archiveMedia([req.params.id], res); } catch (err) { next(err); }
};
export const bulkDeleteMedia = async (req, res, next) => {
  try { const ids = req.body?.ids || req.body?.mediaIds || []; if (!Array.isArray(ids)) return sendError(res, 400, 'ids must be an array'); return await archiveMedia(ids, res); } catch (err) { next(err); }
};

export const downloadMediaZip = async (req, res) => {
  try {
    const rawIds = req.body?.ids || req.body?.mediaIds || (req.query?.ids ? req.query.ids.split(",") : []);
    const isAll = req.body?.all === true || req.query?.all === "true";

    let mediaItems = [];
    if (isAll) {
      mediaItems = await Media.find({ isActive: true }).sort({ createdAt: -1 }).limit(101).lean();
    } else {
      const validIds = (Array.isArray(rawIds) ? rawIds : [rawIds]).filter((id) =>
        mongoose.Types.ObjectId.isValid(id)
      );
      if (!validIds.length) {
        return sendError(res, HTTP_STATUS_CODES.BAD_REQUEST, "Please specify media IDs or select all=true");
      }
      mediaItems = await Media.find({ _id: { $in: validIds }, isActive: true }).lean();
    }

    if (!mediaItems.length) {
      return sendError(res, HTTP_STATUS_CODES.NOT_FOUND, "No media files found to download");
    }

    // Download media buffers
    if (mediaItems.length > 100) return sendError(res, 400, "Export at most 100 assets per archive");
    const files = await fetchMediaBuffers(mediaItems);
    if (!files.length) {
      return sendError(res, HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR, "Could not retrieve media assets for download");
    }

    const zipBuffer = buildZipBuffer(files);
    const filename = isAll
      ? `full-media-library-${Date.now()}.zip`
      : `selected-media-${files.length}-files-${Date.now()}.zip`;

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", zipBuffer.length);

    return res.end(zipBuffer);
  } catch (error) {
    console.error("Download Media Zip Error:", error);
    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      "Failed to package media zip archive"
    );
  }
};



// ============================================================
// RESTORE MEDIA
// ============================================================

export const restoreMedia = async (req, res) => {
  try {

    const { id } = req.params;


    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendError(
        res,
        HTTP_STATUS_CODES.BAD_REQUEST,
        "Invalid media ID"
      );
    }


    const media = await Media.findOne({
      _id: id,
      isActive: false,
    });


    if (!media) {
      return sendError(
        res,
        HTTP_STATUS_CODES.NOT_FOUND,
        "Media not found"
      );
    }


    await verifyAsset(media);
    media.isActive = true;
    media.deletedAt = null;

    await media.save();


    return sendResponse(
      res,
      HTTP_STATUS_CODES.OK,
      "Media restored successfully",
      media
    );

  } catch (error) {

    console.error(
      "Restore Media Error:",
      error
    );

    return sendError(
      res,
      HTTP_STATUS_CODES.INTERNAL_SERVER_ERROR,
      RESPONSE_MESSAGES.COMMON.INTERNAL_SERVER_ERROR
    );
  }
};