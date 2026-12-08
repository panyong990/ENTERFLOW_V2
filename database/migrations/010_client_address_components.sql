-- Keep the original application address and legacy company fields intact.
ALTER TABLE client_applications
  ADD COLUMN address_components JSON NULL,
  ADD COLUMN industry VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL DEFAULT NULL;

ALTER TABLE client
  ADD COLUMN province VARCHAR(255) NULL,
  ADD COLUMN city_municipality VARCHAR(255) NULL,
  ADD COLUMN barangay VARCHAR(255) NULL;
