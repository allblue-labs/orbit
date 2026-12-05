/**
 * O documento «Diretrizes de PMOC do Orbit», renderizado a partir da fonte
 * única (`pmoc-guidelines.content.ts`).
 *
 * Server Component sem estado: o índice é uma lista de âncoras, navegável por
 * teclado sem JavaScript. Em telas largas o índice acompanha a leitura ao
 * lado; em telas pequenas fica no topo, antes do texto.
 */
import { ExternalLink, Info } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  PMOC_GUIDELINES,
  PMOC_GUIDELINES_INDEX,
  type GuidelineBlock,
  type OfficialReference,
} from "./pmoc-guidelines.content";

/** `2026-12-05` → `5 de dezembro de 2026`, sem depender do fuso de quem lê. */
export function formatGuidelineDate(day: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

const focusRing =
  "rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none";

function Blocks({
  blocks,
  level,
}: {
  blocks: readonly GuidelineBlock[];
  level: 3 | 4;
}) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "paragraph":
            return (
              <p key={index} className="leading-relaxed text-foreground/90">
                {block.text}
              </p>
            );
          case "list":
            return (
              <ul
                key={index}
                className="list-disc space-y-2 pl-5 leading-relaxed text-foreground/90 marker:text-muted-foreground"
              >
                {block.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            );
          case "note":
            return (
              <aside
                key={index}
                className="flex gap-3 rounded-lg border border-border bg-muted/40 p-4"
              >
                <Info
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden
                />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {block.title}
                  </p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {block.text}
                  </p>
                </div>
              </aside>
            );
          case "subsection": {
            const Heading = level === 3 ? "h3" : "h4";
            return (
              <div key={index} className="space-y-3">
                <Heading className="font-display text-lg font-semibold text-foreground">
                  {block.title}
                </Heading>
                <Blocks blocks={block.blocks} level={4} />
              </div>
            );
          }
        }
      })}
    </>
  );
}

const STATUS_VARIANT: Record<
  OfficialReference["status"],
  "secondary" | "outline"
> = {
  vigente: "secondary",
  historica: "outline",
  consultar: "outline",
};

function References() {
  return (
    <section
      id="referencias-oficiais"
      aria-labelledby="referencias-oficiais-titulo"
      className="scroll-mt-24 space-y-5"
    >
      <h2
        id="referencias-oficiais-titulo"
        className="font-display text-2xl font-semibold tracking-tight text-foreground"
      >
        Referências oficiais
      </h2>
      <p className="leading-relaxed text-foreground/90">
        A vigência de cada fonte foi conferida na base oficial na data indicada.
        Antes de usar uma referência em um plano ou laudo, confira a versão em
        vigor na fonte.
      </p>
      <ul className="space-y-4">
        {PMOC_GUIDELINES.references.map((reference) => (
          <li
            key={reference.title}
            className="space-y-2 rounded-lg border border-border p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-foreground">
                {reference.title}
              </h3>
              <Badge variant={STATUS_VARIANT[reference.status]}>
                {reference.statusLabel}
              </Badge>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {reference.description}
            </p>
            {reference.links.length ? (
              <ul className="flex flex-wrap gap-x-5 gap-y-1">
                {reference.links.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className={cn(
                        "inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline",
                        focusRing,
                      )}
                    >
                      {link.label}
                      <ExternalLink className="size-3.5" aria-hidden />
                      <span className="sr-only">(abre em nova aba)</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Conferido em {formatGuidelineDate(reference.checkedOn)}.
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PmocGuidelinesDocument() {
  return (
    <article className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
      <header className="space-y-3 lg:col-span-2">
        <p className="font-mono text-xs tracking-[0.12em] text-muted-foreground uppercase">
          Compliance
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-balance text-foreground sm:text-4xl">
          {PMOC_GUIDELINES.title}
        </h1>
        <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
          {PMOC_GUIDELINES.summary}
        </p>
        <p className="text-sm text-muted-foreground">
          Última revisão:{" "}
          <time dateTime={PMOC_GUIDELINES.revisedOn}>
            {formatGuidelineDate(PMOC_GUIDELINES.revisedOn)}
          </time>
        </p>
      </header>

      <nav
        aria-label="Índice"
        className="mt-8 rounded-lg border border-border bg-muted/30 p-4 lg:sticky lg:top-24 lg:mt-10 lg:self-start lg:border-0 lg:bg-transparent lg:p-0"
      >
        <p className="text-sm font-semibold text-foreground">Índice</p>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm marker:text-muted-foreground">
          {PMOC_GUIDELINES_INDEX.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  focusRing,
                )}
              >
                {item.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-10 max-w-[70ch] space-y-14">
        {PMOC_GUIDELINES.sections.map((section) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`${section.id}-titulo`}
            className="scroll-mt-24 space-y-4"
          >
            <h2
              id={`${section.id}-titulo`}
              className="font-display text-2xl font-semibold tracking-tight text-balance text-foreground"
            >
              {section.title}
            </h2>
            <Blocks blocks={section.blocks} level={3} />
          </section>
        ))}
        <References />
      </div>
    </article>
  );
}
