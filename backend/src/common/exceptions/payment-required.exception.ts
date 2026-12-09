import { HttpException, HttpStatus } from '@nestjs/common';

/** Nest doesn't ship a 402 exception class (B13.4.2). */
export class PaymentRequiredException extends HttpException {
  constructor(response: { code: string; message: string }) {
    super(response, HttpStatus.PAYMENT_REQUIRED);
  }
}
