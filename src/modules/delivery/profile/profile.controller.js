const profileService = require("./profile.service");

async function getProfile(req, res, next) {
  try {
    const data = await profileService.getRiderProfile(req.rider.id);
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

async function patchProfile(req, res, next) {
  try {
    const data = await profileService.updateRiderProfile(req.rider.id, req.body);
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getProfile,
  patchProfile,
};
