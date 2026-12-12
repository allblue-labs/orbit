import { expect, type Locator } from "@playwright/test";

/**
 * Preenche um `DateTimeConfirmField` (data e horário num popover).
 *
 * O campo deixou de ser um `<input type="datetime-local">`: o gatilho é um
 * botão que abre calendário, hora, minutos e "Confirmar". `value` segue o
 * formato do input antigo, `AAAA-MM-DDTHH:MM`, para os testes continuarem
 * dizendo a data que querem.
 */
export async function pickDateTime(trigger: Locator, value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`Data e hora inválidas: ${value}`);
  const [, year, month, day, hour, minute] = match;
  const page = trigger.page();

  await trigger.click();
  const popover = page
    .locator("[data-radix-popper-content-wrapper]")
    .filter({ has: page.getByRole("combobox", { name: "Hora" }) });
  await expect(popover).toBeVisible();

  /* O calendário marca cada dia com a data local do navegador (pt-BR). */
  const target = `${day}/${month}/${year}`;
  const wanted = `${year}-${month}-${day}`;
  for (let step = 0; step < 48; step += 1) {
    if ((await popover.locator(`[data-day="${target}"]`).count()) > 0) break;
    const first = await popover
      .locator("[data-day]")
      .first()
      .getAttribute("data-day");
    const [d, m, y] = (first ?? "").split("/");
    const shown = `${y}-${m}-${d}`;
    await popover
      .locator(wanted < shown ? ".rdp-button_previous" : ".rdp-button_next")
      .click();
  }
  await popover.locator(`[data-day="${target}"]`).first().click();
  await popover.getByRole("combobox", { name: "Hora" }).selectOption(hour);
  await popover.getByRole("combobox", { name: "Minutos" }).selectOption(minute);
  await popover.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(popover).toBeHidden();
}

/** O valor que o gatilho mostra: `DD/MM/AAAA HH:MM`. */
export function dateTimeLabel(value: string): string {
  const [date, time] = value.split("T");
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year} ${time}`;
}
