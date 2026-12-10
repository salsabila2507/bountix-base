/**
 * Bountix payment constants.
 *
 * Direction: USDC only on Base. No custom token, no USDT.
 * Manual payment and the deployed Base mainnet escrow flow are live payment
 * paths for Bountix rewards.
 *
 * See docs/constraints.md for the full payment + free-tier rules.
 */

export const PAYMENT_TOKEN = "USDC" as const;
export type PaymentToken = typeof PAYMENT_TOKEN;

export const CHAIN_NAME = "Base" as const;
export const BASE_MAINNET_CHAIN_ID = 8453;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

/** Native USDC contract on Base mainnet (Circle-issued). */
export const BASE_MAINNET_USDC_ADDRESS =
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** USDC has 6 decimals on every supported chain. */
export const USDC_DECIMALS = 6;

export type PaymentStatus =
  | "unpaid"
  | "funded"
  | "released"
  | "refunded"
  | "disputed";

export const paymentStatusLabel: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  funded: "Funded (escrow)",
  released: "Released",
  refunded: "Refunded",
  disputed: "Disputed",
};

/**
 * Round a USDC amount to whole cents (round half up), exactly.
 *
 * `Math.round(amount * 100)` looks equivalent but is not: binary floats
 * cannot represent most decimals, so e.g. `Math.round(1.005 * 100)` is
 * `100`, not `101` — a reward typed as 1.005 USDC would silently lose a
 * cent. Converting through the decimal string avoids that: the rounding
 * sees the digits the user actually typed.
 *
 * The decimal string is expanded to plain notation first: tiny values
 * stringify in scientific notation (`String(0.0000001)` is `"1e-7"`),
 * which `BigInt` cannot parse — those amounts are simply 0 cents.
 *
 * Returns 0 for null/undefined/NaN/negative input.
 */
export function usdcToCents(amount: number | null | undefined): number {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount < 0) {
    return 0;
  }

  const [whole, frac = ""] = toPlainDecimal(amount).split(".");
  const cents =
    BigInt(whole) * BigInt(100) + BigInt((frac + "00").slice(0, 2) || "0");
  const roundUp = (frac[2] ?? "0") >= "5";
  return Number(cents + (roundUp ? BigInt(1) : BigInt(0)));
}

/**
 * Expand a finite number to a plain decimal string (no exponent).
 * `String()` switches to scientific notation for very small/large values
 * (`0.0000001` -> `"1e-7"`, `1e21` -> `"1e+21"`), which downstream
 * `BigInt` parsing cannot handle. Plain decimal input passes through.
 */
function toPlainDecimal(amount: number): string {
  const s = String(amount);
  const match = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(s);
  if (!match) {
    return s;
  }
  const intPart = match[1];
  const fracPart = match[2] ?? "";
  const exp = Number(match[3]);
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  if (pointPos <= 0) {
    return "0." + "0".repeat(-pointPos) + digits;
  }
  if (pointPos >= digits.length) {
    return digits + "0".repeat(pointPos - digits.length);
  }
  return digits.slice(0, pointPos) + "." + digits.slice(pointPos);
}

/**
 * Format a numeric USDC amount for display.
 * Always returns "<n> USDC" with thousands separator and up to 2 fraction digits.
 * Returns "0 USDC" for null/undefined/NaN.
 */
export function formatUsdc(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return `0 ${PAYMENT_TOKEN}`;
  }

  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);

  return `${formatted} ${PAYMENT_TOKEN}`;
}

/**
 * True because Bountix has a deployed Base mainnet escrow contract.
 */
export const escrowOnBaseLive = true;
