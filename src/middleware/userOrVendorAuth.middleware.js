const jwt = require("jsonwebtoken");
const authenticateVendor = require("./vendorAuth.middleware");
const authenticateUser = require("../modules/user/food/dinning/dining.middleware");
const ApiError = require("../utils/ApiError");

/**
 * Reuses existing User and Vendor authentication middlewares without duplicating JWT/DB logic.
 * Automatically identifies whether the Bearer token belongs to a User or Vendor.
 */
function authenticateUserOrVendor(
  jwtSecret = process.env.JWT_SECRET || "your_metkart_jwt_secret_key"
) {
  const requireUser = authenticateUser(jwtSecret);
  const requireVendor = authenticateVendor(jwtSecret);

  return (req, res, next) => {
    const authorization = req.get("authorization");
    const [scheme, token] = authorization ? authorization.split(" ") : [];

    if (scheme !== "Bearer" || !token) {
      return next(new ApiError(401, "Authentication token required"));
    }

    const decoded = jwt.decode(token);

    if (decoded?.role === "vendor") {
      return requireVendor(req, res, (err) => {
        if (err) return next(err);
        req.authRole = "vendor";
        req.authEntity = req.vendor;
        return next();
      });
    }

    if (decoded?.role === "user") {
      return requireUser(req, res, (err) => {
        if (err) return next(err);
        if (req.user?.deletedAt) {
          return next(new ApiError(403, "User profile has been deleted"));
        }
        if (req.user?.status === "blocked") {
          return next(new ApiError(403, "User account is blocked"));
        }
        req.authRole = "user";
        req.authEntity = req.user;
        return next();
      });
    }

    // Verify malformed/tampered/other-role token via existing user auth middleware
    return requireUser(req, res, next);
  };
}

module.exports = authenticateUserOrVendor;
