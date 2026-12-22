import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CreateRegisterItemDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: "Category default allocation rule ID (categories only)" })
  @IsOptional()
  @IsString()
  defaultAllocationRuleId?: string | null;

  @ApiPropertyOptional({ enum: ["auto", "icon", "text", "image"], default: "auto" })
  @IsOptional()
  @IsIn(["auto", "icon", "text", "image"])
  artworkKind?: "auto" | "icon" | "text" | "image";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  artworkValue?: string;

  @ApiPropertyOptional({ description: "'auto', 'transparent', or '#RRGGBB'", default: "auto" })
  @IsOptional()
  @Matches(/^(auto|transparent|#[0-9a-fA-F]{6})$/)
  artworkColor?: string;
}

export class UpdateRegisterItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultAllocationRuleId?: string | null;

  @ApiPropertyOptional({ enum: ["auto", "icon", "text", "image"] })
  @IsOptional()
  @IsIn(["auto", "icon", "text", "image"])
  artworkKind?: "auto" | "icon" | "text" | "image";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  artworkValue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^(auto|transparent|#[0-9a-fA-F]{6})$/)
  artworkColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class UploadRegisterArtworkDto {
  @ApiProperty({ description: "Base64-encoded PNG, JPEG, or WebP image (max 1MB)" })
  @IsString()
  imageBase64!: string;

  @ApiPropertyOptional({ description: "'auto', 'transparent', or '#RRGGBB'" })
  @IsOptional()
  @Matches(/^(auto|transparent|#[0-9a-fA-F]{6})$/)
  artworkColor?: string;
}
