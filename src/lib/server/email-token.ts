/**
 * email-token.ts
 *
 * Generates signed unsubscribe URLs for reminder emails.
 *
 * Token: HMAC-SHA256(UNSUBSCRIBE_SECRET, userId) as hex
 *
 * URL format:
 *   /api/email/unsubscribe?uid=<userId>&token=<hmac>&action=reminder
 */

import { createHmac } from 'crypto';
import { UNSUBSCRIBE_SECRET, APP_URL } from '$app/env/private';

export type UnsubscribeAction = 'reminder';

export function unsubscribeUrl(
  userId: string,
  action: UnsubscribeAction = 'reminder',
  baseUrl: string = APP_URL
): string {
  const token = createHmac('sha256', UNSUBSCRIBE_SECRET).update(userId).digest('hex');
  return `${baseUrl}/api/email/unsubscribe?uid=${userId}&token=${token}&action=${action}`;
}
