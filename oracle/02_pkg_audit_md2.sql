-- ============================================================================
-- HBSUK NHS Platform & Model A ADHD Pathway
-- Script: 02_pkg_audit_md2.sql
-- Purpose: Class II Medical Device (MD2) Tamper-Evident Audit Logging & Outbox
-- ============================================================================

CREATE OR REPLACE PACKAGE PKG_AUDIT_MD2 AS
    PROCEDURE LOG_EVENT(
        p_user_id          IN VARCHAR2,
        p_user_role        IN VARCHAR2,
        p_action_type      IN VARCHAR2,
        p_resource_type    IN VARCHAR2,
        p_resource_id      IN VARCHAR2,
        p_outcome          IN VARCHAR2,
        p_denial_reason    IN VARCHAR2 DEFAULT NULL,
        p_client_ip        IN VARCHAR2 DEFAULT '127.0.0.1',
        p_payload_snapshot IN CLOB     DEFAULT NULL
    );

    PROCEDURE ENQUEUE_SQS_OUTBOX(
        p_queue_name       IN VARCHAR2,
        p_event_type       IN VARCHAR2,
        p_correlation_id   IN VARCHAR2,
        p_dedup_key        IN VARCHAR2,
        p_payload_json     IN CLOB
    );

    PROCEDURE GET_AUDIT_TRAIL(
        p_resource_id      IN  VARCHAR2 DEFAULT NULL,
        p_limit            IN  NUMBER   DEFAULT 100,
        p_cursor           OUT SYS_REFCURSOR
    );
END PKG_AUDIT_MD2;
/

CREATE OR REPLACE PACKAGE BODY PKG_AUDIT_MD2 AS

    PROCEDURE LOG_EVENT(
        p_user_id          IN VARCHAR2,
        p_user_role        IN VARCHAR2,
        p_action_type      IN VARCHAR2,
        p_resource_type    IN VARCHAR2,
        p_resource_id      IN VARCHAR2,
        p_outcome          IN VARCHAR2,
        p_denial_reason    IN VARCHAR2 DEFAULT NULL,
        p_client_ip        IN VARCHAR2 DEFAULT '127.0.0.1',
        p_payload_snapshot IN CLOB     DEFAULT NULL
    ) IS
        PRAGMA AUTONOMOUS_TRANSACTION;
        v_prev_hash   VARCHAR2(64);
        v_raw_input   VARCHAR2(4000);
        v_curr_hash   VARCHAR2(64);
    BEGIN
        SELECT NVL(MAX(RECORD_HASH), 'GENESIS_MD2_HBSUK')
          INTO v_prev_hash
          FROM MD2_AUDIT_LOG
         WHERE AUDIT_ID = (SELECT MAX(AUDIT_ID) FROM MD2_AUDIT_LOG);

        v_raw_input := v_prev_hash || '|' || p_user_id || '|' || p_action_type || '|' ||
                       p_resource_type || '|' || NVL(p_resource_id, 'NONE') || '|' || p_outcome;

        SELECT STANDARD_HASH(v_raw_input, 'SHA256') INTO v_curr_hash FROM DUAL;

        INSERT INTO MD2_AUDIT_LOG (
            AUDIT_ID, EVENT_TIMESTAMP, USER_ID, USER_ROLE, ACTION_TYPE,
            RESOURCE_TYPE, RESOURCE_ID, OUTCOME, DENIAL_REASON, CLIENT_IP,
            PREV_RECORD_HASH, RECORD_HASH, PAYLOAD_SNAPSHOT
        ) VALUES (
            SEQ_AUDIT_ID.NEXTVAL, SYSTIMESTAMP, p_user_id, p_user_role, p_action_type,
            p_resource_type, p_resource_id, p_outcome, p_denial_reason, p_client_ip,
            v_prev_hash, v_curr_hash, p_payload_snapshot
        );
        COMMIT;
    END LOG_EVENT;

    PROCEDURE ENQUEUE_SQS_OUTBOX(
        p_queue_name       IN VARCHAR2,
        p_event_type       IN VARCHAR2,
        p_correlation_id   IN VARCHAR2,
        p_dedup_key        IN VARCHAR2,
        p_payload_json     IN CLOB
    ) IS
    BEGIN
        MERGE INTO SQS_OUTBOX_EVENTS tgt
        USING (SELECT p_dedup_key AS DEDUP FROM DUAL) src
        ON (tgt.DEDUPLICATION_ID = src.DEDUP)
        WHEN NOT MATCHED THEN
            INSERT (
                EVENT_ID, QUEUE_NAME, EVENT_TYPE, CORRELATION_ID,
                DEDUPLICATION_ID, PAYLOAD_JSON, PUBLISH_STATUS
            ) VALUES (
                SEQ_OUTBOX_EVENT_ID.NEXTVAL, p_queue_name, p_event_type,
                p_correlation_id, p_dedup_key, p_payload_json, 'PENDING'
            );
    END ENQUEUE_SQS_OUTBOX;

    PROCEDURE GET_AUDIT_TRAIL(
        p_resource_id      IN  VARCHAR2 DEFAULT NULL,
        p_limit            IN  NUMBER   DEFAULT 100,
        p_cursor           OUT SYS_REFCURSOR
    ) IS
    BEGIN
        OPEN p_cursor FOR
            SELECT AUDIT_ID, EVENT_TIMESTAMP, USER_ID, USER_ROLE, ACTION_TYPE,
                   RESOURCE_TYPE, RESOURCE_ID, OUTCOME, DENIAL_REASON, RECORD_HASH
              FROM MD2_AUDIT_LOG
             WHERE (p_resource_id IS NULL OR RESOURCE_ID = p_resource_id)
             ORDER BY AUDIT_ID DESC
             FETCH FIRST p_limit ROWS ONLY;
    END GET_AUDIT_TRAIL;

END PKG_AUDIT_MD2;
/
