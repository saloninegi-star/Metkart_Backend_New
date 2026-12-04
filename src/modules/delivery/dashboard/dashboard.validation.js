const { z } = require("zod");

const dutyStatusSchema = z
  .object({
    isOnline: z.boolean(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict();

const locationUpdateSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

const demandMapQuerySchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
  })
  .strict();

module.exports = {
  dutyStatusSchema,
  locationUpdateSchema,
  demandMapQuerySchema,
};
