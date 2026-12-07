const express = require("express");
const authenticateVendor = require("../../../middleware/vendorAuth.middleware");
const controller = require("./dashboard.controller");

const router = express.Router();
router.use(authenticateVendor());

router.get("/", controller.getDashboard);
router.get(["/status", "/availability"], controller.getAvailabilityStatus);
router.patch(["/status", "/availability"], controller.updateAvailabilityStatus);
router.put(["/status", "/availability"], controller.updateAvailabilityStatus);
router.get("/orders/:assignmentId/handover", controller.getOrderHandoverDetails);

module.exports = router;
