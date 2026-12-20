import { HttpError, type Env } from "./core";

export function localDeskFixtures(env: Env) {
  return env.LOCAL_FIXTURES === "true" && new URL(env.SITE_URL).hostname === "localhost";
}

export async function deskCompletion(env: Env, instruction: string, data: unknown, max: number) {
  const result: unknown = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages: [
      { role: "system", content: instruction },
      { role: "user", content: JSON.stringify(data) },
    ],
    temperature: 0.4,
    max_tokens: 600,
  }).catch(() => null);
  const response = (result as { response?: unknown } | null)?.response;
  if (typeof response !== "string" || !response.trim() || response.trim().length > max) {
    throw new HttpError(502, "The AI could not complete this draft. No credit was used. Try again.");
  }
  return response.trim();
}
