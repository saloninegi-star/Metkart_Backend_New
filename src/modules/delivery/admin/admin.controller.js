const adminService = require("./admin.service");

async function getRiders(req, res, next) {
  try {
    const { status, q, page, limit } = req.query;
    const result = await adminService.listRiders({ status, q, page, limit });
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getRiderById(req, res, next) {
  try {
    const { riderId } = req.params;
    const result = await adminService.getRiderDetail(req.admin.id, riderId);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function postRiderReview(req, res, next) {
  try {
    const { riderId } = req.params;
    const result = await adminService.reviewRider(req.admin.id, riderId, req.body);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function createScrapPickup(req, res, next) {
  try {
    const result = await adminService.createScrapPickup(req.admin.id, req.body);
    return res.status(201).json({
      success: true,
      message: "Scrap pickup created successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getScrapPickups(req, res, next) {
  try {
    const result = await adminService.listScrapPickups(req.query);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getScrapPickupById(req, res, next) {
  try {
    const result = await adminService.getScrapPickupById(req.params.pickupId);
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function deleteScrapPickup(req, res, next) {
  try {
    await adminService.deleteScrapPickup(req.admin.id, req.params.pickupId);
    return res.status(200).json({
      success: true,
      message: "Scrap pickup deleted successfully",
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getRiders,
  getRiderById,
  postRiderReview,
  createScrapPickup,
  getScrapPickups,
  getScrapPickupById,
  deleteScrapPickup,
};
