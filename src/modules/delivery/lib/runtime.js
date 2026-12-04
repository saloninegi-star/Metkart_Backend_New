const crypto = require("crypto");
const {
  FileRecord,
  RiderRuntimeState,
  RiderNotification,
} = require("../models");
const { storageProvider } = require("../adapters");
const { deliveryEnv } = require("../config/env");

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for consistent daily target rollovers.
 */
function getIstDateString(date = new Date()) {
  const istTime = new Date(date.getTime() + IST_OFFSET_MS);
  return istTime.toISOString().slice(0, 10);
}

/**
 * Computes great-circle distance in kilometers between two GPS points.
 */
function calculateHaversineKm(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    return null;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusKm * c * 100) / 100;
}

/**
 * Maps total completed deliveries onto operational Prestige tier levels.
 */
function resolvePrestigeTier(totalTripsCompleted = 0) {
  if (totalTripsCompleted >= deliveryEnv.PLATINUM_TARGET_TRIPS) {
    return "PLATINUM";
  }
  if (totalTripsCompleted >= deliveryEnv.WELCOME_BONUS_TRIPS) {
    return "GOLD_STAR_RIDER";
  }
  return "STARTER";
}

function formatRiderCode(referenceNumber, userId) {
  if (referenceNumber && typeof referenceNumber === "string") {
    return referenceNumber.startsWith("GM-") ? referenceNumber : `GM-${referenceNumber}`;
  }
  const tail = String(userId || "").slice(-5).toUpperCase() || "00000";
  return `GM-RDR-${tail}`;
}

function createBadgeQrPayload(riderId, riderCode) {
  const sig = crypto
    .createHmac("sha256", deliveryEnv.JWT_SECRET)
    .update(`${riderId}:${riderCode}`)
    .digest("hex")
    .slice(0, 16);
  return `GM|RIDER|${riderCode}|${riderId}|${sig}`;
}

/**
 * Ensures a RiderRuntimeState document exists for an approved/active rider.
 */
async function ensureRuntimeState(riderId, { referenceNumber = null, session = null } = {}) {
  const riderCode = formatRiderCode(referenceNumber, riderId);
  const todayStr = getIstDateString();
  const options = { upsert: true, new: true };
  if (session) options.session = session;

  return RiderRuntimeState.findOneAndUpdate(
    { riderId },
    {
      $setOnInsert: {
        riderId,
        riderCode,
        isOnline: false,
        statusText: "OFFLINE",
        lastStatsDate: todayStr,
        prestigeTier: "STARTER",
        walletBalance: 0,
      },
    },
    options
  );
}

/**
 * Performs lazy IST midnight rollover and updates online shift elapsed time cleanly.
 */
async function syncDailyStats(runtimeState, now = new Date(), session = null) {
  if (!runtimeState) return null;

  const todayStr = getIstDateString(now);
  let modified = false;

  if (runtimeState.lastStatsDate !== todayStr) {
    runtimeState.tripsToday = 0;
    runtimeState.todayEarnings = 0;
    runtimeState.todayRidesForTarget = 0;
    runtimeState.todayPoints = 0;
    runtimeState.onlineSecondsToday = 0;
    runtimeState.lastStatsDate = todayStr;
    if (runtimeState.isOnline && runtimeState.onlineSessionStartedAt) {
      // Carry ongoing online session starting from IST midnight boundary cleanly
      const istMidnightUtcMs = Date.parse(`${todayStr}T00:00:00.000+05:30`);
      runtimeState.onlineSessionStartedAt = Number.isFinite(istMidnightUtcMs) ? new Date(istMidnightUtcMs) : now;
    }
    modified = true;
  }

  if (modified) {
    const saveOpts = session ? { session } : undefined;
    await runtimeState.save(saveOpts);
  }

  return runtimeState;
}

/**
 * Computes live online duration in seconds without inflating DB writes on every read.
 */
function computeEffectiveOnlineSeconds(runtimeState, now = new Date()) {
  const baseSeconds = Number(runtimeState?.onlineSecondsToday || 0);
  if (!runtimeState?.isOnline || !runtimeState?.onlineSessionStartedAt) {
    return baseSeconds;
  }
  const startedMs = new Date(runtimeState.onlineSessionStartedAt).getTime();
  if (!Number.isFinite(startedMs) || startedMs > now.getTime()) {
    return baseSeconds;
  }
  return baseSeconds + Math.floor((now.getTime() - startedMs) / 1000);
}

function formatDurationHm(totalSeconds = 0) {
  const mins = Math.max(0, Math.floor(totalSeconds / 60));
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m`;
}

/**
 * Batch-resolves FileRecord documents into short-lived HMAC signed URLs.
 */
async function signFileIdsMap(fileIds = [], expiresInSeconds = 600) {
  const uniqueIds = [...new Set(fileIds.filter(Boolean).map((id) => String(id)))];
  if (uniqueIds.length === 0) return new Map();

  const files = await FileRecord.find({ _id: { $in: uniqueIds }, deletedAt: null }).lean();
  const map = new Map();
  for (const file of files) {
    map.set(String(file._id), {
      fileId: String(file._id),
      purpose: file.purpose,
      mimeType: file.mimeType,
      url: storageProvider.signedUrl(file.storageKey, expiresInSeconds),
      metadata: file.metadata || {},
      createdAt: file.createdAt,
    });
  }
  return map;
}

async function createRiderNotification(
  { riderId, title, body, category = "SYSTEM", actionRoute = null, meta = {} },
  session = null
) {
  const doc = {
    riderId,
    title,
    body,
    category,
    actionRoute,
    meta,
    readAt: null,
  };
  if (session) {
    const [created] = await RiderNotification.create([doc], { session });
    return created;
  }
  return RiderNotification.create(doc);
}

module.exports = {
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
  createRiderNotification,
};
