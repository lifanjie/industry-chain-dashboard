// The HTTP route and background workers share one futures adapter.
"use strict";
const provider = require("../fetch/academic_futures.js");
const {fetchLegacy} = require("../fetch/futures_fetch.js");

function fetchQuotes(codes, opts = {}) {
  return provider.fetchQuotes(codes, {...opts, fallback:opts.fallback || fetchLegacy});
}
module.exports = {...provider, fetchQuotes};
