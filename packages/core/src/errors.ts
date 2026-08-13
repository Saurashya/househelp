/** Domain failures carry a stable code; the HTTP layer maps codes to statuses. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}
