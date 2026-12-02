import { registerVerifiedOwner } from './support/verified-owner-fixture';
import { REGISTRATION_LEGAL_ACCEPTANCE } from './helpers/legal-acceptance';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApiVersioning } from '../src/configure-api';
import { generateUuidV7 } from '../src/utils';
import { adminPrisma, disconnectAdminPrisma } from './support/admin-prisma';

jest.setTimeout(120_000);
const PASSWORD = 'Orbit#Assignments@2026';
interface Envelope<T> {
  data: T;
}

const cnpj = () => {
  const base = `${Date.now()}`.slice(-8) + '0001';
  const digit = (value: string) => {
    const weights =
      value.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest =
      value
        .split('')
        .reduce((sum, item, index) => sum + Number(item) * weights[index]!, 0) %
      11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = digit(base);
  return `${base}${first}${digit(`${base}${first}`)}`;
};

describe('Operation responsible and auxiliary technicians (e2e)', () => {
  const prisma = adminPrisma();
  let app: INestApplication<App>;
  let token: string;
  let organizationId: string;
  let unitId: string;
  let ownerId: string;
  let auxiliaryId: string;
  let legacyAuxiliaryId: string;
  let technicianId: string;
  let foreignTechnicianId: string;

  const api = () => request(app.getHttpServer());
  const auth = (test: request.Test) =>
    test.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    process.env.JOBS_WORKER_ENABLED = 'false';
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApiVersioning(app);
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    const suffix = randomUUID().slice(0, 8);
    const email = `assignment.${suffix}@orbit.local`;
    const registered = await registerVerifiedOwner(app, {
      ...REGISTRATION_LEGAL_ACCEPTANCE,
      email,
      firstName: 'Owner',
      lastName: 'Assignment',
      password: PASSWORD,
      organizationName: `Assignment Org ${suffix}`,
      legalName: `Assignment Org ${suffix} LTDA`,
      documentType: 'CNPJ',
      documentNumber: cnpj(),
      city: 'Recife',
      street: 'Rua A',
      stateCode: 'PE',
    });
    token = (registered.body as Envelope<{ accessToken: string }>).data
      .accessToken;
    const context = await auth(
      api().get('/api/v1/organizations/current'),
    ).expect(200);
    const organization = (
      context.body as Envelope<{
        id: string;
        ownerUserId: string;
        businessUnits: { id: string }[];
      }>
    ).data;
    organizationId = organization.id;
    ownerId = organization.ownerUserId;
    unitId = organization.businessUnits[0]!.id;
    const role = await prisma.role.findFirstOrThrow({
      where: { organizationId, key: 'FIELD_TECHNICIAN' },
      select: { id: true },
    });
    const assistantRole = await prisma.role.findFirstOrThrow({
      where: { organizationId, key: 'ASSISTANT_TECHNICIAN' },
      select: { id: true },
    });
    const createMember = async (roleId: string, name: string) => {
      const email = `assignment.${randomUUID()}@orbit.local`;
      const user = await prisma.user.create({
        data: {
          email,
          normalizedEmail: email,
          firstName: name,
          lastName: 'Campo',
          displayName: `${name} Campo`,
          status: 'ACTIVE',
          organizationMemberships: { create: { organizationId, roleId } },
          businessUnitMemberships: {
            create: { organizationId, businessUnitId: unitId, roleId },
          },
        },
      });
      return user.id;
    };
    [auxiliaryId, legacyAuxiliaryId, technicianId] = await Promise.all([
      createMember(assistantRole.id, 'Auxiliar'),
      createMember(assistantRole.id, 'Auxiliar com perfil antigo'),
      createMember(role.id, 'Operacional'),
    ]);
    await Promise.all(
      [ownerId, legacyAuxiliaryId, technicianId].map((userId) =>
        prisma.professionalProfile.upsert({
          where: { organizationId_userId: { organizationId, userId } },
          create: { organizationId, userId, fieldTechnicianEnabled: true },
          update: { fieldTechnicianEnabled: true },
        }),
      ),
    );
    // Own the foreign fixture: never depend on another test file leaving a tenant behind.
    const foreignEmail = `assignment.foreign.${randomUUID()}@orbit.local`;
    const foreignUser = await prisma.user.create({
      data: {
        email: foreignEmail,
        normalizedEmail: foreignEmail,
        firstName: 'Foreign',
        lastName: 'Technician',
        displayName: 'Foreign technician',
        status: 'ACTIVE',
      },
    });
    foreignTechnicianId = foreignUser.id;
    const origin = await prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
    });
    const foreignOrg = await prisma.organization.create({
      data: {
        ownerUserId: foreignUser.id,
        planId: origin.planId,
        slug: `assignment-foreign-${randomUUID()}`,
        displayName: 'Foreign fixture',
        primarySegment: 'HVAC',
        status: 'ACTIVE',
        subscriptionStatus: 'ACTIVE',
      },
    });
    const foreignUnit = await prisma.businessUnit.create({
      data: {
        organizationId: foreignOrg.id,
        slug: 'matriz',
        type: 'HEADQUARTERS',
        isPrimary: true,
        legalName: 'Foreign fixture',
        documentType: 'CNPJ',
        documentNumber: cnpj(),
        city: 'Recife',
        street: 'Rua B',
        status: 'ACTIVE',
      },
    });
    const currentRole = await prisma.role.findUniqueOrThrow({
      where: { id: role.id },
    });
    const foreignRole = await prisma.role.create({
      data: {
        organizationId: foreignOrg.id,
        key: 'FIELD_TECHNICIAN',
        name: 'Field technician',
        permissions: currentRole.permissions,
        allowedSurfaces: currentRole.allowedSurfaces,
      },
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: foreignOrg.id,
        userId: foreignUser.id,
        roleId: foreignRole.id,
      },
    });
    await prisma.businessUnitMembership.create({
      data: {
        organizationId: foreignOrg.id,
        businessUnitId: foreignUnit.id,
        userId: foreignUser.id,
        roleId: foreignRole.id,
      },
    });
    await prisma.professionalProfile.create({
      data: {
        organizationId: foreignOrg.id,
        userId: foreignUser.id,
        fieldTechnicianEnabled: true,
      },
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    await disconnectAdminPrisma();
  });

  const operationInput = () => ({
    businessUnitId: unitId,
    code: `OS-${randomUUID().slice(0, 12)}`,
    kind: 'MAINTENANCE',
    title: 'Atendimento',
  });

  it('serves separate lists even when an assistant has a legacy field profile', async () => {
    const candidates = async (path: string) => {
      const response = await auth(api().get(`/api/v1/workforce/${path}`))
        .query({ businessUnitId: unitId })
        .expect(200);
      return (response.body as Envelope<{ id: string }[]>).data.map(
        ({ id }) => id,
      );
    };

    expect(await candidates('field-technicians')).toEqual(
      expect.arrayContaining([ownerId, technicianId]),
    );
    expect(await candidates('field-technicians')).not.toContain(
      legacyAuxiliaryId,
    );
    expect((await candidates('field-assistants')).sort()).toEqual(
      [auxiliaryId, legacyAuxiliaryId].sort(),
    );
  });

  it('creates and edits the team, retaining the original startedBy', async () => {
    const created = await auth(api().post('/api/v1/operations'))
      .send({
        ...operationInput(),
        responsibleFieldTechnicianId: ownerId,
        auxiliaryTechnicianIds: [auxiliaryId],
      })
      .expect(201);
    type Team = {
      id: string;
      responsibleFieldTechnicianId: string;
      auxiliaryTechnicians: { userId: string }[];
      startedBy: { id: string };
    };
    const operation = (created.body as Envelope<Team>).data;
    expect(operation.responsibleFieldTechnicianId).toBe(ownerId);
    expect(operation.auxiliaryTechnicians.map((item) => item.userId)).toEqual([
      auxiliaryId,
    ]);

    const path = `/api/v1/operations/${operation.id}`;
    await auth(api().patch(`${path}/status`))
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await auth(api().patch(`${path}/responsible-field-technician`))
      .send({ userId: technicianId })
      .expect(200);
    await auth(api().delete(`${path}/auxiliary-technicians/${auxiliaryId}`))
      .expect(204);
    await auth(api().post(`${path}/auxiliary-technicians`))
      .send({ userId: auxiliaryId })
      .expect(201);
    const added = await auth(api().post(`${path}/assignments`))
      .send({ userId: legacyAuxiliaryId })
      .expect(201);
    const result = (added.body as Envelope<Team>).data;
    expect(result.responsibleFieldTechnicianId).toBe(technicianId);
    expect(result.auxiliaryTechnicians.map((item) => item.userId)).toEqual([
      auxiliaryId,
      legacyAuxiliaryId,
    ]);
    expect(result.startedBy.id).toBe(ownerId);
  });

  it('rejects exchanging roles in both creation and editing', async () => {
    const input = operationInput();
    await auth(api().post('/api/v1/operations'))
      .send({
        ...input,
        responsibleFieldTechnicianId: legacyAuxiliaryId,
      })
      .expect(400);
    await auth(api().post('/api/v1/operations'))
      .send({
        ...input,
        responsibleFieldTechnicianId: technicianId,
        auxiliaryTechnicianIds: [ownerId],
      })
      .expect(400);

    const { body } = await auth(api().post('/api/v1/operations'))
      .send({ ...input, responsibleFieldTechnicianId: technicianId })
      .expect(201);
    const { id } = (body as Envelope<{ id: string }>).data;
    await auth(api().patch(`/api/v1/operations/${id}/responsible-field-technician`))
      .send({ userId: legacyAuxiliaryId })
      .expect(400);
    await auth(api().post(`/api/v1/operations/${id}/auxiliary-technicians`))
      .send({ userId: ownerId })
      .expect(400);
  });

  it('fails closed for a cross-tenant technician', async () => {
    await auth(api().post('/api/v1/operations'))
      .send({
        businessUnitId: unitId,
        code: `OS-X-${Date.now()}`,
        kind: 'MAINTENANCE',
        title: 'Cross tenant',
        responsibleFieldTechnicianId: foreignTechnicianId,
      })
      .expect(400);
  });
});
