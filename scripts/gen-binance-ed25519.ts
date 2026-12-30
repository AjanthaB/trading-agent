import { generateKeyPairSync } from "node:crypto";

/**
 * Generates an Ed25519 key pair for Binance API authentication.
 * Binance accepts Ed25519 keys for Spot Trading without fixed IP whitelisting
 * (needed for serverless hosting like Vercel).
 *
 * Usage: bun run gen:binance-key
 */
const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

console.log("=== Binance Ed25519 Key Pair Generated ===\n");
console.log("1. PUBLIC KEY (paste into Binance → API Management → Self-generated → Ed25519):");
console.log(publicKey);
console.log("2. PRIVATE KEY (paste into Steady Settings → Binance Ed25519 Private Key; keep secret!):");
console.log(privateKey);
console.log("3. REQUIRED PERMISSIONS on Binance:");
console.log("   [x] Enable Reading");
console.log("   [x] Enable Spot & Margin Trading (Steady hard-blocks margin/futures)");
console.log("   [ ] Enable Withdrawals        <-- MUST BE OFF");
console.log("   [ ] Enable Futures            <-- MUST BE OFF");
console.log("   [ ] Enable Margin Loan/Repay  <-- MUST BE OFF");
console.log("\nDo NOT commit the private key to git!");
