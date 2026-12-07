import React from 'react';
import { api, SessionConfig } from '../api/client';
import { TelemetryResponse } from '../types/pathway';

interface Props {
  session: SessionConfig;
  telemetry: TelemetryResponse | null;
  onRefresh: () => void;
  onMessage: (type: 'success' | 'error', text: string) => void;
}

export const ArchitectureInspector: React.FC<Props> = ({
  session,
  telemetry,
  onRefresh,
  onMessage,
}) => {
  if (!telemetry) {
    return <div className="card">Loading Oracle ORDS, AWS SQS & MD2 Audit telemetry...</div>;
  }

  const triggerDrain = async () => {
    try {
      await api.drainSqs(session);
      onMessage('success', 'Oracle SQS_OUTBOX_EVENTS relayed and AWS SQS worker queues drained.');
      onRefresh();
    } catch (err) {
      onMessage('error', err instanceof Error ? err.message : 'Drain failed');
    }
  };

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 style={{ marginBottom: '4px' }}>Legacy Stack Telemetry: Oracle PL/SQL Outbox + AWS SQS + MD2 Audit</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--slate-500)' }}>
              Live view of `SQS_OUTBOX_EVENTS`, AWS SQS queues, HL7 TIE write-backs, Docman dispatches, and tamper-evident `MD2_AUDIT_LOG`.
            </div>
          </div>
          <button className="btn btn-primary" onClick={triggerDrain}>
            Relay Outbox & Drain SQS Queues
          </button>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>AWS SQS Queue Depth & DLQ Health</h3>
          <table>
            <thead>
              <tr>
                <th>Queue Name</th>
                <th>In-Flight</th>
                <th>Processed</th>
                <th>DLQ</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.sqsQueues.map((q) => (
                <tr key={q.queueName}>
                  <td className="mono">{q.queueName}</td>
                  <td>{q.availableMessages}</td>
                  <td><span className="badge badge-green">{q.processedCount}</span></td>
                  <td><span className={`badge ${q.deadLetterMessages > 0 ? 'badge-coral' : 'badge-blue'}`}>{q.deadLetterMessages}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Oracle MV_PATHWAY_DASHBOARD_STATS</h3>
          <table>
            <thead>
              <tr>
                <th>Pathway Phase</th>
                <th>Patients</th>
                <th>Non-Compliant Locks</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.dashboardStats.map((s) => (
                <tr key={s.phaseName}>
                  <td>{s.phaseName}</td>
                  <td><strong>{s.patientCount}</strong></td>
                  <td>{s.nonCompliantCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>SWL RIO HL7 v2.5 Write-backs (via TIE)</h3>
          {telemetry.rioTransmissions.length === 0 ? (
            <div style={{ fontSize: '0.84rem', color: 'var(--slate-500)' }}>No HL7 messages transmitted yet. Submit a DIVA assessment or EMPA prescription.</div>
          ) : (
            telemetry.rioTransmissions.map((tx) => (
              <div key={tx.rioMessageId} style={{ marginBottom: '10px', borderBottom: '1px solid var(--slate-200)', paddingBottom: '8px' }}>
                <div><strong>{tx.rioMessageId}</strong> ({tx.correlationId}) — <span className="badge badge-green">{tx.status}</span></div>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', background: '#f8fafc', padding: '8px', borderRadius: '6px', margin: '6px 0 0' }}>
                  {tx.hl7Payload.replace(/\r/g, '\n')}
                </pre>
              </div>
            ))
          )}
        </div>

        <div className="card">
          <h3>Docman & AWS SMS/SES Notifications</h3>
          <h4 style={{ margin: '0 0 6px' }}>Docman GP Dispatches</h4>
          {telemetry.docmanDispatches.length === 0 ? (
            <div style={{ fontSize: '0.84rem', color: 'var(--slate-500)', marginBottom: '12px' }}>No Docman documents sent yet.</div>
          ) : (
            <ul style={{ margin: '0 0 12px', paddingLeft: '18px', fontSize: '0.83rem' }}>
              {telemetry.docmanDispatches.map((d) => (
                <li key={d.docmanDocId}>
                  <strong>{d.docmanDocId}</strong> — {d.documentType} → GP {d.gpPracticeOds}
                </li>
              ))}
            </ul>
          )}

          <h4 style={{ margin: '0 0 6px' }}>AWS End User Messaging (SMS) & SES Email</h4>
          <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.83rem' }}>
            {telemetry.notifications.slice(0, 8).map((n) => (
              <li key={n.deliveryId}>
                <span className="badge badge-blue">{n.channel}</span> → {n.recipient}: {n.eventType}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <h3>MD2 Medical Device Tamper-Evident Audit Log (SHA-256 Chain)</h3>
        <table>
          <thead>
            <tr>
              <th>Audit ID</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Resource</th>
              <th>Outcome</th>
              <th>SHA-256 Hash</th>
            </tr>
          </thead>
          <tbody>
            {telemetry.auditLogs.slice(0, 15).map((log) => (
              <tr key={log.auditId}>
                <td>#{log.auditId}</td>
                <td>{log.userId} ({log.userRole})</td>
                <td className="mono">{log.actionType}</td>
                <td>{log.resourceType}:{log.resourceId ?? '-'}</td>
                <td>
                  <span className={`badge ${log.outcome === 'SUCCESS' ? 'badge-green' : 'badge-coral'}`}>
                    {log.outcome}
                  </span>
                </td>
                <td className="mono">{log.recordHash.slice(0, 18)}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
