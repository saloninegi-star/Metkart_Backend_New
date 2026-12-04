const upload = require("../../../../middleware/cloudinaryUpload");

const MAX_FILES = 5;

const uploadRatingPhotos = upload.fields([
  { name: "images", maxCount: MAX_FILES },
  { name: "photos", maxCount: MAX_FILES },
  { name: "image", maxCount: MAX_FILES },
  { name: "foodPhotos", maxCount: MAX_FILES },
  { name: "foodPhoto", maxCount: MAX_FILES },
]);

module.exports = {
  MAX_FILES,
  uploadRatingPhotos,
};
