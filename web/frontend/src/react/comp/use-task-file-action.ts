/**
 * The task file, as an action at the foot of a page (rac/page-foot.tsx): the
 * route for an instrument with no camera. The task page and its QR page both
 * end in it, so both open it the same way.
 *
 * A touch device opens the file straight into a flight app; a computer saves
 * it. The task page's Share does the same (comp/TaskExportButtons.tsx).
 */
import { useEffect, useState } from "react";
import { DownloadIcon } from "lucide-react";
import type { FootAction } from "@/react/rac/page-foot";

export function useTaskFileAction(urlId: string, taskId: string): FootAction {
  // After mount, so the server and the first client render agree.
  const [openInApp, setOpenInApp] = useState(false);
  useEffect(() => setOpenInApp(window.matchMedia?.("(pointer: coarse)").matches === true), []);
  return {
    label: "Task file (.xctsk)",
    icon: DownloadIcon,
    to: `/api/comp/${urlId}/task/${taskId}/waypoints/xctsk`,
    ...(openInApp ? { target: "_blank" as const } : { download: "" }),
  };
}
