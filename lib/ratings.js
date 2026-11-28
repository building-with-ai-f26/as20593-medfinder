// Shared seller ratings. A rating is a seller id, 1 to 5 stars, and the order's random id.
// Nothing about the medicine is accepted or stored. With no Supabase settings, nothing is
// written and the page shows no shopper ratings.

var pharmacies = require("../prototype/pharmacies.js");

var RATING_ID = /^[A-Za-z0-9_-]{6,80}$/;

function normalizeRating(body) {
  if (!body || typeof body !== "object") return { ok: false, reason: "bad_rating" };
  var id = String(body.ratingId == null ? "" : body.ratingId).trim();
  var seller = pharmacies.byId(String(body.sellerId == null ? "" : body.sellerId).trim());
  var stars = Number(body.stars);
  if (!RATING_ID.test(id)) return { ok: false, reason: "bad_rating" };
  if (!seller) return { ok: false, reason: "unknown_seller" };
  if (!isFinite(stars) || Math.floor(stars) !== stars || stars < 1 || stars > 5) return { ok: false, reason: "bad_rating" };
  // Only these three fields are kept. Anything else in the body is ignored.
  return { ok: true, rating: { id: id, sellerId: seller.id, stars: stars } };
}

// Turns summary rows into { sellerId: { name, count, average } } for known sellers only.
function summarize(rows) {
  var sellers = {};
  (rows || []).forEach(function (row) {
    var seller = row && pharmacies.byId(row.seller_id);
    var count = Number(row && row.rating_count);
    var average = Number(row && row.average_stars);
    if (!seller || !isFinite(count) || count < 1 || !isFinite(average)) return;
    sellers[seller.id] = { name: seller.name, count: count, average: Math.round(average * 100) / 100 };
  });
  return sellers;
}

function createMemoryRatings() {
  var saved = [];
  return {
    configured: true,
    saved: saved,
    save: function (rating) {
      if (saved.some(function (row) { return row.id === rating.id; })) return Promise.resolve({ ok: true, stored: false, reason: "already_rated" });
      saved.push(rating);
      return Promise.resolve({ ok: true, stored: true });
    },
    summary: function () {
      var groups = {};
      saved.forEach(function (row) {
        var group = groups[row.sellerId] || (groups[row.sellerId] = { seller_id: row.sellerId, rating_count: 0, total: 0 });
        group.rating_count += 1;
        group.total += row.stars;
      });
      var rows = Object.keys(groups).map(function (key) {
        var group = groups[key];
        return { seller_id: group.seller_id, rating_count: group.rating_count, average_stars: group.total / group.rating_count };
      });
      return Promise.resolve({ ok: true, configured: true, sellers: summarize(rows) });
    }
  };
}

function createUnsetRatings() {
  return {
    configured: false,
    save: function () { return Promise.resolve({ ok: false, stored: false, reason: "database_unset" }); },
    summary: function () { return Promise.resolve({ ok: true, configured: false, sellers: {} }); }
  };
}

function createSupabaseRatings(options) {
  var base = String(options.url || "").replace(/\/$/, "") + "/rest/v1";
  var key = options.serviceRoleKey;
  var fetchImpl = options.fetch;
  // A legacy service_role key is a JWT and also goes in Authorization. A newer sb_secret_ key is
  // not a JWT, so it is sent only as apikey.
  function headers(extra) {
    var base = { apikey: key, "Content-Type": "application/json" };
    if (/^eyJ/.test(String(key))) base.Authorization = "Bearer " + key;
    return Object.assign(base, extra || {});
  }
  return {
    configured: true,
    save: function (rating) {
      // A second rating for the same order id is ignored, so the first one stands.
      return fetchImpl(base + "/seller_ratings", {
        method: "POST",
        headers: headers({ Prefer: "resolution=ignore-duplicates,return=minimal" }),
        body: JSON.stringify({ id: rating.id, seller_id: rating.sellerId, stars: rating.stars })
      }).then(function (response) {
        if (response && response.ok) return { ok: true, stored: true };
        return { ok: false, stored: false, reason: "database_error" };
      }).catch(function () {
        return { ok: false, stored: false, reason: "database_error" };
      });
    },
    summary: function () {
      return fetchImpl(base + "/seller_rating_summary?select=seller_id,rating_count,average_stars", {
        method: "GET",
        headers: headers()
      }).then(function (response) {
        if (!response || !response.ok) return { ok: false, configured: true, sellers: {}, reason: "database_error" };
        return response.json().then(function (rows) {
          return { ok: true, configured: true, sellers: summarize(rows) };
        });
      }).catch(function () {
        return { ok: false, configured: true, sellers: {}, reason: "database_error" };
      });
    }
  };
}

function ratingsFromEnv(env, fetchImpl) {
  var source = env || {};
  if (source.SUPABASE_URL && source.SUPABASE_SERVICE_ROLE_KEY && fetchImpl) {
    return createSupabaseRatings({ url: source.SUPABASE_URL, serviceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY, fetch: fetchImpl });
  }
  return createUnsetRatings();
}

module.exports = {
  normalizeRating: normalizeRating,
  summarize: summarize,
  createMemoryRatings: createMemoryRatings,
  createUnsetRatings: createUnsetRatings,
  createSupabaseRatings: createSupabaseRatings,
  ratingsFromEnv: ratingsFromEnv
};
