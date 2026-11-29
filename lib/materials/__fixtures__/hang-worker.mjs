import { workerData } from 'node:worker_threads'
// Busy loop that bumps a shared counter, so the parent can prove the thread stopped.
const counter = new Int32Array(workerData.heartbeat)
for (;;) Atomics.add(counter, 0, 1)
