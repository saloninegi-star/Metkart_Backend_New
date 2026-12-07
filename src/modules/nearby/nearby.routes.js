const express = require("express");
const { getNearbyRanges } = require("./nearby.controller");

const router = express.Router();

// Get available nearby search range options
router.get("/ranges", getNearbyRanges);

module.exports = router;
