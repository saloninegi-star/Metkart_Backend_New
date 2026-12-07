const express = require("express");
const authenticateUser = require("../food/dinning/dining.middleware");
const { getNearbyMechanics } = require("./mechanics.controller");

function createUserMechanicsRoutes(config = {}) {
  const router = express.Router();
  const requireUser = authenticateUser(config.jwtSecret);

  // Fetch nearby mechanic vendors for the authenticated user within selected range
  router.get("/nearby", requireUser, getNearbyMechanics);

  return router;
}

module.exports = createUserMechanicsRoutes;
