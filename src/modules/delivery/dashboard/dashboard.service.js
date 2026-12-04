const {
  RiderUser,
  RiderProfile,
  Zone,
  KycRecord,
  SelfieCheck,
  BankAccount,
  KitOrder,
  InsuranceEnrollment,
  RiderRuntimeState,
  DeliveryAssignment,
  RiderNotification,
} = require("../models");
const AppError = require("../lib/AppError");
const { deliveryEnv } = require("../config/env");
const eventBus = require("../lib/eventBus");
const {
  getIstDateString,
  calculateHaversineKm,
  resolvePrestigeTier,
  formatRiderCode,
  createBadgeQrPayload,
  ensureRuntimeState,
  syncDailyStats,
  computeEffectiveOnlineSeconds,
  formatDurationHm,
  signFileIdsMap,
} = require("../lib/runtime");

const ACTIVE_TRIP_STATUSES = [
  "ROUTING_TO_STORE",
  "AT_PICKUP",
  "ROUTING_TO_CUSTOMER",
  "AT_CUSTOMER",
];

function isPeakHourNow(now = new Date()) {
  const istTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const hour = istTime.getUTCHours();
  return (hour >= 12 && hour < 15) || (hour >= 19 && hour < 22);
}

async function getWelcomeSummary(userId) {
  const [user, profile, kyc, selfie, kitOrder, insurance] = await Promise.all([
    RiderUser.findById(userId).lean(),
    RiderProfile.findOne({ userId }).lean(),
    KycRecord.findOne({ riderId: userId }).lean(),
    SelfieCheck.findOne({ riderId: userId }).sort({ createdAt: -1 }).lean(),
    KitOrder.findOne({ riderId: userId }).lean(),
    InsuranceEnrollment.findOne({ riderId: userId }).lean(),
  ]);

  if (!user || !profile) {
    throw new AppError("NOT_FOUND", 404, "Rider profile not found");
  }

  if (profile.status !== "APPROVED") {
    throw new AppError(
      "ONBOARDING_NOT_APPROVED",
      403,
      `Welcome summary is available once onboarding is APPROVED (current status: '${profile.status}')`,
      { onboardingStatus: profile.status }
    );
  }

  const runtime = await ensureRuntimeState(userId, { referenceNumber: profile.referenceNumber });
  let zone = null;
  if (profile.zoneId) {
    zone = await Zone.findById(profile.zoneId).lean();
  }

  const avatarFileId = runtime.avatarFileId || selfie?.fileId || null;
  const signedMap = await signFileIdsMap([avatarFileId]);
  const avatarUrl = avatarFileId ? signedMap.get(String(avatarFileId))?.url || null : null;

  const riderCode = runtime.riderCode || formatRiderCode(profile.referenceNumber, userId);

  return {
    approved: true,
    fullName: profile.fullName || kyc?.verifiedName || "Rider",
    riderCode,
    referenceNumber: profile.referenceNumber,
    zoneName: zone?.name || null,
    tier: runtime.prestigeTier || resolvePrestigeTier(runtime.totalTripsCompleted),
    avatarUrl,
    badgeQrPayload: createBadgeQrPayload(userId, riderCode),
    welcomeBonus: {
      amountInr: deliveryEnv.WELCOME_BONUS_INR,
      targetDeliveries: deliveryEnv.WELCOME_BONUS_TRIPS,
      completedDeliveries: runtime.totalTripsCompleted || 0,
      credited: Boolean(runtime.welcomeBonusCreditedAt),
      description: `₹${deliveryEnv.WELCOME_BONUS_INR} on your first ${deliveryEnv.WELCOME_BONUS_TRIPS} deliveries`,
    },
    benefits: {
      riderKit: {
        status: kitOrder?.status || "PENDING_SHIPMENT",
        label: "Rider Kit — dispatching in 5 to 7 days",
      },
      insurance: {
        status: insurance?.status || "ACTIVE",
        medicalCoverInr: insurance?.medicalCoverInr || deliveryEnv.MEDICAL_COVER_INR,
        accidentalCoverInr: insurance?.accidentalCoverInr || deliveryEnv.ACCIDENTAL_COVER_INR,
        label: "Insurance active — ₹1 Lakh medical + ₹10 Lakh accident",
      },
    },
    nextGoal: {
      platinumTargetTrips: deliveryEnv.PLATINUM_TARGET_TRIPS,
      remainingTrips: Math.max(0, deliveryEnv.PLATINUM_TARGET_TRIPS - (runtime.totalTripsCompleted || 0)),
      peakBonusPerRideInr: deliveryEnv.PEAK_BONUS_INR,
    },
    welcomeAcknowledged: Boolean(runtime.welcomeAcknowledgedAt),
  };
}

async function acknowledgeWelcome(userId) {
  const now = new Date();
  const updated = await RiderRuntimeState.findOneAndUpdate(
    { riderId: userId },
    { $set: { welcomeAcknowledgedAt: now } },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("NOT_FOUND", 404, "Rider runtime state not found");
  }

  return {
    welcomeAcknowledged: true,
    welcomeAcknowledgedAt: updated.welcomeAcknowledgedAt,
  };
}

async function getDashboard(userId, profile) {
  const now = new Date();
  const runtime = await ensureRuntimeState(userId, { referenceNumber: profile.referenceNumber });
  await syncDailyStats(runtime, now);

  const [zone, bank, selfie, unreadNotifications, activeAssignment, availableOffersCount] =
    await Promise.all([
      profile.zoneId ? Zone.findById(profile.zoneId).lean() : null,
      BankAccount.findOne({ riderId: userId }).lean(),
      SelfieCheck.findOne({ riderId: userId }).sort({ createdAt: -1 }).lean(),
      RiderNotification.countDocuments({ riderId: userId, readAt: null }),
      DeliveryAssignment.findOne({
        riderId: userId,
        status: { $in: ACTIVE_TRIP_STATUSES },
      }).lean(),
      DeliveryAssignment.countDocuments({
        status: "OFFERED",
        expiresAt: { $gt: now },
        rejectedByRiderIds: { $ne: userId },
        $or: [{ riderId: null }, { riderId: userId }],
      }),
    ]);

  const avatarFileId = runtime.avatarFileId || selfie?.fileId || null;
  const signedMap = await signFileIdsMap([avatarFileId]);
  const avatarUrl = avatarFileId ? signedMap.get(String(avatarFileId))?.url || null : null;

  const effectiveOnlineSeconds = computeEffectiveOnlineSeconds(runtime, now);
  const offeredCount = runtime.offeredCount || 0;
  const acceptedCount = runtime.acceptedCount || 0;
  const acceptanceRate = offeredCount > 0 ? Math.round((acceptedCount / offeredCount) * 100) : 100;
  const ratingCount = runtime.ratingCount || 0;
  const rating = ratingCount > 0 ? Number((runtime.ratingSum / ratingCount).toFixed(2)) : 5.0;

  const tier = resolvePrestigeTier(runtime.totalTripsCompleted || 0);
  const todayEarnings = Number(runtime.todayEarnings || 0);
  const dailyTargetAmount = deliveryEnv.DAILY_TARGET_INR;
  const dailyTargetRides = deliveryEnv.DAILY_TARGET_RIDES;
  const ridesDone = Number(runtime.todayRidesForTarget || 0);
  const remainingAmount = Math.max(0, dailyTargetAmount - todayEarnings);
  const todayStr = getIstDateString(now);

  return {
    rider: {
      id: String(userId),
      fullName: profile.fullName || "Rider",
      riderCode: runtime.riderCode,
      zoneId: profile.zoneId,
      zoneName: zone?.name || null,
      avatarUrl,
      prestigeTier: tier,
      welcomeAcknowledged: Boolean(runtime.welcomeAcknowledgedAt),
    },
    duty: {
      isOnline: Boolean(runtime.isOnline),
      statusText: activeAssignment
        ? "ON_TRIP"
        : runtime.isOnline
          ? "WAITING_FOR_OFFERS"
          : "OFFLINE",
      onlineSince: runtime.onlineSessionStartedAt,
    },
    today: {
      dateIst: todayStr,
      tripsToday: runtime.tripsToday || 0,
      onlineSeconds: effectiveOnlineSeconds,
      onlineTimeLabel: formatDurationHm(effectiveOnlineSeconds),
      todayEarnings,
      todayPoints: runtime.todayPoints || 0,
    },
    dailyTarget: {
      earnedInr: todayEarnings,
      targetInr: dailyTargetAmount,
      remainingInr: remainingAmount,
      ridesDone,
      targetRides: dailyTargetRides,
      bonusInr: deliveryEnv.DAILY_TARGET_BONUS_INR,
      bonusUnlocked: runtime.dailyBonusClaimedDate === todayStr,
      peakWindowLabel: "PEAK 12–3 PM | 7–10 PM",
      peakBonusPerRideInr: deliveryEnv.PEAK_BONUS_INR,
      peakHoursActive: isPeakHourNow(now),
    },
    prestige: {
      tier,
      acceptanceRate,
      rating,
      ratingCount,
      carbonTrips: runtime.carbonTrips || 0,
      totalTripsCompleted: runtime.totalTripsCompleted || 0,
      rewardPoints: runtime.rewardPoints || 0,
      ecoPoints: runtime.ecoPoints || 0,
      platinumTargetTrips: deliveryEnv.PLATINUM_TARGET_TRIPS,
      level: tier === "PLATINUM" ? 5 : tier === "GOLD_STAR_RIDER" ? 4 : 1,
    },
    wallet: {
      balanceInr: Number(runtime.walletBalance || 0),
      instantCashoutLive: Boolean(bank),
      bankDisplay: bank
        ? `${bank.bankName} ${bank.accountType === "CURRENT" ? "Current" : "Savings"} Account: ****${bank.accountLast4}`
        : null,
      upiId: bank?.upiId || null,
    },
    unreadNotificationCount: unreadNotifications,
    availableOffersCount: runtime.isOnline ? availableOffersCount : 0,
    activeAssignment: activeAssignment
      ? {
          id: String(activeAssignment._id),
          orderCode: activeAssignment.orderCode,
          vertical: activeAssignment.vertical,
          status: activeAssignment.status,
          merchantName: activeAssignment.merchant?.name,
          customerName: activeAssignment.customer?.name,
          estEarnings: activeAssignment.estEarnings,
        }
      : null,
  };
}

async function updateDutyStatus(userId, profile, { isOnline, lat, lng }) {
  const now = new Date();
  const runtime = await ensureRuntimeState(userId, { referenceNumber: profile.referenceNumber });
  await syncDailyStats(runtime, now);

  const activeAssignment = await DeliveryAssignment.findOne({
    riderId: userId,
    status: { $in: ACTIVE_TRIP_STATUSES },
  }).lean();

  if (!isOnline && activeAssignment) {
    throw new AppError(
      "ACTIVE_TRIP_IN_PROGRESS",
      409,
      "Cannot go offline while an active delivery assignment is in progress",
      { assignmentId: String(activeAssignment._id), orderCode: activeAssignment.orderCode }
    );
  }

  if (runtime.isOnline && !isOnline && runtime.onlineSessionStartedAt) {
    const elapsedSec = Math.max(
      0,
      Math.floor((now.getTime() - new Date(runtime.onlineSessionStartedAt).getTime()) / 1000)
    );
    runtime.onlineSecondsToday = (runtime.onlineSecondsToday || 0) + elapsedSec;
    runtime.onlineSessionStartedAt = null;
  } else if (!runtime.isOnline && isOnline) {
    runtime.onlineSessionStartedAt = now;
  }

  runtime.isOnline = isOnline;
  runtime.statusText = activeAssignment ? "ON_TRIP" : isOnline ? "WAITING_FOR_OFFERS" : "OFFLINE";

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    runtime.currentLocation = { type: "Point", coordinates: [lng, lat] };
    runtime.lastLocationAt = now;
  }

  await runtime.save();

  const totalOnlineSeconds = computeEffectiveOnlineSeconds(runtime, now);
  const response = {
    isOnline: runtime.isOnline,
    statusText: runtime.statusText,
    onlineSecondsToday: totalOnlineSeconds,
    onlineTimeLabel: formatDurationHm(totalOnlineSeconds),
    lastLocationAt: runtime.lastLocationAt,
  };

  eventBus.emitRiderEvent(userId, "duty:updated", response);
  return response;
}

async function updateLocation(userId, { lat, lng }) {
  const now = new Date();
  const runtime = await RiderRuntimeState.findOneAndUpdate(
    { riderId: userId },
    {
      $set: {
        currentLocation: { type: "Point", coordinates: [lng, lat] },
        lastLocationAt: now,
      },
    },
    { new: true }
  ).lean();

  if (!runtime) {
    throw new AppError("NOT_FOUND", 404, "Rider runtime state not found");
  }

  const activeAssignment = await DeliveryAssignment.findOne({
    riderId: userId,
    status: { $in: ACTIVE_TRIP_STATUSES },
  }).lean();

  let activeTripTelemetry = null;
  if (activeAssignment) {
    const headingToPickup = ["ROUTING_TO_STORE", "AT_PICKUP"].includes(activeAssignment.status);
    const target = headingToPickup ? activeAssignment.merchant : activeAssignment.customer;
    const distanceKm = calculateHaversineKm(lat, lng, target?.lat, target?.lng);
    const estMinutes = distanceKm !== null ? Math.max(1, Math.round(distanceKm * 3.5)) : activeAssignment.estMinutes;

    activeTripTelemetry = {
      assignmentId: String(activeAssignment._id),
      orderCode: activeAssignment.orderCode,
      phase: headingToPickup ? "PICKUP" : "DELIVERY",
      distanceKm,
      estMinutes,
    };
  }

  const payload = {
    lat,
    lng,
    lastLocationAt: now.toISOString(),
    activeTripTelemetry,
  };

  eventBus.emitRiderEvent(userId, "location:updated", payload);
  return payload;
}

async function getDemandMap(userId, profile, { lat, lng }) {
  const now = new Date();
  let zones;

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    zones = await Zone.find({
      isActive: true,
      location: {
        $near: {
          $geometry: { type: "Point", coordinates: [lng, lat] },
          $maxDistance: 50000,
        },
      },
    })
      .limit(10)
      .lean();
  } else {
    zones = await Zone.find({ isActive: true }).sort({ activeOrders: -1 }).limit(10).lean();
  }

  const surgeActive = zones.some((z) => ["VERY_HIGH", "SURGE"].includes(z.demandLevel));
  const peakHoursActive = isPeakHourNow(now) || surgeActive;
  const maxActive = zones.reduce((acc, z) => Math.max(acc, z.activeOrders || 0), 0);
  const expectedNextBookingMinutes = maxActive >= 15 ? 2 : maxActive >= 5 ? 3 : 6;

  return {
    riderZoneId: profile.zoneId,
    peakHoursActive,
    liveSurgeActive: surgeActive,
    expectedNextBookingMinutes,
    hotspots: zones.map((z) => ({
      zoneId: z._id,
      name: z.name,
      city: z.city,
      demandLevel: z.demandLevel,
      activeOrders: z.activeOrders || 0,
      centerLat: z.centerLat,
      centerLng: z.centerLng,
      distanceKm:
        Number.isFinite(lat) && Number.isFinite(lng)
          ? calculateHaversineKm(lat, lng, z.centerLat, z.centerLng)
          : null,
    })),
  };
}

async function getIncentives(userId, profile) {
  const now = new Date();
  const runtime = await ensureRuntimeState(userId, { referenceNumber: profile.referenceNumber });
  await syncDailyStats(runtime, now);
  const todayStr = getIstDateString(now);

  return {
    peakHours: {
      active: isPeakHourNow(now),
      windows: ["12:00 PM - 03:00 PM", "07:00 PM - 10:00 PM"],
      bonusPerRideInr: deliveryEnv.PEAK_BONUS_INR,
    },
    dailyTarget: {
      targetEarningsInr: deliveryEnv.DAILY_TARGET_INR,
      targetRides: deliveryEnv.DAILY_TARGET_RIDES,
      bonusAmountInr: deliveryEnv.DAILY_TARGET_BONUS_INR,
      currentEarningsInr: runtime.todayEarnings || 0,
      currentRides: runtime.todayRidesForTarget || 0,
      claimedToday: runtime.dailyBonusClaimedDate === todayStr,
    },
    welcomeBonus: {
      amountInr: deliveryEnv.WELCOME_BONUS_INR,
      requiredTrips: deliveryEnv.WELCOME_BONUS_TRIPS,
      completedTrips: runtime.totalTripsCompleted || 0,
      credited: Boolean(runtime.welcomeBonusCreditedAt),
      creditedAt: runtime.welcomeBonusCreditedAt,
    },
    prestigeMilestone: {
      currentTier: resolvePrestigeTier(runtime.totalTripsCompleted || 0),
      targetTier: "PLATINUM",
      targetTrips: deliveryEnv.PLATINUM_TARGET_TRIPS,
      completedTrips: runtime.totalTripsCompleted || 0,
      perks: [
        `+₹${deliveryEnv.PEAK_BONUS_INR} per delivery peak bonus multiplier`,
        "Zero-charge medical insurance cover",
      ],
    },
  };
}

module.exports = {
  getWelcomeSummary,
  acknowledgeWelcome,
  getDashboard,
  updateDutyStatus,
  updateLocation,
  getDemandMap,
  getIncentives,
};
