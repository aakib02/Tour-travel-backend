import catalogAccess from "../../middleware/catalogAccess.js";
import express from "express";

import authMiddleware from "../../middleware/authMiddleware.js";
import adminMiddleware from "../../middleware/adminMiddleware.js";

import {
  createState,
  getStates,
  updateState,
  deleteState,
} from "../../controllers/state/index.js";

const router = express.Router();
router.use(catalogAccess);

// ============================================================
// STATE ROUTES
// ============================================================

router.post("/create",authMiddleware,adminMiddleware,createState);

router.get(
  "/get",
  getStates
);

router.put(
  "/update/:id",
  authMiddleware,
  adminMiddleware,
  updateState
);

router.delete(
  "/delete/:id",
  authMiddleware,
  adminMiddleware,
  deleteState
);

export default router;