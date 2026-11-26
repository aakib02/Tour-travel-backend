import trackImport from "../../middleware/importJob.js";
import catalogAccess from "../../middleware/catalogAccess.js";
import express from "express";

import authMiddleware from "../../middleware/authMiddleware.js";
import adminMiddleware from "../../middleware/adminMiddleware.js";
import upload from "../../middleware/uploadMiddleware.js";

import {
  createActivity,
  getActivities,
  updateActivity,
  deleteActivity,
} from "../../controllers/activity/index.js";

import {
  downloadActivityTemplate,
  bulkUploadActivitiesFromExcel,
} from "../../controllers/activity/excelUpload.js";


const router = express.Router();
router.use(catalogAccess);


// ================================================================
// EXCEL / CSV TEMPLATE & BULK UPLOAD
// ================================================================

router.get(
  "/template/excel",
  downloadActivityTemplate
);

router.get(
  "/template",
  downloadActivityTemplate
);

router.post(
  "/bulk-upload",
  authMiddleware,
  adminMiddleware,
  upload.single("file"),
  trackImport,
  bulkUploadActivitiesFromExcel
);


// ================================================================
// CREATE
// ================================================================

router.post(
  "/create",
  authMiddleware,
  adminMiddleware,
  createActivity
);


// ================================================================
// GET ALL / SINGLE
// ================================================================

router.get(
  "/get",
  getActivities
);

router.get(
  "/get/:id",
  getActivities
);

router.get(
  "/:id",
  getActivities
);


// ================================================================
// UPDATE
// ================================================================

router.put(
  "/update/:id",
  authMiddleware,
  adminMiddleware,
  updateActivity
);


// ================================================================
// DELETE
// ================================================================

router.delete(
  "/delete/:id",
  authMiddleware,
  adminMiddleware,
  deleteActivity
);


export default router;