/** An error that is safe to show to the client. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** Optional machine-readable detail for the client, such as local_service_unreachable. Never contains user data. */
    public readonly reason?: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Describes an AWS SDK (or any) error without leaking anything but its name and message. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}