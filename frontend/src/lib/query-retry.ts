import { ApiError } from '@/api/http';

const RETRY_MS = 5_000;

/** The server could not answer (restart, network): neither a refusal nor a bad request. */
export const isUnavailable = (error: unknown): boolean =>
    error instanceof ApiError ? error.status >= 500 || error.status === 408 || error.status === 429 : !!error;

/**
 * `refetchInterval` of the reads the application cannot start without: asks again
 * until the server answers, instead of waiting for the page to be reloaded.
 */
export const retryWhileUnavailable = (query: { state: { error: unknown } }) =>
    isUnavailable(query.state.error) ? RETRY_MS : false;
