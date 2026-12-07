import {
  createModGatewayApp,
  DEFAULT_CACHE_MAX_ENTRIES,
} from "./app.js";
import { BoundedLruCache, type InferenceRecord } from "./types.js";
import { WorkersAiModerationProvider, type WorkersAiRunner } from "./workersAiProvider.js";

export interface ModGatewayEnv {
  AI: Ai;
  MOD_GATEWAY_TOKEN?: string;
}

const isolateInferenceCache = new BoundedLruCache<InferenceRecord>(DEFAULT_CACHE_MAX_ENTRIES);
const isolateIdempotencyCache = new BoundedLruCache<InferenceRecord>(DEFAULT_CACHE_MAX_ENTRIES);

export default {
  async fetch(request: Request, env: ModGatewayEnv): Promise<Response> {
    const aiRunner: WorkersAiRunner = {
      run(model, input) {
        return env.AI.run(model as keyof AiModels, input as never);
      },
    };

    const app = createModGatewayApp({
      provider: new WorkersAiModerationProvider(aiRunner),
      authToken: env.MOD_GATEWAY_TOKEN,
      inferenceCache: isolateInferenceCache,
      idempotencyCache: isolateIdempotencyCache,
    });

    return app.fetch(request);
  },
};
