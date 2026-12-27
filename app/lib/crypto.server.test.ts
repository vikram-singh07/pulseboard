import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, loadKey, MissingKeyError } from "./crypto.server";

const key = randomBytes(32);

describe("token encryption", () => {
  it("round-trips a token", () => {
    const sealed = encrypt("ya29.secret-token", key);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("secret-token");
    expect(decrypt(sealed, key)).toBe("ya29.secret-token");
  });

  it("uses a fresh IV each time", () => {
    expect(encrypt("same", key)).not.toBe(encrypt("same", key));
  });

  it("rejects tampered ciphertext", () => {
    const parts = encrypt("token", key).split(".");
    const body = Buffer.from(parts[3], "base64url");
    body[0] ^= 0xff;
    parts[3] = body.toString("base64url");
    expect(() => decrypt(parts.join("."), key)).toThrow();
  });

  it("rejects the wrong key", () => {
    expect(() => decrypt(encrypt("token", key), randomBytes(32))).toThrow();
  });

  it("explains a missing or bad key", () => {
    expect(() => loadKey("")).toThrow(MissingKeyError);
    expect(() => loadKey(Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
  });
});
