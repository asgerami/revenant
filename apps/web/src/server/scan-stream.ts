import { serializeScanEvent, serializeScanSummary } from '@revenant/core';
import type { ScanEvent, ScanSummary } from '@revenant/core';

export interface ScanStreamOptions {
  /** Called once with the final summary before the summary frame is sent. */
  onSummary?: (summary: ScanSummary) => void;
  /** Strings to scrub from fatal messages (e.g. tokens). */
  secrets?: readonly string[];
}

export function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function toFatal(error: unknown, secrets: readonly string[] = []): { code: string; message: string } {
  const e = error as { code?: unknown; message?: unknown; name?: unknown } | null;
  const known =
    typeof e?.name === 'string' && /^Scan(Input|Loading|Manifest)Error$/u.test(e.name) && typeof e.message === 'string';
  let message = known ? (e!.message as string) : 'Scan failed';
  for (const s of secrets) if (s) message = message.split(s).join('[REDACTED]');
  const code = known && typeof e?.code === 'string' ? e.code : 'scan-failed';
  return { code, message };
}

/** Turns a scan generator into an SSE byte stream. Cancelling the stream calls generator.return(). */
export function createScanStream(
  generator: AsyncGenerator<ScanEvent, ScanSummary, undefined>,
  options: ScanStreamOptions = {}
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const step = await generator.next();
        if (step.done) {
          try {
            options.onSummary?.(step.value);
          } catch {
            // cache failures must not break the stream
          }
          controller.enqueue(enc.encode(frame('summary', serializeScanSummary(step.value))));
          controller.close();
          return;
        }
        controller.enqueue(enc.encode(frame(step.value.type, serializeScanEvent(step.value))));
      } catch (error) {
        controller.enqueue(enc.encode(frame('fatal', toFatal(error, options.secrets))));
        controller.close();
      }
    },
    async cancel() {
      try {
        await generator.return(undefined as never);
      } catch {
        // ignore
      }
    },
  });
}
