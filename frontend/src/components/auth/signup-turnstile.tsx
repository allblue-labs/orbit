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
      "timeout-callback"(): void;
      "unsupported-callback"(): void;
    },
  ): string;
  remove(id: string): void;
  reset(id: string): void;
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
  const widget = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<"pending" | "verified" | "failed">(
    "pending",
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const turnstile = window.turnstile;
    if (!ready || !turnstile || !container.current) return;
    const fail = () => {
      onToken(null);
      setStatus("failed");
    };
    let id: string;
    try {
      id = turnstile.render(container.current, {
        sitekey: siteKey,
        action: "signup",
        size: container.current.clientWidth < 300 ? "compact" : "normal",
        callback: (token) => {
          setStatus("verified");
          onToken(token);
        },
        "expired-callback": fail,
        "error-callback": fail,
        "timeout-callback": fail,
        "unsupported-callback": fail,
      });
    } catch {
      fail();
      return;
    }
    widget.current = id;
    return () => {
      widget.current = null;
      turnstile.remove(id);
      onToken(null);
    };
  }, [attempt, onToken, ready, siteKey]);

  function retry() {
    onToken(null);
    setStatus("pending");
    if (widget.current && window.turnstile) {
      try {
        window.turnstile.reset(widget.current);
      } catch {
        setStatus("failed");
      }
    } else if (window.turnstile) {
      setReady(true);
      setAttempt((value) => value + 1);
    } else {
      setReady(false);
      setAttempt((value) => value + 1);
    }
  }

  return (
    <div className="mt-6 space-y-2">
      <Script
        key={attempt}
        id={`signup-turnstile-${attempt}`}
        nonce={nonce}
        src={`https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit${attempt > 0 ? `&orbit_retry=${attempt}` : ""}`}
        onReady={() => setReady(true)}
        onError={() => setStatus("failed")}
      />
      <div ref={container} />
      {status === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          A verificação falhou ou expirou. Tente novamente sem sair do cadastro.
        </p>
      )}
      {status === "pending" && (
        <p role="status" className="text-sm text-muted-foreground">
          Conclua a verificação de segurança. Se ela não carregar, tente
          novamente.
        </p>
      )}
      {status !== "verified" && (
        <button type="button" className="text-sm underline" onClick={retry}>
          Tentar verificação novamente
        </button>
      )}
    </div>
  );
}
