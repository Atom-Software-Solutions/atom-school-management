import { BadRequestException, Body, Controller, Post, Request, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { cloudinaryConfig, IMAGE_KINDS, type ImageKind, uploadTicket } from './cloudinary.logic';

class UploadTicketDto {
  @IsIn(IMAGE_KINDS)
  kind!: ImageKind;
}

@ApiTags('uploads')
@Controller('uploads')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UploadsController {
  /**
   * A signed, single-image upload for the acting school. School Admins upload the logo and
   * student photos (the same people who can edit the school and add students).
   */
  @Post('image-ticket')
  @Roles('SCHOOL_ADMIN')
  imageTicket(@Body() dto: UploadTicketDto, @Request() req: AuthenticatedRequest) {
    const schoolId = req.user?.school_id as string | undefined;
    if (!schoolId) throw new BadRequestException('Missing school context');
    const cfg = cloudinaryConfig(process.env);
    if (!cfg) throw new ServiceUnavailableException('Image uploads are not set up yet. Please contact support.');
    return uploadTicket(cfg, schoolId, dto.kind);
  }
}
