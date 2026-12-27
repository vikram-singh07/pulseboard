// Runs the public /demo page locally without a Shopify login.
// The Shopify config module needs these values to load; they are placeholders,
// not secrets, and are only set when real ones are absent.
import { spawn } from "node:child_process";

const port = process.env.PORT || "3000";
const env = {
  ...process.env,
  SHOPIFY_API_KEY: process.env.SHOPIFY_API_KEY || "demo-placeholder",
  SHOPIFY_API_SECRET: process.env.SHOPIFY_API_SECRET || "demo-placeholder",
  SHOPIFY_APP_URL: process.env.SHOPIFY_APP_URL || `http://localhost:${port}`,
  SCOPES: process.env.SCOPES || "read_orders,read_products",
};

console.log(`Demo: http://localhost:${port}/demo`);
const child = spawn("npx", ["react-router", "dev", "--port", port], {
  env,
  stdio: "inherit",
  shell: process.platform === "win32",
});
child.on("exit", (code) => process.exit(code ?? 0));
