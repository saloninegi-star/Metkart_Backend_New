const { z } = require("zod");

const createTicketSchema = z
  .object({
    assignmentId: z.string().regex(/^[0-9a-fA-F]{24}$/, "assignmentId must be a valid ObjectId").optional(),
    category: z.enum([
      "ORDER_ISSUE",
      "PAYOUT_WALLET",
      "INCENTIVE_BONUS",
      "APP_GPS",
      "VEHICLE_DOCUMENTS",
      "SAFETY_EMERGENCY",
      "OTHER",
    ]),
    subject: z.string().trim().min(3).max(160),
    description: z.string().trim().min(5).max(2000),
  })
  .strict();

module.exports = {
  createTicketSchema,
};
