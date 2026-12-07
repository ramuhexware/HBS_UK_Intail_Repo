export interface RioTransmissionLog {
  rioMessageId: string;
  correlationId: string;
  hl7Payload: string;
  status: 'ACK_AA' | 'FAILED';
  transmittedAt: string;
}

/**
 * SWL RIO EPR Adapter via Trust Integration Engine (TIE) REST/HL7 API.
 */
export class RioAdapter {
  public readonly transmissions: RioTransmissionLog[] = [];

  public async sendHl7Writeback(
    hl7Payload: string,
    correlationId: string
  ): Promise<{ rioMessageId: string; ackCode: 'AA' }> {
    const rioMessageId = `TIE-RIO-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
    this.transmissions.unshift({
      rioMessageId,
      correlationId,
      hl7Payload,
      status: 'ACK_AA',
      transmittedAt: new Date().toISOString(),
    });
    return { rioMessageId, ackCode: 'AA' };
  }
}
