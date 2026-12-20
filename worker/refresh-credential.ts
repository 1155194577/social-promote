export async function refreshCredential(
  refresh: () => Promise<string | null>,
  reload: () => Promise<string | null>,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  let failure: unknown;
  try {
    const token = await refresh();
    if (token) return token;
  } catch (error) {
    failure = error;
  }
  for (const delay of [0, 150, 300, 600, 1000, 2000, 4000, 4000, 3000]) {
    if (delay > 0) await wait(delay);
    const token = await reload();
    if (token) return token;
  }
  throw failure ?? new Error("Connection refresh was not saved");
}
