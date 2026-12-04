const crypto = require("crypto");
const path = require("path");
const {
  FileRecord,
  RiderDocument,
  KycRecord,
  SelfieCheck,
  BankAccount,
  RiderRuntimeState,
  DeliveryAssignment,
} = require("../models");
const AppError = require("../lib/AppError");
const { storageProvider } = require("../adapters");
const { sniffMimeType } = require("./sniffMime");
const { deliveryEnv } = require("../config/env");

const ALLOWED_PURPOSES = [
  "DL",
  "RC",
  "INSURANCE",
  "FITNESS_CERT",
  "PERMIT",
  "PUC",
  "EV_PURCHASE_BILL",
  "ID_PROOF",
  "CYCLE_PHOTO",
  "AADHAAR_DOC",
  "PAN_DOC",
  "SELFIE",
  "PASSBOOK",
  "AVATAR",
  "PICKUP_ITEM_PHOTO",
  "DELIVERY_ITEM_PHOTO",
  "DELIVERY_SELFIE_PROOF",
];

const IMAGE_ONLY_PURPOSES = [
  "SELFIE",
  "CYCLE_PHOTO",
  "AVATAR",
  "PICKUP_ITEM_PHOTO",
  "DELIVERY_ITEM_PHOTO",
  "DELIVERY_SELFIE_PROOF",
];

const LIVE_CAMERA_PURPOSES = [
  "PICKUP_ITEM_PHOTO",
  "DELIVERY_ITEM_PHOTO",
  "DELIVERY_SELFIE_PROOF",
];

async function uploadFile(userId, purpose, file, rawMetadata = {}) {
  if (!ALLOWED_PURPOSES.includes(purpose)) {
    throw new AppError("VALIDATION_ERROR", 422, `Invalid file purpose '${purpose}'`);
  }

  if (!file || !file.buffer) {
    throw new AppError("BAD_REQUEST", 400, "File buffer is missing");
  }

  if (file.buffer.length > deliveryEnv.UPLOAD_MAX_BYTES) {
    throw new AppError("FILE_TOO_LARGE", 413, `File exceeds limit of ${deliveryEnv.UPLOAD_MAX_BYTES} bytes`);
  }

  const sniffedMime = sniffMimeType(file.buffer);
  if (!sniffedMime) {
    throw new AppError("FILE_TYPE_NOT_ALLOWED", 415, "Unsupported file format. Only JPEG, PNG, WEBP, and PDF are allowed");
  }

  // Reject PDF for selfie, cycle, avatar, and operational live photo proofs
  if (IMAGE_ONLY_PURPOSES.includes(purpose) && sniffedMime === "application/pdf") {
    throw new AppError("FILE_TYPE_NOT_ALLOWED", 415, `PDF is not allowed for purpose ${purpose}`);
  }

  const normalizedMetadata = {};
  if (rawMetadata && typeof rawMetadata === "object") {
    const captureSource = rawMetadata.captureSource
      ? String(rawMetadata.captureSource).trim().toUpperCase()
      : null;

    if (LIVE_CAMERA_PURPOSES.includes(purpose) && captureSource && captureSource !== "LIVE_CAMERA") {
      throw new AppError(
        "GALLERY_UPLOAD_DISABLED",
        422,
        "Gallery uploads are disabled for proof photos; capture via live camera only"
      );
    }

    if (captureSource) normalizedMetadata.captureSource = captureSource;
    else if (LIVE_CAMERA_PURPOSES.includes(purpose)) normalizedMetadata.captureSource = "LIVE_CAMERA";

    if (rawMetadata.assignmentId && /^[0-9a-fA-F]{24}$/.test(String(rawMetadata.assignmentId))) {
      normalizedMetadata.assignmentId = String(rawMetadata.assignmentId);
    }
    if (Number.isFinite(rawMetadata.lat) && rawMetadata.lat >= -90 && rawMetadata.lat <= 90) {
      normalizedMetadata.lat = rawMetadata.lat;
    }
    if (Number.isFinite(rawMetadata.lng) && rawMetadata.lng >= -180 && rawMetadata.lng <= 180) {
      normalizedMetadata.lng = rawMetadata.lng;
    }
    if (rawMetadata.capturedAt) {
      const parsedDate = new Date(rawMetadata.capturedAt);
      if (!Number.isNaN(parsedDate.getTime())) {
        normalizedMetadata.capturedAt = parsedDate.toISOString();
      }
    }
    if (rawMetadata.stampLabel) {
      normalizedMetadata.stampLabel = String(rawMetadata.stampLabel);
    }
  }

  const ext = sniffedMime === "application/pdf" ? ".pdf" : sniffedMime === "image/png" ? ".png" : sniffedMime === "image/webp" ? ".webp" : ".jpg";
  const storageKey = `${purpose.toLowerCase()}_${Date.now()}_${crypto.randomBytes(8).toString("hex")}${ext}`;
  const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");

  await storageProvider.put(storageKey, file.buffer, sniffedMime);

  const fileDoc = await FileRecord.create({
    ownerUserId: userId,
    purpose,
    storageKey,
    mimeType: sniffedMime,
    sizeBytes: file.buffer.length,
    sha256,
    metadata: normalizedMetadata,
  });

  return {
    fileId: fileDoc._id.toString(),
    purpose: fileDoc.purpose,
    mimeType: fileDoc.mimeType,
    sizeBytes: fileDoc.sizeBytes,
    url: storageProvider.signedUrl(fileDoc.storageKey, 600),
    metadata: fileDoc.metadata || {},
    createdAt: fileDoc.createdAt,
  };
}

async function deleteFile(userId, fileId) {
  const fileDoc = await FileRecord.findOne({ _id: fileId, ownerUserId: userId });
  if (!fileDoc) {
    throw new AppError("FILE_NOT_FOUND", 404, "File not found or access denied");
  }

  // Check if referenced by any record
  const [docRef, kycRef, selfieRef, bankRef, avatarRef, assignmentRef] = await Promise.all([
    RiderDocument.findOne({ fileId }),
    KycRecord.findOne({ documentFileId: fileId }),
    SelfieCheck.findOne({ fileId }),
    BankAccount.findOne({ passbookFileId: fileId }),
    RiderRuntimeState.findOne({ avatarFileId: fileId }),
    DeliveryAssignment.findOne({
      $or: [
        { pickupPhotoFileId: fileId },
        { deliveryItemPhotoFileId: fileId },
        { deliverySelfieFileId: fileId },
      ],
    }),
  ]);

  if (docRef || kycRef || selfieRef || bankRef || avatarRef || assignmentRef) {
    throw new AppError("BAD_REQUEST", 400, "File is currently in use and cannot be deleted");
  }

  await storageProvider.delete(fileDoc.storageKey);
  await FileRecord.findByIdAndUpdate(fileId, { deletedAt: new Date() });

  return { deleted: true };
}

module.exports = {
  uploadFile,
  deleteFile,
};
