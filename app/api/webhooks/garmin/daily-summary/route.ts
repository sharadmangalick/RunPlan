import { createGarminWebhookHandler } from '@/lib/platforms/garmin/webhook-receiver'
export const POST = createGarminWebhookHandler('daily_summary')
