import { SetMetadata } from '@nestjs/common';
import type { AccountProduct } from '@repo/shared';

export const FOR_PRODUCT_KEY = 'forProduct';

export type RouteProduct = AccountProduct | 'any';

/**
 * ORNGBOT-AUTH-PLAN BS1.5: which product's accounts may call a signed-in route. Unmarked routes are OrngPages'
 * (`pages`); OrngBot's owner routes are `@ForProduct('bot')`; the account's own routes (`/me`, sign-out) are
 * `@ForProduct('any')`. `JwtAuthGuard` answers 403 `WRONG_PRODUCT` otherwise, so an OrngBot account can never reach
 * OrngPages' routes, nor the reverse.
 */
export const ForProduct = (product: RouteProduct) => SetMetadata(FOR_PRODUCT_KEY, product);
