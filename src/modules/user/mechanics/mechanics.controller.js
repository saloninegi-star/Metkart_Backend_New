const asyncHandler = require("../../../utils/async-handler");
const { findNearbyMechanics } = require("./mechanics.service");

/**
 * @desc    Fetch registered mechanic vendors within the user's selected nearby distance range
 * @route   GET /api/user/mechanics/nearby
 */
const getNearbyMechanics = asyncHandler(async (req, res) => {
  const rangeInput =
    req.query?.rangeId ?? req.query?.range ?? req.user?.nearbyRangeId;

  const data = await findNearbyMechanics({
    user: req.user,
    rangeId: rangeInput,
    filter: req.query?.filter,
    sortBy: req.query?.sortBy,
    emergency: req.query?.emergency,
  });

  return res.status(200).json({
    success: true,
    message: "Nearby mechanics fetched successfully",
    data,
  });
});

module.exports = {
  getNearbyMechanics,
};
