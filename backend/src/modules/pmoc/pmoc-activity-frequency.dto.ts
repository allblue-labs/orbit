import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { IsUUIDv7 } from '../../validators';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** Periodicidade de uma atividade do roteiro, definida pelo RT do plano. */
export class DefinePmocActivityFrequencyDto {
  @ApiProperty({ description: 'Grupo do roteiro, como o plano o mostra.' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  group!: string;

  @ApiProperty({ description: 'Atividade, como o roteiro a descreve.' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  label!: string;

  /** Sem cobertura: padrão do plano. Com ela: só aquele equipamento. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUIDv7()
  coverageId?: string;

  @ApiProperty({ minimum: 1, maximum: 60, description: 'A cada N ciclos.' })
  @IsInt()
  @Min(1)
  @Max(60)
  everyCycles!: number;

  @ApiProperty({
    description:
      'Fundamento: manual do fabricante, norma (edição e item) ou critério do projeto.',
  })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  technicalBasis!: string;
}
