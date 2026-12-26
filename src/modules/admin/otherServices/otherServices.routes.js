const express = require("express");
const router = express.Router();
const otherServicesController = require("./otherServices.controller");
const upload = require("../../../middleware/cloudinaryUpload");
const { verifyAdmin } = require("../../../middleware/adminAuth.middleware");

const uploadServiceIcon = upload.fields([
  { name: "icon", maxCount: 1 },
  { name: "image", maxCount: 1 },
]);

// GET all other services (public/admin read)
router.get("/", otherServicesController.getAllOtherServices);

// GET single other service by ID (public/admin read)
router.get("/:id", otherServicesController.getOtherServiceById);

// CREATE other service (Admin token required)
router.post(
  "/",
  verifyAdmin,
  uploadServiceIcon,
  otherServicesController.createOtherService
);

// UPDATE other service by ID (Admin token required)
router.put(
  "/:id",
  verifyAdmin,
  uploadServiceIcon,
  otherServicesController.updateOtherService
);

// DELETE other service by ID (Admin token required)
router.delete("/:id", verifyAdmin, otherServicesController.deleteOtherService);

module.exports = router;
