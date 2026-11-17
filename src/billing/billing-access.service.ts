import { Injectable } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';

/** Tenant check for every billing endpoint. Same rules as SchoolAccessService. */
@Injectable()
export class BillingAccessService extends SchoolAccessService {}
