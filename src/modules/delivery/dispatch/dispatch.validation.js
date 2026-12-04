const { z } = require("zod");

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const fourDigitPinRegex = /^\d{4}$/;

const orderIdParamSchema = z
  .object({
    orderId: z.string().regex(objectIdRegex, "orderId must be a valid ObjectId"),
  })
  .strict();

const listOffersQuerySchema = z
  .object({
    category: z.enum(["ALL", "FOOD", "QUICK", "E_COM", "COURIER", "RETURN", "SCRAP"]).default("ALL"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const orderHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(["ALL", "ACTIVE", "COMPLETED", "CANCELLED", "FAILED_DELIVERY"]).default("ALL"),
  })
  .strict();

const coordsOptionalBodySchema = z
  .object({
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict();

const cancelTripSchema = z
  .object({
    reasonCode: z.enum([
      "VEHICLE_BREAKDOWN",
      "PERSONAL_EMERGENCY",
      "TOO_FAR",
      "EXCESSIVE_WAIT_TIME",
      "OTHER",
    ]),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

const pickupChecklistSchema = z
  .object({
    checkedItemIds: z.array(z.string().min(1)).default([]),
    allowSubstitutions: z.boolean().optional(),
  })
  .strict();

const verifyPinSchema = z
  .object({
    code: z.string().regex(fourDigitPinRegex, "Code must be a 4-digit numeric PIN"),
  })
  .strict();

const confirmPickupSchema = z
  .object({
    pickupPhotoFileId: z.string().regex(objectIdRegex, "pickupPhotoFileId must be a valid ObjectId"),
    allowSubstitutions: z.boolean().optional(),
  })
  .strict();

const reportPickupIssueSchema = z
  .object({
    issueType: z.enum([
      "ITEM_MISSING",
      "ITEM_DAMAGED",
      "PACKAGING_UNSEALED",
      "VENDOR_CLOSED",
      "VENDOR_DELAY",
      "OUT_OF_STOCK",
      "OTHER",
    ]),
    description: z.string().trim().min(3).max(500),
  })
  .strict();

const contactPartySchema = z
  .object({
    party: z.enum(["MERCHANT", "CUSTOMER"]),
  })
  .strict();

const verifyDeliveryPinSchema = z
  .object({
    pin: z.string().regex(fourDigitPinRegex, "Delivery PIN must be 4 digits").optional(),
    useSecurityDrop: z.boolean().optional().default(false),
  })
  .strict()
  .refine((v) => Boolean(v.pin) || v.useSecurityDrop === true, {
    message: "Either a 4-digit delivery PIN or security-drop verification is required",
  });

const deliveryProofSchema = z
  .object({
    itemPhotoFileId: z.string().regex(objectIdRegex, "itemPhotoFileId must be a valid ObjectId"),
    selfiePhotoFileId: z.string().regex(objectIdRegex, "selfiePhotoFileId must be a valid ObjectId"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict();

const deliveryIssueSchema = z
  .object({
    issueType: z.enum([
      "CUSTOMER_UNREACHABLE",
      "WRONG_ADDRESS",
      "PAYMENT_REFUSED",
      "SECURITY_DROP_ATTEMPT",
      "CANNOT_DELIVER",
      "OTHER",
    ]),
    description: z.string().trim().min(3).max(500),
    markFailed: z.boolean().optional().default(false),
  })
  .strict();

const rateCustomerSchema = z
  .object({
    stars: z.number().int().min(1).max(5),
    tags: z.array(z.enum(["POLITE", "ON_TIME", "EASY_TO_FIND", "RUDE"])).max(4).default([]),
    note: z.string().trim().max(500).optional(),
    goOnline: z.boolean().optional().default(true),
  })
  .strict();

module.exports = {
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
};
