-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 05_pkg_clinical_assessment.sql
-- Phases 3 & 4: Clinical Triage, Appointment (Option A/B) & DIVA-2/DIVA-5
-- ============================================================================

CREATE OR REPLACE PACKAGE PKG_CLINICAL_ASSESSMENT AS
    PROCEDURE RECORD_CLINICAL_TRIAGE(
        p_patient_id        IN  NUMBER,
        p_clinician_id      IN  VARCHAR2,
        p_gp_connect_pulled IN  CHAR,
        p_risk_level        IN  VARCHAR2,
        p_gateway_outcome   IN  VARCHAR2, -- DIAGNOSTIC_ASSESSMENT | SUPPORTED_SELF_MANAGEMENT | REFER_OUT
        p_clinical_notes    IN  CLOB,
        p_triage_id         OUT NUMBER
    );

    PROCEDURE SCHEDULE_APPOINTMENT(
        p_patient_id        IN  NUMBER,
        p_master_mode       IN  VARCHAR2, -- OPTION_A_RIO | OPTION_B_HBSUK
        p_rio_appt_id       IN  VARCHAR2,
        p_modality          IN  VARCHAR2, -- IN_PERSON | ONLINE_TWILIO
        p_clinician_id      IN  VARCHAR2,
        p_clinical_pool     IN  VARCHAR2,
        p_scheduled_at      IN  TIMESTAMP,
        p_actor_id          IN  VARCHAR2,
        p_appointment_id    OUT NUMBER,
        p_appt_status       OUT VARCHAR2
    );

    PROCEDURE SUBMIT_DIVA_ASSESSMENT(
        p_patient_id        IN  NUMBER,
        p_appointment_id    IN  NUMBER,
        p_clinician_id      IN  VARCHAR2,
        p_diva_version      IN  VARCHAR2, -- DIVA-2 | DIVA-5
        p_child_inatt       IN  NUMBER,
        p_child_hyper       IN  NUMBER,
        p_adult_inatt       IN  NUMBER,
        p_adult_hyper       IN  NUMBER,
        p_impairment_conf   IN  CHAR,
        p_assessment_notes  IN  CLOB,
        p_assessment_id     OUT NUMBER,
        p_diagnosis_outcome OUT VARCHAR2,
        p_icd11_code        OUT VARCHAR2
    );
END PKG_CLINICAL_ASSESSMENT;
/

CREATE OR REPLACE PACKAGE BODY PKG_CLINICAL_ASSESSMENT AS

    PROCEDURE RECORD_CLINICAL_TRIAGE(
        p_patient_id        IN  NUMBER,
        p_clinician_id      IN  VARCHAR2,
        p_gp_connect_pulled IN  CHAR,
        p_risk_level        IN  VARCHAR2,
        p_gateway_outcome   IN  VARCHAR2,
        p_clinical_notes    IN  CLOB,
        p_triage_id         OUT NUMBER
    ) IS
    BEGIN
        SELECT NVL(MAX(TRIAGE_ID), 1000) + 1 INTO p_triage_id FROM HBS_CLINICAL_TRIAGE;

        INSERT INTO HBS_CLINICAL_TRIAGE (
            TRIAGE_ID, PATIENT_ID, CLINICIAN_ID, GP_CONNECT_PULLED,
            RISK_LEVEL, GATEWAY_OUTCOME, CLINICAL_NOTES
        ) VALUES (
            p_triage_id, p_patient_id, p_clinician_id, NVL(p_gp_connect_pulled, 'Y'),
            p_risk_level, p_gateway_outcome, p_clinical_notes
        );

        IF p_gateway_outcome = 'DIAGNOSTIC_ASSESSMENT' THEN
            UPDATE HBS_PATIENTS
               SET CURRENT_PHASE = 'ASSESSMENT_CONSULTATION'
             WHERE PATIENT_ID = p_patient_id;
        ELSE
            UPDATE HBS_PATIENTS
               SET CURRENT_PHASE = 'SUPPORTED_SELF_MANAGEMENT'
             WHERE PATIENT_ID = p_patient_id;
        END IF;

        PKG_AUDIT_MD2.LOG_EVENT(
            p_clinician_id, 'CLINICIAN', 'CLINICAL_TRIAGE', 'PATIENT',
            TO_CHAR(p_patient_id), 'SUCCESS', p_gateway_outcome
        );
    END RECORD_CLINICAL_TRIAGE;

    PROCEDURE SCHEDULE_APPOINTMENT(
        p_patient_id        IN  NUMBER,
        p_master_mode       IN  VARCHAR2,
        p_rio_appt_id       IN  VARCHAR2,
        p_modality          IN  VARCHAR2,
        p_clinician_id      IN  VARCHAR2,
        p_clinical_pool     IN  VARCHAR2,
        p_scheduled_at      IN  TIMESTAMP,
        p_actor_id          IN  VARCHAR2,
        p_appointment_id    OUT NUMBER,
        p_appt_status       OUT VARCHAR2
    ) IS
        v_gate_cleared CHAR(1);
        v_reasons      VARCHAR2(500);
        v_twilio_sid   VARCHAR2(64) := NULL;
    BEGIN
        PKG_ONBOARDING_VITALS.CHECK_VITALS_GATE(p_patient_id, v_gate_cleared, v_reasons);

        -- Section 6.2.3 Enforcement:
        -- Option B (HBSUK-Mastered): Booking UI blocked until gate cleared
        -- Option A (RIO-Mastered): RIO-pushed appointment flagged NON_COMPLIANT_LOCKED
        IF p_master_mode = 'OPTION_B_HBSUK' AND v_gate_cleared = 'N' THEN
            PKG_AUDIT_MD2.LOG_EVENT(
                p_actor_id, 'SYSTEM', 'BOOKING_BLOCKED_VITALS_GATE', 'PATIENT',
                TO_CHAR(p_patient_id), 'DENIED', v_reasons
            );
            RAISE_APPLICATION_ERROR(-20001, 'Vitals Gate blocked: ' || v_reasons);
        END IF;

        IF v_gate_cleared = 'Y' THEN
            p_appt_status := 'SCHEDULED';
        ELSE
            p_appt_status := 'NON_COMPLIANT_LOCKED';
        END IF;

        IF p_modality = 'ONLINE_TWILIO' THEN
            v_twilio_sid := 'RM' || SUBSTR(RAWTOHEX(SYS_GUID()), 1, 24);
        END IF;

        p_appointment_id := SEQ_APPOINTMENT_ID.NEXTVAL;
        INSERT INTO HBS_APPOINTMENTS (
            APPOINTMENT_ID, PATIENT_ID, RIO_APPT_ID, MASTER_MODE, MODALITY,
            TWILIO_ROOM_SID, CLINICIAN_ID, CLINICAL_POOL, SCHEDULED_AT,
            VITALS_GATE_COMPLIANT, STATUS
        ) VALUES (
            p_appointment_id, p_patient_id, p_rio_appt_id, p_master_mode, p_modality,
            v_twilio_sid, p_clinician_id, NVL(p_clinical_pool, 'TRUST'),
            p_scheduled_at, v_gate_cleared, p_appt_status
        );

        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-notifications-queue',
            'APPOINTMENT_CONFIRMATION',
            'APPT-' || TO_CHAR(p_appointment_id),
            'APPT-CONF-' || TO_CHAR(p_appointment_id),
            '{"patientId":' || p_patient_id || ',"appointmentId":' || p_appointment_id || ',"modality":"' || p_modality || '","status":"' || p_appt_status || '"}'
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, 'BOOKING_ENGINE', 'SCHEDULE_APPOINTMENT', 'APPOINTMENT',
            TO_CHAR(p_appointment_id), 'SUCCESS', p_appt_status
        );
    END SCHEDULE_APPOINTMENT;

    PROCEDURE SUBMIT_DIVA_ASSESSMENT(
        p_patient_id        IN  NUMBER,
        p_appointment_id    IN  NUMBER,
        p_clinician_id      IN  VARCHAR2,
        p_diva_version      IN  VARCHAR2,
        p_child_inatt       IN  NUMBER,
        p_child_hyper       IN  NUMBER,
        p_adult_inatt       IN  NUMBER,
        p_adult_hyper       IN  NUMBER,
        p_impairment_conf   IN  CHAR,
        p_assessment_notes  IN  CLOB,
        p_assessment_id     OUT NUMBER,
        p_diagnosis_outcome OUT VARCHAR2,
        p_icd11_code        OUT VARCHAR2
    ) IS
        v_gate_cleared CHAR(1);
        v_reasons      VARCHAR2(500);
        v_inatt_met    BOOLEAN;
        v_hyper_met    BOOLEAN;
    BEGIN
        PKG_ONBOARDING_VITALS.CHECK_VITALS_GATE(p_patient_id, v_gate_cleared, v_reasons);
        IF v_gate_cleared = 'N' THEN
            PKG_AUDIT_MD2.LOG_EVENT(
                p_clinician_id, 'CLINICIAN', 'ASSESSMENT_CHECKIN_LOCKED', 'PATIENT',
                TO_CHAR(p_patient_id), 'DENIED', v_reasons
            );
            RAISE_APPLICATION_ERROR(-20002, 'Clinician check-in locked: Missing required onboarding data - ' || v_reasons);
        END IF;

        -- DSM-5 / DIVA Adult threshold (>=5 of 9 adult criteria & childhood onset)
        v_inatt_met := (p_adult_inatt >= 5 AND p_child_inatt >= 5);
        v_hyper_met := (p_adult_hyper >= 5 AND p_child_hyper >= 5);

        IF p_impairment_conf = 'Y' AND v_inatt_met AND v_hyper_met THEN
            p_diagnosis_outcome := 'ADHD_COMBINED';
            p_icd11_code := '6A05.2';
        ELSIF p_impairment_conf = 'Y' AND v_inatt_met THEN
            p_diagnosis_outcome := 'ADHD_INATTENTIVE';
            p_icd11_code := '6A05.0';
        ELSIF p_impairment_conf = 'Y' AND v_hyper_met THEN
            p_diagnosis_outcome := 'ADHD_HYPERACTIVE';
            p_icd11_code := '6A05.1';
        ELSE
            p_diagnosis_outcome := 'NO_ADHD_DIAGNOSIS';
            p_icd11_code := 'NONE';
        END IF;

        p_assessment_id := SEQ_ASSESSMENT_ID.NEXTVAL;
        INSERT INTO HBS_ASSESSMENTS (
            ASSESSMENT_ID, PATIENT_ID, APPOINTMENT_ID, CLINICIAN_ID, DIVA_VERSION,
            CHILDHOOD_INATTENTIVE, CHILDHOOD_HYPER_IMP, ADULT_INATTENTIVE, ADULT_HYPER_IMP,
            IMPAIRMENT_CONFIRMED, ICD11_CODE, DIAGNOSIS_OUTCOME, ASSESSMENT_NOTES,
            RIO_WRITEBACK_STATUS
        ) VALUES (
            p_assessment_id, p_patient_id, p_appointment_id, p_clinician_id, p_diva_version,
            p_child_inatt, p_child_hyper, p_adult_inatt, p_adult_hyper,
            p_impairment_conf, p_icd11_code, p_diagnosis_outcome, p_assessment_notes,
            'QUEUED'
        );

        IF p_appointment_id IS NOT NULL THEN
            UPDATE HBS_APPOINTMENTS SET STATUS = 'COMPLETED' WHERE APPOINTMENT_ID = p_appointment_id;
        END IF;

        IF p_diagnosis_outcome <> 'NO_ADHD_DIAGNOSIS' THEN
            UPDATE HBS_PATIENTS SET CURRENT_PHASE = 'MEDICAL_TITRATION' WHERE PATIENT_ID = p_patient_id;
        ELSE
            UPDATE HBS_PATIENTS SET CURRENT_PHASE = 'DISCHARGED_TO_GP' WHERE PATIENT_ID = p_patient_id;
        END IF;

        -- Queue HL7 write-back to SWL RIO via AWS SQS
        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-rio-writeback-queue',
            'RIO_HL7_ASSESSMENT_WRITEBACK',
            'ASSESS-' || TO_CHAR(p_assessment_id),
            'RIO-ASSESS-' || TO_CHAR(p_assessment_id),
            '{"patientId":' || p_patient_id || ',"assessmentId":' || p_assessment_id || ',"divaVersion":"' || p_diva_version || '","icd11":"' || p_icd11_code || '","outcome":"' || p_diagnosis_outcome || '"}'
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_clinician_id, 'CLINICIAN', 'SUBMIT_DIVA_ASSESSMENT', 'ASSESSMENT',
            TO_CHAR(p_assessment_id), 'SUCCESS', p_diagnosis_outcome
        );
    END SUBMIT_DIVA_ASSESSMENT;

END PKG_CLINICAL_ASSESSMENT;
/
