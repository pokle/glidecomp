import { useState } from "react";
import { Radio, RadioGroup } from "@/react/rac/radio-group";
import { underSettings } from "../../lib/crumbs";
import { FormPage } from "@/react/rac/form-page";
import { type ThemePreference, useTheme } from "../../lib/theme";
import { SavedFlash } from "./SavedFlash";
import { groupTitle } from "./nav";

// Device-local colour-scheme preference (persisted in localStorage, not the
// account) — applied immediately via ../lib/theme.
export const THEME_OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "light", label: "Light", description: "Always use the light theme" },
  { value: "dark", label: "Dark", description: "Always use the dark theme" },
  { value: "auto", label: "Auto", description: "Follow your device settings" },
];

export function AppearancePage() {
  const [theme, setTheme] = useTheme();
  // What is chosen on this page, until Save. Every other settings page has
  // Save in the bar; this one applied each click at once until 2026-12 (#870).
  const [draft, setDraft] = useState<ThemePreference>(theme);
  const [savedNonce, setSavedNonce] = useState(0);

  return (
    <FormPage
      crumbs={underSettings()}
      title={groupTitle("appearance")}
      description="How GlideComp looks on this device."
      // Kept on the device: there is no request to send.
      onSubmit={async () => setTheme(draft)}
      onSuccess={() => setSavedNonce((n) => n + 1)}
      dirty={draft !== theme}
      guard={{
        title: "Discard this change?",
        message: "The theme you chose has not been saved. Leaving this page will discard it.",
      }}
    >
      {/* RAC's Radio IS the label, so the card styling goes on the Radio
          itself rather than a wrapping <label> with htmlFor. */}
      <RadioGroup
        value={draft}
        onChange={(value) => setDraft(value as ThemePreference)}
        aria-label="Theme"
        // Three short options side by side rather than stacked full-width —
        // they drop to one column on their own when the card gets narrow.
        className="grid grid-cols-[repeat(auto-fit,minmax(min(12rem,100%),1fr))] gap-3"
      >
        {THEME_OPTIONS.map((option) => (
          <Radio
            key={option.value}
            value={option.value}
            className="w-full cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors data-hovered:bg-muted/60 data-selected:border-primary data-selected:bg-primary/5 data-selected:data-hovered:bg-primary/5"
          >
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">{option.label}</span>
              <span className="text-sm text-muted-foreground">{option.description}</span>
            </span>
          </Radio>
        ))}
      </RadioGroup>
      <SavedFlash nonce={savedNonce} />
    </FormPage>
  );
}
