// The Indian pharmacies the live search uses. A listing's seller is named from its page address,
// so "Apollo" and "Apollo Pharmacy" from the model count as one seller. Shared shopper ratings
// accept only these ids. The page and server.js both use this file.

(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MedFinderPharmacies = api;
})(typeof window !== "undefined" ? window : null, function () {
  var PHARMACIES = [
    { id: "pharmeasy", name: "PharmEasy", host: "pharmeasy.in" },
    { id: "netmeds", name: "Netmeds", host: "netmeds.com" },
    { id: "apollo-pharmacy", name: "Apollo Pharmacy", host: "apollopharmacy.in" },
    { id: "tata-1mg", name: "Tata 1mg", host: "1mg.com" }
  ];

  function fromUrl(url) {
    var host = "";
    try {
      host = new URL(String(url || "")).hostname.toLowerCase().replace(/^www\./, "");
    } catch (error) {
      return null;
    }
    return PHARMACIES.filter(function (pharmacy) {
      return host === pharmacy.host || host.slice(-(pharmacy.host.length + 1)) === "." + pharmacy.host;
    })[0] || null;
  }

  function byId(id) {
    return PHARMACIES.filter(function (pharmacy) { return pharmacy.id === id; })[0] || null;
  }

  return { PHARMACIES: PHARMACIES, fromUrl: fromUrl, byId: byId };
});
