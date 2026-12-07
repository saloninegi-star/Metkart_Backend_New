const nearbyRangesConfig = require("../../config/nearbyRanges");

/**
 * @desc    Get available nearby search range options for dropdown selection
 * @route   GET /api/nearby/ranges
 */
const getNearbyRanges = (req, res) => {
  try {
    const ranges = nearbyRangesConfig.NEARBY_RANGES.map((range) => ({ ...range }));

    return res.status(200).json({
      success: true,
      count: ranges.length,
      data: ranges,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error?.message || "Failed to load nearby range options",
    });
  }
};

module.exports = {
  getNearbyRanges,
  getRangeById: nearbyRangesConfig.getRangeById,
};
