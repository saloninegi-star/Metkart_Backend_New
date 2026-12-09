const upload = require("../../../middleware/cloudinaryUpload");

const MAX_RETURN_IMAGES = 5;

const uploadReturnImages = upload.fields([
  { name: "image", maxCount: MAX_RETURN_IMAGES },
  { name: "images", maxCount: MAX_RETURN_IMAGES },
]);

module.exports = {
  MAX_RETURN_IMAGES,
  uploadReturnImages,
};
