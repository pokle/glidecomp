import { useState } from "react";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { NavActionRow, NavList } from "@/react/rac/nav-list";
import { deleteAccount } from "../../../auth/client";
import { storage } from "../../../analysis/storage";
import { useConfirm } from "../../lib/confirm";

/**
 * "Delete account", on the index as a destructive row (as "Delete
 * competition" is on a competition's): an action, not a setting, and a level
 * down it would sit beside a Save button.
 */
export function DangerZone() {
  const confirm = useConfirm();
  // The refusal beside Delete account: the server's own words where it has
  // some, this page's where it has none (rac/form.tsx).
  const action = useAction();
  // Set once the account is gone, so the button stays busy until the page
  // leaves rather than flicker back for a moment.
  const [leaving, setLeaving] = useState(false);

  async function handleDeleteAccount() {
    const confirmed = await confirm({
      title: "Delete Account",
      message:
        "This will permanently delete your account and all associated data. This action cannot be undone.",
      confirmLabel: "Delete my account",
      destructive: true,
    });
    if (!confirmed) return;
    const res = await action.run(deleteAccount, {
      fallback: "Failed to delete account. Please try again.",
    });
    if (!res) return;
    setLeaving(true);
    localStorage.clear();
    storage.close();
    // Tracks and tasks this browser kept before accounts stored them
    // (analysis/storage.ts). Most browsers have none.
    indexedDB.deleteDatabase("glidecomp");
    window.location.href = "/";
  }

  return (
    <>
      <NavList label="Danger zone">
        <NavActionRow
          destructive
          label="Delete account"
          description="Permanently delete your account and all associated data. This cannot be undone."
          isPending={action.pending || leaving}
          pendingLabel="Deleting your account"
          onPress={() => void handleDeleteAccount()}
        />
      </NavList>
      <ActionErrorBanner action={action} />
    </>
  );
}
