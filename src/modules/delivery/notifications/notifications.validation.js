const { z } = require("zod");

const listNotificationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    unreadOnly: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => v === "true"),
  })
  .strict();

const notificationParamSchema = z
  .object({
    notificationId: z.string().regex(/^[0-9a-fA-F]{24}$/, "notificationId must be a valid ObjectId"),
  })
  .strict();

module.exports = {
  listNotificationsQuerySchema,
  notificationParamSchema,
};
