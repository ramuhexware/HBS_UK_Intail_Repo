import { PatientRecord } from '../domain/types';

export interface NotificationDeliveryLog {
  deliveryId: string;
  channel: 'AWS_SMS' | 'AWS_SES_EMAIL';
  recipient: string;
  eventType: string;
  summary: string;
  sentAt: string;
}

/**
 * AWS End User Messaging (SMS Primary) & AWS SES (Email Secondary) Adapter.
 */
export class CommsAdapter {
  public readonly deliveries: NotificationDeliveryLog[] = [];

  public async sendNotification(params: {
    patient: PatientRecord;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<NotificationDeliveryLog> {
    const isObserverInvite = params.eventType === 'OBSERVER_QUESTIONNAIRE_INVITE';
    const channel: NotificationDeliveryLog['channel'] =
      isObserverInvite || !params.patient.smsOptIn ? 'AWS_SES_EMAIL' : 'AWS_SMS';
    const recipient = isObserverInvite
      ? String(params.payload.observerEmail ?? params.patient.email)
      : channel === 'AWS_SMS'
        ? params.patient.mobilePhone
        : params.patient.email;

    const log: NotificationDeliveryLog = {
      deliveryId: `MSG-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`,
      channel,
      recipient,
      eventType: params.eventType,
      summary: `${params.eventType} for ${params.patient.firstName} ${params.patient.lastName}`,
      sentAt: new Date().toISOString(),
    };
    this.deliveries.unshift(log);
    return log;
  }
}
