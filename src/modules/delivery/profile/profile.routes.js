const express = require("express");
const profileController = require("./profile.controller");
const { updateProfileSchema } = require("./profile.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { generalRateLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.get("/", riderAuth, generalRateLimiter, profileController.getProfile);
router.patch(
  "/",
  riderAuth,
  generalRateLimiter,
  validate({ body: updateProfileSchema }),
  profileController.patchProfile
);

module.exports = router;
