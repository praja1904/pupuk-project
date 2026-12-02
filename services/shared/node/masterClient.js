const { discoverService, internalHeaders } = require("./platform");

async function validateMaster(entity, code) {
  const baseUrl = await discoverService("master-data-service");
  const response = await fetch(`${baseUrl}/internal/validate/${encodeURIComponent(entity)}/${encodeURIComponent(code)}`, {
    headers: internalHeaders()
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Master data validation failed for ${entity}`);
  return result.record;
}

module.exports = { validateMaster };
