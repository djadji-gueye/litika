import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { AlarmsService } from './alarms.service.js';

class AlarmsQuery {
    @IsOptional() @IsIn(['active', 'cleared']) status?: 'active' | 'cleared';
    @IsOptional() @IsString() deviceId?: string;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
    @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

class AcknowledgeDto {
    @IsString() @IsNotEmpty() @MaxLength(80) acknowledgedBy!: string;
    @IsString() @IsNotEmpty() @MaxLength(200) reason!: string;
    @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

@Controller('alarms')
export class AlarmsController {
    constructor(private readonly alarms: AlarmsService) { }

    @Get()
    list(@Query() q: AlarmsQuery) {
        return this.alarms.list(q);
    }

    @Post(':id/acknowledge')
    acknowledge(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AcknowledgeDto) {
        return this.alarms.acknowledge(id, dto.acknowledgedBy, dto.reason, dto.comment);
    }
}