import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

// UC005: token recebido no link de confirmação do novo e-mail
export class ConfirmarEmailDto {
  @ApiProperty({ description: 'Token enviado no link de confirmação' })
  @IsString({ message: 'Token de confirmação inválido.' })
  @IsNotEmpty({ message: 'Token de confirmação inválido.' })
  @MaxLength(128, { message: 'Token de confirmação inválido.' })
  token!: string;
}
