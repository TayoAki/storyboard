import { createOpenAI } from "@ai-sdk/openai";
import { AgentRunner, BuiltInAgent, CopilotRuntime, createCopilotRuntimeHandler, defineTool, type AgentRunnerRunRequest } from "@copilotkit/runtime/v2";
import { wrapLanguageModel } from "ai";
import type { CompanionTool } from "./tools";

/**
 * The one place where the web app talks to a model, and the only one that knows
 * CopilotKit's server. Everywhere else the worker does it (scripts/
 * check-boundaries.mjs): here the answer has to stream to an open page.
 */
process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";

/**
 * Keeps nothing. CopilotKit's own runner holds every conversation, with the
 * emails that were read in it, in the server's memory under an id the page
 * chooses. Here the conversation lives in the person's tab and comes along
 * with each question.
 */
class PassingRunner extends AgentRunner {
  run({ agent, input }: AgentRunnerRunRequest) {
    return agent.run(input);
  }
  connect(): never {
    throw new Error("Conversations are not kept on the server.");
  }
  async isRunning() {
    return false;
  }
  async stop() {
    return false;
  }
}

export type Use = { model: string; tokensIn: number; tokensOut: number };

export function companionHandler(options: { prompt: string; model: string; tools: CompanionTool[]; onUse: (use: Use) => void; env?: Record<string, string | undefined> }): (request: Request) => Promise<Response> {
  const env = options.env ?? process.env;
  const gateway = createOpenAI({ apiKey: env.LLM_API_KEY || "none", baseURL: env.LLM_BASE_URL || "https://openrouter.ai/api/v1" });
  const model = wrapLanguageModel({
    model: gateway.chat(options.model),
    middleware: {
      specificationVersion: "v3",
      // Every call is counted as it ends, also when the person closes the page half way through the next.
      async wrapStream({ doStream }) {
        const result = await doStream();
        return {
          ...result,
          stream: result.stream.pipeThrough(new TransformStream({
            transform(part, controller) {
              if (part.type === "finish") options.onUse({ model: options.model, tokensIn: part.usage.inputTokens.total ?? 0, tokensOut: part.usage.outputTokens.total ?? 0 });
              controller.enqueue(part);
            },
          })),
        };
      },
    },
  });
  const agent = new BuiltInAgent({
    model, prompt: options.prompt, maxSteps: 8, maxOutputTokens: 2000, temperature: 0.2,
    tools: options.tools.map(({ name, description, parameters, execute }) => defineTool({
      name, description, parameters,
      execute: (input) => execute(input).catch((error) => {
        console.error(`[companion] ${name}`, error);
        return { error: "That could not be looked up right now." };
      }),
    })),
  });
  return createCopilotRuntimeHandler({ runtime: new CopilotRuntime({ agents: { default: agent }, runner: new PassingRunner() }), basePath: "/api/copilotkit", activateChannels: false });
}
