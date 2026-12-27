/** First-login onboarding — React port of onboarding.ts / onboarding.html. */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { TextField } from "@/react/rac/field";
import { Form, FormErrorBanner, SubmitButton, readRefusal, refusal } from "@/react/rac/form";
import { needsOnboarding, setUsername } from "../../auth/client";
import { api } from "../../comp/api";
import { useUser } from "../lib/user";
import { useDocumentTitle } from "../lib/use-document-title";

export function Onboarding() {
  const { user, loading } = useUser();
  const navigate = useNavigate();
  // Which half is missing decides where the cursor lands. An email-OTP
  // sign-up arrives with a derived username and no name; a pre-#349 account
  // is the other way round.
  const nameMissing = !!user && user.name.trim() === "";

  const [name, setName] = useState("");
  const [username, setUsernameValue] = useState("");
  const [civlId, setCivlId] = useState("");
  const [safaId, setSafaId] = useState("");
  // Set once the account is saved and the page is about to move on, even if
  // the pilot profile was not: Continue has done its work.
  const [leaving, setLeaving] = useState(false);

  useDocumentTitle("Welcome");
  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate("/u/me", { replace: true });
      return;
    }
    // Already onboarded — go straight to the dashboard.
    if (!needsOnboarding(user)) {
      navigate(`/u/${user.username}`, { replace: true });
      return;
    }
    setName(user.name);
    // The auto-derived handle is a suggestion, not a decision: show it so it
    // can be kept with one keystroke or replaced. Re-submitting the account's
    // own current username is a no-op, not a "taken" rejection.
    setUsernameValue(user.username ?? "");
  }, [user, loading, navigate]);

  if (loading || !user || !needsOnboarding(user)) return <p role="status">Loading…</p>;

  const firstName = user.name.split(" ")[0] || user.name;

  async function handleSubmit() {
    // Account fields first — they're the gate; abort before writing the pilot
    // profile so a taken username can be retried without a half-formed pilot
    // row. Name goes with them rather than being left to the pilot PATCH
    // below: the gate reads the ACCOUNT's name, so a pilot-only write would
    // save the profile and still send the user back here.
    const usernameResult = await setUsername(username.trim(), name.trim());
    if (usernameResult.error) return refusal(usernameResult.error, { field: "username" });

    // Full page load, not navigate(): the UserProvider context still holds
    // the pre-submit user, so a client-side hop would bounce the dashboard's
    // needsOnboarding() guard straight back here. Reloading refetches
    // /api/auth/me with the saved username and name.
    const dest = `/u/${usernameResult.username}`;
    // Username is already saved — proceed after the user sees the message.
    const moveOnAfter = (message: string) => {
      setLeaving(true);
      setTimeout(() => window.location.assign(dest), 2000);
      return refusal(message);
    };
    try {
      const res = await api.api.comp.pilot.$patch({
        json: {
          name: name.trim(),
          civl_id: civlId.trim() === "" ? null : civlId.trim(),
          safa_id: safaId.trim() === "" ? null : safaId.trim(),
        },
      });
      if (!res.ok) {
        const { message } = await readRefusal(
          res,
          "Could not save profile. You can update it later in Settings."
        );
        return moveOnAfter(message);
      }
    } catch {
      return moveOnAfter(
        "Could not save pilot details right now. You can add them later in Settings."
      );
    }
    window.location.assign(dest);
    // Busy until the page goes: the submit is over only when it has.
    return new Promise<never>(() => {});
  }

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10">
      {user.image ? (
        // Decorative: the heading beside it already names the account, and an
        // email sign-up has no name to put here anyway (WCAG 1.1.1).
        <img src={user.image} alt="" className="size-16 rounded-full border" />
      ) : null}
      <h1 className="text-2xl font-bold">
        {firstName ? `Welcome, ${firstName}!` : "Welcome to GlideComp!"}
      </h1>
      <p className="text-muted-foreground">Set up your GlideComp account</p>

      {/* No bar here (#863 decision 9): a focused card. Its controls are 44 px
          at every pointer, as the bar's are. */}
      <Form
        onSubmit={handleSubmit}
        validate={() => ({
          name: name.trim() === "" && "Enter your full name.",
          username: username.trim() === "" && "Enter a username.",
        })}
        className="flex flex-col gap-4 [&_input]:h-11"
      >
        {/* RAC fields are self-labelling — the Label/Input/FieldError ids and
            aria-describedby are wired by TextField, so no useId plumbing. */}
        <TextField
          name="name"
          label="Full name"
          value={name}
          onChange={setName}
          isRequired
          autoFocus={nameMissing}
          maxLength={128}
        />

        {/* A taken username comes back from the server and goes under this
            field; editing it clears the error (rac/form.tsx). */}
        <TextField
          name="username"
          label="Username"
          value={username}
          onChange={setUsernameValue}
          isRequired
          autoFocus={!nameMissing}
        />

        <TextField label="CIVL ID (optional)" value={civlId} onChange={setCivlId} />

        <TextField label="SAFA ID (optional)" value={safaId} onChange={setSafaId} />

        <FormErrorBanner />

        <div>
          <SubmitButton
            className="h-11"
            pendingLabel="Saving your profile"
            isDisabled={leaving}
          >
            Continue
          </SubmitButton>
        </div>
      </Form>
    </main>
  );
}
