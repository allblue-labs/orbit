import { describe, expect, it } from "vitest";

import {
  DISALLOWED_PREFIXES,
  INDEXABLE_PATHS,
  SITE_ORIGIN,
  isIndexablePath,
  isProductionSite,
  landingJsonLd,
  robotsFor,
  serializeJsonLd,
  sitemapFor,
} from "./seo";
import { PROTECTED_PREFIXES, PLATFORM_PREFIXES } from "./routes";
import type { PlanCatalog } from "@/types/billing";

describe("isProductionSite", () => {
  it("only accepts the production origin", () => {
    expect(isProductionSite("https://portal-orbit.com.br")).toBe(true);
    expect(isProductionSite("https://portal-orbit.com.br/")).toBe(true);
    expect(
      isProductionSite("https://portal-orbit.com.br,https://outra.example"),
    ).toBe(true);
  });

  it("keeps staging, local and missing configuration out of search", () => {
    expect(isProductionSite("https://orbit.allblue-labs.com")).toBe(false);
    expect(isProductionSite("http://localhost:3000")).toBe(false);
    expect(isProductionSite("http://portal-orbit.com.br")).toBe(false);
    expect(isProductionSite("https://www.portal-orbit.com.br")).toBe(false);
    expect(isProductionSite("")).toBe(false);
    expect(isProductionSite(undefined)).toBe(false);
  });
});

describe("robots", () => {
  it("blocks every crawler outside production", () => {
    expect(robotsFor(false)).toEqual({
      rules: { userAgent: "*", disallow: "/" },
    });
  });

  it("opens production and keeps private areas out", () => {
    const robots = robotsFor(true);
    const rules = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
    expect(rules.allow).toBe("/");
    expect(robots.sitemap).toBe(`${SITE_ORIGIN}/sitemap.xml`);
    const disallow = rules.disallow as string[];
    for (const prefix of [...PROTECTED_PREFIXES, ...PLATFORM_PREFIXES]) {
      expect(
        disallow.some((rule) => rule.replace(/\/$/, "") === prefix),
        prefix,
      ).toBe(true);
    }
    for (const prefix of ["/api/", "/portal", "/proposta/", "/contrato/"]) {
      expect(disallow).toContain(prefix);
    }
    expect(disallow).not.toContain("/_next/");
  });

  it("never blocks a page it lists in the sitemap", () => {
    for (const path of INDEXABLE_PATHS) {
      const blocked = DISALLOWED_PREFIXES.some(
        (prefix) => !prefix.includes("*") && path.startsWith(prefix),
      );
      expect(blocked, path).toBe(false);
    }
  });
});

describe("indexable paths", () => {
  it("is an allowlist of institutional pages", () => {
    expect(isIndexablePath("/")).toBe(true);
    expect(isIndexablePath("/planos")).toBe(true);
    expect(isIndexablePath("/planos/")).toBe(true);
    expect(isIndexablePath("/compliance/pmoc")).toBe(true);
    expect(isIndexablePath("/legal/termos")).toBe(true);
    expect(isIndexablePath("/legal/termos/2026-01")).toBe(false);
    expect(isIndexablePath("/dashboard")).toBe(false);
    expect(isIndexablePath("/proposta/abc")).toBe(false);
    expect(isIndexablePath("/rota-nova")).toBe(false);
  });
});

describe("sitemap", () => {
  it("is empty outside production", () => {
    expect(sitemapFor(false)).toEqual([]);
  });

  it("lists only production URLs", () => {
    const urls = sitemapFor(true).map((entry) => entry.url);
    expect(urls[0]).toBe(SITE_ORIGIN);
    expect(urls.every((url) => url.startsWith(SITE_ORIGIN))).toBe(true);
    expect(urls).toContain(`${SITE_ORIGIN}/planos`);
  });
});

describe("structured data", () => {
  const catalog = {
    plans: [
      { monthlyPrice: "59.90", currency: "brl", isActive: true },
      { monthlyPrice: "149.90", currency: "brl" },
      { monthlyPrice: "999", currency: "brl", isActive: false },
    ],
  } as unknown as PlanCatalog;

  it("derives offers from the public catalog", () => {
    const graph = landingJsonLd(catalog)["@graph"] as Record<string, unknown>[];
    const app = graph.find((node) => node["@type"] === "SoftwareApplication");
    expect(app?.offers).toMatchObject({
      priceCurrency: "BRL",
      lowPrice: "59.90",
      highPrice: "149.90",
      offerCount: 2,
    });
  });

  it("omits offers when the catalog is unavailable", () => {
    const graph = landingJsonLd(null)["@graph"] as Record<string, unknown>[];
    const app = graph.find((node) => node["@type"] === "SoftwareApplication");
    expect(app?.offers).toBeUndefined();
  });

  it("cannot close the script tag", () => {
    expect(serializeJsonLd({ name: "</script><b>" })).not.toContain("</");
  });
});
