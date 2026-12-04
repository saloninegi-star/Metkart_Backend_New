# Metkart Rider Application — Post-Onboarding Screens Analysis, Endpoint Mapping & Backend Integration Plan

> **Analysis Date:** 2026-11-28  
> **Repository State:** `a54454c` (`auth`, `onboarding`, `uploads`, `zones`, `ifsc`, `admin`, brute-force login protection, and password reset implemented under `src/modules/delivery/`)  
> **UI Reference Analyzed:** `Metkart_(4).zip` (13 post-onboarding mobile screen mockups)  
> **Architectural Objective:** Integrate every post-onboarding rider screen seamlessly into the existing `src/modules/delivery/` modular monolith while keeping all existing auth and onboarding contracts 100% backward-compatible.

---

## 1. Existing Backend Readiness Baseline (Verified)

### 1.1 Already Implemented & Production-Baseline Modules (Preserve As-Is)
* **Mounts (`src/app.js` & `src/modules/delivery/index.js`):**
  * Dedicated Rider routers mounted identically at `/api/delivery/*` and `/api/rider/*`.
  * Direct v1 spec mounts at `/api/v1/rider/onboarding`, `/api/v1/zones`, `/api/v1/uploads`, `/api/v1/ifsc`, `/api/v1/admin`, `/api/admin/delivery`, and delegated auth on `/api/v1/auth/*`.
  * Core middleware pipeline already in place: `requestIdMiddleware`, `noSqlSanitizer`, Zod `validate`, `idempotencyMiddleware`, `rateLimit.middleware`, `riderAuth`, `adminAuth`, and `deliveryErrorHandler`.
* **21 Existing Mongoose Models (`src/modules/delivery/models/index.js`):**
  * Auth & Security: `RiderUser`, `OtpSession`, `RefreshToken`, `PasswordResetToken`, `LoginAttempt`.
  * Onboarding & Compliance: `RiderProfile`, `Zone` (`2dsphere`), `Vehicle`, `FileRecord`, `RiderDocument`, `KycRecord`, `SelfieCheck`, `KitAddress`, `InsuranceNominee`, `BankAccount`, `UpiVerification`, `KitOrder`, `InsuranceEnrollment`.
  * Infra & Audit: `IdempotencyKey`, `Counter`, `AuditLog`.
* **Storage Adapter (`src/modules/delivery/adapters/index.js`):**
  * HMAC-signed download URLs via `storageProvider.signedUrl(storageKey, expiresInSeconds)` (`/api/v1/uploads/download/:storageKey`) and MIME sniffing (`sniffMime.js`).

### 1.2 Critical Gaps Identified Against the 13 Screens
1. **No Rider Operational State or Trip Engine:** No runtime duty status (`OFFLINE` / `WAITING_FOR_OFFERS` / `ON_TRIP`), live GPS coordinates, online shift duration tracker, daily target progress, prestige tier progression, offer feed/dispatch engine, or trip state machine exists yet.
2. **Upload Purposes Cover Onboarding Only:** `FileRecord.purpose` (`models/index.js`) and `ALLOWED_PURPOSES` (`uploads.service.js`) exclude operational proof uploads (`PICKUP_ITEM_PHOTO`, `DELIVERY_ITEM_PHOTO`, `DELIVERY_SELFIE_PROOF`, `AVATAR`) and proof capture telemetry (`LIVE_CAMERA`, coordinates, server timestamp).
3. **Wallet Ledger & Instant Payout Engine Missing:** `BankAccount` and verified `upiId` exist, but there is no settlement balance ledger, `RiderTransaction` history, `PayoutRequest` processor, or receipt endpoint.
4. **Cross-Module Order & Vendor Integration Missing:**
   * `UserOrder` (`src/modules/user/orders/order.model.js`) only stores `{ userId, productIds, status: ["pending", "confirmed", "cancelled"] }`—no pickup/drop GeoJSON coordinates, payment mode (`PREPAID` vs `PAY_ON_DELIVERY`), vendor pickup PIN, customer delivery PIN, or assigned rider link.
   * `Vendor` (`src/modules/vendor/dashboard/dashboard.controller.js`) returns static zeroed metrics and has no endpoint to show the **Vendor Pickup Code** or view rider-uploaded pickup/delivery photos.
5. **Approval Lifecycle Gaps (`admin.service.js`):**
   * Approving a rider creates `KitOrder` (`PENDING_SHIPMENT`) and `InsuranceEnrollment` (`status: "PENDING"`), whereas the **You are Approved!** screen states *"Insurance active — ₹1 Lakh medical + ₹10 Lakh accident"* and introduces `STARTER` prestige tier and the *"₹100 on your first 5 deliveries"* welcome bonus.

---

## 2. Screen-by-Screen Functional Analysis (`Metkart_(4).zip`)

| # | Screen File | Screen Title & State | Key Data Displayed | User Actions & Controls |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `Html → Body → Main.png` | **You are Approved!** *(Post-Approval Welcome)* | Avatar, name, `GOMETKART RIDER` + `Verified` badge, **Rider QR code**, `RIDER ID` (`GM-RDR-20458`), `ZONE`, `TIER` (`Starter`), Welcome Bonus card (`₹100 on first 5 deliveries`), Free Benefits (`Rider Kit — dispatching in 5 to 7 days`, `Insurance active — ₹1L medical + ₹10L accident`), Quick Start guide, Platinum 25-trip goal | Tap **`Start Earning ->`** (acknowledges welcome & enters Home); scan/view Rider QR badge |
| 2 | `Rider Home — Today's Incentive.png` | **Rider Home — Offline** | Avatar + status dot, zone (`Sector 4, NCR`), header **Support**, **Notifications** (`2` badge), **Logout**, `RIDER PRESTIGE SUITE • OFFLINE`, guarantee callout, Prestige Tier (`ACC. RATE 98%`, `RATING ★ 4.95 Top 3%`, `CARBON TRIPS 3 Level 4`, Platinum 25-trip bar), `TODAY'S INCENTIVE` (`PEAK 12–3 PM \| 7–10 PM`, `+Rs 15 / ride`, `Rs 800`), `GOMETKART SETTLEMENT EARNINGS` (`₹890.00`, `Instant Cashout Live`, `SBI Savings Account: ****1234`), `TODAY'S ACTIVITY` (`Trips 0`, `Online Time 0h 0m`, `Today's Earnings ₹0`), Bottom Nav (`Home`, `Orders`, `Map`, `Earnings`, `Profile`) | **`GO ONLINE`**, **`View all incentives >`**, **`INSTANT PAYOUT`**, Support button, Notifications bell, Logout icon, Bottom Nav tab switches |
| 3 | `Html → Body → Main-4.png` | **Rider Home — Online & Offers Feed** | Status `● WAITING FOR OFFERS`, `LIVE HIGH DEMAND MAP` (`PEAK HOURS ACTIVE`, rider pin, hotspots e.g. `Sector 4 (Very High)`, `~3 mins` next booking ETA, `Live Surge Payouts active`), `DAILY TARGET GOALS` (`PEAK +RS 15 TILL 3 PM`, `₹480 / ₹800`, `3 OF 5 RIDES DONE`, `₹320 TO UNLOCK ₹150 BONUS`), category tabs (`All`, `Food`, `Quick`, `E-com`, `Courier`, `Return...`), primary offer card (`NEW TRIP OFFER`, `00:20` timer, payout, distance, ETA, `+Eco Pts`, pickup/drop, photo requirement notice) + multi-vertical queued cards (`FOOD`, `E-COM · 8 STOPS`, `COURIER`, `RETURN`, `SCRAP · EST. 40 KG`), Prestige & Settlement cards | **`GO OFFLINE`**, **`View all >`** incentives, filter chips (`All`/`Food`/`Quick`/`E-com`/`Courier`/`Return`), **`PASS OFFER` / `PASS`**, **`ACCEPT TRIP` / `ACCEPT`**, **`INSTANT PAYOUT`**, Bell, Logout |
| 4 | `Active Trip_ Navigate to Pickup.png` | **Active Trip — Navigate to Pickup** | `GM-ORD-4821 • Pickup in 6 mins`, `● ON TRIP`, live GPS route polyline, `ETA TO PICKUP` & `DISTANCE`, 4-stage stepper (`Accepted` ✓ -> **`Pickup`** -> `Delivery` -> `Completed`), Pickup Details (merchant name/address, `GROCERY` chip, itemized list with quantities/weights), Drop Preview (customer name/address + `Delivery PIN required`), `THIS TRIP EARNINGS` (`Rs 85`, `+Rs 15 Peak Bonus`, distance, ETA, `+25 Eco Pts`) | Call / Chat merchant buttons, **`START NAVIGATION`** (native Maps handoff), **`I'VE ARRIVED AT PICKUP`**, **`Cancel Trip`** |
| 5 | `Arrived at Pickup_ Verify Order.png` | **Verify Order — Standard Pickup** | `GM-ORD-4821 • Arrived at Pickup`, `● AT PICKUP`, 4-stage stepper, geofence confirmation (`You are at the pickup point`), 4-digit **Vendor Pickup Code** prompt (`Vendor shows this code in the GoMetkart Vendor app`), checkable order items (`3 of 3 checked`, seal prompt), **Mandatory Live-Camera Pickup Photo** (`LIVE CAMERA ONLY`, `Gallery upload is disabled`, checklist: `Package is sealed`, `Label is visible`, `Bill is visible`, auto-stamped preview + `Photo saved`), footer order earnings bar | Call / Chat merchant, **`Enter Code`** (4-digit PIN), check off items, **`Take Pickup Photo`** / **`Retake`**, **`CONFIRM PICKUP & START DELIVERY`**, **`Report a problem with the order`** |
| 6 | `Verify Order_ Grocery.png` | **Verify Order — Grocery Variant** | Same header, stepper, Vendor Pickup Code, and Live Camera Pickup Photo; adds grocery-specific item checklist (`COLD ITEM`, `FRAGILE` tags, `2 of 5 items checked`), **out-of-stock substitutions toggle**, and `"Keep cold items in the insulated bag"` advisory | Toggle **`Allow substitutions if an item is out of stock`**, check items, enter code, take/retake photo, **`CONFIRM PICKUP & START DELIVERY`**, **`Report a problem`** |
| 7 | `Live Camera_ Photo Proof.png` | **Live Camera Capture Overlay** | Fullscreen camera frame (`● LIVE CAMERA ONLY`), framing guide (`Keep item, label and bill inside the frame`), watermark metadata strip (`GM-ORD-4821 · time · GM-RDR-20458 · GPS on`) | Close (`X`), Flash toggle, Shutter capture button, Camera switch (rear/front), **gallery selection strictly disabled** |
| 8 | `Html → Body → Main-3.png` | **Out for Delivery** | `GM-ORD-4821 • Deliver in 12 mins`, `● ON THE WAY`, Live GPS map to customer, `ETA` (`12 mins On Time`) & `DISTANCE` (`2.4 km`), 4-stage stepper (`Accepted` ✓, `Pickup` ✓, **`Delivery`** active), Customer card (name, **`Pay on Delivery ₹649`** pill if POD, address, delivery note `"Leave with security if not home"`, `GROCERY` + `Delivery PIN required`), Pickup Photo confirmation snippet (`Pickup photo sent to vendor and admin`), `EARNINGS` bar | Call / Chat customer buttons, **`START NAVIGATION`**, **`I'VE ARRIVED AT CUSTOMER`**, **`Customer not reachable?`** |
| 9 | `Html → Body → Main-2.png` | **Handover — Customer PIN & POD QR** | Customer card + Call/Chat buttons, 4-digit **Delivery PIN** (`Ask the customer for the 4-digit PIN`), **Pay on Delivery** card (`Waiting for payment` -> `✓ Payment received ₹649 via UPI`, dynamic UPI QR code `"Show this QR to the customer"`) | Enter 4-digit Delivery PIN, show UPI QR & poll/receive live payment status, **`Confirm and take delivery photo`**, **`Can't deliver?`** |
| 10 | `Delivery Photo.png` | **Delivery Photo Capture (`1 Item photo` \| `2 Selfie`)** | `GM-ORD-4821 • LIVE CAMERA ONLY`, 2-step segmented indicator (`1 Item photo` active \| `2 Selfie`), auto-stamp overlay (`GM-ORD-4821 · time · location · GM-RDR-20458`), check pills (`Item`, `Label`, `Bill`), notice `"Visible to the customer, vendor and GoMetkart admin."` | Flash toggle, Capture shutter, Camera flip, Back navigation |
| 11 | `Delivery Proof.png` | **Delivery Proof Review & Submit** | `ITEM PHOTO` preview (`✓ Label and bill visible`) alongside `YOUR SELFIE WITH THE ITEM` (`REQUIRED` slot), compliance pills (`Item in frame`, `Label visible`, `Bill visible`), watermark strip (`Auto stamp: GM-ORD-4821 · time · GPS · GM-RDR-20458`), sharing notice | Tap **`Take live selfie`** card -> captures step 2 selfie, tap **`Submit proof`** (completes delivery!) |
| 12 | `Delivery Completed.png` | **Delivery Completed & Rate Customer** | `Delivery completed` · `Order GM-ORD-4821`, `TRIP EARNINGS: You earned ₹100 (Delivery ₹85 + Peak bonus ₹15)`, `DAILY TARGET` progress bar (`₹580 of ₹800 — ₹220 to reach today's target`), `+10 reward points`, **Rate the customer** card (1–5 stars, tags: `Polite`, `On time`, `Easy to find`, `Rude`, optional note) | Select stars, tags, enter note, tap **`Submit and go online`** or **`View order details`** |
| 13 | `Html → Body → Main-1.png` | **Instant Payout Receipt ("Wages Dispatched")** | `TRANSACTION SUCCESSFUL`, `Wages Dispatched`, netbanking settlement note (`~5 mins` to `****1234`), `REFERENCE ID` (`GM-TXN-88999870`), `TRANSFER DESTINATION`, `TRANSFERRED AMOUNT` (`₹480.00`), `"Instant Cashout • Zero payout charges"` | **`DISMISS RECEIPT`**, **`Download Receipt`**, **`View payout history >`** |

---

## 3. Screen-to-Endpoint Mapping Matrix

All Rider endpoints below mount inside `src/modules/delivery/index.js` so they are automatically served on **both `/api/delivery/*` and `/api/rider/*`**.

### 3.1 Middleware Tiers
* **`riderAuth`** *(existing)* — Valid JWT (`role: "RIDER"`), active user, verified email. Used by onboarding, profile read, welcome check, logout.
* **`approvedRiderAuth`** *(new)* — Runs `riderAuth` + verifies `RiderProfile.status === "APPROVED"` (otherwise returns `403 ONBOARDING_NOT_APPROVED`). Gates all shift, map, offer, trip, earnings, and payout endpoints.

### 3.2 Complete Mapping Table

| Screen / Control | Method & Path | Auth & Middleware | Purpose & Key Request / Response Behavior |
| :--- | :--- | :--- | :--- |
| **Approved Welcome Screen** (`Main.png`) | `GET /delivery/onboarding/status` *(extend)* or `GET /delivery/dashboard/welcome` | `riderAuth` | Returns approval summary: `status: "APPROVED"`, `riderCode`, `fullName`, `zoneName`, `avatarUrl`, `badgeQrPayload`, `prestigeTier: "STARTER"`, `welcomeBonus` progress (`0/5`, `₹100`), `kitOrder.status`, `insurance.status: "ACTIVE"`, `welcomeAcknowledged`. |
| **`Start Earning ->` CTA** (`Main.png`) | `POST /delivery/dashboard/welcome-ack` | `approvedRiderAuth` | Marks `RiderRuntimeState.welcomeAcknowledgedAt = now` so the celebration screen shows once on first approval. |
| **Header Logout Icon** (`Home`, `Main-4`) | `POST /delivery/auth/logout` *(+ `/api/v1/auth/logout`)* | `riderAuth` | Revokes refresh token family (`RefreshToken.revokedAt`), forces `RiderRuntimeState.isOnline = false` if no active trip (rejects `409 ACTIVE_TRIP_IN_PROGRESS` or keeps trip intact per policy—recommended: disallow offline transition unless paused). |
| **Header Bell Icon (`2`)** | `GET /delivery/notifications`<br>`PATCH /delivery/notifications/:id/read`<br>`PATCH /delivery/notifications/read-all` | `riderAuth` | Paginated rider notifications (approval, welcome bonus, bonus unlocked, payout cleared, system alerts) + unread count (`2`) + mark read. |
| **Header Support Icon** (`Home`) | `GET /delivery/support/topics`<br>`POST /delivery/support/tickets` | `riderAuth` | Support FAQs/helpline info + raise rider support ticket (general or linked to an `assignmentId`). |
| **Rider Home Hydration** (`Home` / `Main-4`) | `GET /delivery/dashboard` | `approvedRiderAuth` | Single bootstrap payload: `rider` (avatar, name, zone, tier), `duty` (`isOnline`, `statusText`), `today` (`tripsCount`, `onlineSeconds`, `earnings` after IST midnight rollover), `dailyTarget` (`earned`, `target`, `ridesDone`, `targetRides`, `bonusAmount`, `peakBonusPerRide`, `peakWindowLabel`), `prestige` (`tier`, `acceptanceRate`, `rating`, `percentileLabel`, `carbonTrips`, `level`, `platinumTargetTrips`), `wallet` (`balance`, `maskedBank`, `instantCashoutEnabled`), `unreadNotificationCount`, `activeAssignment` (if mid-trip). |
| **`GO ONLINE` / `GO OFFLINE`** | `PATCH /delivery/duty-status` | `approvedRiderAuth` | Body `{ isOnline, lat?, lng? }`. Starts/closes shift timing interval (`onlineSessionStartedAt` -> accumulates `onlineSecondsToday`). Blocks going `OFFLINE` (`409 ACTIVE_TRIP_IN_PROGRESS`) while holding an active accepted trip. |
| **Live GPS & High Demand Map** (`Main-4`, `Active Trip`, `Out for Delivery`) | `POST /delivery/location`<br>`GET /delivery/demand-map` | `approvedRiderAuth` | `POST /location` stores GeoJSON `[lng, lat]` in `RiderRuntimeState` + emits Socket.IO location update to active trip subscribers; `GET /demand-map` returns active zone hotspots, surge state, `peakHoursActive`, `expectedNextBookingMinutes`. |
| **`View all incentives >`** (`Home`, `Main-4`) | `GET /delivery/incentives` | `approvedRiderAuth` | Lists active incentive campaigns (Peak Hour bonus schedule, Daily Target `₹800`/`5` rides -> `+₹150`, Welcome First-5-Deliveries `₹100`, Platinum `25`-trip milestone). |
| **Offer Feed & Category Filter** (`Main-4`) | `GET /delivery/offers?category=ALL` *(+ WebSocket `offer:new`)* | `approvedRiderAuth` | Filters active non-expired offers by `category` (`ALL`, `FOOD`, `QUICK`, `E_COM`, `COURIER`, `RETURN`, `SCRAP`), expiring stale offers cleanly and returning `expiresInSeconds`, `estPayout`, `ecoPoints`, `distanceKm`, `estMinutes`, `stopCount`, `photoProofRequired`. |
| **`ACCEPT TRIP` / `PASS OFFER`** (`Main-4`) | `POST /delivery/offers/:orderId/accept`<br>`POST /delivery/offers/:orderId/reject` | `approvedRiderAuth` + `idempotency` | **Accept:** Atomic `findOneAndUpdate({ _id, status: "OFFERED", expiresAt: { $gt: now } })` + ensures rider has no other active trip (`409 ACTIVE_TRIP_EXISTS`) or returns `409 OFFER_EXPIRED`. **Reject/Pass:** Marks offer passed for this rider, updates acceptance rate denominator, triggers re-dispatch. |
| **`I'VE ARRIVED AT PICKUP`** (`Active Trip`) | `POST /delivery/orders/:orderId/arrive-pickup` | `approvedRiderAuth` | Validates state `ROUTING_TO_STORE -> AT_PICKUP`, checks GPS distance against merchant coords (`geofenceVerified`, configurable warning/threshold), returns itemized order & checklist. |
| **`Cancel Trip`** (`Active Trip`) | `POST /delivery/orders/:orderId/cancel` | `approvedRiderAuth` | Allowed only **before** pickup confirmation (`ROUTING_TO_STORE` / `AT_PICKUP`); requires `{ reasonCode, note? }`, records unassign penalty/metric, re-queues order for dispatch. |
| **Call / Chat Merchant or Customer** | `POST /delivery/orders/:orderId/contact` | `approvedRiderAuth` | Authorizes active trip participant & returns masked proxy phone or chat thread metadata without leaking personal numbers across unrelated riders. |
| **Order Item Checklist & Grocery Substitution Toggle** (`Verify Order`) | `PATCH /delivery/orders/:orderId/pickup-checklist` | `approvedRiderAuth` | Persists checked item IDs (`checkedItemIds[]`) and `allowSubstitutions` boolean in `DeliveryAssignment` so checklist progress survives app reloads. |
| **`Enter Code` (Vendor 4-Digit PIN)** (`Verify Order`) | `POST /delivery/orders/:orderId/verify-pickup-code` | `approvedRiderAuth` | Verifies `{ code }` (4 digits) against hashed/stored `vendorPickupPin` (`422 INVALID_PICKUP_PIN` on mismatch, attempt-throttled) and sets `pickupPinVerifiedAt`. |
| **`Take Pickup Photo` / Delivery Item & Selfie Photos** (`Live Camera`, `Delivery Photo`, `Delivery Proof`) | `POST /delivery/uploads` *(existing `/uploads` & `/api/v1/uploads`)* | `riderAuth` + `idempotency` | Extend `ALLOWED_PURPOSES` with `PICKUP_ITEM_PHOTO`, `DELIVERY_ITEM_PHOTO`, `DELIVERY_SELFIE_PROOF`, `AVATAR` (images only, reject PDF). Stores capture metadata (`captureSource: "LIVE_CAMERA"`, `lat`, `lng`, `capturedAt`, `assignmentId`). |
| **`CONFIRM PICKUP & START DELIVERY`** (`Verify Order`) | `POST /delivery/orders/:orderId/confirm-pickup` | `approvedRiderAuth` + `idempotency` | Guards `AT_PICKUP`, verifies `pickupPinVerifiedAt != null`, all required checklist items checked, and `pickupPhotoFileId` uploaded & owned by rider (`PICKUP_ITEM_PHOTO`) -> transitions `AT_PICKUP -> ROUTING_TO_CUSTOMER`. Syncs pickup photo signed URL to Vendor/Customer/Admin views. |
| **`Report a problem with the order`** (`Verify Order`) | `POST /delivery/orders/:orderId/report-issue` | `approvedRiderAuth` | Records pickup issue (`MISSING_ITEM`, `UNSEALED`, `VENDOR_DELAY`, `OUT_OF_STOCK`), creates vendor/admin alert, optionally marks trip held/escalated. |
| **`I'VE ARRIVED AT CUSTOMER`** (`Out for Delivery`) | `POST /delivery/orders/:orderId/arrive-customer` | `approvedRiderAuth` | Transitions `ROUTING_TO_CUSTOMER -> AT_CUSTOMER`; initializes Delivery PIN state and (if `paymentMode === "PAY_ON_DELIVERY"`) ensures UPI QR payload is attached. |
| **`Customer not reachable?` / `Can't deliver?`** | `POST /delivery/orders/:orderId/delivery-issue` | `approvedRiderAuth` | Records failed delivery attempt (`CUSTOMER_UNREACHABLE`, `WRONG_ADDRESS`, `PAYMENT_REFUSED`) or security-drop eligibility when order allows `"Leave with security if not home"`. |
| **Pay on Delivery Dynamic UPI QR** (`Handover`) | `POST /delivery/orders/:orderId/payment/pod-qr`<br>`GET /delivery/orders/:orderId/payment/status`<br>`POST /webhooks/pod-payment` | `approvedRiderAuth` (webhook HMAC verified) | Generates UPI QR string + merchant ref for `collectibleAmount`; polls/receives webhook updating `podStatus: "PAID"` in real time via Socket.IO + polling endpoint. |
| **4-Digit Customer Delivery PIN** (`Handover`) | `POST /delivery/orders/:orderId/verify-delivery-pin` | `approvedRiderAuth` | Verifies `{ pin }` (4 digits) against `customerDeliveryPin` (or security-drop override if allowed) and validates `podStatus === "PAID"` for POD orders before proceeding to delivery photo capture. |
| **`Submit proof` (Final Completion)** (`Delivery Proof`) | `POST /delivery/orders/:orderId/delivery-proof` | `approvedRiderAuth` + `idempotency` | Inside a **MongoDB transaction**: validates `deliveryPinVerifiedAt`, POD clearance (if POD), `DELIVERY_ITEM_PHOTO` `itemPhotoFileId`, and `DELIVERY_SELFIE_PROOF` `selfiePhotoFileId` -> transitions `AT_CUSTOMER -> COMPLETED`, credits `walletBalance` (`basePay + peakBonus` + unlocked Welcome/Daily Target bonuses), increments `tripsToday`, `totalTripsCompleted`, `carbonTrips`, `rewardPoints`, promotes tier (`PLATINUM` at 25), writes `RiderTransaction` ledger rows, updates `UserOrder` + sends notifications! |
| **`Submit and go online`** (`Delivery Completed`) | `POST /delivery/orders/:orderId/rate-customer` | `approvedRiderAuth` | Body `{ stars: 1..5, tags: ["POLITE", "ON_TIME", "EASY_TO_FIND", "RUDE"], note?, goOnline?: true }`. Stores `CustomerRating`, optionally sets `isOnline = true`, and returns updated dashboard state. |
| **`View order details`** (`Delivery Completed`, `Orders` tab) | `GET /delivery/orders/:orderId`<br>`GET /delivery/orders/history` | `approvedRiderAuth` | Single trip receipt (items, earnings breakdown, bonus, timestamped proof URLs) + paginated trip history (`Orders` bottom tab). |
| **`INSTANT PAYOUT`** (`Home`, `Main-4`, `Wages Dispatched`) | `POST /delivery/payouts/instant`<br>`GET /delivery/payouts`<br>`GET /delivery/payouts/:payoutId/receipt` | `approvedRiderAuth` + `idempotency` | **Atomic conditional debit** (`walletBalance: { $gte: amount }`) inside transaction -> calls `PayoutProvider` (`CircuitBreaker`) -> creates `PayoutRequest` (`GM-TXN-...`) & debit `RiderTransaction` -> returns `Wages Dispatched` receipt (`referenceId`, `destinationDisplay`, `transferredAmount`, `newBalance`). `GET .../receipt` streams downloadable receipt; `GET /payouts` backs `View payout history >` + `Earnings` tab. |
| **Bottom Nav `Earnings` & `Profile` Tabs** | `GET /delivery/earnings/transactions`<br>`GET /delivery/profile` & `PATCH /delivery/profile` | `approvedRiderAuth` / `riderAuth` | `Earnings`: paginated ledger (`delivery_earning`, `daily_bonus`, `welcome_bonus`, `payout`, `eco`). `Profile`: Rider-specific profile aggregation + mutable contact/address/avatar/preferences updates. |

---

## 4. Database Schema Extensions (Seamless Integration with `models/index.js`)

Add these schemas cleanly alongside the 21 existing models in [src/modules/delivery/models/index.js](file:///c:/Users/Pearl-Admin/Metkart_Backend_New/src/modules/delivery/models/index.js):

1. **Extend Existing `FileRecord` (`files`):**
   * Add `"PICKUP_ITEM_PHOTO"`, `"DELIVERY_ITEM_PHOTO"`, `"DELIVERY_SELFIE_PROOF"`, `"AVATAR"` to `purpose` enum.
   * Add optional `metadata: { captureSource: String, lat: Number, lng: Number, capturedAt: Date, assignmentId: ObjectId, stampLabel: String }`.
2. **`RiderRuntimeState` (`rider_runtime_states`) — 1:1 per Rider:**
   * `riderId` (unique FK -> `RiderUser`), `riderCode` (String, e.g. `GM-RDR-...` / `RDR-...`), `welcomeAcknowledgedAt`, `isOnline` (Boolean), `statusText` (`"OFFLINE" | "WAITING_FOR_OFFERS" | "ON_TRIP"`).
   * `currentLocation` (GeoJSON `Point`, `2dsphere`), `lastLocationAt`.
   * Shift & Day Metrics (`lastStatsDate` `YYYY-MM-DD` IST): `onlineSessionStartedAt`, `onlineSecondsToday`, `tripsToday`, `todayEarnings`, `todayRidesForTarget`, `dailyBonusClaimedDate`.
   * Lifetime & Prestige Metrics: `walletBalance` (Number >= 0), `totalTripsCompleted`, `carbonTrips`, `rewardPoints`, `ecoPoints`, `offeredCount`, `acceptedCount`, `ratingSum`, `ratingCount`, `prestigeTier` (`"STARTER" | "GOLD_STAR_RIDER" | "PLATINUM"`), `welcomeDeliveriesCount`, `welcomeBonusCreditedAt`.
   * Preferences: `appPreferences` (`pushNotificationsEnabled`, `language`, `allowAudioAlerts`).
3. **`DeliveryAssignment` (`delivery_assignments`) — Core Trip Lifecycle:**
   * `orderCode` (unique, e.g. `GM-ORD-4821`), `sourceType` (`"USER_ORDER" | "SCRAP_PICKUP" | "COURIER" | "RETURN" | "MANUAL"`), `sourceOrderId` (ObjectId), `vertical` (`"FOOD" | "QUICK" | "E_COM" | "COURIER" | "RETURN" | "SCRAP"`).
   * `riderId` (ObjectId FK), `zoneId` (String FK -> `Zone`), `stopCount` (Number, default `1`).
   * Snapshots: `merchant` (`vendorId`, `name`, `address`, `coords: [lng, lat]`, `maskedPhone`), `customer` (`userId`, `name`, `address`, `coords: [lng, lat]`, `maskedPhone`, `deliveryInstruction`, `allowSecurityDrop`).
   * `items`: `[{ itemId, name, qtyLabel, handlingTags: ["COLD_ITEM" | "FRAGILE"], checked: Boolean, outOfStock: Boolean }]`, `allowSubstitutions` (Boolean).
   * Financial & Incentives: `basePay`, `peakBonus`, `estEarnings`, `rewardPoints` (`10`), `ecoPoints` (`25`), `distanceKm`, `estMinutes`.
   * Payment (`PAY_ON_DELIVERY`): `paymentMode` (`"PREPAID" | "PAY_ON_DELIVERY"`), `collectibleAmount`, `podStatus` (`"NOT_REQUIRED" | "PENDING" | "PAID"`), `podQrPayload`, `podProviderRef`, `podPaidAt`.
   * Verification & Proofs: `vendorPickupPinHash` (and plaintext visible strictly to Vendor app), `pickupPinVerifiedAt`, `pickupPinAttempts`, `pickupPhotoFileId`, `pickupPhotoMeta`, `customerDeliveryPinHash` (plaintext visible strictly to Customer app), `deliveryPinVerifiedAt`, `deliveryPinAttempts`, `deliveryItemPhotoFileId`, `deliverySelfieFileId`, `deliveryProofSubmittedAt`.
   * State Machine: `status` (`"OFFERED" | "PASSED" | "EXPIRED" | "ROUTING_TO_STORE" | "AT_PICKUP" | "ROUTING_TO_CUSTOMER" | "AT_CUSTOMER" | "COMPLETED" | "CANCELLED" | "FAILED_DELIVERY"`), timestamps (`offeredAt`, `expiresAt`, `acceptedAt`, `arrivedPickupAt`, `pickedUpAt`, `arrivedCustomerAt`, `completedAt`, `cancelledAt`), `issueReports: [...]`.
   * Indexes: `{ riderId: 1, status: 1 }`, `{ status: 1, vertical: 1, expiresAt: 1 }`, `{ sourceType: 1, sourceOrderId: 1 }`.
4. **`RiderTransaction` (`rider_transactions`):**
   * `riderId`, `assignmentId` (nullable), `payoutRequestId` (nullable), `type` (`"DELIVERY_EARNING" | "PEAK_BONUS" | "DAILY_TARGET_BONUS" | "WELCOME_BONUS" | "PAYOUT" | "REWARD_POINTS"`), `title`, `description`, `amount` (Number), `balanceAfter` (Number), `pointsDelta` (Number), `metadata`.
   * Index: `{ riderId: 1, createdAt: -1 }`, `{ riderId: 1, type: 1, createdAt: -1 }`.
5. **`PayoutRequest` (`payout_requests`):**
   * `riderId`, `referenceId` (unique e.g. `GM-TXN-...`), `amount` (Number > 0), `feeAmount` (`0`), `method` (`"BANK" | "UPI"`), `destinationMasked` (e.g. `SBI Savings Account: ****1234`), `bankAccountId`, `status` (`"PROCESSING" | "SUCCESS" | "FAILED"`), `providerRef`, `utrNumber`, `failureReason`, `settledAt`.
6. **`CustomerRating` (`customer_ratings`):**
   * `assignmentId` (unique), `riderId`, `customerUserId`, `stars` (`1..5`), `tags` (`["POLITE", "ON_TIME", "EASY_TO_FIND", "RUDE"]`), `note`.
7. **`RiderNotification` (`rider_notifications`) & `RiderSupportTicket` (`rider_support_tickets`):**
   * Notifications with `{ riderId, title, body, category, readAt, actionRoute, meta }` and Support tickets with `{ riderId, assignmentId, subject, category, description, status }`.
8. **Backward-Compatible Cross-Module Additions (`src/modules/user/orders/order.model.js` & Vendor):**
   * Add optional delivery linkage fields on `UserOrder` (`vendorId`, `pickupLocation`, `dropLocation`, `paymentMode`, `vendorPickupPin`, `customerDeliveryPin`, `deliveryStatus`, `assignedRiderId`, `assignmentId`) so existing `createOrder` tests and endpoints remain unaffected.

---

## 5. Phased Implementation Plan

### Phase 0 — Decisions & Foundations (Before Writing Operational Code)
1. **Confirm 6 Open Product Rules:**
   * Canonical Rider Code (`RDR-YYYY-XXXXXX` vs `GM-RDR-...` display format).
   * Exact Prestige Tier thresholds (`Starter` -> `Gold Star Rider` -> `Platinum` at 25 trips) and Welcome Bonus (`₹100` on first 5 deliveries) credit trigger.
   * Whether `COURIER` / `E_COM` / `RETURN` offers in the feed are open to `TWO_WHEELER`/`HEAVY_VEHICLE` riders (`BOTH_DELIVERIES`) or gated.
   * Advisory vs hard geofence radius enforcement (recommended: server records `geofenceVerified` + allows configurable soft override threshold for indoor GPS drift).
   * POD PSP integration (`PROVIDER_MODE=mock` immediate/test-triggerable UPI QR vs live Razorpay/Cashfree webhook).
   * Delivery exception override policy when customer selects *"Leave with security if not home"* alongside PIN requirement.
2. **Infrastructure & Real-Time Wiring:**
   * Add `approvedRiderAuth.middleware.js`.
   * Add optional Socket.IO real-time gateway in `src/server.js` (JWT authenticated namespaces `/rider` and `/orders`) paired with REST endpoints for resilient fallback.
   * Update `admin.service.js -> reviewRider("APPROVE")` to set `InsuranceEnrollment.status = "ACTIVE"`, upsert `RiderRuntimeState`, and emit approval `RiderNotification`.

### Phase 1 — Welcome, Rider Profile, Notifications, Support & Session Logout
* **Modules:** `auth/` (`POST /logout`), `profile/` (`GET/PATCH /profile`), `dashboard/` (`GET /dashboard/welcome`, `POST /welcome-ack`), `notifications/` (`GET/PATCH`), `support/` (`GET/POST`), `uploads/` (add `AVATAR` purpose).
* **Tests:** `test/rider-profile-welcome.test.js` covering non-approved `403`, logout refresh-token revocation + going offline, rider-specific profile hydration/updates, notification counts, and welcome acknowledgement.

### Phase 2 — Rider Home Dashboard, Shift Duty Loop, Demand Map & Incentives
* **Modules:** `dashboard/` (`GET /dashboard`, `PATCH /duty-status`, `POST /location`, `GET /demand-map`, `GET /incentives`).
* **Critical Logic:** IST midnight day-rollover calculation (`lastStatsDate`), `ONLINE TIME` shift stopwatch accounting (`onlineSessionStartedAt`), going-offline guard while on active trip (`409 ACTIVE_TRIP_IN_PROGRESS`), and geospatial zone demand queries.
* **Tests:** `test/rider-dashboard.test.js` covering day-rollover reset, shift time calculation, `409` offline guard during active trip, and demand map hotspot sorting.

### Phase 3 — Multi-Vertical Offer Feed, Dispatch & Pre-Pickup Flow
* **Modules:** `dispatch/` (`GET /offers`, `POST /offers/:orderId/accept`, `POST /offers/:orderId/reject`, `POST /orders/:orderId/arrive-pickup`, `PATCH /orders/:orderId/pickup-checklist`, `POST /orders/:orderId/verify-pickup-code`, `POST /orders/:orderId/confirm-pickup`, `POST /orders/:orderId/cancel`, `POST /orders/:orderId/report-issue`, `POST /orders/:orderId/contact`), `uploads/` (add `PICKUP_ITEM_PHOTO` image-only live capture).
* **Critical Logic:** Atomic `accept` preventing double-assignment races; persistent grocery item check + substitution flag; hashed/throttled 4-digit Vendor Pickup PIN check; mandatory pickup photo before `ROUTING_TO_CUSTOMER`.
* **Tests:** `test/rider-pickup-dispatch.test.js` covering category filtering (`FOOD`/`QUICK`/`E_COM`/`COURIER`/`RETURN`/`SCRAP`), concurrent offer accept race (`409`), invalid PIN rejection, missing photo block on `confirm-pickup`, and pre-pickup cancellation re-queueing.

### Phase 4 — Delivery Transit, POD UPI QR, Dual Photo Proof, Completion & Customer Rating
* **Modules:** `dispatch/` (`POST /orders/:orderId/arrive-customer`, `POST /orders/:orderId/payment/pod-qr`, `GET /orders/:orderId/payment/status`, `POST /orders/:orderId/verify-delivery-pin`, `POST /orders/:orderId/delivery-proof`, `POST /orders/:orderId/delivery-issue`, `POST /orders/:orderId/rate-customer`, `GET /orders/:orderId`, `GET /orders/history`), `uploads/` (add `DELIVERY_ITEM_PHOTO`, `DELIVERY_SELFIE_PROOF`).
* **Critical Logic:** POD payment gate before final proof submission; validating two separate owned live photos (`ITEM` + `SELFIE_WITH_ITEM`); atomic completion Mongo transaction crediting `walletBalance` + base/peak/target/welcome bonuses + `RiderTransaction` + `PLATINUM` tier promotion; customer rating + auto online transition.
* **Tests:** `test/rider-delivery-completion.test.js` covering POD payment blocking vs clearance, missing selfie proof block, atomic earnings & bonus calculation, Platinum promotion at 25 trips, and idempotent double-submit protection.

### Phase 5 — Settlement Wallet, Instant Payouts & Downloadable Receipts
* **Modules:** `adapters/index.js` (`PayoutProvider` under `CircuitBreaker`), `wallet/` (`POST /payouts/instant`, `GET /payouts`, `GET /payouts/:payoutId/receipt`, `GET /earnings/transactions`).
* **Critical Logic:** Atomic conditional debit (`walletBalance: { $gte: amount }`) inside transaction preventing overdraft under concurrent `INSTANT PAYOUT` taps, `Idempotency-Key` enforcement, `GM-TXN-...` receipt generation, and zero-fee accounting verification.
* **Tests:** `test/rider-wallet-payouts.test.js` covering concurrent withdrawal race protection, insufficient funds (`422`), idempotency replay, and receipt fields (`Wages Dispatched`).

### Phase 6 — Cross-Module Customer & Vendor App Bridges + Hardening
* **Modules:** `src/modules/user/orders/` & `src/modules/vendor/orders/` (create/extend endpoints so Vendor sees `vendorPickupPin` & proof photos, Customer sees `customerDeliveryPin`, live GPS ETA, POD QR status, and shared delivery proof photo signed URLs), `adapters/index.js` (cloud object storage `S3`/`R2` for multi-instance persistence alongside `PROVIDER_MODE=real` adapters).
* **Tests:** Cross-module integration suite + Postman collection update in `docs/` (`Metkart_Delivery_App_API.postman_collection.json`).

---

## 6. Verification Strategy Across All Phases
* Maintain strict non-regression by running existing tests on every phase: `node --test test/rider-onboarding.test.js test/rider-password-reset.test.js test/rider-login-bruteforce.test.js test/mailer.test.js`.
* Each new phase ships with isolated `node:test` suites covering schema indexes, state-machine guards, concurrent atomic operations (`accept`, `delivery-proof`, `payouts/instant`), idempotency keys, role isolation (`RIDER` vs `ADMIN` vs `VENDOR` vs `USER`), and updated Postman collections.
