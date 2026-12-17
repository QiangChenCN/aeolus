import { Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString,
  Length, Max, Min, ValidateNested,
} from 'class-validator';
import { CHANNEL_TYPES } from './channel-manifest';

/** 全局开关：沿用历史字段名，避免前端改动。 */
export class SaveBotConfigDto {
  @IsOptional()
  @IsBoolean()
  botEnabled?: boolean;
}

/** 单组凭据；secret 传 ****** 表示「保留原值」（LangBot 的占位恢复思路）。 */
export class CredentialGroupDto {
  @IsString()
  @Length(1, 128)
  id!: string;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  label?: string;

  @IsString()
  @Length(0, 512)
  clientId!: string;

  @IsOptional()
  @IsString()
  secret?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(CHANNEL_TYPES)
  type?: string;

  @IsOptional()
  @IsObject()
  extra?: Record<string, string>;

  /** 钉钉 AI 卡片逐字动画；仅具备 stream 能力的渠道生效，后端按渠道能力门控。 */
  @IsOptional()
  @IsBoolean()
  aiCardTyping?: boolean;
}

export class SaveCredentialsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CredentialGroupDto)
  groups!: CredentialGroupDto[];
}

/** 实例补丁：字段可选，未传即不修改。 */
export class UpdateBotDto {
  @IsString()
  @Length(1, 128)
  botId!: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  credentialsRef?: string;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  displayName?: string;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(600)
  queryTimeout?: number;
}
