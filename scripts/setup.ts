import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { generateVAPIDKeys } from "web-push";
import { hashPassword } from "../src/security/password.js";
import { generateSecret } from "../src/security/totp.js";

let muted = false;
const output = new Writable({
  write(chunk, _encoding, callback) {
    if (!muted) process.stderr.write(chunk);
    callback();
  },
});
const terminal = createInterface({ input: process.stdin, output, terminal: true });

const ask = async (question: string, hidden = false): Promise<string> => {
  process.stderr.write(question);
  muted = hidden;
  const answer = await terminal.question("");
  muted = false;
  if (hidden) process.stderr.write("\n");
  return answer;
};

const email = (await ask("Login email: ")).trim().toLowerCase();
const password = await ask("Password (14 characters minimum): ", true);
const confirmation = await ask("Confirm password: ", true);
terminal.close();

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid email address");
if (password.length < 14) throw new Error("The password must be at least 14 characters long");
if (password !== confirmation) throw new Error("The passwords do not match");

const secret = generateSecret();
const hash = await hashPassword(password);

process.stderr.write("\nCopy these lines into your .env file and keep a safe backup of DATA_KEY:\n\n");
console.log(`LOGIN_EMAIL=${email}`);
console.log(`LOGIN_PASSWORD_HASH='${hash}'`);
console.log(`TOTP_SECRET=${secret}`);
console.log(`DATA_KEY=${randomBytes(32).toString("hex")}`);
console.log(`MAIL_RELAY_SECRET=${randomBytes(32).toString("hex")}`);
const vapid = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${vapid.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${vapid.privateKey}`);
process.stderr.write(
  `\nAdd this account to your authenticator app:\notpauth://totp/BooMail:${encodeURIComponent(email)}?secret=${secret}&issuer=BooMail\n`,
);
