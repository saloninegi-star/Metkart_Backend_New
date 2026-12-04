const express = require("express");
const walletController = require("./wallet.controller");
const {
  transactionsQuerySchema,
  instantPayoutSchema,
  payoutsHistoryQuerySchema,
  payoutParamSchema,
  payoutReceiptQuerySchema,
} = require("./wallet.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const approvedRiderAuth = require("../middleware/approvedRiderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const idempotencyMiddleware = require("../middleware/idempotency.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.get(
  "/earnings/transactions",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ query: transactionsQuerySchema }),
  walletController.getTransactions
);

router.post(
  "/payouts/instant",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  idempotencyMiddleware(),
  validate({ body: instantPayoutSchema }),
  walletController.postInstantPayout
);

router.get(
  "/payouts",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ query: payoutsHistoryQuerySchema }),
  walletController.getPayouts
);

router.get(
  "/payouts/:payoutId/receipt",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: payoutParamSchema, query: payoutReceiptQuerySchema }),
  walletController.getReceipt
);

module.exports = router;
