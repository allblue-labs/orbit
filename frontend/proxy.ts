/**
 * Middleware de autenticação (Next 16 — antigo `middleware.ts`).
 *
 * Portão de navegação. Responsabilidades:
 *
 * - manter os cookies de sessão rotacionados antes de qualquer Server
 *   Component executar (por isso Server Components nunca renovam tokens);
 * - impedir que rota protegida renderize sem sessão;
 * - tirar quem já está autenticado das telas de visitante;
 * - separar as áreas de tenant e de plataforma pelo papel do usuário;
 * - sinalizar sessão expirada para o login exibir a mensagem certa.
 *
 * A expiração do access token é avaliada localmente (sem round-trip) e a
 * renovação usa o refresh token, que o NestJS valida de fato. A autoridade
 * sobre autenticação e permissões continua sendo do backend: toda chamada de
 * dados passa pelo BFF e é verificada lá. Aqui a decisão é só de navegação.
 *
 * O middleware conhece apenas o que está nas claims do token (papéis,
 * permissões e escopo). Regras que dependem de dados do backend — plano,
 * capabilities, troca de senha obrigatória — ficam nos guards de rota, que
 * enxergam a sessão completa.
 */
import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { withClientOrigin } from "@/server/trusted-client-origin";
import { toApiError } from "@/lib/api-error";

import {
  LoginReason,
  ROUTES,
  allowsAuthenticatedGuest,
  homeRouteFor,
  isGuestPath,
  isPlatformPath,
  isProtectedPath,
  loginUrl,
} from "@/lib/routes";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  writeSessionCookies,
} from "@/server/auth/cookies";
import { decodeAccessToken, claimList, isExpired } from "@/server/auth/jwt";
import { refreshTokens } from "@/server/auth/refresh";
import { PLATFORM_ADMIN_ROLE, type AccessTokenClaims } from "@/types/session";
import type { TokenPair } from "@/types/session";
import {
  contentSecurityPolicy,
  storageApiOrigin,
} from "@/server/content-security-policy";
import { NOINDEX_HEADER, isIndexablePath, isProductionSite } from "@/lib/seo";

function renderPage(request: NextRequest): NextResponse {
  const nonce = randomBytes(18).toString("base64");
  const policy = contentSecurityPolicy({
    nonce,
    allowSameOriginFrame: request.nextUrl.pathname.startsWith("/legal/"),
    development: process.env.NODE_ENV === "development",
    storageOrigin: storageApiOrigin(process.env.STORAGE_PUBLIC_API_URL),
    allowTurnstile:
      request.nextUrl.pathname === "/cadastro" &&
      !!process.env.TURNSTILE_SITE_KEY?.trim(),
  });
  const headers = new Headers(request.headers);
  headers.set("x-orbit-csp-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const response = await routeRequest(request);
  /*
   * Robôs: fora da produção nada é indexável; em produção, só as páginas
   * institucionais de `INDEXABLE_PATHS`. Vale também para redirecionamentos
   * e erros, para que nenhuma área privada apareça em busca.
   */
  if (!isProductionSite() || !isIndexablePath(request.nextUrl.pathname)) {
    response.headers.set("X-Robots-Tag", NOINDEX_HEADER);
  }
  return response;
}

async function routeRequest(request: NextRequest): Promise<NextResponse> {
  return withClientOrigin(request, async () => {
    try {
      return await proxyWithOrigin(request);
    } catch (error) {
      const apiError = toApiError(error);
      const status = apiError.status === 429 ? 429 : 503;
      const retry =
        typeof apiError.details === "object" &&
        apiError.details !== null &&
        "retryAfterSeconds" in apiError.details
          ? Number(apiError.details.retryAfterSeconds)
          : 5;
      return new NextResponse(
        status === 429
          ? "Muitas tentativas. Aguarde um momento e tente novamente."
          : "Não foi possível abrir esta página agora. Tente novamente em instantes.",
        {
          status,
          headers: {
            "Retry-After": String(
              Number.isFinite(retry) ? Math.max(1, Math.ceil(retry)) : 5,
            ),
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
          },
        },
      );
    }
  });
}

async function proxyWithOrigin(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const isProtected = isProtectedPath(pathname);
  const isPlatform = isPlatformPath(pathname);
  const isGuest = isGuestPath(pathname);
  if (!isProtected && !isPlatform && !isGuest) return renderPage(request);

  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  let claims = accessToken ? decodeAccessToken(accessToken) : null;

  let rotated: TokenPair | null = null;
  let authenticated = Boolean(claims && !isExpired(claims));

  if (!authenticated && refreshToken) {
    rotated = await refreshTokens(refreshToken);
    claims = rotated ? decodeAccessToken(rotated.accessToken) : null;
    authenticated = Boolean(rotated);
  }

  const destination = authenticated
    ? destinationForSession(claims, pathname, {
        isGuest,
        isProtected,
      })
    : destinationForVisitor(pathname, {
        isProtected,
        isPlatform,
        hadSession: Boolean(accessToken ?? refreshToken),
      });

  const response = destination
    ? NextResponse.redirect(new URL(destination, request.url))
    : renderPage(request);

  if (rotated) {
    writeSessionCookies(response.cookies, rotated);
  } else if (!authenticated && (accessToken ?? refreshToken)) {
    clearSessionCookies(response.cookies);
  }
  return response;
}

interface AreaFlags {
  isGuest: boolean;
  isProtected: boolean;
}

/** Para onde mandar um usuário autenticado que abriu esta rota. */
function destinationForSession(
  claims: AccessTokenClaims | null,
  pathname: string,
  area: AreaFlags,
): string | null {
  const isPlatformAdmin = claimList(claims?.roles).includes(
    PLATFORM_ADMIN_ROLE,
  );
  const home = homeRouteFor({ isPlatformAdmin });

  if (area.isGuest) {
    /**
     * Redefinir senha e aceitar convite continuam acessíveis com sessão: quem
     * está logado e clica no link do e-mail não deve ser expulso — e o guard
     * de troca de senha obrigatória depende disso.
     */
    return allowsAuthenticatedGuest(pathname) ? null : home;
  }
  /** Sem organização nas claims, as rotas de tenant responderiam 403. */
  if (area.isProtected && isPlatformAdmin && !claims?.organizationId) {
    return ROUTES.platform;
  }
  // The platform page reads server-resolved access for administrators who
  // need MFA setup before obtaining the role in their session.
  return null;
}

/** Para onde mandar um visitante que abriu esta rota. */
function destinationForVisitor(
  pathname: string,
  options: { isProtected: boolean; isPlatform: boolean; hadSession: boolean },
): string | null {
  if (!options.isProtected && !options.isPlatform) return null;
  return loginUrl(
    options.hadSession ? LoginReason.expired : undefined,
    pathname,
  );
}

export const config = {
  matcher: [
    "/((?!api(?:/|$)|_next(?:/|$)|\\.well-known/|[^/]+\\.(?:png|ico|txt|xml)$).*)",
  ],
};
