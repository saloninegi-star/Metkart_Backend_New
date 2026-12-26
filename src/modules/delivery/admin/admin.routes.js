const express = require("express");
const { z } = require("zod");
const adminController = require("./admin.controller");
const earningController = require("./earning.controller");
const adminAuth = require("../middleware/adminAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { adminReviewSchema } = require("../onboarding/onboarding.validation");

const router = express.Router();

const listRidersQuerySchema = z
  .object({
    status: z
      .enum(["IN_PROGRESS", "PENDING_REVIEW", "CHANGES_REQUESTED", "APPROVED", "REJECTED"])
      .optional(),
    q: z.string().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .strict();

const riderIdParamSchema = z
  .object({
    riderId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Must be a valid 24-character ObjectId"),
  })
  .strict();

const createRiderEarningSchema = z
  .object({
    orderId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Must be a valid 24-character ObjectId"),
    distanceKm: z.coerce.number().finite().min(0),
  })
  .strict();

const updateRiderEarningSettingsSchema = z
  .object({
    baseFare: z.number().finite().min(0).optional(),
    perKmRate: z.number().finite().min(0).optional(),
  })
  .strict()
  .refine((settings) => Object.keys(settings).length > 0, {
    message: "At least one earning setting must be provided",
  });

const scrapPickupIdParamSchema = z
  .object({
    pickupId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Must be a valid 24-character ObjectId"),
  })
  .strict();

const listScrapPickupsQuerySchema = z
  .object({
    status: z
      .enum([
        "OFFERED",
        "PASSED",
        "EXPIRED",
        "ROUTING_TO_STORE",
        "AT_PICKUP",
        "ROUTING_TO_CUSTOMER",
        "AT_CUSTOMER",
        "COMPLETED",
        "CANCELLED",
        "FAILED_DELIVERY",
      ])
      .optional(),
    q: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .strict();

const createScrapPickupSchema = z
  .object({
    orderCode: z.string().trim().min(1).max(40).optional(),
    customerName: z.string().trim().min(1).max(120),
    customerAddress: z.string().trim().min(1).max(500),
    customerLat: z.coerce.number().finite().min(-90).max(90).optional(),
    customerLng: z.coerce.number().finite().min(-180).max(180).optional(),
    customerPhone: z.string().trim().max(30).optional(),
    deliveryInstruction: z.string().trim().max(500).optional(),
    weightKg: z.coerce.number().finite().min(0).optional(),
    basePay: z.coerce.number().finite().min(0).optional().default(0),
    estEarnings: z.coerce.number().finite().min(0).optional(),
    distanceKm: z.coerce.number().finite().min(0).optional().default(0),
    estMinutes: z.coerce.number().finite().min(0).optional().default(0),
    expiresAt: z.coerce.date(),
  })
  .strict()
  .refine((data) => data.expiresAt.getTime() > Date.now(), {
    message: "expiresAt must be in the future",
    path: ["expiresAt"],
  });

router.get("/riders", adminAuth, validate({ query: listRidersQuerySchema }), adminController.getRiders);

router.get(
  "/riders/:riderId",
  adminAuth,
  validate({ params: riderIdParamSchema }),
  adminController.getRiderById
);

router.patch(
  "/riders/:riderId/review",
  adminAuth,
  validate({ params: riderIdParamSchema, body: adminReviewSchema }),
  adminController.postRiderReview
);

router.patch(
  "/earnings/settings",
  adminAuth,
  validate({ body: updateRiderEarningSettingsSchema }),
  earningController.updateRiderEarningSettings
);

router.post(
  "/riders/:riderId/earnings",
  adminAuth,
  validate({ params: riderIdParamSchema, body: createRiderEarningSchema }),
  earningController.createRiderEarning
);

router.post(
  "/scrap-pickups",
  adminAuth,
  validate({ body: createScrapPickupSchema }),
  adminController.createScrapPickup
);

router.get(
  "/scrap-pickups",
  adminAuth,
  validate({ query: listScrapPickupsQuerySchema }),
  adminController.getScrapPickups
);

router.get(
  "/scrap-pickups/:pickupId",
  adminAuth,
  validate({ params: scrapPickupIdParamSchema }),
  adminController.getScrapPickupById
);

router.delete(
  "/scrap-pickups/:pickupId",
  adminAuth,
  validate({ params: scrapPickupIdParamSchema }),
  adminController.deleteScrapPickup
);

module.exports = router;
