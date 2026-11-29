// Fixes for what the Build 4 eval found (evals/scorecard.md). Each test is a case the live app got
// wrong on November 28, 2026. RxNorm and the pharmacy pages are fakes, so nothing is called.
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var test = require("node:test");
var assert = require("node:assert/strict");
var serverLib = require("../server.js");

function concepts(names) {
  return { drugGroup: { conceptGroup: [{ conceptProperties: names.map(function (name, i) { return { rxcui: String(1000 + i), name: name }; }) }] } };
}

function reply(status, body) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status: status, json: function () { return Promise.resolve(body); } });
}

// The page's lookup with a fake RxNorm (by name) and a fake /listings answer.
function loadLookup(rxnorm, listings, spelling) {
  var window = { medfinderApi: function (p) { return "https://server.example" + p; }, calls: [] };
  var context = vm.createContext({
    window: window,
    console: console,
    fetch: function (url) {
      window.calls.push(url);
      var name = decodeURIComponent((String(url).match(/name=([^&]*)/) || [])[1] || "").toLowerCase();
      if (url.indexOf("spellingsuggestions") !== -1) {
        return reply(200, { suggestionGroup: { suggestionList: { suggestion: (spelling || {})[name] || [] } } });
      }
      if (url.indexOf("rxnav.nlm.nih.gov") !== -1) return reply(200, concepts(rxnorm[name] || []));
      return reply(200, listings ? listings() : { ok: true, suppliers: [], us: null });
    }
  });
  ["catalog.js", "match.js", "lookup.js"].forEach(function (file) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "prototype", file), "utf8"), context, { filename: file });
  });
  return window;
}

function listing(fields) {
  return Object.assign({
    supplier: "PharmEasy", brand: "Brand", ingredient: "", salt: null, strengthValue: 10, strengthUnit: "mg",
    form: "tablet", release: "IR", packCount: 10, packPrice: 100, currency: "INR",
    shippingAmount: null, shippingKind: "unstated", shippingBasis: "", pageUrl: "https://pharmeasy.in/x"
  }, fields);
}

test("losartan 50 mg is losartan, not the losartan and hydrochlorothiazide combination RxNorm lists first", async function () {
  var window = loadLookup({ losartan: [
    "hydrochlorothiazide 12.5 MG / losartan potassium 50 MG Oral Tablet [Hyzaar]",
    "losartan potassium 50 MG Oral Tablet [Cozaar]",
    "hydrochlorothiazide 12.5 MG / losartan potassium 50 MG Oral Tablet",
    "losartan potassium 50 MG Oral Tablet"
  ] });
  var identity = await window.MedFinderLookup.identify("losartan", "50 mg");
  assert.equal(identity.name, "losartan potassium 50 MG Oral Tablet");
  var amlodipine = loadLookup({ amlodipine: [
    "amlodipine 5 MG / hydrochlorothiazide 25 MG / olmesartan medoxomil 40 MG Oral Tablet",
    "amlodipine 5 MG Oral Tablet [Norvasc]",
    "amlodipine 5 MG Oral Tablet"
  ] });
  assert.equal((await amlodipine.MedFinderLookup.identify("Amlodipine", "5 mg")).name, "amlodipine 5 MG Oral Tablet");
  var hyzaar = loadLookup({ hyzaar: ["hydrochlorothiazide 12.5 MG / losartan potassium 50 MG Oral Tablet [Hyzaar]"] });
  assert.match((await hyzaar.MedFinderLookup.identify("Hyzaar", "50 mg")).name, /hydrochlorothiazide/, "a combination brand stays a combination");
});

test("Toprol XL is found as Toprol, so RxNorm names the salt and the release", async function () {
  var window = loadLookup({ toprol: ["24 HR metoprolol succinate 50 MG Extended Release Oral Tablet [Toprol]"] });
  var identity = await window.MedFinderLookup.identify("Toprol XL", "50 mg");
  assert.equal(identity.found, true);
  assert.match(identity.name, /succinate/);
  assert.equal(JSON.stringify(await window.MedFinderLookup.conceptNames("Toprol XL")), JSON.stringify(["24 HR metoprolol succinate 50 MG Extended Release Oral Tablet [Toprol]"]));
});

test("a typo gets RxNorm's spelling suggestion to confirm, and a known name gets none", async function () {
  var window = loadLookup({ lipitor: ["atorvastatin 40 MG Oral Tablet [Lipitor]"] }, null, { liptor: ["lipitor"] });
  assert.equal(await window.MedFinderLookup.spellingFor("liptor"), "lipitor");
  assert.equal(await window.MedFinderLookup.spellingFor("Lipitor"), "");
  assert.equal(await window.MedFinderLookup.spellingFor("zzqx"), "", "no suggestion, no guess");
});

test("rosuvastatin listings that leave out the salt match, because RxNorm names only rosuvastatin calcium", async function () {
  var rows = [listing({ brand: "Rosuvas 10", ingredient: "rosuvastatin", salt: null })];
  var rxnorm = {
    crestor: ["rosuvastatin calcium 10 MG Oral Tablet [Crestor]"],
    // RxNorm also writes some combinations without the salt. That is not a second salt.
    rosuvastatin: ["rosuvastatin calcium 10 MG Oral Tablet", "rosuvastatin calcium 20 MG Oral Tablet", "ezetimibe 10 MG / rosuvastatin 10 MG Oral Tablet"]
  };
  var window = loadLookup(rxnorm, function () { return { ok: true, suppliers: rows, us: null }; });
  var result = await window.MedFinderLookup.search({ name: "Crestor", strength: "10 mg", form: "tablet", release: "IR" });
  assert.equal(result.kind, "suppliers");
  assert.equal(result.filtered.suppliers[0].brand, "Rosuvas 10");
});

test("losartan listings match losartan potassium, the only salt RxNorm names", async function () {
  var rows = [listing({ brand: "Losatan 50", ingredient: "losartan", salt: null, strengthValue: 50 })];
  var rxnorm = {
    losartan: ["hydrochlorothiazide 12.5 MG / losartan potassium 50 MG Oral Tablet", "losartan potassium 50 MG Oral Tablet", "losartan potassium 25 MG Oral Tablet"]
  };
  var window = loadLookup(rxnorm, function () { return { ok: true, suppliers: rows, us: null }; });
  var result = await window.MedFinderLookup.search({ name: "losartan", strength: "50 mg", form: "tablet", release: "IR" });
  assert.equal(result.kind, "suppliers");
  var wrong = loadLookup(rxnorm, function () { return { ok: true, suppliers: [listing({ ingredient: "losartan", salt: "sodium", strengthValue: 50 })], us: null }; });
  assert.equal((await wrong.MedFinderLookup.search({ name: "losartan", strength: "50 mg", form: "tablet", release: "IR" })).kind, "reject", "a named wrong salt still fails");
});

test("metoprolol is sold as two salts, so a listing without the salt is still refused", async function () {
  var rows = [listing({ brand: "Meto ER", ingredient: "metoprolol", salt: null, strengthValue: 50, release: "ER" })];
  var rxnorm = {
    toprol: ["24 HR metoprolol succinate 50 MG Extended Release Oral Tablet [Toprol]"],
    metoprolol: ["metoprolol tartrate 50 MG Oral Tablet", "24 HR metoprolol succinate 50 MG Extended Release Oral Tablet"]
  };
  var window = loadLookup(rxnorm, function () { return { ok: true, suppliers: rows, us: null }; });
  var result = await window.MedFinderLookup.search({ name: "Toprol XL", strength: "50 mg", form: "tablet", release: "ER" });
  assert.equal(result.kind, "reject");
  var match = window.MedFinder;
  assert.equal(match.singleSaltIn(rxnorm.metoprolol, "metoprolol"), "");
  assert.equal(match.singleSaltIn(rxnorm.rosuvastatin || ["rosuvastatin calcium 10 MG Oral Tablet"], "rosuvastatin"), "calcium");
  assert.equal(match.ingredientOf("24 HR metoprolol succinate 50 MG Extended Release Oral Tablet"), "metoprolol");
});

test("the page's own product name decides strength, form, and release, not the search model", async function () {
  assert.deepEqual(serverLib.pageFacts("METFORM 500mg Tablet 20's"), { strength: { value: 500, unit: "mg" }, form: "tablet", release: "IR" });
  assert.equal(serverLib.pageFacts("Carbophage Xr 500Mg Strip Of 10 Tablets").release, "ER");
  assert.equal(serverLib.pageFacts("Glycomet 500 SR Tablet").release, "ER");
  assert.equal(serverLib.pageFacts("Metocard Er (Invision) 50Mg Strip Of 14 Tablets").release, "ER");
  assert.equal(serverLib.pageFacts("Glycomet 500 SR Tablet").strength, null, "no unit, so no strength is read");
  assert.equal(serverLib.pageFacts("Losartan 50mg Plus Hydrochlorothiazide 12.5mg Tablet").strength, null, "a combination names two strengths");
  assert.equal(serverLib.pageFacts("").release, "");

  // Netmeds METFORM 500mg is a regular tablet. The search called it extended-release.
  var page = "<script type=\"application/ld+json\">" + JSON.stringify({ "@type": "Drug", "name": "METFORM 500mg Tablet 20's",
    "offers": { "price": "18.31", "priceCurrency": "INR", "availability": "https://schema.org/InStock" } }) + "</script>";
  var savedFetch = global.fetch;
  global.fetch = function () { return Promise.resolve({ status: 200, body: null, text: function () { return Promise.resolve(page); } }); };
  try {
    var kept = await serverLib.keepLivePages([{ supplier: "Netmeds", currency: "INR", salt: "hydrochloride", strengthValue: 500, strengthUnit: "mg",
      form: "tablet", release: "ER", pageUrl: "https://www.netmeds.com/product/metform-500mg-tablet-20s-lufts3-7501274" }]);
    assert.equal(kept.rows[0].release, "IR");
    assert.equal(kept.rows[0].packPrice, 18.31);
  } finally {
    global.fetch = savedFetch;
  }
  var lookup = loadLookup({ glucophage: ["24 HR metformin hydrochloride 500 MG Extended Release Oral Tablet [Glucophage]"] },
    function () { return { ok: true, suppliers: [listing({ brand: "METFORM", ingredient: "metformin", strengthValue: 500, release: kept.rows[0].release })], us: null }; });
  var result = await lookup.MedFinderLookup.search({ name: "Glucophage", strength: "500 mg", form: "tablet", release: "ER" });
  assert.equal(result.kind, "reject", "a regular tablet is not shown for an extended-release request");
});

test("a blocked medicine is refused when it is named, before the release question", function () {
  var ui = fs.readFileSync(path.join(__dirname, "..", "prototype", "chat-ui.js"), "utf8");
  var intake = ui.slice(ui.indexOf("function continueIntake"));
  var blockedAt = intake.indexOf("showBlocked()");
  assert.ok(blockedAt !== -1 && blockedAt < intake.indexOf("nextMissing"), "the blocked check runs before the next question");
});

test("the health check names the deployed commit", async function () {
  var saved = process.env.RENDER_GIT_COMMIT;
  process.env.RENDER_GIT_COMMIT = "df4519d0123456789";
  var server = serverLib.createServer({});
  await new Promise(function (resolve) { server.listen(0, "127.0.0.1", resolve); });
  try {
    var body = await (await fetch("http://127.0.0.1:" + server.address().port + "/health")).json();
    assert.equal(body.commit, "df4519d");
  } finally {
    if (saved === undefined) delete process.env.RENDER_GIT_COMMIT; else process.env.RENDER_GIT_COMMIT = saved;
    await new Promise(function (resolve) { server.close(resolve); });
  }
});
