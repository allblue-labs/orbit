/**
 * Os parâmetros do relatório de qualidade do ar — rótulo e unidade, sem limite.
 *
 * ## Por que não há valores de referência aqui
 *
 * Este arquivo trazia os valores da Resolução Anvisa RE nº 9/2003 e o PDF
 * comparava cada medição com eles ("Dentro/Acima do VMR"). A RE nº 9/2003 foi
 * revogada pela RDC nº 886/2024 (art. 3º, XI), sem norma substituta indicada
 * no ato, e a Lei nº 13.589/2018 remete também às normas da ABNT, que dependem
 * do tipo de ambiente e da edição adotada. Imprimir aqueles números como
 * referência apresentaria uma norma fora de vigor como se valesse.
 *
 * A referência técnica — norma, edição, item e limite — é de quem assina o
 * laudo. O relatório mostra o que foi medido; a avaliação está no parecer do
 * responsável técnico. Comparação automática só existe nas avaliações de
 * qualidade do ar do PMOC, onde o limite é informado e registrado pelo RT.
 */
export interface AirQualityParameter {
  /** O `id` do campo no template oficial. */
  readonly field: string;
  readonly label: string;
  readonly unit: string;
}

/** Contaminantes primeiro, conforto depois: a ordem em que um laudo é lido. */
export const AIR_QUALITY_PARAMETERS: readonly AirQualityParameter[] = [
  { field: 'fungos', label: 'Contagem de fungos', unit: 'UFC/m³' },
  { field: 'particulas', label: 'Material particulado', unit: 'µg/m³' },
  { field: 'co2', label: 'Dióxido de carbono', unit: 'ppm' },
  { field: 'temperatura', label: 'Temperatura', unit: '°C' },
  { field: 'umidade', label: 'Umidade relativa', unit: '%' },
  { field: 'velocidade_ar', label: 'Velocidade do ar', unit: 'm/s' },
];

/** Impresso ao fim do relatório: de onde vem — e de onde não vem — a referência. */
export const AIR_QUALITY_REFERENCE_NOTE =
  'Lei nº 13.589/2018, art. 3º: os parâmetros de qualidade do ar seguem a ' +
  'regulamentação sanitária e as normas técnicas da ABNT aplicáveis. A ' +
  'Resolução Anvisa RE nº 9/2003 foi revogada pela RDC nº 886/2024 e não é ' +
  'usada como referência neste relatório. A referência técnica adotada ' +
  '(norma, edição e limites) e a avaliação dos resultados são as indicadas ' +
  'pelo responsável técnico no parecer.';
