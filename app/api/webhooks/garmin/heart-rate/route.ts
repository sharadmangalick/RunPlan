import { createGarminWebhookHandler } from '@/lib/platforms/garmin/webhook-receiver'
export const POST = createGarminWebhookHandler('heart_rate')
