const {
  RiderUser,
  RiderProfile,
  Zone,
  Vehicle,
  FileRecord,
  KycRecord,
  SelfieCheck,
  KitAddress,
  InsuranceNominee,
  BankAccount,
  KitOrder,
  InsuranceEnrollment,
  RiderRuntimeState,
} = require("../models");
const AppError = require("../lib/AppError");
const { recordAudit } = require("../lib/audit");
const { deliveryEnv } = require("../config/env");
const {
  formatRiderCode,
  createBadgeQrPayload,
  signFileIdsMap,
} = require("../lib/runtime");

async function getRiderProfile(userId) {
  const [
    user,
    profile,
    runtime,
    vehicle,
    kyc,
    latestSelfie,
    kitAddress,
    kitOrder,
    nominee,
    insurance,
    bank,
  ] = await Promise.all([
    RiderUser.findById(userId).lean(),
    RiderProfile.findOne({ userId }).lean(),
    RiderRuntimeState.findOne({ riderId: userId }).lean(),
    Vehicle.findOne({ riderId: userId }).lean(),
    KycRecord.findOne({ riderId: userId }).lean(),
    SelfieCheck.findOne({ riderId: userId }).sort({ createdAt: -1 }).lean(),
    KitAddress.findOne({ riderId: userId }).lean(),
    KitOrder.findOne({ riderId: userId }).lean(),
    InsuranceNominee.findOne({ riderId: userId }).lean(),
    InsuranceEnrollment.findOne({ riderId: userId }).lean(),
    BankAccount.findOne({ riderId: userId }).lean(),
  ]);

  if (!user || !profile) {
    throw new AppError("NOT_FOUND", 404, "Rider profile not found");
  }

  let zone = null;
  if (profile.zoneId) {
    zone = await Zone.findById(profile.zoneId).lean();
  }

  const avatarFileId = runtime?.avatarFileId || latestSelfie?.fileId || null;
  const signedMap = await signFileIdsMap([avatarFileId]);
  const avatarUrl = avatarFileId ? signedMap.get(String(avatarFileId))?.url || null : null;

  const riderCode = runtime?.riderCode || formatRiderCode(profile.referenceNumber, userId);
  const offeredCount = runtime?.offeredCount || 0;
  const acceptedCount = runtime?.acceptedCount || 0;
  const acceptanceRate = offeredCount > 0 ? Math.round((acceptedCount / offeredCount) * 100) : 100;
  const ratingCount = runtime?.ratingCount || 0;
  const rating = ratingCount > 0 ? Number((runtime.ratingSum / ratingCount).toFixed(2)) : 5.0;

  return {
    rider: {
      id: String(user._id),
      email: user.email,
      phone: user.phone,
      fullName: profile.fullName || kyc?.verifiedName || "Rider",
      riderCode,
      referenceNumber: profile.referenceNumber,
      onboardingStatus: profile.status,
      avatarFileId: avatarFileId ? String(avatarFileId) : null,
      avatarUrl,
      badgeQrPayload: createBadgeQrPayload(user._id, riderCode),
    },
    workArea: {
      zoneId: profile.zoneId,
      zoneName: zone?.name || null,
      city: zone?.city || null,
      rideType: profile.rideType,
      deliveryPreference: profile.deliveryPreference,
    },
    vehicle: vehicle
      ? {
          vehicleType: profile.vehicleType,
          vehicleOwnership: profile.vehicleOwnership,
          vehicleNumber: vehicle.vehicleNumber,
          brandModel: vehicle.brandModel,
          fuelType: vehicle.fuelType,
          dlNumber: vehicle.dlNumber,
          dlExpiryDate: vehicle.dlExpiryDate,
        }
      : null,
    identity: kyc
      ? {
          idType: kyc.idType,
          status: kyc.status,
          verifiedName: kyc.verifiedName,
          aadhaarMasked: kyc.aadhaarLast4 ? `XXXX XXXX ${kyc.aadhaarLast4}` : null,
        }
      : null,
    kit: {
      orderStatus: kitOrder?.status || null,
      address: kitAddress
        ? {
            houseNo: kitAddress.houseNo,
            areaStreet: kitAddress.areaStreet,
            pincode: kitAddress.pincode,
            townCity: kitAddress.townCity,
            state: kitAddress.state,
          }
        : null,
    },
    insurance: {
      status: insurance?.status || "PENDING",
      medicalCoverInr: insurance?.medicalCoverInr || deliveryEnv.MEDICAL_COVER_INR,
      accidentalCoverInr: insurance?.accidentalCoverInr || deliveryEnv.ACCIDENTAL_COVER_INR,
      nominee: nominee
        ? {
            nomineeName: nominee.nomineeName,
            relationship: nominee.relationship,
            mobile: nominee.mobile,
            emergencyMobile: nominee.emergencyMobile,
          }
        : null,
    },
    settlement: bank
      ? {
          bankName: bank.bankName,
          branch: bank.branch,
          ifscCode: bank.ifsc,
          accountNumberMasked: `****${bank.accountLast4}`,
          accountType: bank.accountType,
          upiId: bank.upiId,
          verificationStatus: bank.verificationStatus,
        }
      : null,
    stats: {
      prestigeTier: runtime?.prestigeTier || "STARTER",
      totalTripsCompleted: runtime?.totalTripsCompleted || 0,
      carbonTrips: runtime?.carbonTrips || 0,
      rewardPoints: runtime?.rewardPoints || 0,
      acceptanceRate,
      rating,
      walletBalance: runtime?.walletBalance || 0,
    },
    appPreferences: {
      pushNotificationsEnabled: runtime?.appPreferences?.pushNotificationsEnabled ?? true,
      language: runtime?.appPreferences?.language || "en",
      allowAudioAlerts: runtime?.appPreferences?.allowAudioAlerts ?? true,
    },
  };
}

async function updateRiderProfile(userId, payload) {
  const profile = await RiderProfile.findOne({ userId }).lean();
  if (!profile) {
    throw new AppError("NOT_FOUND", 404, "Rider profile not found");
  }

  if (payload.phone !== undefined) {
    const conflict = await RiderUser.findOne({ phone: payload.phone, _id: { $ne: userId } });
    if (conflict) {
      throw new AppError("PHONE_ALREADY_USED", 409, "This phone number is already registered to another rider");
    }
    await RiderUser.findByIdAndUpdate(userId, { phone: payload.phone });
  }

  if (payload.avatarFileId !== undefined) {
    const fileDoc = await FileRecord.findOne({
      _id: payload.avatarFileId,
      ownerUserId: userId,
      deletedAt: null,
    }).lean();
    if (!fileDoc || !["AVATAR", "SELFIE"].includes(fileDoc.purpose) || fileDoc.mimeType === "application/pdf") {
      throw new AppError("VALIDATION_ERROR", 422, "avatarFileId must reference an owned image upload (AVATAR or SELFIE)");
    }
  }

  if (payload.address !== undefined) {
    await KitAddress.findOneAndUpdate(
      { riderId: userId },
      { ...payload.address, riderId: userId },
      { upsert: true, new: true }
    );
  }

  if (payload.avatarFileId !== undefined || payload.appPreferences !== undefined) {
    const riderCode = formatRiderCode(profile.referenceNumber, userId);
    const setOps = {};
    if (payload.avatarFileId !== undefined) {
      setOps.avatarFileId = payload.avatarFileId;
    }
    if (payload.appPreferences !== undefined) {
      if (payload.appPreferences.pushNotificationsEnabled !== undefined) {
        setOps["appPreferences.pushNotificationsEnabled"] = payload.appPreferences.pushNotificationsEnabled;
      }
      if (payload.appPreferences.language !== undefined) {
        setOps["appPreferences.language"] = payload.appPreferences.language;
      }
      if (payload.appPreferences.allowAudioAlerts !== undefined) {
        setOps["appPreferences.allowAudioAlerts"] = payload.appPreferences.allowAudioAlerts;
      }
    }

    await RiderRuntimeState.findOneAndUpdate(
      { riderId: userId },
      {
        $set: setOps,
        $setOnInsert: {
          riderId: userId,
          riderCode,
        },
      },
      { upsert: true, new: true }
    );
  }

  await recordAudit({
    actorUserId: userId,
    action: "RIDER_PROFILE_UPDATED",
    entity: "rider_profiles",
    entityId: userId,
    meta: {
      updatedFields: Object.keys(payload),
    },
  });

  return getRiderProfile(userId);
}

module.exports = {
  getRiderProfile,
  updateRiderProfile,
};
