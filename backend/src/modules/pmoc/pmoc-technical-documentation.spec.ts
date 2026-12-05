import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePmocPlanDto } from './pmoc.dto';

describe('medições dos ambientes do PMOC', () => {
  const dto = (areaM2: number) =>
    plainToInstance(UpdatePmocPlanDto, {
      technicalDocumentation: {
        environments: [{ name: 'Sala de exames', areaM2, fixedOccupants: 0 }],
      },
    });

  it('aceita área fracionária e ocupação zero', async () => {
    await expect(validate(dto(24.75))).resolves.toEqual([]);
  });

  it.each([0.01e-6, -1, 10.123])(
    'recusa %s como área sem lançar exceção',
    async (area) => {
      await expect(validate(dto(area))).resolves.toMatchObject([
        { property: 'technicalDocumentation' },
      ]);
    },
  );
});
