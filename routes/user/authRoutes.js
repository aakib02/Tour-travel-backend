import auth from "../../middleware/authMiddleware.js";
import admin from "../../middleware/adminMiddleware.js";
import express from "express";
import {adminLogin, currentSession, logout} from "../../controllers/User/authController.js";

const router = express.Router();


// ================================================================
// ADMIN AUTH ROUTES
// ================================================================

router.post("/login",adminLogin);


router.get("/me", auth, admin, currentSession);
router.post("/logout", auth, admin, logout);
export default router;