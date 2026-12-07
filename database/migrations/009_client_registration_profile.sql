-- Additive AUTH-02 schema extension.
-- Review only: migration 009 is held by the existing runner's deferred-migration gate.
-- Do not execute against the shared database without separate deployment inspection and confirmation.
-- Existing contact_person and full_name display fields are intentionally preserved.
-- Nullable columns preserve pending applications and clients created before AUTH-02.

ALTER TABLE client_applications
    ADD COLUMN company_address VARCHAR(255) NULL AFTER company_name,
    ADD COLUMN representative_first_name VARCHAR(160) NULL AFTER contact_person,
    ADD COLUMN representative_middle_name VARCHAR(160) NULL AFTER representative_first_name,
    ADD COLUMN representative_last_name VARCHAR(160) NULL AFTER representative_middle_name;

ALTER TABLE client
    ADD COLUMN representative_first_name VARCHAR(160) NULL AFTER contact_person,
    ADD COLUMN representative_middle_name VARCHAR(160) NULL AFTER representative_first_name,
    ADD COLUMN representative_last_name VARCHAR(160) NULL AFTER representative_middle_name;
