/**
 * Sign-in page: Google OAuth plus passwordless email one-time codes
 * (docs/2026-07-14-email-otp-signin-plan.md). Two steps — email → code —
 * with a deep-link fast path: the OTP email links here with
 * `#otp=123456&email=…`; the code rides in the URL fragment so it never
 * reaches server logs, and we strip it from the address bar on arrival.
 *
 * Renders outside the Shell (like /onboarding): it's a focused card, not a
 * page in the app chrome. SSR-note: this file is imported by the shared
 * route tree, so no window/document at module scope.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { Button } from "@/react/rac/button";
import { TextField } from "@/react/rac/field";
// Not a kit component at all: RAC has no one-time-code field, so this stays a
// thin wrapper over the `input-otp` package (hence react/vendor/, not rac/).
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/react/vendor/input-otp";
import { Card } from "@/react/rac/card";
import { Badge } from "@/react/rac/badge";
import { Form, FormErrorBanner, SubmitButton, UNREACHABLE, refusal } from "@/react/rac/form";
import {
  sendSignInOtp,
  signInWithGoogle,
  signInWithOtp,
} from "../../auth/client";
import {
  parseSignInMethod,
  readLastSignInMethod,
  SIGNED_IN_VIA_PARAM,
  writeLastSignInMethod,
} from "../../auth/last-sign-in";
import { DEV_SIGN_IN_ENABLED, signInAsDev, useUser } from "../lib/user";
import { safeNext } from "../lib/safe-next";
import { oauthResumePath } from "@/react/lib/oauth-resume";
import { useDocumentTitle } from "../lib/use-document-title";

const RESEND_COOLDOWN_S = 60;

/**
 * Tags the method this browser last signed in with (auth/last-sign-in.ts).
 * Highlighter yellow so it stands out against both the primary and the grey
 * outline button; the text is pinned near-black because yellow stays light
 * in dark mode too (yellow-950 on yellow-300 is well past 4.5:1).
 */
function LastUsedPill() {
  return (
    <Badge
      className="ml-1 border-yellow-400 bg-yellow-300 text-yellow-950"
      data-testid="last-used-pill"
    >
      Last used
    </Badge>
  );
}

/** A request that never got an answer, as opposed to a refusal. */
const UNREACHED = Symbol("unreached");

/**
 * Run a Better Auth client call and return its error, if any. Its client
 * answers a refusal with `{ error }` but lets a dropped connection THROW out
 * of `fetch` — which used to escape both handlers here, leaving the button
 * busy with no message at all. That is `UNREACHED`: not the address's fault,
 * not the code's, so the page says the kit's standard sentence instead.
 */
async function settle<E>(
  call: () => Promise<{ error: E | null }>
): Promise<E | typeof UNREACHED | null> {
  try {
    return (await call()).error;
  } catch {
    return UNREACHED;
  }
}

function parseOtpHash(hash: string): { otp: string; email: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const otp = params.get("otp");
  const email = params.get("email");
  return otp && email ? { otp, email } : null;
}

export function SignIn() {
  const { user, loading } = useUser();
  const [searchParams] = useSearchParams();
  // An MCP client's authorisation request outranks `next`: signing in is the
  // middle of that flow, not the end of it (lib/oauth-resume.ts).
  const next = oauthResumePath(searchParams) ?? safeNext(searchParams.get("next"));

  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Announced via aria-live; also the "code sent" confirmation. */
  const [status, setStatus] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const otpRef = useRef<HTMLInputElement>(null);
  // The emailed deep link is single-shot: consume it once, then behave like
  // a normal manual visit (a failed link degrades to the code form).
  const consumedHash = useRef(false);
  // Read once on mount; this page renders client-side only (behind `loading`).
  const [lastMethod] = useState(() =>
    typeof window === "undefined" ? null : readLastSignInMethod()
  );

  useDocumentTitle("Sign in");

  // Already signed in — nothing to do here but forward. That covers arriving
  // via an already-used email link a second time, and Google returning as
  // `?via=google` (see signInWithGoogle): the Google sign-in completing, so
  // record it first. Only with a real session — a hand-typed `?via=` while
  // signed out records nothing.
  const via = parseSignInMethod(searchParams.get(SIGNED_IN_VIA_PARAM));
  useEffect(() => {
    if (loading || !user) return;
    if (via) writeLastSignInMethod(via);
    window.location.replace(next);
  }, [user, loading, next, via]);

  async function verify(targetEmail: string, otp: string) {
    setBusy(true);
    setError(null);
    setStatus("Checking code…");
    const err = await settle(() => signInWithOtp(targetEmail, otp));
    if (err) {
      setBusy(false);
      setCode("");
      setStatus(null);
      setError(
        err === UNREACHED
          ? UNREACHABLE
          : err.code === "OTP_EXPIRED"
          ? "That code has expired. Send yourself a new one."
          : err.code === "TOO_MANY_ATTEMPTS"
            ? "Too many attempts with that code. Send yourself a new one."
            : err.status === 429
              ? "Too many tries in a row. Wait a minute, then try again."
              : "That code didn't work. Check it and try again."
      );
      otpRef.current?.focus();
      return;
    }
    // Full page load (not navigate): UserProvider caches /api/auth/me per
    // page load, so a client-side hop would still look signed out.
    window.location.href = next;
  }

  /** Send a code; the words for why it was not sent, or null. */
  async function send(targetEmail: string, isResend: boolean): Promise<string | null> {
    setBusy(true);
    setError(null);
    const err = await settle(() => sendSignInOtp(targetEmail));
    setBusy(false);
    if (err) {
      return err === UNREACHED
        ? UNREACHABLE
        : err.status === 429
          ? "Too many codes requested. Wait a minute, then try again."
          : "Could not send the code. Check the address and try again.";
    }
    setStep("code");
    setCode("");
    setCooldown(RESEND_COOLDOWN_S);
    setStatus(
      isResend
        ? `New code sent to ${targetEmail}.`
        : `Code sent to ${targetEmail}. It expires in 10 minutes.`
    );
    return null;
  }

  // Emailed deep link: verify immediately; strip the fragment from the URL
  // and from history first so the code can't linger in the address bar.
  useEffect(() => {
    if (consumedHash.current) return;
    consumedHash.current = true;
    const fromHash = parseOtpHash(window.location.hash);
    if (!fromHash) return;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setEmail(fromHash.email);
    setStep("code");
    void verify(fromHash.email, fromHash.otp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  // Focus the code input when the code step appears (not on deep-link
  // auto-verify, where focus would fight the redirect).
  useEffect(() => {
    if (step === "code" && !busy) otpRef.current?.focus();
  }, [step, busy]);

  if (loading || user) return <p role="status">Loading…</p>;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-12">
      <Card className="gap-0 px-6 py-8">
        <h1 className="text-2xl font-bold">Sign in to GlideComp</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Track your flights and enter competitions.
        </p>

        <div className="mt-6 flex flex-col gap-2">
          <Button className="h-11" onPress={() => void signInWithGoogle(next)}>
            Continue with Google
            {lastMethod === "google" ? <LastUsedPill /> : null}
          </Button>
          {DEV_SIGN_IN_ENABLED ? (
            <Button
              variant="outline"
              className="h-11"
              onPress={async () => {
                setError(null);
                const { error: err } = await signInAsDev(undefined, undefined, next);
                if (err) setError(err);
              }}
            >
              Sign in (dev)
            </Button>
          ) : null}
        </div>

        <div className="my-6 flex items-center gap-3" role="separator" aria-label="or">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">or</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        {/* Screen-reader announcements for send/verify progress. */}
        <p aria-live="polite" role="status" className="sr-only">
          {status ?? ""}
        </p>

        {step === "email" ? (
          // The kit's form: a refusal to send goes in its banner beside the
          // button, focused (rac/form.tsx). A refusal to check the code is
          // the code step's, below the card's fields.
          <Form
            onSubmit={async () => {
              const failed = await send(email.trim(), false);
              return failed ? refusal(failed) : undefined;
            }}
            validate={() => ({
              email: email.trim() === "" && "Enter your email address.",
            })}
            className="flex flex-col gap-4"
          >
            <TextField
              name="email"
              label="Email"
              type="email"
              autoComplete="email"
              isRequired
              value={email}
              onChange={setEmail}
              placeholder="you@example.com"
              className="[&_input]:h-11"
            />
            <FormErrorBanner />
            {/* The only feedback while the code is being sent — this step has
                no visible status line — so pending, not a disabled swap. */}
            <SubmitButton
              variant="outline"
              className="h-11"
              pendingLabel="Sending your code"
            >
              Email me a sign-in code
              {lastMethod === "email" ? <LastUsedPill /> : null}
            </SubmitButton>
            <p className="text-xs text-muted-foreground">
              No password needed — we'll email you a 6-digit code.
            </p>
          </Form>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm" aria-hidden={status === null}>
              {status ?? `Enter the code sent to ${email}.`}
            </p>
            <InputOTP
              ref={otpRef}
              maxLength={6}
              pattern={REGEXP_ONLY_DIGITS}
              autoComplete="one-time-code"
              value={code}
              onChange={setCode}
              onComplete={(value: string) => void verify(email, value)}
              disabled={busy}
              containerClassName="justify-center"
              aria-label="6-digit sign-in code"
            >
              <InputOTPGroup>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <InputOTPSlot key={i} index={i} className="size-11 text-base" />
                ))}
              </InputOTPGroup>
            </InputOTP>
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="ghost"
                className="h-11"
                isDisabled={busy}
                onPress={() => {
                  setStep("email");
                  setStatus(null);
                  setError(null);
                  setCode("");
                }}
              >
                Use a different email
              </Button>
              {/* isDisabled, not isPending: `busy` here is usually the
                  auto-verify started by the last digit, and a spinner on
                  Resend would claim a wait this button didn't start. The
                  visible "Checking code…" status above owns that feedback. */}
              <Button
                variant="outline"
                className="h-11"
                isDisabled={busy || cooldown > 0}
                onPress={async () => {
                  const failed = await send(email, true);
                  if (failed) setError(failed);
                }}
              >
                {cooldown > 0 ? `Resend code (${cooldown}s)` : "Resend code"}
              </Button>
            </div>
          </div>
        )}

        {error ? (
          <p role="alert" className="mt-4 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </Card>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {/* Competitions list is public — an escape hatch that isn't sign-in. */}
        <Link
          to="/comp"
          className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
        >
          Browse competitions without signing in
        </Link>
      </p>
    </main>
  );
}
