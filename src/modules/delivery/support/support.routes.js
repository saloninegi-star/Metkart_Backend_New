const express = require("express");
const supportController = require("./support.controller");
const { createTicketSchema } = require("./support.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const idempotencyMiddleware = require("../middleware/idempotency.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.get("/topics", riderAuth, generalRateLimiter, supportController.getSupportTopics);
router.post(
  "/tickets",
  riderAuth,
  generalRateLimiter,
  idempotencyMiddleware(),
  validate({ body: createTicketSchema }),
  supportController.postSupportTicket
);

module.exports = router;
