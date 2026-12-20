import twitterText from "twitter-text";

export function fitXCopy(body: string, format: (body: string) => string) {
  if (twitterText.parseTweet(format(body)).valid) return body;
  const chars = Array.from(body);
  let low = 0;
  let high = chars.length - 1;
  let best = "";
  while (low <= high) {
    const len = Math.floor((low + high) / 2);
    const shortened = chars.slice(0, len).join("").trimEnd() + "…";
    if (twitterText.parseTweet(format(shortened)).valid) {
      best = shortened;
      low = len + 1;
    } else {
      high = len - 1;
    }
  }
  return best;
}
