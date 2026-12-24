const express = require("express");
const offersController = require("./offers.controller");
const { verifyAdmin: adminAuth } = require("../../../middleware/adminAuth.middleware");

const router = express.Router();

router.post("/", adminAuth, offersController.createOffer);

module.exports = router;