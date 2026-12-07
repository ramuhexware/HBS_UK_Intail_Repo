import { PatientRecord } from './types';

function formatHl7Timestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getUTCFullYear().toString() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

/**
 * Builds an HL7 v2.5 MDM^T02 / ORU^R01 clinical write-back message
 * for SWL RIO via Trust Integration Engine (TIE) REST API (FR-ADHD-040).
 */
export function buildRioHl7Writeback(params: {
  msgControlId: string;
  patient: PatientRecord;
  eventTitle: string;
  icd11Code?: string;
  clinicalBody: string;
  clinicianId: string;
}): string {
  const ts = formatHl7Timestamp();
  const dob = params.patient.dateOfBirth.replace(/-/g, '');
  const sanitizedBody = params.clinicalBody.replace(/[\r\n]+/g, '\\.br\\');

  const segments = [
    `MSH|^~\\&|HBSUK_ADHD|SWL_ADHD|RIO_EPR|SWL_TRUST|${ts}||ORU^R01|${params.msgControlId}|P|2.5`,
    `PID|1||${params.patient.nhsNumber}^^^NHS^NH~${params.patient.rioPatientId}^^^RIO^MR||${params.patient.lastName}^${params.patient.firstName}||${dob}|`,
    `OBR|1|${params.msgControlId}|${params.msgControlId}|ADHD_PATHWAY^${params.eventTitle}^HBSUK|||${ts}|||||||||${params.clinicianId}`,
    params.icd11Code
      ? `DG1|1|ICD11|${params.icd11Code}^Adult ADHD^ICD11||${ts}|F`
      : undefined,
    `OBX|1|TX|CLINICAL_NOTE^${params.eventTitle}^HBSUK||${sanitizedBody}||||||F`,
  ].filter(Boolean);

  return segments.join('\r');
}
