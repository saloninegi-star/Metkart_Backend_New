const express = require("express");
const authenticateUser = require("../orders/orders.middleware");
const authenticateVendor = require("../../../middleware/vendorAuth.middleware");
const { uploadReturnImages } = require("./return.upload.middleware");
const {
  createReturnRequest,
  getUserReturns,
  getUserReturnById,
  updateUserReturn,
  deleteUserReturn,
  getReturnImage,
  getVendorReturns,
  updateVendorReturnStatus,
} = require("./returns.controller");

function createUserReturnRoutes(config = {}) {
  const router = express.Router();
  const requireUser = authenticateUser(config.jwtSecret);

  router.get("/:returnId/images/:filename", getReturnImage);
  router.post("/", requireUser, uploadReturnImages, createReturnRequest);
  router.get("/", requireUser, getUserReturns);
  router.get("/:returnId", requireUser, getUserReturnById);
  router.put("/:returnId", requireUser, uploadReturnImages, updateUserReturn);
  router.patch("/:returnId", requireUser, uploadReturnImages, updateUserReturn);
  router.delete("/:returnId", requireUser, deleteUserReturn);

  return router;
}

function createVendorReturnRoutes(config = {}) {
  const router = express.Router();
  const requireVendor = authenticateVendor(config.jwtSecret);

  router.get("/", requireVendor, getVendorReturns);
  router.patch("/:returnId/status", requireVendor, updateVendorReturnStatus);

  return router;
}

createUserReturnRoutes.createVendorReturnRoutes = createVendorReturnRoutes;

module.exports = createUserReturnRoutes;
