import trackImport from "../../middleware/importJob.js";
import catalogAccess from "../../middleware/catalogAccess.js";
import express from "express";

import authMiddleware from "../../middleware/authMiddleware.js";
import adminMiddleware from "../../middleware/adminMiddleware.js";
import upload from "../../middleware/uploadMiddleware.js";

import {
  createPackage,
  getPackages,
  updatePackage,
  updatePackageStatus,
  deletePackage,
  hardDeletePackage,
} from "../../controllers/package/index.js";

import {
  downloadPackageTemplate,
  bulkUploadPackagesFromExcel,
} from "../../controllers/package/excelUpload.js";


const router = express.Router();
router.use(catalogAccess);
router.get("/slug/:slug", getPackages);


// ================================================================
// EXCEL / CSV TEMPLATE & BULK UPLOAD
// ================================================================

router.get(
  "/template/excel",
  downloadPackageTemplate
);

router.get(
  "/template",
  downloadPackageTemplate
);

router.post(
  "/bulk-upload",
  authMiddleware,
  adminMiddleware,
  upload.single("file"),
  trackImport,
  bulkUploadPackagesFromExcel
);


// ================================================================
// CREATE
// ================================================================

router.post(
  "/create",
  authMiddleware,
  adminMiddleware,
  createPackage
);


// ================================================================
// GET ALL / SINGLE
// ================================================================

router.get(
  "/get",
  getPackages
);

router.get(
  "/get/:id",
  getPackages
);

router.get(
  "/:id",
  getPackages
);


// ================================================================
// UPDATE
// ================================================================

router.put(
  "/update/:id",
  authMiddleware,
  adminMiddleware,
  updatePackage
);

router.put(
  "/:id",
  authMiddleware,
  adminMiddleware,
  updatePackage
);


// ================================================================
// UPDATE STATUS (ACTIVE / INACTIVE & STATUS)
// ================================================================

router.patch(
  "/:id/status",
  authMiddleware,
  adminMiddleware,
  updatePackageStatus
);

router.patch(
  "/status/:id",
  authMiddleware,
  adminMiddleware,
  updatePackageStatus
);


// ================================================================
// DELETE — SOFT DELETE
// ================================================================

router.delete(
  "/delete/:id",
  authMiddleware,
  adminMiddleware,
  deletePackage
);

router.delete(
  "/:id",
  authMiddleware,
  adminMiddleware,
  deletePackage
);


// ================================================================
// DELETE — HARD DELETE (PERMANENT)
// ================================================================

router.delete(
  "/hard-delete/:id",
  authMiddleware,
  adminMiddleware,
  hardDeletePackage
);

router.delete(
  "/:id/hard-delete",
  authMiddleware,
  adminMiddleware,
  hardDeletePackage
);


export default router;