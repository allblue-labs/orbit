import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const backend = resolve(root, "backend");

const runningCommands = new Set();

/**
 * Imagem PostgreSQL compartilhada do Orbit (CN-01.A): a mesma do banco, do
 * backup e da restauração. Construída localmente a partir de backend/Dockerfile
 * quando ainda não existe; ORBIT_E2E_POSTGRES_IMAGE escolhe outra explicitamente.
 */
export const ORBIT_POSTGRES_IMAGE =
  "orbit-postgres:17.12-postgis3.6.4-pgvector0.8.7-r1";

function ensurePostgresImage() {
  const requested = process.env.ORBIT_E2E_POSTGRES_IMAGE;
  if (requested) return requested;
  try {
    execFileSync("docker", ["image", "inspect", ORBIT_POSTGRES_IMAGE], {
      stdio: "ignore",
    });
  } catch {
    execFileSync(join(root, "deploy/postgres/build-image.sh"), ["--load"], {
      stdio: "inherit",
    });
  }
  return ORBIT_POSTGRES_IMAGE;
}
export function cancelRunningCommands() {
  for (const child of runningCommands) {
    try {
      process.kill(
        process.platform === "win32" ? child.pid : -child.pid,
        "SIGTERM",
      );
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      detached: process.platform !== "win32",
      ...options,
    });
    runningCommands.add(child);
    child.once("error", (error) => {
      runningCommands.delete(child);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      runningCommands.delete(child);
      if (code === 0) resolve();
      else
        reject(
          new Error(`${command} ${args[0] ?? ""} failed (${signal ?? code})`),
        );
    });
  });
}

/** Every database is newly created here. Host DATABASE_URL is never consumed. */
export async function withIntegrationEnvironment(work, isolation = {}) {
  const directory = await mkdtemp(join(tmpdir(), "orbit-integration-"));
  const compiled = join(directory, "compiled");
  const suffix = randomBytes(8).toString("hex");
  const container = `orbit-e2e-${suffix}`;
  const database = `orbit_e2e_${suffix}`;
  // Keep OS/toolchain settings, but do not inherit app or cloud credentials.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|HOME|TMPDIR|TEMP|TMP|SystemRoot|CI|GITHUB_ACTIONS|DOCKER_HOST|DOCKER_CONTEXT|DOCKER_CONFIG|FLUTTER_ROOT|PUB_CACHE|JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT|ORBIT_FLUTTER_BIN|LANG|LC_ALL|TZ|TERM|NO_COLOR|FORCE_COLOR|npm_.*)$/.test(
        key,
      ),
    ),
  );
  // Existing dotenv loaders must not fill missing values from a developer .env.
  // Only the names are read; values are never parsed, used or printed.
  for (const file of [
    ...["", "backend/", "frontend/"].flatMap((prefix) =>
      [
        ".env.example",
        ".env",
        ".env.local",
        ".env.development",
        ".env.development.local",
        ".env.test",
        ".env.test.local",
        ".env.production",
        ".env.production.local",
      ].map((name) => `${prefix}${name}`),
    ),
  ]) {
    try {
      for (const match of (
        await readFile(resolve(root, file), "utf8")
      ).matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/gm))
        env[match[1]] = "";
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  Object.assign(env, {
    NODE_ENV: "test",
    TZ: "UTC",
    TMPDIR: directory,
    POSTGRES_USER: "orbit_test_admin",
    POSTGRES_DB: database,
    POSTGRES_PASSWORD: randomBytes(32).toString("hex"),
    APP_DATABASE_USER: "orbit_app",
    APP_DATABASE_PASSWORD: randomBytes(32).toString("hex"),
    DATABASE_ENFORCE_RESTRICTED_ROLE: "true",
    JWT_ACCESS_SECRET: randomBytes(48).toString("hex"),
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    TRUSTED_PROXY_SECRET: randomBytes(32).toString("hex"),
    AUTH_RATE_LIMIT_SECRET: randomBytes(32).toString("hex"),
    // Broad suites share one synthetic origin. Focused rate-limit tests use
    // their own small limits; the middleware is never disabled by NODE_ENV.
    AUTH_RATE_LIMIT_MAX: "100000",
    AUTH_RATE_LIMIT_ORIGIN_MAX: "100000",
    AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    // Business stress suites reuse one synthetic actor for hundreds of calls.
    // Rate-limit suites set their own smaller budgets.
    REDIS_HOTPATH_USER_RATE_MAX: "100000",
    REDIS_HOTPATH_TENANT_RATE_MAX: "100000",
    TRIAL_FINGERPRINT_SECRET: randomBytes(32).toString("hex"),
    STORAGE_PROVIDER: "LOCAL",
    STORAGE_LOCAL_DIR: join(directory, "objects"),
    STORAGE_BUCKET: "orbit-artifacts",
    STORAGE_PUBLIC_API_URL: "http://127.0.0.1:6001/api/v1",
    IDENTITY_PUBLIC_WEB_URL: "http://127.0.0.1:3000",
    FRONTEND_ORIGIN: "http://127.0.0.1:3000",
    // Explicit safe outbound defaults; blank envs must not inherit developer config.
    OUTBOUND_AI_ORIGINS: "https://api.openai.com",
    OUTBOUND_WEB_PUSH_ORIGINS:
      "https://fcm.googleapis.com,https://updates.push.services.mozilla.com,https://web.push.apple.com",
    OUTBOUND_AI_PRIVATE_ROUTES: "[]",
    PUSH_PROVIDER: "disabled",
    STRIPE_ENABLED: "false",
    JOBS_WORKER_ENABLED: "false",
    BILLING_EVENTS_WORKER_ENABLED: "false",
    ORBIT_E2E_DATABASE: database,
    ORBIT_E2E_DIRECTORY: directory,
  });
  let started = false;
  process.once("SIGINT", cancelRunningCommands);
  process.once("SIGTERM", cancelRunningCommands);
  try {
    await run(
      "docker",
      [
        "run",
        "--detach",
        "--rm",
        "--name",
        container,
        "--memory",
        "1g",
        "--cpus",
        "2",
        // Optional RAM-backed data for storage stress tests; never a host DB/volume.
        // A imagem roda como uid 26: o initdb cria PGDATA num subdiretório do
        // tmpfs (1777) em vez de tentar mudar o dono do ponto de montagem.
        ...(isolation.postgresTmpfs
          ? [
              "--tmpfs",
              "/var/lib/postgresql/data:rw,size=512m",
              "--env",
              "PGDATA=/var/lib/postgresql/data/pgdata",
            ]
          : []),
        "--publish",
        "127.0.0.1::5432",
        "--env",
        "POSTGRES_USER",
        "--env",
        "POSTGRES_PASSWORD",
        "--env",
        "POSTGRES_DB",
        // Never a host DB: always a disposable container of the shared image.
        ensurePostgresImage(),
      ],
      { env },
    );
    started = true;
    const port = execFileSync("docker", ["port", container, "5432/tcp"], {
      env,
      encoding: "utf8",
    })
      .trim()
      .split(":")
      .at(-1);
    env.DATABASE_URL = `postgresql://${env.POSTGRES_USER}:${env.POSTGRES_PASSWORD}@127.0.0.1:${port}/${database}?schema=public`;
    env.DIRECT_DATABASE_URL = env.DATABASE_URL;
    env.DATABASE_ALLOW_COMBINED_ROLE = isolation.separateWorkers
      ? "false"
      : "true";
    if (isolation.backupProof)
      env.BACKUP_DATABASE_PASSWORD = randomBytes(32).toString("hex");
    if (isolation.separateWorkers) {
      env.WORKER_DATABASE_PASSWORD = randomBytes(32).toString("hex");
      env.DOCUMENTS_DATABASE_PASSWORD = randomBytes(32).toString("hex");
    }
    env.APP_DATABASE_URL = `postgresql://${env.APP_DATABASE_USER}:${env.APP_DATABASE_PASSWORD}@127.0.0.1:${port}/${database}?schema=public`;
    for (let attempt = 0; ; attempt++) {
      try {
        execFileSync(
          "docker",
          [
            "exec",
            container,
            "pg_isready",
            "-h",
            "127.0.0.1",
            "-U",
            env.POSTGRES_USER,
            "-d",
            database,
          ],
          { env, stdio: "ignore" },
        );
        break;
      } catch {
        if (attempt >= 60)
          throw new Error("Disposable PostgreSQL did not become ready");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const options = { cwd: backend, env };
    try {
      await access(resolve(backend, "node_modules/.prisma/client/default.js"));
    } catch {
      await run("npm", ["exec", "--", "prisma", "generate"], options);
    }
    // Concurrent suites never delete or rewrite another suite's running build.
    await run(
      "npm",
      [
        "exec",
        "--",
        "tsc",
        "--project",
        "tsconfig.build.json",
        "--outDir",
        compiled,
        "--incremental",
        "false",
      ],
      options,
    );
    await symlink(
      resolve(backend, "node_modules"),
      resolve(compiled, "node_modules"),
      "dir",
    );
    const script = (name) => resolve(compiled, "src/scripts", `${name}.js`);
    await run(process.execPath, [script("provision-database-roles")], {
      ...options,
      env: { ...env, DATABASE_ROLE_BOOTSTRAP_ONLY: "true" },
    });
    if (isolation.beforeMigrate)
      await isolation.beforeMigrate({ env, directory, compiled, options, container });
    await run("npm", ["exec", "--", "prisma", "migrate", "deploy"], options);
    await run(process.execPath, [script("provision-database-roles")], options);
    await run(process.execPath, [script("seed-plan-catalog")], options);
    await run(process.execPath, [script("seed-artifact-templates")], options);
    await work({ env, directory, compiled, options, container });
  } finally {
    process.off("SIGINT", cancelRunningCommands);
    process.off("SIGTERM", cancelRunningCommands);
    if (started)
      await run("docker", ["stop", "--timeout", "10", container], { env });
    await rm(directory, { recursive: true, force: true });
  }
}
