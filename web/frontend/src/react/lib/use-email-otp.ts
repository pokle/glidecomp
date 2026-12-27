/**
 * Shared helpers and hooks for the passwordless email one-time code flow used
 * by `SignIn.tsx` and `SubmitTrackRegister.tsx`.
 *
 * SSR-safe: no window/document access at module scope.
 */
import { useEffect, useRef, useState } from "react";
import { UNREACHABLE } from "@/react/rac/form";

export const RESEND_COOLDOWN_S = 60;

/** A request that never got an answer, as opposed to a refusal. */
export const UNREACHED = Symbol("unreached");

export type OtpError = {
  status?: number;
  code?: string;
};

/**
 * Run a Better Auth client call and return its error, if any. Its client
 * answers a refusal with `{ error }` but lets a dropped connection throw out
 * of `fetch` — which used to escape handlers and leave the button busy with
 * no message. That is `UNREACHED`: not the address's fault, not the code's,
 * so the page says the kit's standard sentence instead.
 */
export async function settleOtpCall<E>(
  call: () => Promise<{ error: E | null }>
): Promise<E | typeof UNREACHED | null> {
  try {
    return (await call()).error;
  } catch {
    return UNREACHED;
  }
}

/** Map a `sendSignInOtp` error (or `UNREACHED`) to user-facing copy. */
export function sendOtpErrorMessage(err: OtpError | typeof UNREACHED): string {
  if (err === UNREACHED) return UNREACHABLE;
  return err.status === 429
    ? "Too many codes requested. Wait a minute, then try again."
    : "Could not send the code. Check the address and try again.";
}

/** Map a `signInWithOtp` error (or `UNREACHED`) to user-facing copy. */
export function verifyOtpErrorMessage(err: OtpError | typeof UNREACHED): string {
  if (err === UNREACHED) return UNREACHABLE;
  return err.code === "OTP_EXPIRED"
    ? "That code has expired. Send yourself a new one."
    : err.code === "TOO_MANY_ATTEMPTS"
      ? "Too many attempts with that code. Send yourself a new one."
      : err.status === 429
        ? "Too many tries in a row. Wait a minute, then try again."
        : "That code didn't work. Check it and try again.";
}

/**
 * One-second countdown timer for the "Resend code" button.
 * Returns the remaining seconds, a `start` helper that resets to
 * `RESEND_COOLDOWN_S` (or a custom duration), and the raw setter.
 */
export function useEmailOtpCooldown(initial = 0) {
  const [cooldown, setCooldown] = useState(initial);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const startCooldown = (seconds = RESEND_COOLDOWN_S) => setCooldown(seconds);

  return { cooldown, setCooldown, startCooldown };
}

/**
 * Encapsulates the resend cooldown countdown and focuses the code input when
 * the code step is shown and not busy (avoiding focus fighting auto-verify or
 * redirects).
 */
export function useEmailOtpState(inCodeStep: boolean, busy: boolean, initialCooldown = 0) {
  const { cooldown, setCooldown, startCooldown } = useEmailOtpCooldown(initialCooldown);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inCodeStep && !busy) otpRef.current?.focus();
  }, [inCodeStep, busy]);

  return { cooldown, setCooldown, startCooldown, otpRef };
}
