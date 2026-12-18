import { PlanCapability } from './plan-catalog.types';

/**
 * Route permissions of a commercial offer, derived from its capabilities.
 *
 * Mirrors the baseline published with the catalog seed (20261119150000): every
 * offer carries the operational routes (entitlements still gate each feature),
 * and the intelligence routes come with the intelligence capabilities.
 */
const OPERATIONAL_ROUTES = [
  'analytics.read',
  'artifact_executions.execute',
  'artifact_executions.manage',
  'artifact_executions.read',
  'artifact_manifests.manage',
  'artifact_manifests.read',
  'artifact_rendering.render',
  'artifact_templates.manage',
  'artifact_templates.read',
  'assets.manage',
  'assets.qr.manage',
  'assets.read',
  'automations.manage',
  'automations.read',
  'business_units.manage',
  'business_units.read',
  'catalog.manage',
  'catalog.read',
  'checklists.execute',
  'checklists.manage',
  'checklists.read',
  'connect.contract.convert',
  'connect.profile.location.manage',
  'connect.profile.manage',
  'connect.profile.read',
  'connect.proposal.manage',
  'connect.request.read',
  'connect.request.respond',
  'crm.manage',
  'crm.read',
  'customer_service_requests.manage',
  'customer_service_requests.read',
  'dashboard.read',
  'document_engine.manage',
  'document_engine.read',
  'financial.manage',
  'financial.read',
  'integrations.manage',
  'integrations.read',
  'inventory.manage',
  'inventory.read',
  'notifications.manage',
  'notifications.read',
  'operations.manage',
  'operations.read',
  'pmoc.manage',
  'pmoc.read',
  'quotes.manage',
  'quotes.read',
  'reports.management.manage',
  'reports.management.read',
  'reports.manage',
  'reports.read',
  'reports.render',
  'rvt.document',
  'rvt.execute',
  'rvt.manage',
  'rvt.read',
  'scheduling.manage',
  'scheduling.read',
  'signatures.manage',
  'signatures.read',
  'workforce.manage',
  'workforce.read',
] as const;
const INTELLIGENCE_ROUTES = [
  'ai.agents.manage',
  'ai.agents.read',
  'ai.executions.read',
  'ai.executions.run',
  'scheduling.intelligence',
] as const;
const INTELLIGENCE: readonly string[] = [
  PlanCapability.ORBIT_INTELLIGENCE,
  PlanCapability.AI_ASSISTANTS,
];

export function routePermissionsFor(capabilities: readonly string[]): string[] {
  const routes: string[] = [...OPERATIONAL_ROUTES];
  if (capabilities.some((capability) => INTELLIGENCE.includes(capability)))
    routes.push(...INTELLIGENCE_ROUTES);
  return routes.sort();
}
