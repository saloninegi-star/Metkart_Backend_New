const express = require("express");
const { verifyAdmin } = require("../../../../middleware/adminAuth.middleware");
const controller = require("./products.controller");

const router = express.Router();

router.get("/", verifyAdmin, controller.listProducts);

module.exports = router;