const express = require("express");
const authenticateUser = require("./orders.middleware");
const authenticateVendor = require("../../../middleware/vendorAuth.middleware");
const { verifyAdmin } = require("../../../middleware/adminAuth.middleware");
const {
  createOrder,
  getOrdersByUserId,
  getAllOrders,
  getVendorOrders,
  respondToVendorOrder,
} = require("./orders.controller");

function createOrderRoutes(config) {
  const router = express.Router();

  // User Order creation
  router.post("/", authenticateUser(config.jwtSecret), createOrder);

  // Admin route (requires admin Bearer token)
  router.get("/all", verifyAdmin, getAllOrders);

  // User route by userId in params (does NOT require authentication)
  router.get("/:userId", getOrdersByUserId);

  return router;
}

function createVendorOrderRoutes(config) {
  const router = express.Router();
  const requireVendor = authenticateVendor(config.jwtSecret);

  // Authenticated vendor orders (vendorId comes from verified vendor Bearer token)
  router.get("/", requireVendor, getVendorOrders);

  // Vendor accepts or rejects a user order (requires vendor Bearer token, orderId, userId, action/status)
  router.patch("/:orderId/status", requireVendor, respondToVendorOrder);
  router.post("/decision", requireVendor, respondToVendorOrder);

  return router;
}

createOrderRoutes.createVendorOrderRoutes = createVendorOrderRoutes;

module.exports = createOrderRoutes;
