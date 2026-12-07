const ApiError = require("../../utils/ApiError");

const PINCODE_REGEX = /^[A-Za-z0-9\s-]{3,12}$/;

function parseCoordinate(raw, name, min, max) {
  if (raw === undefined || raw === null || raw === "") {
    return { error: `${name} is required` };
  }
  if (typeof raw === "boolean" || typeof raw === "object") {
    return { error: `${name} must be a valid number between ${min} and ${max}` };
  }
  const num = typeof raw === "string" ? Number(raw.trim()) : raw;
  if (typeof num !== "number" || !Number.isFinite(num) || num < min || num > max) {
    return { error: `${name} must be a valid number between ${min} and ${max}` };
  }
  return { value: num };
}

function parseOptionalString(raw, name, maxLength) {
  if (raw === undefined) {
    return { provided: false };
  }
  if (raw === null) {
    return { provided: true, value: "" };
  }
  if (typeof raw !== "string") {
    return { error: `${name} must be a string` };
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    return { error: `${name} must be ${maxLength} characters or fewer` };
  }
  return { provided: true, value: trimmed };
}

function validateLocationPayload(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return next(new ApiError(400, "Request body must be a JSON object"));
  }

  const errors = [];
  const latResult = parseCoordinate(body.latitude, "latitude", -90, 90);
  if (latResult.error) errors.push(latResult.error);

  const lngResult = parseCoordinate(body.longitude, "longitude", -180, 180);
  if (lngResult.error) errors.push(lngResult.error);

  const addressResult = parseOptionalString(body.address, "address", 300);
  if (addressResult.error) errors.push(addressResult.error);

  const cityResult = parseOptionalString(body.city, "city", 120);
  if (cityResult.error) errors.push(cityResult.error);

  const stateResult = parseOptionalString(body.state, "state", 120);
  if (stateResult.error) errors.push(stateResult.error);

  const pincodeResult = parseOptionalString(body.pincode, "pincode", 12);
  if (pincodeResult.error) {
    errors.push(pincodeResult.error);
  } else if (
    pincodeResult.provided &&
    pincodeResult.value !== "" &&
    !PINCODE_REGEX.test(pincodeResult.value)
  ) {
    errors.push("pincode must be a valid postal code");
  }

  if (errors.length > 0) {
    return next(new ApiError(400, errors[0], errors));
  }

  req.validatedLocation = {
    latitude: latResult.value,
    longitude: lngResult.value,
    ...(addressResult.provided ? { address: addressResult.value } : {}),
    ...(cityResult.provided ? { city: cityResult.value } : {}),
    ...(stateResult.provided ? { state: stateResult.value } : {}),
    ...(pincodeResult.provided ? { pincode: pincodeResult.value } : {}),
  };

  return next();
}

module.exports = {
  validateLocationPayload,
};
