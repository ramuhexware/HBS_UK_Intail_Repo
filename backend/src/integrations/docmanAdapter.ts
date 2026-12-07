import { PatientRecord } from '../domain/types';

export interface DocmanDispatchLog {
  docmanDocId: string;
  patientId: number;
  gpPracticeOds: string;
  documentType: string;
  correlationId: string;
  dispatchedAt: string;
}

/**
 * Docman API Adapter for GP Shared Care Agreement (SCA) & Annual Review distribution.
 */
export class DocmanAdapter {
  public readonly dispatches: DocmanDispatchLog[] = [];

  public async dispatchDocument(params: {
    patient: PatientRecord;
    documentType: string;
    correlationId: string;
    metadata: Record<string, unknown>;
  }): Promise<{ docmanDocId: string }> {
    const docmanDocId = `DOCMAN-${params.patient.gpPracticeOds}-${Date.now().toString().slice(-6)}`;
    this.dispatches.unshift({
      docmanDocId,
      patientId: params.patient.patientId,
      gpPracticeOds: params.patient.gpPracticeOds,
      documentType: params.documentType,
      correlationId: params.correlationId,
      dispatchedAt: new Date().toISOString(),
    });
    return { docmanDocId };
  }
}
