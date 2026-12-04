"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Páginas oficiais do app nas lojas. ORBIT_MOBILE_PLAY_STORE_URL e
 * ORBIT_MOBILE_APP_STORE_URL ainda podem substituí-las por ambiente.
 */
export const OFFICIAL_STORE_LINKS = {
  playStore:
    "https://play.google.com/store/apps/details?id=com.allbluelabs.orbit",
  appStore: "https://apps.apple.com/br/app/orbit-hvac-r/id6841488526",
};

type MobileAppLinks = typeof OFFICIAL_STORE_LINKS;
const MobileAppLinksContext =
  createContext<MobileAppLinks>(OFFICIAL_STORE_LINKS);

function storeLink(value: string | undefined, fallback: string): string {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : fallback;
  } catch {
    return fallback;
  }
}

/** Only these public URLs cross the server/client boundary, at runtime. */
export function MobileAppLinksProvider({
  children,
  links,
}: {
  children: ReactNode;
  links: Partial<MobileAppLinks>;
}) {
  return (
    <MobileAppLinksContext.Provider
      value={{
        playStore: storeLink(links.playStore, OFFICIAL_STORE_LINKS.playStore),
        appStore: storeLink(links.appStore, OFFICIAL_STORE_LINKS.appStore),
      }}
    >
      {children}
    </MobileAppLinksContext.Provider>
  );
}

export function useMobileAppLinks() {
  return useContext(MobileAppLinksContext);
}
