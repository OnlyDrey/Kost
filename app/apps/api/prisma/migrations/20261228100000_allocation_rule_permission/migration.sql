-- Changing how a group shares its costs needs a permission that somebody gave (PD-IPA-07).
-- The built-in Member role had it, so belonging to a group was enough. Roles made by an
-- administrator and grants to one person are explicit, and stay as they are.
DELETE FROM "role_grants"
WHERE "module" = 'allocation_rules' AND "action" = 'write' AND "effect" = 'ALLOW'
  AND "role_id" IN (SELECT "id" FROM "roles" WHERE "key" = 'member' AND "is_system" = true);
