// Shared seller ratings. A rating is only a seller, 1 to 5 stars, and the order's random id.
// These checks cover what the server accepts, what it stores, what every shopper can read,
// and that nothing about the medicine is sent or kept.
var http = require("http");
var fs = require("fs");
var path = require("path");
var test = require("node:test");
var assert = require("node:assert/strict");
var serverLib = require("../server.js");
var ratingsLib = require("../lib/ratings.js");
var pharmacies = require("../prototype/pharmacies.js");

function listen(server) {
  return new Promise(function (resolve) {
    server.listen(0, "127.0.0.1", function () { resolve(server.address().port); });
  });
}

function call(port, method, pathname, body, headers) {
  return new Promise(function (resolve, reject) {
    var req = http.request({ hostname: "127.0.0.1", port: port, method: method, path: pathname,
      headers: Object.assign(body ? { "Content-Type": "application/json" } : {}, headers || {}) }, function (response) {
      var chunks = [];
      response.on("data", function (chunk) { chunks.push(chunk); });
      response.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8");
        var parsed = text;
        try { parsed = JSON.parse(text); } catch (error) {}
        resolve({ status: response.statusCode, headers: response.headers, body: parsed });
      });
    });
    req.on("error", reject);
    if (body) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

function close(server) {
  return new Promise(function (resolve) { server.close(resolve); });
}

test("a seller is named from the listing's page address", function () {
  assert.equal(pharmacies.fromUrl("https://pharmeasy.in/online-medicine-order/atorva-20mg").id, "pharmeasy");
  assert.equal(pharmacies.fromUrl("https://www.apollopharmacy.in/medicine/thyrox-50-mcg-tablet-120-s").name, "Apollo Pharmacy");
  assert.equal(pharmacies.fromUrl("https://www.netmeds.com/product/atorva").id, "netmeds");
  assert.equal(pharmacies.fromUrl("https://www.1mg.com/drugs/x").id, "tata-1mg");
  assert.equal(pharmacies.fromUrl("https://pharmeasy.in.example.com/x"), null);
  assert.equal(pharmacies.fromUrl("https://notpharmeasy.in/x"), null);
  assert.equal(pharmacies.fromUrl("not a url"), null);
});

test("a rating keeps only the seller, the stars, and the order id", function () {
  var kept = ratingsLib.normalizeRating({
    ratingId: "order-mabc12-x1y2z3", sellerId: "pharmeasy", stars: 4,
    medicine: "Lipitor", strength: "20 mg", comment: "fast", sellerName: "Anything"
  });
  assert.equal(kept.ok, true);
  assert.deepEqual(kept.rating, { id: "order-mabc12-x1y2z3", sellerId: "pharmeasy", stars: 4 });
  assert.equal(ratingsLib.normalizeRating({ ratingId: "order-mabc12-x1y2z3", sellerId: "some-shop", stars: 4 }).reason, "unknown_seller");
  [0, 6, 4.5, "five", null].forEach(function (stars) {
    assert.equal(ratingsLib.normalizeRating({ ratingId: "order-mabc12-x1y2z3", sellerId: "netmeds", stars: stars }).ok, false, "stars " + stars);
  });
  assert.equal(ratingsLib.normalizeRating({ ratingId: "x", sellerId: "netmeds", stars: 3 }).ok, false, "too short to be an order id");
  assert.equal(ratingsLib.normalizeRating({ ratingId: "order'; drop table", sellerId: "netmeds", stars: 3 }).ok, false);
});

test("shoppers' ratings are saved and every visitor reads the count and average", async function () {
  var store = ratingsLib.createMemoryRatings();
  var server = serverLib.createServer({ ratings: store, ratingRateLimit: 100 });
  var port = await listen(server);
  try {
    var empty = await call(port, "GET", "/ratings");
    assert.deepEqual(empty.body, { ok: true, configured: true, sellers: {} });

    var first = await call(port, "POST", "/ratings", { ratingId: "order-aaaaaa", sellerId: "pharmeasy", stars: 5, medicine: "Lipitor 20 mg" });
    assert.equal(first.status, 200);
    assert.equal(first.body.stored, true);
    await call(port, "POST", "/ratings", { ratingId: "order-bbbbbb", sellerId: "pharmeasy", stars: 3 });
    await call(port, "POST", "/ratings", { ratingId: "order-cccccc", sellerId: "netmeds", stars: 4 });
    var again = await call(port, "POST", "/ratings", { ratingId: "order-aaaaaa", sellerId: "pharmeasy", stars: 1 });
    assert.equal(again.body.stored, false, "one order gives one rating");

    assert.equal(JSON.stringify(store.saved).indexOf("Lipitor"), -1, "the medicine is never stored");
    store.saved.forEach(function (row) { assert.deepEqual(Object.keys(row).sort(), ["id", "sellerId", "stars"]); });

    var read = await call(port, "GET", "/ratings");
    assert.deepEqual(read.body.sellers, {
      pharmeasy: { name: "PharmEasy", count: 2, average: 4 },
      netmeds: { name: "Netmeds", count: 1, average: 4 }
    }, "a new rating shows right away, without waiting for the cache");

    var unknown = await call(port, "POST", "/ratings", { ratingId: "order-dddddd", sellerId: "random-shop", stars: 5 });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.reason, "unknown_seller");
  } finally {
    await close(server);
  }
});

test("one visitor can't flood the ratings", async function () {
  var server = serverLib.createServer({ ratings: ratingsLib.createMemoryRatings(), ratingRateLimit: 3 });
  var port = await listen(server);
  try {
    var statuses = [];
    for (var i = 0; i < 5; i += 1) {
      var reply = await call(port, "POST", "/ratings", { ratingId: "order-flood" + i, sellerId: "netmeds", stars: 5 }, { "x-forwarded-for": "203.0.113.7" });
      statuses.push(reply.status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 429, 429]);
    var read = await call(port, "GET", "/ratings");
    assert.equal(read.body.sellers.netmeds.count, 3);
  } finally {
    await close(server);
  }
});

test("with no database, nothing is stored and the page shows no shopper ratings", async function () {
  var server = serverLib.createServer({ ratings: ratingsLib.createUnsetRatings() });
  var port = await listen(server);
  try {
    var read = await call(port, "GET", "/ratings");
    assert.deepEqual(read.body, { ok: true, configured: false, sellers: {} });
    var saved = await call(port, "POST", "/ratings", { ratingId: "order-aaaaaa", sellerId: "pharmeasy", stars: 5 });
    assert.equal(saved.body.stored, false);
    assert.equal(saved.body.reason, "database_unset");
  } finally {
    await close(server);
  }
});

test("the published page may read and send ratings across origins", async function () {
  var server = serverLib.createServer({ ratings: ratingsLib.createMemoryRatings() });
  var port = await listen(server);
  var pages = "https://building-with-ai-f26.github.io";
  try {
    var preflight = await call(port, "OPTIONS", "/ratings", null, { Origin: pages, "Access-Control-Request-Method": "POST" });
    assert.equal(preflight.status, 204);
    var read = await call(port, "GET", "/ratings", null, { Origin: pages });
    assert.equal(read.headers["access-control-allow-origin"], pages);
    var stranger = await call(port, "OPTIONS", "/ratings", null, { Origin: "https://evil.example" });
    assert.equal(stranger.status, 403);
  } finally {
    await close(server);
  }
});

test("the database summary is read with the service role and unknown sellers are dropped", async function () {
  var seen = [];
  var store = ratingsLib.createSupabaseRatings({
    url: "https://example.supabase.co/",
    serviceRoleKey: "sb_secret_summary_test",
    fetch: function (url, options) {
      seen.push({ url: url, method: options.method, apikey: options.headers.apikey, auth: options.headers.Authorization });
      return Promise.resolve({ ok: true, json: function () {
        return Promise.resolve([
          { seller_id: "pharmeasy", rating_count: 9, average_stars: "4.22" },
          { seller_id: "apollo-pharmacy", rating_count: 2, average_stars: 3.5 },
          { seller_id: "made-up", rating_count: 50, average_stars: 5 }
        ]);
      } });
    }
  });
  var summary = await store.summary();
  assert.equal(seen[0].url, "https://example.supabase.co/rest/v1/seller_rating_summary?select=seller_id,rating_count,average_stars");
  assert.equal(seen[0].method, "GET");
  assert.equal(seen[0].apikey, "sb_secret_summary_test");
  assert.equal(seen[0].auth, undefined);
  assert.deepEqual(summary.sellers, {
    pharmeasy: { name: "PharmEasy", count: 9, average: 4.22 },
    "apollo-pharmacy": { name: "Apollo Pharmacy", count: 2, average: 3.5 }
  });
  var failing = ratingsLib.createSupabaseRatings({ url: "https://example.supabase.co", serviceRoleKey: "k", fetch: function () { return Promise.reject(new Error("down")); } });
  var down = await failing.summary();
  assert.equal(down.ok, false);
  assert.deepEqual(down.sellers, {});
});

test("the chat sends only the rating, and no longer sends prescriptions or orders", function () {
  var source = fs.readFileSync(path.join(__dirname, "..", "prototype", "chat-ui.js"), "utf8");
  assert.equal(source.indexOf("/records"), -1);
  var posts = source.match(/body: JSON\.stringify\(\{ ratingId: order\.id, sellerId: seller, stars: stars \}\)/g) || [];
  assert.equal(posts.length, 1, "the rating body is exactly the order id, the seller, and the stars");
  var page = fs.readFileSync(path.join(__dirname, "..", "prototype", "index.html"), "utf8");
  assert.ok(page.indexOf("pharmacies.js") !== -1 && page.indexOf("pharmacies.js") < page.indexOf("chat-ui.js"));
});
