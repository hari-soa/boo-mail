import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { generateVAPIDKeys } from "web-push";
import { hashPassword } from "../src/security/password.js";
import { generateSecret } from "../src/security/totp.js";

const ask = (question: string, hidden = false): Promise<string> => {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stderr = process.stderr;

    if (!stdin.isTTY) {
      reject(new Error("An interactive terminal is required."));
      return;
    }

    const terminal = createInterface({
      input: stdin,
      output: stderr,
      terminal: true,
    });

    let answer = "";

    const wasRaw = stdin.isRaw;

    const cleanup = () => {
      stdin.removeListener("data", onData);
      terminal.close();
      if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
    };

    const onData = (chunk: Buffer) => {
      const input = chunk.toString();

      for (const char of input) {
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Setup cancelled."));
          return;
        }

        if (char === "\r" || char === "\n") {
          cleanup();
          stderr.write("\n");
          resolve(answer);
          return;
        }

        if (char === "\u007f" || char === "\b") {
          answer = answer.slice(0, -1);
          continue;
        }

        if (char >= " ") answer += char;
      }
    };

    if (hidden) {
      terminal.pause();
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
      stderr.write(question);
    } else {
      terminal.question(question, (value) => {
        cleanup();
        resolve(value.trim());
      });
    }
  });
};

async function main() {
  const email = (await ask("Login email: ")).trim().toLowerCase();
  const password = await ask("Password (14 characters minimum): ", true);
  const confirmation = await ask("Confirm password: ", true);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Invalid email address");
  }

  if (password.length < 14) {
    throw new Error("The password must be at least 14 characters long");
  }

  if (password !== confirmation) {
    throw new Error("The passwords do not match");
  }

  const secret = generateSecret();
  const hash = await hashPassword(password);

  process.stderr.write(
    "\nCopy these lines into your .env file and keep a safe backup of DATA_KEY:\n\n",
  );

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
}

main().catch((error) => {
  console.error("\nSetup failed:", error.message);
  process.exitCode = 1;
});
