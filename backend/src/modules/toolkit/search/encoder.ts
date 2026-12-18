import { Worker } from 'node:worker_threads';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';

export abstract class Encoder {
  abstract readonly version: string;
  abstract encode(
    text: string[],
    purpose: 'query' | 'passage',
  ): Promise<number[][]>;
}

const hashes: Record<string, string> = {
  'config.json':
    'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
  'tokenizer_config.json':
    'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  'tokenizer.json':
    '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  'onnx/model_quantized.onnx':
    'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
};
export function vector(data: number[] | undefined) {
  if (
    !data ||
    data.length !== 384 ||
    !data.every(Number.isFinite) ||
    !data.some((n) => n !== 0)
  )
    throw Error('TK_VECTOR_INVALID');
  return JSON.stringify(data);
}

@Injectable()
export class LocalE5 extends Encoder {
  readonly version =
    'multilingual-e5-small:761b726dd34fb83930e26aab4e9ac3899aa1fa78:q8:384:mean:v1';
  private session?: ReturnType<LocalE5['load']>;
  private active = 0;
  private async load() {
    const root = resolve(
      process.env.TK_MODEL_ROOT ?? 'storage/objects/tk05-model',
    );
    for (const [file, expected] of Object.entries(hashes)) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(resolve(root, 'e5', file)))
        hash.update(chunk as Buffer);
      if (hash.digest('hex') !== expected) throw Error('TK_MODEL_HASH');
    }

    // Discard library diagnostics: inference failures can include tokenized inputs.
    const dev = __filename.endsWith('.ts');
    const worker = new Worker(
      resolve(__dirname, dev ? 'e5.worker.ts' : 'e5.worker.js'),
      {
        workerData: root,
        stdout: true,
        stderr: true,
        execArgv: dev ? ['-r', 'ts-node/register/transpile-only'] : [],
      },
    );
    worker.stdout.resume();
    worker.stderr.resume();
    worker.on('message', ({ id, data }: { id: number; data?: number[][] }) =>
      this.waiting.get(id)?.(data),
    );
    const fail = () => {
      this.session = undefined;
      for (const done of this.waiting.values()) done();
    };
    worker.once('error', fail);
    worker.once('exit', fail);
    return worker;
  }
  private sequence = 0;
  private readonly waiting = new Map<number, (value?: number[][]) => void>();
  async onModuleDestroy() {
    if (this.session)
      await this.session.then((w) => w.terminate()).catch(() => undefined);
  }
  async encode(text: string[], purpose: 'query' | 'passage') {
    if (this.active >= 2 || text.length > 16) throw Error('TK_ENCODER_BUSY');
    this.active++;
    try {
      const worker = await (this.session ??= this.load());
      const id = ++this.sequence;
      return await new Promise<number[][]>((resolve, reject) => {
        const timer = setTimeout(() => {
          void worker.terminate();
        }, 15000);
        this.waiting.set(id, (data) => {
          clearTimeout(timer);
          this.waiting.delete(id);
          if (data && data.length === text.length) resolve(data);
          else reject(Error('TK_ENCODER_FAILURE'));
        });
        worker.postMessage({
          id,
          text: text.map((t) => purpose + ': ' + t.slice(0, 768)),
        });
      });
    } finally {
      this.active--;
    }
  }
}
