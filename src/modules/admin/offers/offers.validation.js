const { z } = require("zod");

const createOfferSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(120),
    description: z.string().trim().max(500).optional().default(""),
    discountType: z.enum(["PERCENT", "FLAT"]),
    discountValue: z.coerce.number().finite().min(0),
    minOrderAmount: z.coerce.number().finite().min(0).optional().default(0),
    maxDiscountAmount: z.coerce.number().finite().min(0).nullable().optional(),
    code: z
      .string()
      .trim()
      .min(3)
      .max(20)
      .regex(/^[A-Za-z0-9_-]+$/, "Only letters, numbers, - and _ allowed")
      .optional(),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    isActive: z.boolean().optional().default(true),
  })
  .strict()
  .refine((o) => o.endDate > o.startDate, {
    message: "endDate must be after startDate",
    path: ["endDate"],
  })
  .refine((o) => o.discountType !== "PERCENT" || o.discountValue <= 100, {
    message: "Percent discount cannot be more than 100",
    path: ["discountValue"],
  });

module.exports = { createOfferSchema };