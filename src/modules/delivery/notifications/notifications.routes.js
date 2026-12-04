const express = require("express");
const notificationsController = require("./notifications.controller");
const {
  listNotificationsQuerySchema,
  notificationParamSchema,
} = require("./notifications.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.get(
  "/",
  riderAuth,
  generalRateLimiter,
  validate({ query: listNotificationsQuerySchema }),
  notificationsController.getNotifications
);

router.patch("/read-all", riderAuth, generalRateLimiter, notificationsController.patchReadAll);

router.patch(
  "/:notificationId/read",
  riderAuth,
  generalRateLimiter,
  validate({ params: notificationParamSchema }),
  notificationsController.patchReadNotification
);

module.exports = router;
