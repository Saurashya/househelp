import { ConflictException } from '@nestjs/common';

export class OfferNoLongerValidException extends ConflictException {
  constructor() {
    super({ code: 'OFFER_NO_LONGER_VALID' });
  }
}

export class OfferExpiredException extends ConflictException {
  constructor() {
    super({ code: 'OFFER_EXPIRED' });
  }
}

export class NoWorkerAvailableException extends ConflictException {
  constructor() {
    super({ code: 'NO_WORKER_AVAILABLE' });
  }
}
