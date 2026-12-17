-- Server-side scripts (content seeding, maintenance) use the secret key, i.e. the service_role, which bypasses RLS
-- but still needs table privileges; this project does not grant them by default.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
