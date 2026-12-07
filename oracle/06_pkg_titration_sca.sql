-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 06_pkg_titration_sca.sql
-- Phases 5 & 6: Medical Titration (EMPA), Shared Care (Docman) & Annual Review
-- ============================================================================

CREATE OR REPLACE PACKAGE PKG_TITRATION_SCA AS
    PROCEDURE ISSUE_PRESCRIPTION(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_medication_name    IN  VARCHAR2,
        p_dose_mg            IN  VARCHAR2,
        p_titration_week     IN  NUMBER,
        p_system_used        IN  VARCHAR2, -- EMPA | CLEO
        p_wet_signature      IN  CHAR,
        p_trust_aovpn        IN  CHAR,
        p_empa_ref_id        IN  VARCHAR2,
        p_prescription_id    OUT NUMBER
    );

    PROCEDURE GENERATE_SHARED_CARE_AGREEMENT(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_stable_medication  IN  VARCHAR2,
        p_stable_dose        IN  VARCHAR2,
        p_sca_id             OUT NUMBER
    );

    PROCEDURE RECORD_GP_SCA_RESPONSE(
        p_sca_id             IN NUMBER,
        p_accepted           IN CHAR,
        p_actor_id           IN VARCHAR2
    );

    PROCEDURE COMPLETE_ANNUAL_REVIEW(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_review_outcome     IN  VARCHAR2, -- CONTINUE_SHARED_CARE | GP_HANDOVER_COMPLETE | RE_TITRATION_REQUIRED
        p_clinical_summary   IN  CLOB,
        p_annual_review_id   OUT NUMBER
    );
END PKG_TITRATION_SCA;
/

CREATE OR REPLACE PACKAGE BODY PKG_TITRATION_SCA AS

    PROCEDURE ISSUE_PRESCRIPTION(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_medication_name    IN  VARCHAR2,
        p_dose_mg            IN  VARCHAR2,
        p_titration_week     IN  NUMBER,
        p_system_used        IN  VARCHAR2,
        p_wet_signature      IN  CHAR,
        p_trust_aovpn        IN  CHAR,
        p_empa_ref_id        IN  VARCHAR2,
        p_prescription_id    OUT NUMBER
    ) IS
    BEGIN
        -- ASM-OPS-002: NHS EMPA Prescribing requires Trust AOVPN + wet signature
        IF p_system_used = 'EMPA' AND (p_trust_aovpn <> 'Y' OR p_wet_signature <> 'Y') THEN
            PKG_AUDIT_MD2.LOG_EVENT(
                p_clinician_id, 'CLINICIAN', 'EMPA_PRESCRIBE_BLOCKED', 'PATIENT',
                TO_CHAR(p_patient_id), 'DENIED', 'Trust AOVPN and Wet Signature required for EMPA'
            );
            RAISE_APPLICATION_ERROR(-20003, 'EMPA prescribing requires Trust AOVPN and wet signature verification');
        END IF;

        p_prescription_id := SEQ_PRESCRIPTION_ID.NEXTVAL;
        INSERT INTO HBS_PRESCRIPTIONS (
            PRESCRIPTION_ID, PATIENT_ID, CLINICIAN_ID, MEDICATION_NAME,
            DOSE_MG, TITRATION_WEEK, SYSTEM_USED, WET_SIGNATURE_VERIFIED,
            TRUST_AOVPN_VERIFIED, EMPA_REF_ID, STATUS
        ) VALUES (
            p_prescription_id, p_patient_id, p_clinician_id, p_medication_name,
            p_dose_mg, p_titration_week, NVL(p_system_used, 'EMPA'),
            p_wet_signature, p_trust_aovpn, p_empa_ref_id, 'ISSUED'
        );

        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-rio-writeback-queue',
            'RIO_HL7_PRESCRIPTION_NOTE',
            'RX-' || TO_CHAR(p_prescription_id),
            'RIO-RX-' || TO_CHAR(p_prescription_id),
            '{"patientId":' || p_patient_id || ',"prescriptionId":' || p_prescription_id || ',"medication":"' || p_medication_name || '","dose":"' || p_dose_mg || '"}'
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_clinician_id, 'CLINICIAN', 'ISSUE_PRESCRIPTION', 'PRESCRIPTION',
            TO_CHAR(p_prescription_id), 'SUCCESS', p_medication_name || ' ' || p_dose_mg
        );
    END ISSUE_PRESCRIPTION;

    PROCEDURE GENERATE_SHARED_CARE_AGREEMENT(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_stable_medication  IN  VARCHAR2,
        p_stable_dose        IN  VARCHAR2,
        p_sca_id             OUT NUMBER
    ) IS
    BEGIN
        p_sca_id := SEQ_SCA_ID.NEXTVAL;
        INSERT INTO HBS_SHARED_CARE_AGREEMENTS (
            SCA_ID, PATIENT_ID, CLINICIAN_ID, STABLE_MEDICATION,
            STABLE_DOSE, DOCMAN_STATUS
        ) VALUES (
            p_sca_id, p_patient_id, p_clinician_id, p_stable_medication,
            p_stable_dose, 'QUEUED'
        );

        -- Dispatch SCA to GP via Docman SQS queue & sync to RIO
        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-docman-dispatch-queue',
            'DOCMAN_SCA_DISPATCH',
            'SCA-' || TO_CHAR(p_sca_id),
            'DOCMAN-SCA-' || TO_CHAR(p_sca_id),
            '{"patientId":' || p_patient_id || ',"scaId":' || p_sca_id || ',"medication":"' || p_stable_medication || '","dose":"' || p_stable_dose || '"}'
        );

        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-rio-writeback-queue',
            'RIO_HL7_SCA_NOTE',
            'SCA-' || TO_CHAR(p_sca_id),
            'RIO-SCA-' || TO_CHAR(p_sca_id),
            '{"patientId":' || p_patient_id || ',"scaId":' || p_sca_id || '}'
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_clinician_id, 'CLINICIAN', 'GENERATE_SCA', 'SCA',
            TO_CHAR(p_sca_id), 'SUCCESS'
        );
    END GENERATE_SHARED_CARE_AGREEMENT;

    PROCEDURE RECORD_GP_SCA_RESPONSE(
        p_sca_id             IN NUMBER,
        p_accepted           IN CHAR,
        p_actor_id           IN VARCHAR2
    ) IS
        v_patient_id NUMBER(12);
    BEGIN
        SELECT PATIENT_ID INTO v_patient_id FROM HBS_SHARED_CARE_AGREEMENTS WHERE SCA_ID = p_sca_id;

        IF p_accepted = 'Y' THEN
            UPDATE HBS_SHARED_CARE_AGREEMENTS
               SET DOCMAN_STATUS = 'GP_ACCEPTED',
                   GP_RESPONDED_AT = SYSTIMESTAMP
             WHERE SCA_ID = p_sca_id;

            UPDATE HBS_PATIENTS
               SET CURRENT_PHASE = 'ANNUAL_REVIEW_HANDOVER'
             WHERE PATIENT_ID = v_patient_id;
        ELSE
            -- ASM-OPS-003 Contingency: Retain specialist prescribing under ICB escalated funding
            UPDATE HBS_SHARED_CARE_AGREEMENTS
               SET DOCMAN_STATUS = 'GP_REJECTED',
                   ESCALATED_RETAIN_CARE = 'Y',
                   GP_RESPONDED_AT = SYSTIMESTAMP
             WHERE SCA_ID = p_sca_id;
        END IF;

        PKG_AUDIT_MD2.LOG_EVENT(
            p_actor_id, 'SPAR_ADMIN', 'GP_SCA_RESPONSE', 'SCA',
            TO_CHAR(p_sca_id), 'SUCCESS', 'Accepted=' || p_accepted
        );
    END RECORD_GP_SCA_RESPONSE;

    PROCEDURE COMPLETE_ANNUAL_REVIEW(
        p_patient_id         IN  NUMBER,
        p_clinician_id       IN  VARCHAR2,
        p_review_outcome     IN  VARCHAR2,
        p_clinical_summary   IN  CLOB,
        p_annual_review_id   OUT NUMBER
    ) IS
    BEGIN
        p_annual_review_id := SEQ_ANNUAL_REVIEW_ID.NEXTVAL;
        INSERT INTO HBS_ANNUAL_REVIEWS (
            ANNUAL_REVIEW_ID, PATIENT_ID, CLINICIAN_ID, REVIEW_OUTCOME,
            CLINICAL_SUMMARY, DOCMAN_SENT, RIO_SYNCED
        ) VALUES (
            p_annual_review_id, p_patient_id, p_clinician_id, p_review_outcome,
            p_clinical_summary, 'Y', 'Y'
        );

        IF p_review_outcome = 'RE_TITRATION_REQUIRED' THEN
            UPDATE HBS_PATIENTS SET CURRENT_PHASE = 'MEDICAL_TITRATION' WHERE PATIENT_ID = p_patient_id;
        ELSIF p_review_outcome = 'GP_HANDOVER_COMPLETE' THEN
            UPDATE HBS_PATIENTS SET CURRENT_PHASE = 'GP_HANDOVER_COMPLETE' WHERE PATIENT_ID = p_patient_id;
        END IF;

        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-docman-dispatch-queue',
            'DOCMAN_ANNUAL_REVIEW',
            'ANN-' || TO_CHAR(p_annual_review_id),
            'DOCMAN-ANN-' || TO_CHAR(p_annual_review_id),
            '{"patientId":' || p_patient_id || ',"annualReviewId":' || p_annual_review_id || ',"outcome":"' || p_review_outcome || '"}'
        );

        PKG_AUDIT_MD2.ENQUEUE_SQS_OUTBOX(
            'hbsuk-rio-writeback-queue',
            'RIO_HL7_ANNUAL_REVIEW',
            'ANN-' || TO_CHAR(p_annual_review_id),
            'RIO-ANN-' || TO_CHAR(p_annual_review_id),
            '{"patientId":' || p_patient_id || ',"annualReviewId":' || p_annual_review_id || '}'
        );

        PKG_AUDIT_MD2.LOG_EVENT(
            p_clinician_id, 'CLINICIAN', 'COMPLETE_ANNUAL_REVIEW', 'ANNUAL_REVIEW',
            TO_CHAR(p_annual_review_id), 'SUCCESS', p_review_outcome
        );
    END COMPLETE_ANNUAL_REVIEW;

END PKG_TITRATION_SCA;
/
