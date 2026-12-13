import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface Cipher {
  seal: (value: unknown, context: string) => Buffer;
  open: <T>(sealed: Buffer, context: string) => T;
}

export const createCipher = (hexKey: string): Cipher => {
  const key = Buffer.from(hexKey, "hex");
  return {
    seal: (value, context) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]);
    },
    open: <T>(sealed: Buffer, context: string): T => {
      const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(context))
        .setAuthTag(sealed.subarray(12, 28));
      const data = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
      return JSON.parse(data.toString("utf8")) as T;
    },
  };
};
