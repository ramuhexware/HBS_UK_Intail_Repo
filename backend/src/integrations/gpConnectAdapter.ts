/**
 * GP Connect (FHIR STU3 Read-Only) Adapter for Pre-Assessment Clinical & Medication History.
 */
export class GpConnectAdapter {
  public async fetchPatientClinicalHistory(nhsNumber: string): Promise<{
    nhsNumber: string;
    medications: string[];
    cardiacHistory: string[];
    allergies: string[];
    fetchedAt: string;
  }> {
    // Deterministic NHS sandbox response keyed by NHS Number
    const hasCardiacNote = nhsNumber.endsWith('9');
    return {
      nhsNumber,
      medications: ['Sertraline 50mg OD (Repeat)', 'Salbutamol 100mcg Inhaler PRN'],
      cardiacHistory: hasCardiacNote
        ? ['Mild palpitations noted 2023 - baseline ECG recommended before stimulant titration']
        : ['No documented structural cardiac disease or arrhythmia'],
      allergies: ['No known drug allergies'],
      fetchedAt: new Date().toISOString(),
    };
  }
}
