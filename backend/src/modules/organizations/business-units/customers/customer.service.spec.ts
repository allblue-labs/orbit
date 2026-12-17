import { Prisma } from '@prisma/client';
import { CustomerType } from '../../../../contracts';
import { ValidationException } from '../../../../exceptions';
import type { EntitlementService } from '../../../subscription-plans/entitlements';
import type { CustomerRepository } from './customer.repository';
import { CustomerService } from './customer.service';
import { contextualCustomerDocument } from './customer-document';

/** Sem plano no caminho: estes testes são sobre normalização, não sobre cota. */
const semCota = {
  guardAllocation: <T>(_o: string, _r: string, work: () => Promise<T>) =>
    work(),
} as unknown as EntitlementService;

describe('CustomerService', () => {
  const repository = {
    create: jest.fn(),
    update: jest.fn(),
    find: jest.fn(),
    createContact: jest.fn(),
    findBusinessUnit: jest.fn(),
  };
  const service = new CustomerService(
    repository as unknown as CustomerRepository,
    semCota,
  );

  beforeEach(() => jest.clearAllMocks());

  it('normalizes document and email before persistence', async () => {
    repository.create.mockResolvedValue({ id: 'customer-id' });
    await service.create('organization-id', {
      type: CustomerType.COMPANY,
      legalName: 'Orbit Cliente Ltda',
      documentType: 'CNPJ',
      documentNumber: '11.222.333/0001-81',
      email: 'CLIENTE@ORBIT.COM',
    });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        documentNumber: '11222333000181',
        email: 'cliente@orbit.com',
      }),
      /* Sem endereço no cadastro, nada a semear como endereço de atendimento. */
      undefined,
    );
  });

  /**
   * O endereço informado no cadastro vira também endereço de atendimento.
   *
   * `Customer.address` é o fiscal — JSON que sai em documento. A aba Endereços
   * lista `CustomerAddress`, que é para onde o técnico vai. Eram coisas
   * separadas no código e a mesma coisa para quem cadastra: o dono preenchia o
   * endereço, abria a aba e a encontrava vazia.
   */
  it('semeia o endereço de atendimento junto do cliente', async () => {
    repository.create.mockResolvedValue({ id: 'customer-id' });

    await service.create('organization-id', {
      type: CustomerType.COMPANY,
      legalName: 'Orbit Cliente Ltda',
      address: {
        street: 'Rua do Sol',
        number: '210',
        city: 'Recife',
        stateCode: 'PE',
      },
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ street: 'Rua do Sol', city: 'Recife' }),
    );
  });

  it('requires document type and value together', async () => {
    await expect(
      service.create('organization-id', {
        type: CustomerType.COMPANY,
        legalName: 'Orbit Cliente Ltda',
        documentType: 'CNPJ',
      }),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it.each(['111.111.111-11', '529.982.247-26', '52998224725x'])(
    'rejects invalid CPF %s in standard and contextual registration',
    async (documentNumber) => {
      await expect(
        service.create('organization-id', {
          type: CustomerType.INDIVIDUAL,
          legalName: 'Cliente',
          documentType: 'CPF',
          documentNumber,
        }),
      ).rejects.toBeInstanceOf(ValidationException);
      expect(repository.create).not.toHaveBeenCalled();
      expect(() =>
        contextualCustomerDocument('INDIVIDUAL', documentNumber),
      ).toThrow(ValidationException);
    },
  );

  it('validates a number-only update against the stored document type', async () => {
    repository.find.mockResolvedValue({
      documentType: 'CPF',
      documentNumber: '52998224725',
    });
    await expect(
      service.update('customer-id', 'organization-id', {
        documentNumber: '529.982.247-26',
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(repository.update).not.toHaveBeenCalled();
    await service.update('customer-id', 'organization-id', {
      legalName: 'Novo nome',
    });
    expect(repository.update).toHaveBeenCalledWith(
      'customer-id',
      expect.not.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- matcher assimétrico do Jest
        documentNumber: expect.anything(),
      }),
    );
  });

  it('returns a conflict for a duplicate normalized CPF', async () => {
    repository.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.create('organization-id', {
        type: CustomerType.INDIVIDUAL,
        legalName: 'Cliente',
        documentType: 'CPF',
        documentNumber: '529.982.247-25',
      }),
    ).rejects.toMatchObject({ code: 'CUSTOMER_DOCUMENT_ALREADY_EXISTS' });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ documentNumber: '52998224725' }),
      undefined,
    );
  });

  it('creates a contact only for an existing customer', async () => {
    repository.find.mockResolvedValue({ id: 'customer-id' });
    repository.createContact.mockResolvedValue({ id: 'contact-id' });
    await service.createContact('customer-id', 'organization-id', {
      name: 'Marina',
      isPrimary: true,
    });
    expect(repository.createContact).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'organization-id',
        customerId: 'customer-id',
        isPrimary: true,
      }),
    );
  });
});
