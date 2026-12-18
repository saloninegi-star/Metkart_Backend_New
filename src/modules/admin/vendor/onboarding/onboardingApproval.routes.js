const express = require("express");
const { verifyAdmin } = require("../../../../middleware/adminAuth.middleware");
const controller = require("./onboardingApproval.controller");

const router = express.Router();

router.get("/", verifyAdmin, controller.getAllOnboarding);
router.patch("/:vendorId/status", verifyAdmin, controller.setOnboardingStatus);
router.put("/:vendorId", verifyAdmin, controller.updateVendor);
router.delete("/:vendorId", verifyAdmin, controller.deleteVendor);
router.patch("/:vendorId/kyc", verifyAdmin, controller.updateKycDocumentStatus);
module.exports = router;
