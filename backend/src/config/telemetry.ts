/**
 * Traces need a collector (OTEL_EXPORTER_OTLP_ENDPOINT). Without one, the SDK is not even
 * loaded: it used to print every span on the console, which drowned the application logs.
 *
 * It is loaded here, on import, and not in startTelemetry(): it only instruments the
 * modules required after it.
 */
const sdk = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../otel-sdk') as typeof import('../otel-sdk'))
  : undefined;

export async function startTelemetry(): Promise<void> {
  await sdk?.bootstrapOTel();
}
