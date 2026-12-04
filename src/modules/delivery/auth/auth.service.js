const crypto = require("crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const {
  RiderUser,
  RiderProfile,
  OtpSession,
  RefreshToken,
  PasswordResetToken,
  LoginAttempt,
  RiderRuntimeState,
} = require("../models");
const AppError = require("../lib/AppError");
const {
  hashPassword,
  comparePassword,
  hmacSha256,
  constantTimeCompare,
} = require("../lib/crypto");
const { emailProvider } = require("../adapters");
const { deliveryEnv } = require("../config/env");
const { recordAudit } = require("../lib/audit");

const OTP_PURPOSE = {
  EMAIL_VERIFY: "EMAIL_VERIFY",
  PASSWORD_RESET: "PASSWORD_RESET",
};

const ALL_STEPS = [
  "RIDE_TYPE",
  "PREFERENCE",
  "WORK_AREA",
  "VEHICLE",
  "IDENTITY",
  "SELFIE",
  "KIT_NOMINEE",
  "BANK",
];

function resolveOtpPurpose(flow = "REGISTER") {
  if (flow === "FORGOT_PASSWORD" || flow === "PASSWORD_RESET") {
    return OTP_PURPOSE.PASSWORD_RESET;
  }
  return OTP_PURPOSE.EMAIL_VERIFY;
}

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function determineCurrentStep(completedSteps = []) {
  for (const step of ALL_STEPS) {
    if (!completedSteps.includes(step)) {
      return step;
    }
  }
  return "COMPLETED";
}

function generateOtp() {
  // If SMTP credentials or Brevo fallback API key are configured, generate a real random 6-digit OTP
  if ((process.env.SMTP_USER && process.env.SMTP_PASS) || process.env.BREVO_API_KEY) {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }
  if (deliveryEnv.PROVIDER_MODE === "mock") {
    return "123456";
  }
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function createAccessToken(user) {
  return jwt.sign(
    {
      sub: user._id ? user._id.toString() : user.id,
      email: user.email,
      role: user.role,
    },
    deliveryEnv.JWT_SECRET,
    { expiresIn: deliveryEnv.JWT_ACCESS_TTL }
  );
}

async function createRefreshToken(userId, familyId = null) {
  const tokenRaw = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(tokenRaw);
  const famId = familyId || crypto.randomUUID();
  const expiresAt = new Date(Date.now() + deliveryEnv.REFRESH_TTL_DAYS * 86400 * 1000);

  await RefreshToken.create({
    userId,
    familyId: famId,
    tokenHash,
    expiresAt,
  });

  return tokenRaw;
}

async function assertOtpCooldown({ userId, purpose, activeOnly = false }) {
  const query = { userId, purpose };
  if (activeOnly) {
    query.consumedAt = null;
    query.expiresAt = { $gt: new Date() };
  }

  const lastSession = await OtpSession.findOne(query).sort({ createdAt: -1 });
  if (!lastSession) return;

  const elapsedMs = Date.now() - lastSession.lastSentAt.getTime();
  const cooldownMs = deliveryEnv.OTP_RESEND_SECONDS * 1000;
  if (elapsedMs < cooldownMs) {
    const waitSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
    throw new AppError(
      "RATE_LIMITED",
      429,
      `Please wait ${waitSeconds}s before requesting a new OTP`,
      { retryAfterSeconds: waitSeconds }
    );
  }
}

async function issueOtpSession({ userId, email, purpose, activeOnlyCooldown = false }) {
  await assertOtpCooldown({ userId, purpose, activeOnly: activeOnlyCooldown });

  await OtpSession.updateMany(
    { userId, purpose, consumedAt: null },
    { consumedAt: new Date() }
  );

  const otp = generateOtp();
  const codeHash = hmacSha256(otp, deliveryEnv.JWT_SECRET);
  const expiresAt = new Date(Date.now() + deliveryEnv.OTP_EXPIRY_SECONDS * 1000);

  await OtpSession.create({
    userId,
    purpose,
    codeHash,
    expiresAt,
    lastSentAt: new Date(),
  });

  await emailProvider.sendOtp(email, otp, { purpose });
}

async function verifyAndConsumeOtpSession({ userId, purpose, otp }) {
  const otpSession = await OtpSession.findOne({
    userId,
    purpose,
    consumedAt: null,
  }).sort({ createdAt: -1 });

  if (!otpSession) {
    throw new AppError("OTP_EXPIRED", 422, "No active OTP found. Please request a new code.");
  }

  if (otpSession.expiresAt < new Date()) {
    throw new AppError("OTP_EXPIRED", 422, "Verification code has expired");
  }

  if (otpSession.attempts >= deliveryEnv.OTP_MAX_ATTEMPTS) {
    throw new AppError(
      "OTP_ATTEMPTS_EXCEEDED",
      429,
      "Maximum verification attempts exceeded. Please request a new code."
    );
  }

  const expectedHash = hmacSha256(otp, deliveryEnv.JWT_SECRET);
  const isMock = deliveryEnv.PROVIDER_MODE === "mock" && otp === "123456";
  const isValid = isMock || constantTimeCompare(otpSession.codeHash, expectedHash);

  if (!isValid) {
    const updated = await OtpSession.findByIdAndUpdate(
      otpSession._id,
      { $inc: { attempts: 1 } },
      { new: true }
    );
    if (updated.attempts >= deliveryEnv.OTP_MAX_ATTEMPTS) {
      throw new AppError(
        "OTP_ATTEMPTS_EXCEEDED",
        429,
        "Maximum verification attempts exceeded. Please request a new code."
      );
    }
    throw new AppError("OTP_INVALID", 422, "Invalid verification code");
  }

  await OtpSession.findByIdAndUpdate(otpSession._id, { consumedAt: new Date() });
}

async function registerRider({ email, password, role, phone }) {
  const normalizedEmail = email.toLowerCase().trim();

  // 1. Check if user already exists
  const existingUser = await RiderUser.findOne({ email: normalizedEmail });
  if (existingUser) {
    if (existingUser.emailVerifiedAt) {
      throw new AppError("EMAIL_ALREADY_REGISTERED", 409, "An account with this email already exists");
    }

    // Unverified user: resend OTP and return 200
    await issueOtpSession({
      userId: existingUser._id,
      email: normalizedEmail,
      purpose: OTP_PURPOSE.EMAIL_VERIFY,
      activeOnlyCooldown: true,
    });

    return {
      isResend: true,
      userId: existingUser._id.toString(),
      email: normalizedEmail,
      resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
      expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
    };
  }

  // Check phone uniqueness if provided
  if (phone) {
    const existingPhone = await RiderUser.findOne({ phone });
    if (existingPhone) {
      throw new AppError("PHONE_ALREADY_USED", 409, "This phone number is already registered to another rider");
    }
  }

  // 2. New registration using MongoDB transaction
  const session = await mongoose.startSession();
  let createdUser;
  const otp = generateOtp();

  try {
    await session.withTransaction(async () => {
      const passwordHashed = await hashPassword(password);

      const users = await RiderUser.create(
        [
          {
            email: normalizedEmail,
            phone: phone || null,
            passwordHash: passwordHashed,
            role,
            emailVerifiedAt: null,
            status: "ACTIVE",
          },
        ],
        { session }
      );
      createdUser = users[0];

      await RiderProfile.create(
        [
          {
            userId: createdUser._id,
            status: "IN_PROGRESS",
            completedSteps: [],
          },
        ],
        { session }
      );

      const codeHash = hmacSha256(otp, deliveryEnv.JWT_SECRET);
      const expiresAt = new Date(Date.now() + deliveryEnv.OTP_EXPIRY_SECONDS * 1000);

      await OtpSession.create(
        [
          {
            userId: createdUser._id,
            purpose: OTP_PURPOSE.EMAIL_VERIFY,
            codeHash,
            expiresAt,
            lastSentAt: new Date(),
          },
        ],
        { session }
      );
    });
  } catch (err) {
    await session.endSession();
    if (err.code === 11000) {
      throw new AppError("EMAIL_ALREADY_REGISTERED", 409, "An account with this email already exists");
    }
    throw err;
  }
  await session.endSession();

  // Send OTP after transaction commits
  await emailProvider.sendOtp(normalizedEmail, otp, { purpose: OTP_PURPOSE.EMAIL_VERIFY });
  await recordAudit({
    actorUserId: createdUser._id,
    action: "RIDER_REGISTERED",
    entity: "users",
    entityId: createdUser._id,
  });

  return {
    isResend: false,
    userId: createdUser._id.toString(),
    email: normalizedEmail,
    resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
    expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
  };
}

async function forgotPassword({ email }) {
  const normalizedEmail = email.toLowerCase().trim();
  const baseResponse = {
    sent: true,
    message: "If an account exists for this email, a verification code has been sent.",
    resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
    expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
  };

  const user = await RiderUser.findOne({ email: normalizedEmail });
  if (!user || user.status !== "ACTIVE") {
    return baseResponse;
  }

  await issueOtpSession({
    userId: user._id,
    email: normalizedEmail,
    purpose: OTP_PURPOSE.PASSWORD_RESET,
  });

  await recordAudit({
    actorUserId: user._id,
    action: "PASSWORD_RESET_OTP_SENT",
    entity: "users",
    entityId: user._id,
  });

  return baseResponse;
}

async function verifyOtp({ email, otp, flow = "REGISTER" }) {
  const normalizedEmail = email.toLowerCase().trim();
  const purpose = resolveOtpPurpose(flow);
  const user = await RiderUser.findOne({ email: normalizedEmail });

  if (!user || (purpose === OTP_PURPOSE.PASSWORD_RESET && user.status !== "ACTIVE")) {
    throw new AppError("UNAUTHENTICATED", 401, "Invalid email or OTP");
  }

  await verifyAndConsumeOtpSession({ userId: user._id, purpose, otp });

  if (purpose === OTP_PURPOSE.PASSWORD_RESET) {
    const now = new Date();
    await PasswordResetToken.updateMany(
      { userId: user._id, usedAt: null },
      { $set: { usedAt: now } }
    );

    const resetToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(resetToken);
    const expiresAt = new Date(now.getTime() + deliveryEnv.RESET_TOKEN_EXPIRY_SECONDS * 1000);

    await PasswordResetToken.create({
      userId: user._id,
      tokenHash,
      expiresAt,
    });

    await recordAudit({
      actorUserId: user._id,
      action: "PASSWORD_RESET_OTP_VERIFIED",
      entity: "users",
      entityId: user._id,
    });

    return {
      verified: true,
      flow: "FORGOT_PASSWORD",
      resetToken,
      expiresInSeconds: deliveryEnv.RESET_TOKEN_EXPIRY_SECONDS,
      user: {
        id: user._id.toString(),
        email: user.email,
        role: user.role,
      },
    };
  }

  await RiderUser.findByIdAndUpdate(user._id, { emailVerifiedAt: new Date() });

  const accessToken = createAccessToken(user);
  const refreshToken = await createRefreshToken(user._id);

  const profile = await RiderProfile.findOne({ userId: user._id }).lean();
  const currentStep = determineCurrentStep(profile?.completedSteps || []);

  await recordAudit({
    actorUserId: user._id,
    action: "EMAIL_VERIFIED",
    entity: "users",
    entityId: user._id,
  });

  return {
    accessToken,
    refreshToken,
    user: {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    onboarding: {
      status: profile?.status || "IN_PROGRESS",
      currentStep,
    },
  };
}

async function resendOtp({ email, flow = "REGISTER" }) {
  const normalizedEmail = email.toLowerCase().trim();
  const purpose = resolveOtpPurpose(flow);
  const user = await RiderUser.findOne({ email: normalizedEmail });

  if (purpose === OTP_PURPOSE.PASSWORD_RESET) {
    if (!user || user.status !== "ACTIVE") {
      return {
        sent: true,
        resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
        expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
      };
    }

    await issueOtpSession({
      userId: user._id,
      email: normalizedEmail,
      purpose: OTP_PURPOSE.PASSWORD_RESET,
    });

    return {
      sent: true,
      resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
      expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
    };
  }

  if (!user) {
    throw new AppError("NOT_FOUND", 404, "User not found with this email");
  }

  await issueOtpSession({
    userId: user._id,
    email: normalizedEmail,
    purpose: OTP_PURPOSE.EMAIL_VERIFY,
  });

  return {
    sent: true,
    resendAfterSeconds: deliveryEnv.OTP_RESEND_SECONDS,
    expiresInSeconds: deliveryEnv.OTP_EXPIRY_SECONDS,
  };
}

async function resetPassword({ email, resetToken, newPassword }) {
  const tokenHash = hashToken(resetToken);
  const now = new Date();

  const tokenDoc = await PasswordResetToken.findOne({ tokenHash });
  if (!tokenDoc || tokenDoc.usedAt || tokenDoc.expiresAt <= now) {
    throw new AppError("RESET_TOKEN_INVALID", 401, "Invalid or expired reset token");
  }

  const user = await RiderUser.findById(tokenDoc.userId);
  if (!user || user.status !== "ACTIVE") {
    throw new AppError("RESET_TOKEN_INVALID", 401, "Invalid or expired reset token");
  }

  if (email && email.toLowerCase().trim() !== user.email) {
    throw new AppError("RESET_TOKEN_INVALID", 401, "Invalid or expired reset token");
  }

  const passwordHash = await hashPassword(newPassword);
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const claimed = await PasswordResetToken.findOneAndUpdate(
        { _id: tokenDoc._id, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { new: true, session }
      );
      if (!claimed) {
        throw new AppError("RESET_TOKEN_INVALID", 401, "Invalid or expired reset token");
      }

      await PasswordResetToken.updateMany(
        { userId: user._id, usedAt: null },
        { $set: { usedAt: now } },
        { session }
      );

      const userUpdate = { passwordHash };
      if (!user.emailVerifiedAt) {
        userUpdate.emailVerifiedAt = now;
      }
      await RiderUser.findByIdAndUpdate(user._id, userUpdate, { session });

      await RefreshToken.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: now } },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({
    actorUserId: user._id,
    action: "PASSWORD_RESET_COMPLETED",
    entity: "users",
    entityId: user._id,
  });

  return {
    reset: true,
    message: "Password has been reset successfully",
  };
}

function resolveServerTime(now) {
  return now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
}

function buildFailedAttemptError(attemptDoc, now) {
  const lockedUntil = attemptDoc?.lockedUntil ? new Date(attemptDoc.lockedUntil) : null;
  if (lockedUntil && lockedUntil > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
    return new AppError(
      "ACCOUNT_LOCKED",
      423,
      "Too many failed login attempts. Account is temporarily locked for 24 hours. Please try again later.",
      {
        remainingAttempts: 0,
        lockedUntil: lockedUntil.toISOString(),
        retryAfterSeconds,
      }
    );
  }

  const maxAttempts = deliveryEnv.LOGIN_MAX_ATTEMPTS;
  const attemptsUsed = Array.isArray(attemptDoc?.failedTimestamps) ? attemptDoc.failedTimestamps.length : 0;
  const remainingAttempts = Math.max(0, maxAttempts - attemptsUsed);

  return new AppError("INVALID_CREDENTIALS", 401, "Invalid email or password", {
    remainingAttempts,
  });
}

async function getActiveLoginLock(identifier, now) {
  const existingAttempt = await LoginAttempt.findOne({ identifier }).lean();
  if (existingAttempt?.lockedUntil && new Date(existingAttempt.lockedUntil) > now) {
    return buildFailedAttemptError(existingAttempt, now);
  }
  return null;
}

function buildRecordFailedAttemptPipeline({
  identifier,
  now,
  maxAttempts,
  windowCutoff,
  nextLockoutUntil,
  nextWindowExpiry,
  nextLockedRecordExpiry,
}) {
  const currentlyLockedExpr = {
    $and: [
      { $ne: [{ $ifNull: ["$lockedUntil", null] }, null] },
      { $gt: ["$lockedUntil", now] },
    ],
  };

  // Keep only failures inside the rolling 24h window that occurred after any prior expired lock.
  const recentAttemptsExpr = {
    $filter: {
      input: { $ifNull: ["$failedTimestamps", []] },
      as: "ts",
      cond: {
        $and: [
          { $gt: ["$$ts", windowCutoff] },
          {
            $or: [
              { $eq: [{ $ifNull: ["$lockedUntil", null] }, null] },
              { $gt: ["$$ts", "$lockedUntil"] },
            ],
          },
        ],
      },
    },
  };

  const nextTimestampsExpr = {
    $slice: [{ $concatArrays: [recentAttemptsExpr, [now]] }, -maxAttempts],
  };

  const shouldLockNowExpr = {
    $gte: [{ $size: nextTimestampsExpr }, maxAttempts],
  };

  return [
    {
      $set: {
        identifier,
        createdAt: { $ifNull: ["$createdAt", now] },
        failedTimestamps: {
          $cond: {
            if: currentlyLockedExpr,
            then: { $ifNull: ["$failedTimestamps", []] },
            else: nextTimestampsExpr,
          },
        },
        lockedUntil: {
          $cond: {
            if: currentlyLockedExpr,
            then: "$lockedUntil",
            else: {
              $cond: {
                if: shouldLockNowExpr,
                then: nextLockoutUntil,
                else: null,
              },
            },
          },
        },
        expiresAt: {
          $cond: {
            if: currentlyLockedExpr,
            then: { $ifNull: ["$expiresAt", nextLockedRecordExpiry] },
            else: {
              $cond: {
                if: shouldLockNowExpr,
                then: nextLockedRecordExpiry,
                else: nextWindowExpiry,
              },
            },
          },
        },
      },
    },
  ];
}

async function recordFailedLoginAttempt(identifier, now, actorUserId = null) {
  const maxAttempts = deliveryEnv.LOGIN_MAX_ATTEMPTS;
  const windowMs = deliveryEnv.LOGIN_ATTEMPT_WINDOW_MS;
  const lockoutMs = deliveryEnv.LOGIN_LOCKOUT_MS;

  const windowCutoff = new Date(now.getTime() - windowMs);
  const nextLockoutUntil = new Date(now.getTime() + lockoutMs);
  const nextWindowExpiry = new Date(now.getTime() + windowMs);
  const nextLockedRecordExpiry = new Date(Math.max(nextWindowExpiry.getTime(), nextLockoutUntil.getTime()));

  let updatedAttempt = null;
  for (let retry = 0; retry < 5; retry += 1) {
    try {
      const pipeline = buildRecordFailedAttemptPipeline({
        identifier,
        now,
        maxAttempts,
        windowCutoff,
        nextLockoutUntil,
        nextWindowExpiry,
        nextLockedRecordExpiry,
      });

      updatedAttempt = await LoginAttempt.findOneAndUpdate(
        { identifier },
        pipeline,
        { upsert: true, new: true }
      );
      break;
    } catch (err) {
      // Concurrent first-time upserts on the unique identifier index can race once; retry against the created doc.
      if (err && err.code === 11000 && retry < 4) {
        continue;
      }
      throw err;
    }
  }

  const errToThrow = buildFailedAttemptError(updatedAttempt, now);

  if (errToThrow.httpStatus === 423) {
    await recordAudit({
      actorUserId,
      action: "RIDER_LOGIN_LOCKED",
      entity: "login_attempts",
      entityId: updatedAttempt?._id || "unknown",
      meta: {
        lockedUntil: errToThrow.details?.lockedUntil,
      },
    });
  }

  throw errToThrow;
}

async function clearFailedLoginAttempts(identifier, now) {
  const unlockedReset = await LoginAttempt.findOneAndUpdate(
    {
      identifier,
      $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
    },
    {
      $set: {
        failedTimestamps: [],
        lockedUntil: null,
        expiresAt: new Date(now.getTime() + deliveryEnv.LOGIN_ATTEMPT_WINDOW_MS),
      },
    },
    { new: true }
  );

  if (!unlockedReset) {
    const activeLockError = await getActiveLoginLock(identifier, now);
    if (activeLockError) {
      throw activeLockError;
    }
  }
}

async function loginRider({ email, password }, options = {}) {
  const now = resolveServerTime(options?.now);
  const normalizedEmail = typeof email === "string" ? email.toLowerCase().trim() : "";

  if (!normalizedEmail || typeof password !== "string" || password.length === 0) {
    throw new AppError("VALIDATION_ERROR", 400, "Email and password are required");
  }

  const activeLockError = await getActiveLoginLock(normalizedEmail, now);
  if (activeLockError) {
    throw activeLockError;
  }

  const user = await RiderUser.findOne({ email: normalizedEmail }).select("+passwordHash");

  if (!user) {
    // Run dummy compare to thwart timing attacks
    await comparePassword(password, null);
    await recordFailedLoginAttempt(normalizedEmail, now, null);
  }

  const isPasswordValid = await comparePassword(password, user.passwordHash);
  if (!isPasswordValid) {
    await recordFailedLoginAttempt(normalizedEmail, now, user._id);
  }

  if (!user.emailVerifiedAt) {
    throw new AppError("EMAIL_NOT_VERIFIED", 403, "Please verify your email address before logging in");
  }

  await clearFailedLoginAttempts(normalizedEmail, now);

  const accessToken = createAccessToken(user);
  const refreshToken = await createRefreshToken(user._id);

  const profile = await RiderProfile.findOne({ userId: user._id }).lean();
  const currentStep = determineCurrentStep(profile?.completedSteps || []);

  await recordAudit({
    actorUserId: user._id,
    action: "RIDER_LOGIN",
    entity: "users",
    entityId: user._id,
  });

  return {
    accessToken,
    refreshToken,
    user: {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    onboarding: {
      status: profile?.status || "IN_PROGRESS",
      currentStep,
    },
  };
}

async function refreshTokens(rawToken) {
  const tokenHash = hashToken(rawToken);
  const storedToken = await RefreshToken.findOne({ tokenHash });

  if (!storedToken) {
    throw new AppError("UNAUTHENTICATED", 401, "Invalid refresh token");
  }

  if (storedToken.revokedAt || storedToken.expiresAt < new Date()) {
    // Token reuse detected! Revoke all tokens in family
    await RefreshToken.updateMany(
      { familyId: storedToken.familyId },
      { revokedAt: new Date() }
    );
    throw new AppError("UNAUTHENTICATED", 401, "Refresh token family revoked due to reuse or expiration");
  }

  const user = await RiderUser.findById(storedToken.userId);
  if (!user || user.status !== "ACTIVE") {
    throw new AppError("UNAUTHENTICATED", 401, "User no longer active");
  }

  // Rotate token: revoke current and replace with new
  const newRawToken = crypto.randomBytes(32).toString("hex");
  const newTokenHash = hashToken(newRawToken);
  const newExpiresAt = new Date(Date.now() + deliveryEnv.REFRESH_TTL_DAYS * 86400 * 1000);

  await RefreshToken.findByIdAndUpdate(storedToken._id, {
    revokedAt: new Date(),
    replacedBy: newTokenHash,
  });

  await RefreshToken.create({
    userId: user._id,
    familyId: storedToken.familyId,
    tokenHash: newTokenHash,
    expiresAt: newExpiresAt,
  });

  const accessToken = createAccessToken(user);

  return {
    accessToken,
    refreshToken: newRawToken,
  };
}

async function updateContact(userId, phone) {
  const existing = await RiderUser.findOne({ phone, _id: { $ne: userId } });
  if (existing) {
    throw new AppError("PHONE_ALREADY_USED", 409, "This phone number is already registered to another rider");
  }

  await RiderUser.findByIdAndUpdate(userId, { phone });

  await recordAudit({
    actorUserId: userId,
    action: "CONTACT_UPDATED",
    entity: "users",
    entityId: userId,
  });
}

async function logoutRider(userId, rawRefreshToken = null) {
  const now = new Date();

  if (rawRefreshToken && typeof rawRefreshToken === "string") {
    const tokenHash = hashToken(rawRefreshToken);
    const stored = await RefreshToken.findOne({ tokenHash, userId });
    if (stored) {
      await RefreshToken.updateMany(
        { familyId: stored.familyId, revokedAt: null },
        { revokedAt: now }
      );
    }
  } else {
    await RefreshToken.updateMany(
      { userId, revokedAt: null },
      { revokedAt: now }
    );
  }

  const runtime = await RiderRuntimeState.findOne({ riderId: userId });
  if (runtime && runtime.isOnline && runtime.statusText !== "ON_TRIP") {
    if (runtime.onlineSessionStartedAt) {
      const elapsedSec = Math.max(
        0,
        Math.floor((now.getTime() - new Date(runtime.onlineSessionStartedAt).getTime()) / 1000)
      );
      runtime.onlineSecondsToday = (runtime.onlineSecondsToday || 0) + elapsedSec;
      runtime.onlineSessionStartedAt = null;
    }
    runtime.isOnline = false;
    runtime.statusText = "OFFLINE";
    await runtime.save();
  }

  await recordAudit({
    actorUserId: userId,
    action: "RIDER_LOGOUT",
    entity: "users",
    entityId: userId,
  });

  return { loggedOut: true };
}

module.exports = {
  determineCurrentStep,
  registerRider,
  forgotPassword,
  verifyOtp,
  resendOtp,
  resetPassword,
  loginRider,
  refreshTokens,
  updateContact,
  logoutRider,
};
