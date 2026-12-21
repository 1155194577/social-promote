export const connectorIds = ["ga4", "posthog", "substack", "gsc", "meta_pixel", "tiktok_pixel", "resend", "webhook"] as const;
export type ConnectorId = typeof connectorIds[number];

export const connectorEvents = ["click", "conversion", "lead"] as const;
export type ConnectorEvent = typeof connectorEvents[number];
export const posthogHost = "https://us.i.posthog.com";

export type ConnectorConfig = {
  measurementId?: string;
  host?: string;
  publicationUrl?: string;
  verificationToken?: string;
  siteUrl?: string;
  pixelId?: string;
  fromEmail?: string;
  notifyEmail?: string;
  audienceId?: string;
  url?: string;
  events?: ConnectorEvent[];
};

export type ConnectorStatus = { connected: boolean; config: ConnectorConfig; hasSecret: boolean; updatedAt: number | null };
