import { createPlatformApp } from './app';
import { processAllSqsQueues } from './sqs/consumers';
import { relayOracleOutboxToSqs } from './sqs/producers';

const port = Number(process.env.PORT ?? 4000);
const { app, ctx } = createPlatformApp({ seed: true, autoDrainSqs: true });

// Background SQS Outbox Relay & Worker Poll (simulating AWS SQS Lambda triggers)
const workerInterval = setInterval(async () => {
  try {
    await relayOracleOutboxToSqs(ctx.ords, ctx.sqs);
    await processAllSqsQueues(ctx.workerDeps);
  } catch (err) {
    console.error('SQS worker cycle error:', err);
  }
}, 5000);

const server = app.listen(port, () => {
  console.log(`HBSUK ADHD Model A Backend listening on http://localhost:${port}`);
  console.log(`ORDS Mode: ${ctx.ords.mode} | SQS Mode: ${ctx.sqs.mode}`);
});

process.on('SIGINT', () => {
  clearInterval(workerInterval);
  server.close();
});
