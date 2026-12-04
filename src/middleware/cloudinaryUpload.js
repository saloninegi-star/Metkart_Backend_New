const multer = require("multer");
const ApiError = require("../utils/ApiError");

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (ALLOWED_IMAGE_MIME_TYPES.has((file.mimetype || "").toLowerCase())) {
    cb(null, true);
  } else {
    cb(new ApiError(400, "Only JPEG, PNG, and WEBP image files are allowed"), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
});

module.exports = upload;
