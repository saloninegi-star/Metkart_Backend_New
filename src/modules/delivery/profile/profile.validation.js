const { z } = require("zod");

const phoneRegex = /^[6-9][0-9]{9}$/;
const objectIdRegex = /^[0-9a-fA-F]{24}$/;

const updateProfileSchema = z
  .object({
    phone: z.string().regex(phoneRegex, "Phone must be a valid 10-digit Indian mobile number starting with 6-9").optional(),
    avatarFileId: z.string().regex(objectIdRegex, "avatarFileId must be a valid ObjectId").optional(),
    address: z
      .object({
        houseNo: z.string().trim().min(1).max(120),
        areaStreet: z.string().trim().min(1).max(200),
        pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Invalid 6-digit Indian pincode"),
        townCity: z.string().trim().min(1).max(80),
        state: z.string().trim().min(1).max(80),
      })
      .strict()
      .optional(),
    appPreferences: z
      .object({
        pushNotificationsEnabled: z.boolean().optional(),
        language: z.enum(["en", "hi", "te"]).optional(),
        allowAudioAlerts: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.phone !== undefined ||
      val.avatarFileId !== undefined ||
      val.address !== undefined ||
      val.appPreferences !== undefined,
    { message: "At least one updatable profile field is required" }
  );

module.exports = {
  updateProfileSchema,
};
