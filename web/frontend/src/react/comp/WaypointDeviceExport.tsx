/**
 * "Get these on your device" (issue #312, stage 2), for the comp waypoints
 * page's full shared set: every supported file format, plus a scannable
 * XCTrack `XCTSK:` QR that Flyskyhy, XCTrack and most flight apps import.
 *
 * It is a menu of files, a ⋯ row for the QR and one panel on the page (issue
 * #863: the page is for information, and every action goes in the bar). The
 * page says where the menu of files goes: behind a button of the bar for a
 * reader, who came for it, and behind a ⋯ row for an organiser, whose bar has
 * Save there. It was a toolbar of two buttons above the list until 2026-11,
 * and a titled card before that.
 *
 * - **Download** opens a menu of the formats. On touch its rows are
 *   real links to the hosted file, so the OS hands it to a flight app; on a
 *   desktop they serialise and download client-side. The row said "Open in a
 *   flight app" on touch until 2026-12: a pilot skimming for "Download" on a
 *   phone passed over it. Its last row, **Use in SkySight**, shows the steps
 *   to load the .cup into SkySight, which takes waypoints only as a file the
 *   pilot uploads (no link or API can send them; checked 2026-12).
 * - **QR code** shows the QR on the page, at its head, and scrolls it into
 *   view. The QR is information, so it is on the page; the row that shows and
 *   hides it is the action. The SkySight steps show the same way, in the same
 *   place; one panel at a time.
 *
 * "Swap code & name" flips which identifier the device shows as the waypoint
 * label — applied uniformly to the files and the QR, from ONE piece of state.
 * It is offered where each output is chosen: as the first row of the formats
 * menu, and as a checkbox beside the QR and the SkySight steps.
 *
 * SSR-safe: the QR (which pulls in qrcode.react) is lazy-loaded to stay out of
 * the SSR/main entry bundle, nothing here touches window/document at module
 * scope, and the touch check runs in an effect, so the server and the first
 * client render agree.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  encodeXctskQR,
  swapCodeName,
  WAYPOINT_EXPORT_FORMATS,
  XCTSK_QR_MAX_BYTES,
  type WaypointFileRecord,
} from "@glidecomp/engine";
import { Button, LinkButton } from "@/react/rac/button";
import { Checkbox } from "@/react/rac/checkbox";
import type { BarAction } from "@/react/rac/page-bar";
import { downloadFile } from "../lib/format";
import { slugify } from "./csv";
import { ArrowLeftRightIcon, DownloadIcon, ExternalLinkIcon, QrCodeIcon } from "lucide-react";

const WaypointQR = lazy(() => import("./WaypointQR"));

const SWAP_LABEL = "Swap code & name — use the full name as the waypoint label on your device";

/** SkySight reads waypoints from this format only (its manual, section 4.1). */
const SKYSIGHT_FORMAT = WAYPOINT_EXPORT_FORMATS.find((f) => f.id === "seeyou-cup")!;

/**
 * The device actions for a page's bar, and the panel they show on the page.
 * No records: no rows and no panel — a comp with nothing published has
 * nothing to put on a device.
 */
export function useWaypointDeviceExport({
  records,
  baseName,
  hostedUrl,
  noun = "waypoint",
}: {
  records: WaypointFileRecord[];
  /** Used to name the downloaded file, e.g. the comp or task name. */
  baseName: string;
  /**
   * Builds the server URL that serves this set as an openable file, for a
   * given export-format id and swap state. On touch devices the menu links to
   * it (so the OS hands the file to a flight app) instead of saving a local
   * copy. When omitted, every device just downloads.
   */
  hostedUrl?: (formatId: string, swap: boolean) => string;
  /** Singular noun for the count, e.g. "waypoint" or "turnpoint". */
  noun?: string;
}): {
  /** The menu of files: one action with the formats as its `children`. */
  files?: BarAction & { children: BarAction[] };
  /** The QR code's ⋯ row. */
  qr?: BarAction;
  panel: ReactNode;
  /** Show the QR code and take the reader to it, from anywhere on the page.
   * Absent where there is none: no waypoints, or too many for one code. */
  openQR?: () => void;
} {
  // The panel ⋯ has shown on the page: the QR or the SkySight steps.
  const [shown, setShown] = useState<"qr" | "skysight" | null>(null);
  const showQR = shown === "qr";
  const [swap, setSwap] = useState(false);
  // On a touch device, link to the hosted file so it opens in a flight app;
  // on desktop, keep the plain "save a file" behaviour. Detected client-side
  // only — reading window during render would break the SSR'd page.
  const [openInApp, setOpenInApp] = useState(false);
  useEffect(() => {
    setOpenInApp(
      !!hostedUrl &&
        typeof window !== "undefined" &&
        window.matchMedia?.("(pointer: coarse)").matches === true
    );
  }, [hostedUrl]);

  const exported = useMemo(() => (swap ? swapCodeName(records) : records), [swap, records]);
  const xctsk = useMemo(() => (exported.length ? encodeXctskQR(exported) : ""), [exported]);
  const qrTooBig = useMemo(
    () => (xctsk ? new TextEncoder().encode(xctsk).length > XCTSK_QR_MAX_BYTES : false),
    [xctsk]
  );

  // The panel opens at the head of the page, and the reader may be far down
  // the list when they ask for it.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown) panelRef.current?.scrollIntoView({ block: "start" });
  }, [shown]);

  // The foot's button is a page away from the code it shows, so focus goes
  // with the reader; the ⋯ row's stays on ⋯, as every menu's does.
  const [askedAtFoot, setAskedAtFoot] = useState(0);
  useEffect(() => {
    if (!askedAtFoot) return;
    panelRef.current?.scrollIntoView({ block: "start" });
    panelRef.current?.focus({ preventScroll: true });
  }, [askedAtFoot]);

  if (!records.length) return { panel: null };

  function download(format: (typeof WAYPOINT_EXPORT_FORMATS)[number]) {
    downloadFile(
      `${slugify(baseName || "competition")}-waypoints.${format.extension}`,
      format.serialize(exported),
      format.mimeType
    );
  }

  const files = {
    id: "device-files",
    icon: DownloadIcon,
    label: "Download",
    children: [
      // Swap rides with the format choice: picking a file and deciding what
      // the device will call each point is one decision, made in one place.
      {
        id: "swap",
        icon: ArrowLeftRightIcon,
        label: `Swap code & name: ${swap ? "on" : "off"}`,
        onAction: () => setSwap(!swap),
      },
      ...WAYPOINT_EXPORT_FORMATS.map(
        (fmt, i): BarAction =>
          openInApp && hostedUrl
            ? {
                id: `format-${fmt.id}`,
                label: fmt.label,
                to: hostedUrl(fmt.id, swap),
                target: "_blank",
                group: i === 0,
              }
            : {
                id: `format-${fmt.id}`,
                label: fmt.label,
                onAction: () => download(fmt),
                group: i === 0,
              }
      ),
      {
        id: "skysight",
        label: shown === "skysight" ? "Hide SkySight steps" : "Use in SkySight",
        group: true,
        onAction: () => setShown(shown === "skysight" ? null : "skysight"),
      },
    ],
  };
  const qr: BarAction = {
    id: "qr",
    icon: QrCodeIcon,
    label: showQR ? "Hide QR" : "QR code",
    isDisabled: qrTooBig,
    onAction: () => setShown(showQR ? null : "qr"),
  };

  const swapBox = (
    <Checkbox isSelected={swap} onChange={setSwap} className="text-xs text-muted-foreground">
      {SWAP_LABEL}
    </Checkbox>
  );

  const panel = shown === "skysight" ? (
    // Clears the bar and the filter that sticks with it.
    <section
      ref={panelRef}
      aria-labelledby="skysight-steps"
      className="mb-4 flex scroll-mt-36 flex-col gap-3 rounded-lg border p-4 text-sm"
    >
      <h2 id="skysight-steps" className="font-semibold">
        Use in SkySight
      </h2>
      <ol className="flex list-decimal flex-col gap-3 pl-5 marker:text-muted-foreground">
        <li>
          <div className="flex flex-col items-start gap-2">
            Download the {noun}s as a SeeYou .cup file, the only waypoint file SkySight reads.
            {openInApp && hostedUrl ? (
              <LinkButton
                href={hostedUrl(SKYSIGHT_FORMAT.id, swap)}
                target="_blank"
                variant="outline"
              >
                <DownloadIcon aria-hidden />
                {SKYSIGHT_FORMAT.label}
              </LinkButton>
            ) : (
              <Button variant="outline" onPress={() => download(SKYSIGHT_FORMAT)}>
                <DownloadIcon aria-hidden />
                {SKYSIGHT_FORMAT.label}
              </Button>
            )}
          </div>
        </li>
        <li>
          <div className="flex flex-col items-start gap-2">
            In SkySight, open the Waypoints menu and upload the file.
            <LinkButton
              href="https://skysight.io/"
              target="_blank"
              rel="noopener noreferrer"
              variant="outline"
            >
              Open SkySight
              <ExternalLinkIcon aria-hidden />
            </LinkButton>
          </div>
        </li>
      </ol>
      <p className="text-xs text-muted-foreground">
        SkySight keeps the {noun}s on the device you upload them from.
      </p>
      {swapBox}
    </section>
  ) : qrTooBig ? (
    <p className="mb-4 text-xs text-muted-foreground">
      Too many {noun}s ({exported.length}) to fit in a single QR code — download a file instead.
    </p>
  ) : showQR ? (
    // Clears the bar and the filter that sticks with it.
    <div
      ref={panelRef}
      role="group"
      aria-label="QR code"
      tabIndex={-1}
      className="mb-4 flex scroll-mt-36 flex-col items-center gap-2 outline-none"
    >
      {swapBox}
      <Suspense
        fallback={
          <div className="flex size-[280px] items-center justify-center text-sm text-muted-foreground">
            Generating QR…
          </div>
        }
      >
        <WaypointQR value={xctsk} />
      </Suspense>
      <p className="text-center text-xs text-muted-foreground">
        Scan with XCTrack, Flyskyhy or any app that reads XCTSK task QRs · {exported.length}{" "}
        {noun}
        {exported.length === 1 ? "" : "s"}
      </p>
    </div>
  ) : null;

  return {
    files,
    qr,
    panel,
    openQR: qrTooBig
      ? undefined
      : () => {
          setShown("qr");
          setAskedAtFoot((n) => n + 1);
        },
  };
}
