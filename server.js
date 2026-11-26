import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import http from "http";
import dotenv from "dotenv";
import helmet from "helmet";
import { Server } from "socket.io";
// import { Redis } from "ioredis";
import { dbConnection } from "./config/database.js";
// import project from './routes/project/index.js';
import mongoose from "mongoose";
import { requestId, validateQuery, rateLimit, errorHandler } from "./middleware/requestLimits.js";
// import admin from "firebase-admin";

import adminAuthRoutes from "./routes/user/authRoutes.js";
import Country from "./routes/country/index.js";
import State from "./routes/state/index.js";
import City from "./routes/city/index.js";
import Attraction from "./routes/attraction/index.js";
import Activity from "./routes/activity/index.js";
import Vehicle from "./routes/vehicle/index.js";
import Hotel from "./routes/hotel/index.js";
import Enquiry from "./routes/enquiry/index.js";
import Package from "./routes/package/index.js";
import customizePackage from "./routes/customizePackage/index.js";
import Media from "./routes/media/index.js";
import Hero from "./routes/hero/index.js";
import AboutUs from "./routes/aboutUs/index.js";
import PageConfig from "./routes/pageConfig/index.js";
import Dashboard from "./routes/dashboard/index.js";


// Load environment variables
dotenv.config();

// 🔽 Express + HTTP server
const app = express();
const server = http.createServer(app);

// save


const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:3000",
  "https://tour-travel-backend-uk0s.onrender.com",
  "https://admin-indiabycaranddriver-eight.vercel.app",
  "https://indiabycaranddriver-umber.vercel.app",
  "https://indiabycaranddriver-9vjtffi8b-junaid-66e8.vercel.app",
  "https://indiabycaranddriver.com",
  "https://www.indiabycaranddriver.com",
  "https://tour-travel-woad-eight.vercel.app",
  "https://indiabycardriver.com",
  "http://indiabycardriver.com",
  "https://admin.indiabycardriver.com",
  "http://admin.indiabycardriver.com",
];

// 1. CORS Middleware (Runs before other middlewares and helmet)
app.use(
  cors({
    origin: function (origin, callback) {
      const cleanOrigin = origin ? origin.replace(/\/$/, "") : origin;
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes(cleanOrigin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "enabled",
      "X-Custom-Header",
      "Accept",
      "X-CSRF-Protection",
      "If-Match",
      "Idempotency-Key",
    ],
    credentials: true,
    preflightContinue: false,
    optionsSuccessStatus: 204,
  })
);

// 2. Security Headers
app.use(
  helmet({
    crossOriginResourcePolicy: false,
  })
);




app.use(requestId);
app.use(rateLimit({ limit: 300 }));
app.use(express.json({ limit: "1mb" }));
app.use(validateQuery);
app.use(cookieParser());
app.use(express.urlencoded({ extended: false, limit: "64kb", parameterLimit: 100 }));
app.use((req, res, next) => {
  if (req.cookies?.token && !req.headers.authorization && !["GET", "HEAD", "OPTIONS"].includes(req.method) && (req.get("X-CSRF-Protection") !== "1" || !allowedOrigins.includes(req.get("Origin")))) {
    return res.status(403).json({ message: "Invalid request origin" });
  }
  next();
});




// 🔽 Socket.IO setup
export const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      const cleanOrigin = origin ? origin.replace(/\/$/, "") : origin;
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes(cleanOrigin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    credentials: true,
  },
});

// Make io global (for services like createEvent)
global.io = io;

// 🔽 Socket Events
io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);



  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});



app.use("/api/user/auth/login", rateLimit({ limit: 10, windowMs: 15 * 60_000 }));
app.use(["/api/enquiry/create", "/api/customizePackage/create"], rateLimit({ limit: 5, windowMs: 15 * 60_000 }));
app.use("/api/user/auth",adminAuthRoutes);
app.use("/api/country",Country);
app.use("/api/state",State);
app.use("/api/city",City);
app.use("/api/attraction",Attraction);
app.use("/api/activity",Activity);
app.use("/api/vehicle",Vehicle);
app.use("/api/hotel",Hotel);
app.use("/api/enquiry",Enquiry);
app.use("/api/package",Package);
app.use("/api/customizePackage",customizePackage);
app.use("/api/media",Media);
app.use("/api/hero",Hero);
app.use("/api/about-us", AboutUs);
app.use("/api/page-config", PageConfig);
app.use("/api/dashboard", Dashboard);


app.get('/health/live', (req, res) => res.json({ status: 'ok' }));
app.get('/health/ready', (req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ ready: mongoose.connection.readyState === 1 }));
app.use(errorHandler);

const PORT = process.env.PORT || 6500;
async function start() {
  for (const name of ['MONGODB_URI', 'JWT_SECRET', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
    if (!process.env[name]) throw new Error(`Missing configuration: ${name}`);
  }
  await dbConnection();
  server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
}
async function shutdown() {
  const timer = setTimeout(() => process.exit(1), 10_000).unref();
  io.close();
  server.close(async () => { await mongoose.disconnect(); clearTimeout(timer); process.exit(0); });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
start().catch((error) => { console.error('Startup failed:', error.message); process.exitCode = 1; });
