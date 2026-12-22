const router = require("express").Router();
const { verifyAdmin } = require("../../../middleware/adminAuth.middleware");
const { getCustomers, getCustomerById } = require("./customer.controller");

router.get("/", verifyAdmin, getCustomers);
router.get("/:id", verifyAdmin, getCustomerById);

module.exports = router;