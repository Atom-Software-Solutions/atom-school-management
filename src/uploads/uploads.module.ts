import { Module } from '@nestjs/common';
import { UploadsController } from './uploads.controller';

/** Signed image uploads to Cloudinary (school logo, student photos). */
@Module({ controllers: [UploadsController] })
export class UploadsModule {}
