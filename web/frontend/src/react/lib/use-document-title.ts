/**
 * Names the browser tab "GlideComp - <title>". A page calls it with its
 * title, or with null while what the title names has not loaded: the tab
 * keeps its name until there is one. An effect, so it is SSR-safe; the
 * server names the tab in the HTML it sends.
 */
import { useEffect } from "react";

export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (title) document.title = `GlideComp - ${title}`;
  }, [title]);
}
