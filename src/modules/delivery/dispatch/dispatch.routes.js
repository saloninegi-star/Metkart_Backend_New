const express = require("express");
const dispatchController = require("./dispatch.controller");
const {
  orderIdParamSchema,
  listOffersQuerySchema,
  orderHistoryQuerySchema,
  coordsOptionalBodySchema,
  cancelTripSchema,
  pickupChecklistSchema,
  verifyPinSchema,
  confirmPickupSchema,
  reportPickupIssueSchema,
  contactPartySchema,
  verifyDeliveryPinSchema,
  deliveryProofSchema,
  deliveryIssueSchema,
  rateCustomerSchema,
} = require("./dispatch.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const approvedRiderAuth = require("../middleware/approvedRiderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const idempotencyMiddleware = require("../middleware/idempotency.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

// Signed webhook (authenticated by HMAC signature rather than rider JWT)
router.post("/webhooks/pod-payment", dispatchController.postPodWebhook);

// Offer Feed & Accept / Pass
router.get(
  "/offers",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ query: listOffersQuerySchema }),
  dispatchController.getOffers
);

router.post(
  "/offers/:orderId/accept",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  idempotencyMiddleware(),
  validate({ params: orderIdParamSchema }),
  dispatchController.postAcceptOffer
);

router.post(
  "/offers/:orderId/reject",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema }),
  dispatchController.postRejectOffer
);

// Orders Read & History (static paths before :orderId)
router.get(
  "/orders/active",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  dispatchController.getActiveOrder
);

router.get(
  "/orders/history",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ query: orderHistoryQuerySchema }),
  dispatchController.getOrderHistory
);

router.get(
  "/orders/:orderId",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema }),
  dispatchController.getOrderById
);

// Pickup & Store Verification
router.post(
  "/orders/:orderId/arrive-pickup",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: coordsOptionalBodySchema }),
  dispatchController.postArrivePickup
);

router.post(
  "/orders/:orderId/cancel",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: cancelTripSchema }),
  dispatchController.postCancelTrip
);

router.patch(
  "/orders/:orderId/pickup-checklist",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: pickupChecklistSchema }),
  dispatchController.patchPickupChecklist
);

router.post(
  "/orders/:orderId/verify-pickup-code",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: verifyPinSchema }),
  dispatchController.postVerifyPickupCode
);

router.post(
  "/orders/:orderId/confirm-pickup",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  idempotencyMiddleware(),
  validate({ params: orderIdParamSchema, body: confirmPickupSchema }),
  dispatchController.postConfirmPickup
);

router.post(
  "/orders/:orderId/report-issue",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: reportPickupIssueSchema }),
  dispatchController.postReportIssue
);

router.post(
  "/orders/:orderId/contact",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: contactPartySchema }),
  dispatchController.postContact
);

// Customer Delivery, POD QR, Dual Photo Proof & Rating
router.post(
  "/orders/:orderId/arrive-customer",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: coordsOptionalBodySchema }),
  dispatchController.postArriveCustomer
);

router.post(
  "/orders/:orderId/payment/pod-qr",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema }),
  dispatchController.postPodQr
);

router.get(
  "/orders/:orderId/payment/status",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema }),
  dispatchController.getPodStatus
);

router.post(
  "/orders/:orderId/verify-delivery-pin",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: verifyDeliveryPinSchema }),
  dispatchController.postVerifyDeliveryPin
);

router.post(
  "/orders/:orderId/delivery-proof",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  idempotencyMiddleware(),
  validate({ params: orderIdParamSchema, body: deliveryProofSchema }),
  dispatchController.postDeliveryProof
);

router.post(
  "/orders/:orderId/delivery-issue",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: deliveryIssueSchema }),
  dispatchController.postDeliveryIssue
);

router.post(
  "/orders/:orderId/rate-customer",
  riderAuth,
  approvedRiderAuth,
  generalRateLimiter,
  validate({ params: orderIdParamSchema, body: rateCustomerSchema }),
  dispatchController.postRateCustomer
);

module.exports = router;
