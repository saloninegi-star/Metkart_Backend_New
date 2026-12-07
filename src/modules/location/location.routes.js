const express = require("express");
const authenticateUserOrVendor = require("../../middleware/userOrVendorAuth.middleware");
const { validateLocationPayload } = require("./location.validation");
const { updateLocation } = require("./location.controller");

function createLocationRoutes(config = {}) {
  const router = express.Router();
  const requireUserOrVendor = authenticateUserOrVendor(config.jwtSecret);

  // Common endpoint to add or update authenticated User or Vendor location
  router.put("/", requireUserOrVendor, validateLocationPayload, updateLocation);
  router.patch("/", requireUserOrVendor, validateLocationPayload, updateLocation);

  return router;
}

module.exports = createLocationRoutes;
