const express = require("express");
const authController = require("./auth.controller");
const {
  registerSchema,
  verifyOtpSchema,
  resendOtpSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  loginSchema,
  refreshSchema,
  logoutSchema,
} = require("./auth.validation");
const riderAuth = require("../middleware/riderAuth.middleware");
const validate = require("../middleware/validate.middleware");
const idempotencyMiddleware = require("../middleware/idempotency.middleware");
const {
  authRateLimiter,
  otpSendRateLimiter,
} = require("../middleware/rateLimit.middleware");

const router = express.Router();

router.post(
  "/register",
  authRateLimiter,
  idempotencyMiddleware(),
  validate({ body: registerSchema }),
  authController.register
);

router.post(
  "/forgot-password",
  otpSendRateLimiter,
  idempotencyMiddleware(),
  validate({ body: forgotPasswordSchema }),
  authController.forgotPassword
);

router.post(
  "/otp/verify",
  authRateLimiter,
  validate({ body: verifyOtpSchema }),
  authController.verifyOtp
);

router.post(
  "/otp/resend",
  otpSendRateLimiter,
  idempotencyMiddleware(),
  validate({ body: resendOtpSchema }),
  authController.resendOtp
);

router.post(
  "/reset-password",
  authRateLimiter,
  idempotencyMiddleware(),
  validate({ body: resetPasswordSchema }),
  authController.resetPassword
);

router.post(
  "/login",
  authRateLimiter,
  validate({ body: loginSchema }),
  authController.login
);

router.post(
  "/refresh",
  authRateLimiter,
  validate({ body: refreshSchema }),
  authController.refresh
);

router.post(
  "/logout",
  riderAuth,
  validate({ body: logoutSchema }),
  authController.logout
);

module.exports = router;
