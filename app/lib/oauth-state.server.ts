/**
 * OAuth `state`: a random, single-use nonce stored with the shop and provider.
 * The callback is not inside Shopify admin (no session token), so the state is
 * how we know which shop started the sign-in and that we started it at all.
 */
import { randomBytes } from "node:crypto";
import prisma from "../db.server";

const TTL_MS = 10 * 60 * 1000;

export async function createState(shop: string, provider: string): Promise<string> {
  const nonce = randomBytes(24).toString("base64url");
  await prisma.oAuthState.create({
    data: { nonce, shop, provider, expiresAt: new Date(Date.now() + TTL_MS) },
  });
  // Opportunistic cleanup of abandoned sign-ins.
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return nonce;
}

/** Returns the shop if the state is valid; deletes it either way (single use). */
export async function consumeState(
  nonce: string | null,
  provider: string,
): Promise<string | null> {
  if (!nonce) return null;
  const row = await prisma.oAuthState.findUnique({ where: { nonce } });
  if (!row) return null;
  await prisma.oAuthState.delete({ where: { nonce } });
  if (row.provider !== provider || row.expiresAt < new Date()) return null;
  return row.shop;
}
