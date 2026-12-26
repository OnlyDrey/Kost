-- A two-factor code is accepted once (RFC 6238 section 5.2): the time step of the
-- last accepted code is kept, and only a later one is accepted after it.
ALTER TABLE "totp_secrets" ADD COLUMN "last_used_step" INTEGER;
