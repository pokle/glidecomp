/**
 * Registering from the submit form, where the pilot stands.
 *
 * A pilot who is on nobody's roster used to meet "No pilot with that email
 * address is registered" and nothing else, in a competition that would have
 * taken them: open registration adds a pilot on their first SIGNED-IN upload,
 * and the form they were on is the signed-out one. The way through was a
 * sign-in page, which is a page load, which drops the file they had chosen.
 *
 * So the sign-in comes to them. They give a name, any IDs they hold, and an
 * email address; a code is emailed; typing it signs them in HERE, with the
 * task and the file kept, and the form then sends the track by the signed-in
 * route, which is the one that registers.
 *
 * What this deliberately is not: registration without a proven address. The
 * anonymous route still creates nobody (routes/igc-anon.ts), so a competition
 * grows by one verified account at a time, and the pilot count that feeds
 * launch validity (S7F §10.1) cannot be inflated by somebody typing names.
 *
 * Email code only, no Google button: Google's sign-in leaves the page, and a
 * browser cannot hold a chosen file across that. An account made here signs
 * in with Google later all the same: the two are joined by verified email
 * (docs/2026-07-14-email-otp-signin-plan.md, section 3).
 *
 * The emailed message also carries a link, which signs the pilot in on the
 * sign-in page in another tab. That session is this tab's too, so coming back
 * here finishes the registration without the code being typed at all.
 */
import { useEffect, useRef, useState } from "react";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { Button } from "@/react/rac/button";
import { Label, TextField } from "@/react/rac/field";
import { SimpleSelect } from "@/react/rac/select";
import { UNREACHABLE, readRefusal, useFormState } from "@/react/rac/form";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/react/vendor/input-otp";
import { refetchCurrentUser, sendSignInOtp, signInWithOtp } from "../../auth/client";
import { useUser } from "../lib/user";
import {
  ROSTER_ID_KINDS,
  SUBMIT_FIELD,
  registrationProfilePatch,
  type IdentifierKind,
  type RegistrationId,
  type RosterIdKind,
} from "./submit-track";

const RESEND_COOLDOWN_S = 60;
/** The account's limit (auth-api /set-name), checked before a code is sent. */
const MAX_NAME_CHARS = 128;

/** Enter in one of these fields presses the block's own button, not Submit. */
function onEnter(act: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    act();
  };
}

export function RegisterInline({
  compName,
  identifier,
  onRegistered,
}: {
  compName: string | null;
  /** What the pilot typed to be found, so nothing is asked twice. */
  identifier: { kind: IdentifierKind; value: string };
  /** The pilot is signed in and their profile saved; the form sends the track. */
  onRegistered: () => void;
}) {
  const { refreshUser } = useUser();
  const { clearFieldError } = useFormState();

  const [name, setName] = useState("");
  // Asked for only when the pilot named themselves by an ID. An address
  // typed in the step above is the one the code goes to: a second field
  // holding the same thing is a second thing to keep right.
  const [ownEmail, setOwnEmail] = useState("");
  const namedByEmail = identifier.kind === "email";
  const email = namedByEmail ? identifier.value : ownEmail;
  // Where the code in hand went, whatever the field says by now.
  const [sentTo, setSentTo] = useState("");
  const [ids, setIds] = useState<RegistrationId[]>([
    identifier.kind === "email"
      ? { kind: "civl_id", value: "" }
      : { kind: identifier.kind, value: identifier.value.trim() },
  ]);

  const [step, setStep] = useState<"details" | "code">("details");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  // Signed in, but the profile or the page has still to catch up: the next
  // press finishes rather than asking for a code that is already spent.
  const [signedIn, setSignedIn] = useState(false);
  const otpRef = useRef<HTMLInputElement>(null);
  const finishing = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step === "code" && !busy) otpRef.current?.focus();
  }, [step, busy]);

  /**
   * Signed in: save what was typed, then tell the page who this is. The page
   * re-renders as the signed-in form and this block is gone, so everything
   * that can fail happens before `refreshUser()`.
   */
  async function finish() {
    if (finishing.current) return;
    finishing.current = true;
    setBusy(true);
    setError(null);
    setStatus("Registering you…");
    try {
      const account = await refetchCurrentUser();
      // The sign-in just succeeded, so no account here is a failure to ask.
      if (!account) throw new Error("no answer");
      const patch = registrationProfilePatch(account.name, name, ids);
      if (patch) {
        const res = await fetch("/api/comp/pilot", {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const refused = await readRefusal(res, "Could not save your details.");
          setError(refused.message);
          setStatus(null);
          return;
        }
      }
      clearFieldError(SUBMIT_FIELD.identifier);
      onRegistered();
      if (!(await refreshUser())) throw new Error("no answer");
    } catch {
      setError(UNREACHABLE);
      setStatus(null);
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  }

  // The emailed link signs in on another tab. Coming back to this one with a
  // session is the same as having typed the code.
  useEffect(() => {
    if (step !== "code" || signedIn) return;
    const check = () => {
      if (document.visibilityState !== "visible" || finishing.current) return;
      void refetchCurrentUser().then((account) => {
        if (!account) return;
        setSignedIn(true);
        void finish();
      });
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, signedIn]);

  async function send(isResend: boolean) {
    const target = email.trim();
    if (name.trim() === "") {
      setError("Enter your name, as it will appear in the scores.");
      return;
    }
    if (name.trim().length > MAX_NAME_CHARS) {
      setError(`That name is too long. Keep it to ${MAX_NAME_CHARS} characters.`);
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(target)) {
      setError("Enter the email address to send your code to.");
      return;
    }
    setBusy(true);
    setError(null);
    let failed: { status?: number } | null;
    try {
      failed = (await sendSignInOtp(target)).error;
    } catch {
      setBusy(false);
      setError(UNREACHABLE);
      return;
    }
    setBusy(false);
    if (failed) {
      setError(
        failed.status === 429
          ? "Too many codes requested. Wait a minute, then try again."
          : "Could not send the code. Check the address and try again."
      );
      return;
    }
    setSentTo(target);
    setStep("code");
    setCode("");
    setCooldown(RESEND_COOLDOWN_S);
    setStatus(
      isResend
        ? `New code sent to ${target}.`
        : `Code sent to ${target}. It expires in 10 minutes.`
    );
  }

  async function verify(otp: string) {
    setBusy(true);
    setError(null);
    setStatus("Checking code…");
    let failed: { status?: number; code?: string } | null;
    try {
      failed = (await signInWithOtp(sentTo, otp)).error;
    } catch {
      setBusy(false);
      setCode("");
      setStatus(null);
      setError(UNREACHABLE);
      return;
    }
    if (failed) {
      setBusy(false);
      setCode("");
      setStatus(null);
      setError(
        failed.code === "OTP_EXPIRED"
          ? "That code has expired. Send yourself a new one."
          : failed.code === "TOO_MANY_ATTEMPTS"
            ? "Too many attempts with that code. Send yourself a new one."
            : failed.status === 429
              ? "Too many tries in a row. Wait a minute, then try again."
              : "That code didn't work. Check it and try again."
      );
      otpRef.current?.focus();
      return;
    }
    setSignedIn(true);
    await finish();
  }

  const heading = compName ? `Register for ${compName}` : "Register";

  return (
    <section
      aria-label={heading}
      data-testid="register-inline"
      className="mt-4 flex flex-col gap-4 border-t pt-4"
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">{heading}</h3>
        <p className="text-sm text-muted-foreground">
          {compName ?? "This competition"} has open registration. Confirm your
          email address and your track registers you. This signs you in to
          GlideComp, and creates your account if you have none.
        </p>
      </div>

      {/* Announced as it changes; the visible copy is in the code step. */}
      <p aria-live="polite" role="status" className="sr-only">
        {status ?? ""}
      </p>

      {step === "details" ? (
        <>
          <TextField
            label="Your name"
            description="As it will appear in the scores."
            autoComplete="name"
            value={name}
            onChange={setName}
            onKeyDown={onEnter(() => void send(false))}
          />

          <div className="flex flex-col gap-2">
            <Label>Pilot IDs</Label>
            <p className="text-sm text-muted-foreground">
              Optional. Shown on the public pilot list.
            </p>
            {ids.map((id, i) => {
              const label = ROSTER_ID_KINDS.find((k) => k.value === id.kind)?.label ?? "ID";
              return (
                <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  <SimpleSelect
                    aria-label={`Kind of ID ${i + 1}`}
                    value={id.kind}
                    onChange={(kind) =>
                      setIds((rows) =>
                        rows.map((r, j) => (j === i ? { ...r, kind: kind as RosterIdKind } : r))
                      )
                    }
                    options={ROSTER_ID_KINDS}
                    className="sm:w-40"
                    triggerClassName="w-full"
                  />
                  <TextField
                    className="flex-1"
                    aria-label={label}
                    autoComplete="off"
                    value={id.value}
                    onChange={(value) =>
                      setIds((rows) => rows.map((r, j) => (j === i ? { ...r, value } : r)))
                    }
                    onKeyDown={onEnter(() => void send(false))}
                  />
                </div>
              );
            })}
            {ids.length < ROSTER_ID_KINDS.length ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onPress={() =>
                  setIds((rows) => {
                    const unused = ROSTER_ID_KINDS.find(
                      (k) => !rows.some((r) => r.kind === k.value)
                    );
                    return [...rows, { kind: unused?.value ?? "civl_id", value: "" }];
                  })
                }
              >
                Add another ID
              </Button>
            ) : null}
          </div>

          {namedByEmail ? (
            <p className="text-sm">
              Your code goes to <strong>{email.trim() || "the email address above"}</strong>.
            </p>
          ) : (
            <TextField
              label="Email address"
              description="Your code goes here."
              type="email"
              autoComplete="email"
              value={ownEmail}
              onChange={setOwnEmail}
              onKeyDown={onEnter(() => void send(false))}
            />
          )}

          <Button
            className="h-11 self-start"
            isPending={busy}
            pendingLabel="Sending your code"
            onPress={() => void send(false)}
          >
            Email me a code
          </Button>
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm" aria-hidden={status === null}>
            {status ?? `Enter the code sent to ${sentTo}.`}
          </p>
          {signedIn ? (
            // The code is spent and the sign-in stands: what failed was saving
            // the details or asking who this is, and that is what is retried.
            <Button
              className="h-11 self-start"
              isPending={busy}
              pendingLabel="Registering you"
              onPress={() => void finish()}
            >
              Try again
            </Button>
          ) : (
            <>
              <InputOTP
                ref={otpRef}
                maxLength={6}
                pattern={REGEXP_ONLY_DIGITS}
                autoComplete="one-time-code"
                value={code}
                onChange={setCode}
                onComplete={(value: string) => void verify(value)}
                disabled={busy}
                aria-label="6-digit code"
              >
                <InputOTPGroup>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <InputOTPSlot key={i} index={i} className="size-11 text-base" />
                  ))}
                </InputOTPGroup>
              </InputOTP>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  className="h-11"
                  isDisabled={busy}
                  onPress={() => {
                    setStep("details");
                    setStatus(null);
                    setError(null);
                    setCode("");
                  }}
                >
                  Use a different email
                </Button>
                <Button
                  variant="outline"
                  className="h-11"
                  isDisabled={busy || cooldown > 0}
                  onPress={() => void send(true)}
                >
                  {cooldown > 0 ? `Resend code (${cooldown}s)` : "Resend code"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
