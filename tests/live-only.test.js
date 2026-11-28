// The app shows live, model-backed listings only. The sample catalog is never shown as a result.
// lookup.js runs here with a fake fetch, so nothing calls RxNorm or OpenRouter.
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var test = require("node:test");
var assert = require("node:assert/strict");

var RXNORM = { drugGroup: { conceptGroup: [{ conceptProperties: [{ rxcui: "617318", name: "atorvastatin 20 MG Oral Tablet [Lipitor]" }] }] } };

function reply(status, body) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status: status, json: function () { return Promise.resolve(body); } });
}

// Loads the page's lookup with a fake network. listings decides what POST /listings returns.
function loadLookup(listings) {
  var window = {
    medfinderApi: function (p) { return "https://server.example" + p; },
    calls: []
  };
  var context = vm.createContext({
    window: window,
    console: console,
    fetch: function (url) {
      window.calls.push(url);
      if (url.indexOf("rxnav.nlm.nih.gov") !== -1) return reply(200, RXNORM);
      return listings();
    }
  });
  ["catalog.js", "match.js", "lookup.js"].forEach(function (file) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "prototype", file), "utf8"), context, { filename: file });
  });
  return window;
}

var lipitor = { name: "Lipitor", strength: "20 mg", form: "tablet", release: "IR" };

function liveRow(strengthValue) {
  return {
    supplier: "PharmEasy",
    brand: "Lipitor",
    ingredient: "atorvastatin",
    salt: "calcium",
    strengthValue: strengthValue,
    strengthUnit: "mg",
    form: "tablet",
    release: "IR",
    packCount: 10,
    packPrice: 800,
    currency: "INR",
    shippingAmount: null,
    shippingKind: "unstated",
    shippingBasis: "",
    pageUrl: "https://pharmeasy.in/example"
  };
}

test("a server that cannot be reached gives no prices, not the sample catalog", async function () {
  var window = loadLookup(function () { return Promise.reject(new Error("offline")); });
  var result = await window.MedFinderLookup.search(lipitor);
  assert.equal(result.kind, "unavailable");
  assert.equal(result.local, undefined);
  assert.ok(window.calls.indexOf("https://server.example/listings") !== -1, "the search goes to the configured server");
});

test("a model failure or a missing key is an error, not sample prices", async function () {
  var failed = await loadLookup(function () { return reply(200, { ok: false, reason: "model_error", suppliers: [] }); }).MedFinderLookup.search(lipitor);
  assert.equal(failed.kind, "error");
  var noKey = await loadLookup(function () { return reply(200, { ok: false, reason: "missing_key", suppliers: [] }); }).MedFinderLookup.search(lipitor);
  assert.equal(noKey.kind, "error");
  assert.match(noKey.message, /key/);
  var limited = await loadLookup(function () { return reply(429, { message: "Too many requests. Wait and try again." }); }).MedFinderLookup.search(lipitor);
  assert.equal(limited.kind, "error");
});

test("no live listing returned means no result shown, not the sample product", async function () {
  var result = await loadLookup(function () { return reply(200, { ok: true, suppliers: [], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(result.kind, "none");
  assert.equal(result.local, undefined);
});

test("a live listing that passes the rules is shown, and one that fails is rejected", async function () {
  var exact = await loadLookup(function () { return reply(200, { ok: true, suppliers: [liveRow(20)], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(exact.kind, "suppliers");
  assert.equal(exact.filtered.suppliers[0].supplier, "PharmEasy");
  var wrong = await loadLookup(function () { return reply(200, { ok: true, suppliers: [liveRow(40)], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(wrong.kind, "reject");
  assert.match(wrong.message, /Strength does not agree/);
});

test("a listing written with the full RxNorm name or 0.05 mg still matches 50 mcg, and a wrong dose does not", async function () {
  var input = { name: "Synthroid", strength: "50 mcg", form: "tablet", release: "IR" };
  function thyronorm(fields) {
    return Object.assign(liveRow(50), { supplier: "PharmEasy", brand: "Thyronorm", ingredient: "levothyroxine sodium 0.05 MG Oral Tablet", salt: "sodium", strengthUnit: "mcg" }, fields);
  }
  var window = loadLookup(function () { return reply(200, { ok: true, suppliers: [thyronorm({})], us: null }); });
  var full = await window.MedFinderLookup.search(input);
  assert.equal(full.kind, "suppliers");
  var mg = await loadLookup(function () { return reply(200, { ok: true, suppliers: [thyronorm({ strengthValue: 0.05, strengthUnit: "mg" })], us: null }); }).MedFinderLookup.search(input);
  assert.equal(mg.kind, "suppliers", "0.05 mg is 50 mcg");
  var wrong = await loadLookup(function () { return reply(200, { ok: true, suppliers: [thyronorm({ strengthValue: 0.1, strengthUnit: "mg" })], us: null }); }).MedFinderLookup.search(input);
  assert.equal(wrong.kind, "reject", "0.1 mg is not 50 mcg");
  var otherDrug = await loadLookup(function () { return reply(200, { ok: true, suppliers: [thyronorm({ ingredient: "liothyronine sodium 0.05 MG Oral Tablet" })], us: null }); }).MedFinderLookup.search(input);
  assert.equal(otherDrug.kind, "reject", "a different ingredient is still rejected");
});

test("an unstated salt passes only for a single-salt ingredient, and a named wrong salt never passes", async function () {
  var atorvastatin = await loadLookup(function () { return reply(200, { ok: true, suppliers: [Object.assign(liveRow(20), { salt: null, brand: "Atorva 20" })], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(atorvastatin.kind, "suppliers", "atorvastatin is sold only as the calcium salt");
  var wrongSalt = await loadLookup(function () { return reply(200, { ok: true, suppliers: [Object.assign(liveRow(20), { salt: "sodium" })], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(wrongSalt.kind, "reject");
  var metoprolol = { name: "Metoprolol succinate", strength: "50 mg", form: "tablet", release: "ER" };
  function metRow(salt) {
    return Object.assign(liveRow(50), { supplier: "1mg", brand: "Metolar XR", ingredient: "metoprolol", salt: salt, release: "ER" });
  }
  var unstated = await loadLookup(function () { return reply(200, { ok: true, suppliers: [metRow(null)], us: null }); }).MedFinderLookup.search(metoprolol);
  assert.equal(unstated.kind, "reject", "metoprolol is sold as two salts, so the listing must say which");
  var tartrate = await loadLookup(function () { return reply(200, { ok: true, suppliers: [metRow("tartrate")], us: null }); }).MedFinderLookup.search(metoprolol);
  assert.equal(tartrate.kind, "reject");
  var succinate = await loadLookup(function () { return reply(200, { ok: true, suppliers: [metRow("succinate")], us: null }); }).MedFinderLookup.search(metoprolol);
  assert.equal(succinate.kind, "suppliers");
});

test("RxNorm identity uses the concept at the right strength, even when RxNorm writes 50 mcg as 0.05 MG", async function () {
  var window = {
    medfinderApi: function (p) { return p; }
  };
  var concepts = { drugGroup: { conceptGroup: [{ conceptProperties: [
    { rxcui: "1", name: "levothyroxine sodium 0.025 MG Oral Tablet [Synthroid]" },
    { rxcui: "2", name: "levothyroxine sodium 0.05 MG Oral Tablet [Synthroid]" },
    { rxcui: "3", name: "levothyroxine sodium 0.05 MG Oral Tablet" },
    { rxcui: "4", name: "levothyroxine sodium 0.5 MG Oral Tablet" }
  ] }] } };
  var context = vm.createContext({ window: window, console: console, fetch: function () { return reply(200, concepts); } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "prototype", "lookup.js"), "utf8"), context);
  var identity = await window.MedFinderLookup.identify("Synthroid", "50 mcg");
  assert.equal(identity.rxcui, "3");
  assert.equal(identity.strengthMatched, true);
});

test("a real listing without a visible price is kept with no cost, never an estimated one", async function () {
  var unpriced = Object.assign(liveRow(20), { supplier: "1mg", brand: "Ator 20mg Tablet", salt: null, packPrice: null, packCount: null, pageUrl: "https://www.1mg.com/drugs/ator-20mg-tablet-599826" });
  var result = await loadLookup(function () { return reply(200, { ok: true, suppliers: [unpriced, liveRow(20)], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(result.kind, "suppliers");
  assert.equal(result.filtered.suppliers.length, 2);
  var noPrice = result.filtered.suppliers.filter(function (row) { return row.supplier === "1mg"; })[0];
  assert.equal(noPrice.cost, null);
  assert.equal(noPrice.packPrice, null);
  var priced = result.filtered.suppliers.filter(function (row) { return row.supplier === "PharmEasy"; })[0];
  assert.equal(priced.cost.landed, 7200);
  var wrongDose = Object.assign({}, unpriced, { strengthValue: 40 });
  var rejected = await loadLookup(function () { return reply(200, { ok: true, suppliers: [wrongDose], us: null }); }).MedFinderLookup.search(lipitor);
  assert.equal(rejected.kind, "reject", "a listing without a price still has to pass every rule");
});

test("a listing price is read from the page's own product data, with its pack size, or not at all", function () {
  var serverLib = require("../server.js");
  function page(ld, title) {
    return "<html><head><title>" + (title || "") + "</title><script type=\"application/ld+json\">" + JSON.stringify(ld) + "</script></head></html>";
  }
  var pharmeasy = page({ "@context": "https://schema.org", "@graph": [
    { "@type": "Organization", "name": "PharmEasy" },
    { "@type": "Drug", "name": "Prolomet Xl 50Mg Strip Of 10 Tablets", "offers": { "price": "48.64", "priceCurrency": "INR" } }
  ] }, "Prolomet Xl 50 MG Tablet (10) | PharmEasy");
  assert.deepEqual(serverLib.readPagePrice(pharmeasy, "https://pharmeasy.in/x"), { packPrice: 48.64, packCount: 10 });

  var netmeds = page([{ "@type": "Drug", "name": "ATORVA 20mg Tablet 15&#39;s", "offers": { "price": "180.26", "priceCurrency": "INR" } }]);
  assert.deepEqual(serverLib.readPagePrice(netmeds, "https://www.netmeds.com/x"), { packPrice: 180.26, packCount: 15 });

  var apollo = page({ "@type": "Drug", "name": "Atorva 20 Tablet ", "offers": { "price": 202.5, "priceCurrency": "INR" } }, "Buy Atorva 20 Tablet online");
  assert.deepEqual(serverLib.readPagePrice(apollo, "https://www.apollopharmacy.in/medicine/atorva-20mg-tablet-15-s"), { packPrice: 202.5, packCount: 15 });

  assert.equal(serverLib.readPagePrice("<html><script>var price = 107.81</script></html>", "https://www.1mg.com/drugs/x"), null, "no product data, no price");
  assert.equal(serverLib.readPagePrice(page({ "@type": "Drug", "name": "Atorva 20 Tablet", "offers": { "price": "202.5", "priceCurrency": "INR" } }), "https://example.in/atorva"), null, "a price without a pack size is not used");
  assert.equal(serverLib.readPagePrice(page({ "@type": "Drug", "name": "Strip of 10", "offers": { "price": "4", "priceCurrency": "USD" } }), "https://example.in/x"), null, "only rupee prices");
  assert.equal(serverLib.readPagePrice("<script type=\"application/ld+json\">{not json</script>", ""), null);
});

// Shaped like PharmEasy pages read on November 28, 2026: the product is written twice. The "Drug"
// entry always says InStock and the "Product" entry has the real status.
function pharmeasyPage(name, price, availability) {
  return "<html><head><title>" + name + " | PharmEasy</title>" +
    "<script type=\"application/ld+json\">" + JSON.stringify({ "@type": "Drug", "name": name, "offers": { "price": price, "priceCurrency": "INR", "availability": "https://schema.org/InStock" } }) + "</script>" +
    "<script type=\"application/ld+json\">" + JSON.stringify({ "@type": "Product", "name": name, "offers": { "price": price, "priceCurrency": "INR", "availability": "https://schema.org/" + availability } }) + "</script>" +
    "</head></html>";
}

test("a listing its page marks out of stock is caught, and a ₹1 placeholder is not a price", function () {
  var serverLib = require("../server.js");
  // Atorstat 20: out of stock, no sale price, and ₹1 in the product data. It was shown as ₹9.00 for 90 days.
  var atorstat = pharmeasyPage("Atorstat 20Mg Strip Of 10 Tablets", "1", "OutOfStock");
  assert.equal(serverLib.pageSaysOutOfStock(atorstat), true);
  assert.equal(serverLib.readPagePrice(atorstat, "https://pharmeasy.in/online-medicine-order/atorstat-20mg-tab-101978"), null, "₹1 is a placeholder");

  var ator = pharmeasyPage("Ator 20Mg Strip Of 10 Tablets", "75.60", "OutOfStock");
  assert.equal(serverLib.pageSaysOutOfStock(ator), true, "the Product entry's status wins over the Drug entry's InStock");

  var inStock = pharmeasyPage("Thyronorm 50mcg Tablet", "100.98", "InStock");
  assert.equal(serverLib.pageSaysOutOfStock(inStock), false);

  var netmeds = "<script type=\"application/ld+json\">" + JSON.stringify([{ "@type": "Drug", "name": "Atorva 20mg Tablet 10'S", "offers": { "price": "222.51", "priceCurrency": "INR", "availability": "https://schema.org/OutOfStock" } }]) + "</script>";
  assert.equal(serverLib.pageSaysOutOfStock(netmeds), true);

  var substitute = "<script type=\"application/ld+json\">" + JSON.stringify({ "@graph": [
    { "@type": "Drug", "name": "Atorva 20 Tablet", "offers": { "price": "151.91", "priceCurrency": "INR", "availability": "https://schema.org/InStock" } },
    { "@type": "Drug", "name": "Biovas 20mg Strip Of 10 Tablets", "offers": { "price": "89.82", "priceCurrency": "INR", "availability": "https://schema.org/OutOfStock" } }
  ] }) + "</script>";
  assert.equal(serverLib.pageSaysOutOfStock(substitute), false, "another product on the page being out of stock does not count");
  assert.equal(serverLib.pageSaysOutOfStock("<html>no product data</html>"), false);
});

test("the pack size is read from a page address written with hyphens", function () {
  var serverLib = require("../server.js");
  var thyronorm = pharmeasyPage("Thyronorm 50mcg Tablet", "100.98", "InStock");
  assert.deepEqual(serverLib.readPagePrice(thyronorm, "https://pharmeasy.in/online-medicine-order/thyronorm-50mcg-bottle-of-120-tablets-175229"), { packPrice: 100.98, packCount: 120 });
  var atorva = pharmeasyPage("Atorva 20 Tablet", "151.91", "InStock");
  assert.deepEqual(serverLib.readPagePrice(atorva, "https://pharmeasy.in/online-medicine-order/atorva-20mg-strip-of-15-tablets-222944"), { packPrice: 151.91, packCount: 15 });
  assert.deepEqual(serverLib.readPagePrice(atorva, "https://pharmeasy.in/online-medicine-order/atorva-20mg-tab-15-s-222944"), { packPrice: 151.91, packCount: 15 });
  assert.equal(serverLib.readPagePrice(atorva, "https://pharmeasy.in/online-medicine-order/atorva-20mg-tablet-222944"), null, "still no pack size, so still no price");
});

test("the salt is read from the page's product data only when the page names it", async function () {
  var serverLib = require("../server.js");
  function drugPage(name, activeIngredient) {
    return "<script type=\"application/ld+json\">" + JSON.stringify({ "@type": "Drug", "name": name, "activeIngredient": activeIngredient,
      "offers": { "price": "34.25", "priceCurrency": "INR", "availability": "https://schema.org/InStock" } }) + "</script>";
  }
  assert.equal(serverLib.readPageSalt(drugPage("Cymet Er 50Mg Strip Of 10 Tablets", "Metoprolol Succinate(47.5 Mg)")), "succinate");
  assert.equal(serverLib.readPageSalt(drugPage("ATORVA 20mg Tablet 15's", "ATORVASTATIN CALCIUM  20 mg")), "calcium");
  assert.equal(serverLib.readPageSalt(drugPage("Meto Er 50Mg Strip Of 10 Tablets", "Metoprolol(50.0 Mg)")), "", "no salt on the page, no salt filled in");
  assert.equal(serverLib.readPageSalt("<html></html>"), "");

  // Through keepLivePages: a blank salt is filled from the page, and the strength is left alone.
  var url = "https://pharmeasy.in/online-medicine-order/cymet-er-50mg-tablet-26277";
  var savedFetch = global.fetch;
  global.fetch = function () {
    return Promise.resolve({ status: 200, body: null, text: function () { return Promise.resolve(drugPage("Cymet Er 50Mg Strip Of 10 Tablets", "Metoprolol Succinate(47.5 Mg)")); } });
  };
  try {
    var kept = await serverLib.keepLivePages([{ supplier: "PharmEasy", currency: "INR", salt: "", strengthValue: 50, strengthUnit: "mg", pageUrl: url }]);
    assert.equal(kept.rows[0].salt, "succinate");
    assert.equal(kept.rows[0].strengthValue, 50);
    var named = await serverLib.keepLivePages([{ supplier: "PharmEasy", currency: "INR", salt: "tartrate", pageUrl: url }]);
    assert.equal(named.rows[0].salt, "tartrate", "a salt the listing already states is not replaced");
  } finally {
    global.fetch = savedFetch;
  }
});

test("out-of-stock listings are dropped and counted, in-stock ones keep the page price", async function () {
  var serverLib = require("../server.js");
  var pages = {
    "https://pharmeasy.in/online-medicine-order/atorstat-20mg-tab-101978": pharmeasyPage("Atorstat 20Mg Strip Of 10 Tablets", "1", "OutOfStock"),
    "https://pharmeasy.in/online-medicine-order/ator-20mg-tablet-35820": pharmeasyPage("Ator 20Mg Strip Of 10 Tablets", "75.60", "OutOfStock"),
    "https://pharmeasy.in/online-medicine-order/atorva-20mg-strip-of-15-tablets-222944": pharmeasyPage("Atorva 20 Tablet", "151.91", "InStock")
  };
  var savedFetch = global.fetch;
  global.fetch = function (url) {
    var html = pages[url];
    return Promise.resolve({ status: html ? 200 : 404, body: null, text: function () { return Promise.resolve(html || ""); } });
  };
  try {
    var rows = Object.keys(pages).concat(["https://pharmeasy.in/online-medicine-order/gone-404"]).map(function (pageUrl) {
      return { supplier: "PharmEasy", currency: "INR", packPrice: null, packCount: null, pageUrl: pageUrl };
    });
    var kept = await serverLib.keepLivePages(rows);
    assert.equal(kept.outOfStock, 2);
    assert.equal(kept.rows.length, 1, "the dead page is dropped too, but not counted as out of stock");
    assert.equal(kept.rows[0].packPrice, 151.91);
    assert.equal(kept.rows[0].packCount, 15);
    assert.equal(kept.rows[0].priceSource, "page");
  } finally {
    global.fetch = savedFetch;
  }
});

test("the supplier search asks for the generic ingredient, not only the US brand", function () {
  var serverLib = require("../server.js");
  assert.equal(serverLib.genericName("levothyroxine sodium 0.05 MG Oral Tablet [Synthroid]"), "levothyroxine sodium");
  assert.equal(serverLib.genericName("24 HR metoprolol succinate 50 MG Extended Release Oral Tablet [Toprol]"), "metoprolol succinate");
  assert.equal(serverLib.genericName(""), "");
});

test("a blocked drug is refused before any search", async function () {
  var window = loadLookup(function () { throw new Error("should not search"); });
  var result = await window.MedFinderLookup.search({ name: "Adderall", strength: "20 mg", form: "tablet", release: "IR" });
  assert.equal(result.kind, "blocked");
  assert.equal(window.calls.indexOf("https://server.example/listings"), -1);
});

test("the chat screen has no sample prices, sample badge, or demo sellers", function () {
  var ui = fs.readFileSync(path.join(__dirname, "..", "prototype", "chat-ui.js"), "utf8");
  var page = fs.readFileSync(path.join(__dirname, "..", "prototype", "index.html"), "utf8");
  ["landedCents", "us90DayCents", "local.product", "sampleState", "Load sample", "Sample data", "MedFinderSellers"].forEach(function (text) {
    assert.equal(ui.indexOf(text), -1, "chat-ui.js still contains " + text);
  });
  assert.equal(page.indexOf("sellers.js"), -1, "the page does not load the demo sellers");
  assert.equal(/sample/i.test(page), false, "the page text does not mention sample data");
});
