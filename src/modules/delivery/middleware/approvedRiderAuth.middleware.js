const { RiderProfile } = require("../models");
const AppError = require("../lib/AppError");

/**
 * Composes base riderAuth with an active APPROVED onboarding gate so
 * shift, offer, trip, and payout APIs remain restricted to approved riders.
 */
async function approvedRiderAuth(req, res, next) {
  if (!req.rider?.id) {
    return next(new AppError("UNAUTHENTICATED", 401, "Authentication required"));
  }

  try {
    const profile = await RiderProfile.findOne({ userId: req.rider.id }).lean();
    if (!profile) {
      return next(new AppError("NOT_FOUND", 404, "Rider profile not found"));
    }

    if (profile.status !== "APPROVED") {
      return next(
        new AppError(
          "ONBOARDING_NOT_APPROVED",
          403,
          `Rider account is currently '${profile.status}'. Admin approval is required to access operations.`,
          { onboardingStatus: profile.status }
        )
      );
    }

    req.riderProfile = profile;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = approvedRiderAuth;
