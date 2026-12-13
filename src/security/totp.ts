import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const period = 30;

export const encodeBase32 = (input: Buffer): string => {
  const bits = [...input].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => alphabet[parseInt(chunk.padEnd(5, "0"), 2)]).join("");
};

export const decodeBase32 = (input: string): Buffer => {
  const bits = [...input.toUpperCase().replace(/[\s=]/g, "")]
    .map((character) => {
      const index = alphabet.indexOf(character);
      if (index < 0) throw new Error("Invalid base32 value");
      return index.toString(2).padStart(5, "0");
    })
    .join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
};

export const generateSecret = (): string => encodeBase32(randomBytes(20));

export const totpAt = (secret: string, step: number): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  const value = digest.readUInt32BE(offset) & 0x7fffffff;
  return (value % 1_000_000).toString().padStart(6, "0");
};

export const currentStep = (now = Date.now()): number => Math.floor(now / 1000 / period);

export const matchTotp = (secret: string, code: string, now = Date.now()): number | undefined => {
  const step = currentStep(now);
  return [step - 1, step, step + 1].find((candidate) => {
    const expected = Buffer.from(totpAt(secret, candidate));
    const received = Buffer.from(code);
    return expected.length === received.length && timingSafeEqual(expected, received);
  });
};
