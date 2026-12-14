"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      size: "normal" | "compact";
      callback(token: string): void;
      "expired-callback"(): void;
      "error-callback"(): void;
    },
  ): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

export function SignupTurnstile({
  siteKey,
  nonce,
  onToken,
}: {
  siteKey: string;
  nonce?: string;
  onToken: (token: string | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const turnstile = window.turnstile;
    if (!ready || !turnstile || !container.current) return;
    const id = turnstile.render(container.current, {
      sitekey: siteKey,
      action: "signup",
      size: container.current.clientWidth < 300 ? "compact" : "normal",
      callback: (token) => {
        setFailed(false);
        onToken(token);
      },
      "expired-callback": () => onToken(null),
      "error-callback": () => {
        onToken(null);
        setFailed(true);
      },
    });
    return () => {
      turnstile.remove(id);
      onToken(null);
    };
  }, [onToken, ready, siteKey]);

  return (
    <div className="mt-6 space-y-2">
      <Script
        id="signup-turnstile"
        nonce={nonce}
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)}
        onError={() => setFailed(true)}
      />
      <div ref={container} />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível carregar a verificação. Atualize a página e tente
          novamente.
        </p>
      )}
    </div>
  );
}
