const express = require("express");
const dashboardController = require("./dashboard.controller");
const {
  dutyStatusSchema,
  locationUpdateSchema,
  demandMapQuerySchema,
} = require("./dashboard.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const approvedRiderAuth = require("../middleware/approvedRiderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.get("/dashboard/welcome", riderAuth, generalRateLimiter, dashboardController.getWelcome);
router.post(
  "/dashboard/welcome-ack",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  dashboardController.postWelcomeAck
);

router.get(
  "/dashboard",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  dashboardController.getHomeDashboard
);

router.patch(
  "/duty-status",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ body: dutyStatusSchema }),
  dashboardController.patchDutyStatus
);

router.post(
  "/location",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ body: locationUpdateSchema }),
  dashboardController.postLocation
);

router.get(
  "/demand-map",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ query: demandMapQuerySchema }),
  dashboardController.getDemandMap
);

router.get(
  "/incentives",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  dashboardController.getIncentives
);

router.get("/events", riderAuth, approvedRiderAuth, dashboardController.streamEvents);

module.exports = router;
