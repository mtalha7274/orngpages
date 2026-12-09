import {
  AssetListSchema,
  AssetSchema,
  ConfirmUploadRequestSchema,
  ImportImageLinkRequestSchema,
  ImportImageLinkResponseSchema,
  ImportStockPhotoRequestSchema,
  StockPhotoSearchRequestSchema,
  StockPhotoSearchResponseSchema,
  UploadUrlRequestSchema,
  UploadUrlResponseSchema,
} from '@repo/shared/assets';
import { createZodDto } from 'nestjs-zod';

export class UploadUrlRequestDto extends createZodDto(UploadUrlRequestSchema) {}
export class UploadUrlResponseDto extends createZodDto(UploadUrlResponseSchema) {}
export class ConfirmUploadRequestDto extends createZodDto(ConfirmUploadRequestSchema) {}
export class AssetDto extends createZodDto(AssetSchema) {}
export class AssetListDto extends createZodDto(AssetListSchema) {}
export class StockPhotoSearchQueryDto extends createZodDto(StockPhotoSearchRequestSchema) {}
export class StockPhotoSearchResponseDto extends createZodDto(StockPhotoSearchResponseSchema) {}
export class ImportStockPhotoRequestDto extends createZodDto(ImportStockPhotoRequestSchema) {}
export class ImportImageLinkRequestDto extends createZodDto(ImportImageLinkRequestSchema) {}
export class ImportImageLinkResponseDto extends createZodDto(ImportImageLinkResponseSchema) {}
