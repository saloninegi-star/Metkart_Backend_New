const { z } = require("zod");

const transactionsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    type: z
      .enum([
        "ALL",
        "DELIVERY_EARNING",
        "PEAK_BONUS",
        "DAILY_TARGET_BONUS",
        "WELCOME_BONUS",
        "PAYOUT",
      ])
      .default("ALL"),
  })
  .strict();

const instantPayoutSchema = z
  .object({
    amount: z.number().positive().optional(),
    method: z.enum(["BANK", "UPI"]).optional().default("BANK"),
  })
  .strict();

const payoutsHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

const payoutParamSchema = z
  .object({
    payoutId: z.string().regex(/^[0-9a-fA-F]{24}$/, "payoutId must be a valid ObjectId"),
  })
  .strict();

const payoutReceiptQuerySchema = z
  .object({
    format: z.enum(["json", "text"]).optional().default("json"),
  })
  .strict();

module.exports = {
  transactionsQuerySchema,
  instantPayoutSchema,
  payoutsHistoryQuerySchema,
  payoutParamSchema,
  payoutReceiptQuerySchema,
};
