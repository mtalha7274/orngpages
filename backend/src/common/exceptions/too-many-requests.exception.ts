import { HttpException, HttpStatus } from '@nestjs/common';

/** Nest doesn't ship a 429 exception class. */
export class TooManyRequestsException extends HttpException {
  constructor(response: { code: string; message: string }) {
    super(response, HttpStatus.TOO_MANY_REQUESTS);
  }
}
