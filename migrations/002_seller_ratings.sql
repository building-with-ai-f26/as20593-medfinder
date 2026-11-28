-- Shopper ratings of sellers, shared with every MedFinder visitor.
-- A row holds only the seller, the stars, and the day. No medicine, dose, prescription, order,
-- name, or comment is stored, so no prescription data sits on this server.
-- The id is the browser's random order id, so one order gives one rating.
-- The tables in 001_clinic.sql are no longer written by the app.

create table if not exists seller_ratings (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{6,80}$'),
  seller_id text not null check (seller_id ~ '^[a-z0-9-]{1,40}$'),
  stars integer not null check (stars between 1 and 5),
  rated_on date not null default current_date
);

create index if not exists seller_ratings_seller on seller_ratings (seller_id);

-- One line per seller: how many ratings and the average. The server reads only this.
create or replace view seller_rating_summary with (security_invoker = true) as
  select seller_id, count(*)::integer as rating_count, round(avg(stars)::numeric, 2) as average_stars
  from seller_ratings
  group by seller_id;

-- The service role on the server bypasses row security. The public anon and authenticated roles
-- have no policies and no grants, so a browser key cannot read, insert, or delete.
alter table seller_ratings enable row level security;
revoke all on table seller_ratings from anon, authenticated;
revoke all on table seller_rating_summary from anon, authenticated;
