import { describe, expect, it } from "vitest";

import {
  ROUTES,
  canSeeDashboard,
  entryWithoutDashboard,
  homeRouteFor,
} from "./routes";

describe("página inicial", () => {
  it("quem vê a Visão geral entra por ela", () => {
    expect(
      homeRouteFor({
        isPlatformAdmin: false,
        canSeeDashboard: canSeeDashboard({
          permissions: ["dashboard.read"],
        }),
      }),
    ).toBe(ROUTES.dashboard);
    expect(canSeeDashboard({ isOwner: true, permissions: [] })).toBe(true);
    expect(canSeeDashboard({ permissions: ["*"] })).toBe(true);
  });

  it("o Responsável técnico, sem dashboard.read, entra por Operações", () => {
    expect(
      homeRouteFor({
        isPlatformAdmin: false,
        canSeeDashboard: canSeeDashboard({
          permissions: ["operations.read", "pmoc.read", "pmoc.manage"],
        }),
      }),
    ).toBe(ROUTES.operations);
  });

  it("quem só atende o Orbit Connect entra pela caixa de oportunidades", () => {
    const permissions = ["connect.request.read"];
    expect(
      homeRouteFor({
        isPlatformAdmin: false,
        canSeeDashboard: canSeeDashboard({ permissions }),
        withoutDashboard: entryWithoutDashboard(permissions),
      }),
    ).toBe(ROUTES.connect);
    // Com Operações, continua entrando por Operações.
    expect(
      entryWithoutDashboard(["operations.read", "connect.request.read"]),
    ).toBe(ROUTES.operations);
  });

  it("administração da plataforma continua indo para a plataforma", () => {
    expect(
      homeRouteFor({ isPlatformAdmin: true, canSeeDashboard: false }),
    ).toBe(ROUTES.platform);
  });
});
