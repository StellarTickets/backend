import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { IsBigIntString } from '../../common/decorators/is-bigint-string.decorator';

/** Cursor pagination for `GET /tickets/resale`. */
export class ResaleListingsQueryDto {
  /** Opaque cursor from a previous response's `nextCursor`. */
  @IsOptional()
  @IsString()
  cursor?: string;

  /** Filter by the event's on-chain numeric id. */
  @IsOptional()
  @IsBigIntString()
  eventId?: string;

  /** Minimum resale price, in the settlement token's smallest unit. */
  @IsOptional()
  @IsBigIntString()
  minPrice?: string;

  /** Maximum resale price, in the settlement token's smallest unit. */
  @IsOptional()
  @IsBigIntString()
  maxPrice?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
