import { Module } from '@nestjs/common';
import { ConnectConfigController } from './connect-config.controller';

const CONNECT_CONTROLLERS = [ConnectConfigController];

/**
 * O Orbit Connect público só responde quando `CONNECT_PUBLIC_ENABLED=true`.
 * Desligado (padrão), `/connect/config` dá 404 e o app mantém o fluxo
 * profissional de sempre — é esse 404 que o shell lê como "desativado".
 */
export function connectControllers(
  environment: NodeJS.ProcessEnv,
): typeof CONNECT_CONTROLLERS {
  if (environment.NODE_ENV === 'test') return CONNECT_CONTROLLERS;
  return (environment.CONNECT_PUBLIC_ENABLED ?? 'false').trim() === 'true'
    ? CONNECT_CONTROLLERS
    : [];
}

@Module({ controllers: connectControllers(process.env) })
export class ConnectModule {}
