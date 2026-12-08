const express = require("express");
const authenticateUser = require("../orders/orders.middleware");
const authenticateVendor = require("../../../middleware/vendorAuth.middleware");
const {
  createComplaint,
  getUserComplaints,
  getUserComplaintById,
  getVendorComplaints,
  resolveVendorComplaint,
} = require("./complaints.controller");

function createUserComplaintRoutes(config = {}) {
  const router = express.Router();
  const requireUser = authenticateUser(config.jwtSecret);

  router.post("/", requireUser, createComplaint);
  router.get("/", requireUser, getUserComplaints);
  router.get("/:complaintId", requireUser, getUserComplaintById);

  return router;
}

function createVendorComplaintRoutes(config = {}) {
  const router = express.Router();
  const requireVendor = authenticateVendor(config.jwtSecret);

  router.get("/", requireVendor, getVendorComplaints);
  router.patch("/:complaintId/resolve", requireVendor, resolveVendorComplaint);
  router.patch("/:complaintId", requireVendor, resolveVendorComplaint);

  return router;
}

createUserComplaintRoutes.createVendorComplaintRoutes = createVendorComplaintRoutes;

module.exports = createUserComplaintRoutes;
