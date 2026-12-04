const express = require("express");
const authenticateUser = require("../dinning/dining.middleware");
const { uploadRatingPhotos } = require("./rating.upload.middleware");
const {
  createFoodRating,
  getProductRatings,
  getRestaurantRatings,
} = require("./rating.controller");

function createFoodRatingRoutes(config) {
  const router = express.Router();
  const requireUser = authenticateUser(config.jwtSecret);

  // Submit a food dish rating (User Bearer token required; optional Figma tags, comment, and Cloudinary photos)
  router.post("/", requireUser, uploadRatingPhotos, createFoodRating);
  router.post("/:productId", requireUser, uploadRatingPhotos, createFoodRating);

  // Fetch ratings for a restaurant or dish (Public)
  router.get("/restaurant/:restaurantId", getRestaurantRatings);
  router.get("/:productId", getProductRatings);

  return router;
}

module.exports = createFoodRatingRoutes;
