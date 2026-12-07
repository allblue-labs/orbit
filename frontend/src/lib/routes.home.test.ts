import { describe, expect, it } from "vitest";

import { ROUTES, canSeeDashboard, homeRouteFor } from "./routes";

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

  it("administração da plataforma continua indo para a plataforma", () => {
    expect(
      homeRouteFor({ isPlatformAdmin: true, canSeeDashboard: false }),
    ).toBe(ROUTES.platform);
  });
});
