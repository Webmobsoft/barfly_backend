// Sign in with Apple (customer app, iPhone): checks the identity token the
// app gets from Apple. The token is a JWT signed with one of Apple's public
// keys (https://appleid.apple.com/auth/keys); its audience is the app's
// bundle id. No Apple secret is needed for this check.

const crypto = require("crypto");
const https = require("https");
const jwt = require("jsonwebtoken");

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";
const KEYS_TTL_MS = 24 * 60 * 60 * 1000;

// Bundle ids of the customer app: testing build and App Store build.
// APPLE_BUNDLE_IDS (comma separated) overrides them.
const DEFAULT_BUNDLE_IDS = [
  "com.countr.countr-prod",
  "com.example.countr-customer-testing",
];
const bundleIds = () =>
  (process.env.APPLE_BUNDLE_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .concat(process.env.APPLE_BUNDLE_IDS ? [] : DEFAULT_BUNDLE_IDS);

const getJson = (url) =>
  new Promise((resolve, reject) => {
    https
      .get(url, { timeout: 10000 }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            reject(new Error(`Apple keys: HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("timeout", function onTimeout() {
        this.destroy(new Error("Apple keys: timeout"));
      })
      .on("error", reject);
  });

let cachedKeys = null; // { at, keys: Map<kid, KeyObject> }
// Tests swap the key source with setAppleKeysLoader.
let loadKeys = async () => {
  const { keys = [] } = await getJson(APPLE_KEYS_URL);
  return keys;
};

const appleKey = async (kid) => {
  const fresh = cachedKeys && Date.now() - cachedKeys.at < KEYS_TTL_MS;
  if (!fresh || !cachedKeys.keys.has(kid)) {
    // Apple rotates keys: an unknown kid reloads the list once.
    const jwks = await loadKeys();
    cachedKeys = {
      at: Date.now(),
      keys: new Map(
        jwks.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" })]),
      ),
    };
  }
  return cachedKeys.keys.get(kid) || null;
};

const sha256Hex = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");

class AppleTokenError extends Error {}

/**
 * Checks an Apple identity token. `rawNonce`: the nonce the app generated;
 * the app sends its SHA-256 to Apple, which puts it in the token.
 * @returns {{ sub: string, email: string|null, isPrivateEmail: boolean }}
 */
const verifyAppleIdentityToken = async (identityToken, rawNonce) => {
  if (typeof identityToken !== "string" || !identityToken) {
    throw new AppleTokenError("missing token");
  }
  const decoded = jwt.decode(identityToken, { complete: true });
  if (!decoded?.header?.kid) throw new AppleTokenError("malformed token");
  const key = await appleKey(decoded.header.kid);
  if (!key) throw new AppleTokenError("unknown key");

  let claims;
  try {
    claims = jwt.verify(identityToken, key, {
      algorithms: ["RS256"],
      issuer: APPLE_ISSUER,
      audience: bundleIds(),
    });
  } catch (error) {
    throw new AppleTokenError(error.message);
  }
  if (rawNonce && claims.nonce !== sha256Hex(rawNonce)) {
    throw new AppleTokenError("nonce mismatch");
  }
  if (!claims.sub) throw new AppleTokenError("no subject");
  const email =
    typeof claims.email === "string" && claims.email
      ? claims.email.trim().toLowerCase()
      : null;
  return {
    sub: String(claims.sub),
    email,
    isPrivateEmail:
      claims.is_private_email === true || claims.is_private_email === "true",
  };
};

const setAppleKeysLoader = (loader) => {
  loadKeys = loader;
  cachedKeys = null;
};

module.exports = {
  verifyAppleIdentityToken,
  AppleTokenError,
  setAppleKeysLoader,
  APPLE_ISSUER,
};
