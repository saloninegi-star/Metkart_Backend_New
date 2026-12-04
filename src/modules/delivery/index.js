const express = require("express");
const authRoutes = require("./auth/auth.routes");
const onboardingRoutes = require("./onboarding/onboarding.routes");
const uploadsRoutes = require("./uploads/uploads.routes");
const zonesRoutes = require("./zones/zones.routes");
const ifscRoutes = require("./ifsc/ifsc.routes");
const adminRoutes = require("./admin/admin.routes");
const profileRoutes = require("./profile/profile.routes");
const notificationsRoutes = require("./notifications/notifications.routes");
const supportRoutes = require("./support/support.routes");
const dashboardRoutes = require("./dashboard/dashboard.routes");
const dispatchRoutes = require("./dispatch/dispatch.routes");
const walletRoutes = require("./wallet/wallet.routes");

const requestIdMiddleware = require("./middleware/requestId.middleware");
const noSqlSanitizer = require("./middleware/noSqlSanitizer.middleware");
const deliveryErrorHandler = require("./middleware/errorHandler.middleware");

function createDeliveryModule() {
  const router = express.Router();

  // Middleware pipeline for the delivery / rider module
  router.use(requestIdMiddleware);
  router.use(noSqlSanitizer);

  // Mount sub-modules
  router.use("/auth", authRoutes);
  router.use("/onboarding", onboardingRoutes);
  router.use("/uploads", uploadsRoutes);
  router.use("/zones", zonesRoutes);
  router.use("/ifsc", ifscRoutes);
  router.use("/admin", adminRoutes);
  router.use("/profile", profileRoutes);
  router.use("/notifications", notificationsRoutes);
  router.use("/support", supportRoutes);
  router.use("/", dashboardRoutes);
  router.use("/", dispatchRoutes);
  router.use("/", walletRoutes);

  // Module-level error handler
  router.use(deliveryErrorHandler);

  return router;
}

module.exports = {
  createDeliveryModule,
  authRoutes,
  onboardingRoutes,
  uploadsRoutes,
  zonesRoutes,
  ifscRoutes,
  adminRoutes,
  profileRoutes,
  notificationsRoutes,
  supportRoutes,
  dashboardRoutes,
  dispatchRoutes,
  walletRoutes,
  requestIdMiddleware,
  noSqlSanitizer,
  deliveryErrorHandler,
};
