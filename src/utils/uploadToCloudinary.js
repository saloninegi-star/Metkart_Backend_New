const cloudinary = require("../config/cloudinary");
const ApiError = require("./ApiError");

function ensureCloudinaryConfig() {
  const current = cloudinary.config();
  const cloudName = current.cloud_name || process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = current.api_key || process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = current.api_secret || process.env.CLOUDINARY_API_SECRET?.trim();

  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(
      500,
      "Cloudinary configuration is missing. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in .env"
    );
  }

  if (
    current.cloud_name !== cloudName ||
    current.api_key !== apiKey ||
    current.api_secret !== apiSecret
  ) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
  }
}

const uploadToCloudinary = (fileOrBuffer, folder = "metkart") => {
  const buffer = Buffer.isBuffer(fileOrBuffer) ? fileOrBuffer : fileOrBuffer?.buffer;
  if (!Buffer.isBuffer(buffer)) {
    return Promise.reject(new ApiError(400, "Valid image buffer is required for upload"));
  }

  ensureCloudinaryConfig();

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: "image",
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }
        if (!result?.secure_url) {
          return reject(new ApiError(502, "Failed to upload image to Cloudinary"));
        }

        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          public_id: result.public_id,
          width: result.width ?? null,
          height: result.height ?? null,
          format: result.format ?? null,
          bytes: result.bytes ?? buffer.length,
        });
      }
    );

    uploadStream.end(buffer);
  });
};

const deleteFromCloudinary = async (publicId) => {
  if (!publicId) return null;
  ensureCloudinaryConfig();
  return cloudinary.uploader.destroy(publicId, { resource_type: "image" });
};

uploadToCloudinary.upload = (...args) => uploadToCloudinary(...args);
uploadToCloudinary.deleteFromCloudinary = (...args) => deleteFromCloudinary(...args);

module.exports = uploadToCloudinary;
