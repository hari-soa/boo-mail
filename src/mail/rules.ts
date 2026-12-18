import { HttpError } from "../errors.js";
import type { Content } from "./store.js";

export type RuleKind = "sender" | "keyword";

export interface Rule {
  kind: RuleKind;
  pattern: string;
}

const addressPattern = /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const domainPattern = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const addressOf = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();

export const cleanPattern = (kind: RuleKind, value: string): string => {
  const pattern = value.trim().toLowerCase();
  if (kind === "keyword") {
    if (pattern.length < 2) throw new HttpError(400, "A keyword needs at least 2 characters");
    return pattern;
  }
  const normalized = pattern.replace(/^\*?@/, "").replace(/^\*\./, "");
  if (!addressPattern.test(normalized) && !domainPattern.test(normalized)) {
    throw new HttpError(400, "Enter an email address such as news@example.com or a domain such as example.com");
  }
  return normalized;
};

export const matches = ({ kind, pattern }: Rule, mail: Content): boolean => {
  if (kind === "keyword") return `${mail.subject}\n${mail.body}`.toLowerCase().includes(pattern);
  const address = addressOf(mail.from);
  if (pattern.includes("@")) return address === pattern;
  const domain = address.split("@").pop() ?? "";
  return domain === pattern || domain.endsWith(`.${pattern}`);
};
