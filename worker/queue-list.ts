const fields = `SELECT q.id, q.status, q.scheduled_at, q.external_id, q.error, q.variant, p.platform,
  COALESCE(q.repost_hook, e.hook, p.hook) AS hook, c.title
  FROM queue q JOIN posts p ON p.id = q.post_id JOIN campaigns c ON c.id = p.campaign_id
  LEFT JOIN experiments e ON e.post_id = p.id AND q.variant = 'B' WHERE q.user_id = ?`;

export const pendingPage = fields + ` AND q.status = 'queued' AND (q.scheduled_at, q.id) > (?, ?)
  ORDER BY q.scheduled_at, q.id LIMIT 101`;
export const recentActivity = fields + ` AND q.status <> 'queued' ORDER BY q.scheduled_at DESC, q.id DESC LIMIT 100`;
