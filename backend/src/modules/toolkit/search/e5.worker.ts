import { parentPort, workerData } from 'node:worker_threads';
import { env, pipeline } from '@huggingface/transformers';
env.allowRemoteModels = false;
env.localModelPath = String(workerData) + '/';
const model = pipeline('feature-extraction', 'e5', {
  dtype: 'q8',
  local_files_only: true,
  session_options: { intraOpNumThreads: 2 },
});
parentPort?.on('message', ({ id, text }: { id: number; text: string[] }) => {
  void (async () => {
    try {
      const result = await (
        await model
      )(text, { pooling: 'mean', normalize: true });
      parentPort?.postMessage({ id, data: result.tolist() as number[][] });
    } catch {
      parentPort?.postMessage({ id });
    }
  })();
});
