// Kerckhoffs fixture. Local only, never deployed, never installed.
// The identity provider's public keys by id, from configuration.
export const keyFor = (kid) => process.env[`IDP_KEY_${kid}`];
