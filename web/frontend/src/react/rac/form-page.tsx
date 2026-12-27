/**
 * FormPage — a page that is a form: the bar with Cancel on the left and the
 * commit button on the right, then the fields in the narrow column, the
 * commit again at the foot, and the destructive action last. Every page whose
 * work is one commit is built on it: settings, a new competition, a pilot, a
 * penalty, the roster tools, Add waypoint, Load from XContest and Quick entry
 * (docs/interaction-guide.md 5.6).
 *
 * It lives in the kit, beside the `Form` and the `PageBar` it is made of,
 * because it is a pattern the guide names, and a pattern has one component
 * there. It was `components/SettingsForm.tsx` until December 2026, when most
 * of the pages built on it were not settings pages.
 *
 * It is the kit `Form` (rac/form.tsx), which owns what happens when the commit
 * does not work: the page's own checks (`validate`) and the server's refusals
 * land under the field they are about — every field carries a `name`, and
 * `fieldNames` maps the server's name for a field onto it where the two
 * differ — and an error about no field is shown in the banner at the top of
 * the column, focused and scrolled into view. A failed save is never a toast.
 *
 * The form wraps the bar, because the commit button is in it. The form
 * element is `display: contents`, so the bar still sticks to the page.
 *
 * ## When the commit button is live (issue #863)
 *
 * Only when there is something to commit: `dirty` on a form that edits,
 * `canCommit` (the required fields) on a form that makes something new. Until
 * 2026-11 a settings page kept Save live with nothing changed.
 *
 * ## The commit is drawn twice
 *
 * In the bar, and at the foot of the form under the last field, where a
 * reader who has worked down the form is looking (`BarCommit`, `FootCommit`;
 * docs/interaction-guide.md 5.6). The foot's eases in when there is
 * something to commit, so the reader sees that there is a next step. A pilot
 * on Submit track never pressed a Submit that was only in the bar.
 *
 * ## The destructive action
 *
 * `danger` is the one destructive action for the thing being edited. It is
 * last on the page, in a card of its own with a red outline (`DangerCard`),
 * under the foot's commit and apart from it.
 *
 * ## Leaving
 *
 * Cancel asks before it throws a change away, then leaves for the page above
 * (`lib/leave.ts`). The unsaved-changes guard asks the same question of an
 * in-app link, a reload and a tab close — never of Back.
 *
 * Cancel does nothing while the commit is in flight. A commit that lands
 * usually leaves the page itself, so leaving during it would leave twice;
 * and the reader who pressed Cancel would not know whether the save had
 * happened. The roster tools held Cancel this way from #863; every form page
 * has since 8 December 2026 (owner's decision).
 *
 * A page that leaves its own way passes `leaveTo` as a function: a draft's
 * page leaves through its editor (`editor.leave()`), a roster tool through
 * its page (`page.leave`).
 */
import type { ReactNode } from "react";
import {
  DangerCard,
  FootCommit,
  Form,
  FormErrorBanner,
  type Refusal,
  type Answer,
  type SubmitResponse,
  useFormState,
} from "@/react/rac/form";
import { BarCommit, Page, PageBar, type BarAction } from "@/react/rac/page-bar";
import type { Crumb } from "@/react/lib/crumbs";
import { useConfirm } from "@/react/lib/confirm";
import { useLeave } from "@/react/lib/leave";
import { useUnsavedChangesGuard } from "@/react/lib/use-unsaved-changes-guard";

export function FormPage<S extends SubmitResponse | undefined | void = SubmitResponse | undefined | void>({
  crumbs,
  title,
  fullTitle,
  description,
  actions,
  leaveTo,
  onSubmit,
  onSuccess,
  validate,
  fieldNames,
  shapeRefusal,
  fallback,
  dirty,
  canCommit = dirty,
  submitLabel = "Save",
  pendingLabel,
  guard = {
    title: "Discard changes?",
    message: "This page has unsaved changes. Leaving will discard them.",
  },
  errorTitle,
  danger,
  children,
}: {
  /** The pages above this one, from the builders in lib/crumbs.ts. */
  crumbs: Crumb[];
  /** One line: the bar's title and the page's `<h1>`. */
  title: string;
  /** The name in full, where the title is a short form of it. */
  fullTitle?: string;
  description?: ReactNode;
  /** The page's other actions, under ⋯ (Scoring's "Reset to defaults"). */
  actions?: BarAction[];
  /**
   * Where Cancel leaves for. Defaults to the page above (the last crumb). A
   * function is the page's own way to leave (see "Leaving" above).
   */
  leaveTo?: string | (() => void);
  /** Builds and sends the request; the caller owns the payload. */
  onSubmit?: () => Promise<S>;
  /** After the server said yes, with its answer (typed as rac/form.tsx's `Answer`). */
  onSuccess?: (res: Answer<S>) => void | Promise<void>;
  /** The page's own checks: field name → message (see rac/form.tsx). */
  validate?: () => Record<string, string | undefined | null | false>;
  /** The server's field names, mapped onto this page's field `name`s. */
  fieldNames?: Record<string, string>;
  /** See rac/form.tsx. */
  shapeRefusal?: (refusal: Refusal, body: unknown) => Refusal;
  /** The form's own words for a refusal that carries none (rac/form.tsx). */
  fallback?: string;
  /** There are changes: arms the guard, and makes Cancel ask first. */
  dirty: boolean;
  /**
   * There is something to commit. Defaults to `dirty`, which is right for a
   * form that edits; a form that makes something new passes its required
   * fields ("a name has been typed").
   */
  canCommit?: boolean;
  /**
   * Save, Create, Add: see "Button wording" in docs/interaction-guide.md.
   * It may carry a count ("Add 3 pilots").
   */
  submitLabel?: string;
  pendingLabel?: string;
  /** The question Cancel and the unsaved-changes guard ask. */
  guard?: { title: string; message: string };
  /** Heads every error in the banner ("We could not accept that track"). */
  errorTitle?: ReactNode;
  /**
   * The destructive action for the thing being edited: its button, and a
   * line about it if it needs one. Drawn last, in its own card.
   */
  danger?: ReactNode;
  children: ReactNode;
}) {
  const confirm = useConfirm();
  const leave = useLeave();
  useUnsavedChangesGuard(dirty, guard);
  const back = leaveTo ?? crumbs[crumbs.length - 1]?.to ?? "/comp";

  const cancel = async () => {
    if (
      dirty &&
      !(await confirm({
        title: guard.title,
        message: guard.message,
        confirmLabel: "Discard changes",
        cancelLabel: "Keep editing",
        destructive: true,
      }))
    )
      return;
    if (typeof back === "function") back();
    else leave(back);
  };

  return (
    <Form
      onSubmit={onSubmit}
      onSuccess={onSuccess}
      validate={validate}
      fieldNames={fieldNames}
      shapeRefusal={shapeRefusal}
      fallback={fallback}
      // Live only when there is something to commit: "nothing to commit" is
      // a standing state, and the request in flight is the kit's.
      commit={{ label: submitLabel, pendingLabel, live: canCommit }}
      className="contents"
    >
      <Page
        bar={
          <FormPageBar
            title={title}
            fullTitle={fullTitle}
            crumbs={crumbs}
            cancel={cancel}
            actions={actions}
          />
        }
        className="flex flex-col gap-6"
      >
        <FormErrorBanner title={errorTitle} />
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        {children}
        <FootCommit />
        {danger ? <DangerCard className="mt-4">{danger}</DangerCard> : null}
      </Page>
    </Form>
  );
}

/**
 * The bar, inside the form, where it can see a commit in flight: Cancel does
 * nothing then ("Leaving" above).
 */
function FormPageBar({
  title,
  fullTitle,
  crumbs,
  cancel,
  actions,
}: {
  title: string;
  fullTitle?: string;
  crumbs: Crumb[];
  cancel: () => Promise<void>;
  actions?: BarAction[];
}) {
  const { pending } = useFormState();
  return (
    <PageBar
      title={title}
      fullTitle={fullTitle}
      trail={crumbs}
      cancel={() => {
        if (!pending) void cancel();
      }}
      actions={actions}
      commit={<BarCommit />}
    />
  );
}
