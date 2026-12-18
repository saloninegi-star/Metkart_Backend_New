const multer = require("multer");

const supportedMimeTypes = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 10,
    fields: 20,
    fieldSize: 10 * 1024,
  },
  fileFilter(req, file, callback) {
    if (!supportedMimeTypes.has(file.mimetype)) {
      const error = new Error("Product images must be JPEG, PNG, or WEBP");
      error.statusCode = 400;
      return callback(error);
    }
    callback(null, true);
  },
});

module.exports = {
  uploadProductImages: upload.array("images", 10),
};
